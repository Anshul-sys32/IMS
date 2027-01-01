import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.js';
import { sha256Hex } from '../src/auth.js';
import { D1InventoryRepository } from '../src/d1-inventory.js';
import { canonicalPayloadHash, InventoryService } from '../src/inventory.js';
import type { InventoryTransaction } from '../../../packages/api-contracts/src/index.js';

const database = new URL('../../../database/', import.meta.url);
const cylinder = 'synthetic-cylinder';

let proxy: Awaited<ReturnType<typeof getPlatformProxy>>;
let db: D1Database;

// Splits a SQL file into statements, keeping trigger bodies together.
function statements(sql: string): string[] {
  return sql.replace(/--.*$/gm, '').split(/;\s*\n/).reduce<string[]>((out, part) => {
    const last = out[out.length - 1];
    if (last && /CREATE TRIGGER/.test(last) && !/\bEND\s*$/.test(last)) out[out.length - 1] = `${last};\n${part}`;
    else out.push(part);
    return out;
  }, []).map(s => s.trim()).filter(Boolean);
}

beforeEach(async () => {
  proxy = await getPlatformProxy({ configPath: new URL('../wrangler.toml', import.meta.url).pathname, persist: false });
  db = (proxy.env as { DB: D1Database }).DB;
  const files = fs.readdirSync(new URL('migrations/', database)).sort().map(f => `migrations/${f}`);
  for (const file of [...files, 'seeds/001_synthetic_inventory.sql']) {
    for (const sql of statements(fs.readFileSync(new URL(file, database), 'utf8'))) await db.prepare(sql).run();
  }
  for (const [token, device, user] of [['staff', 'synthetic-device', 'synthetic-user'], ['admin', 'synthetic-admin-device', 'synthetic-admin']]) {
    await db.prepare(`INSERT INTO auth_sessions (id, device_id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?, '2099-01-01T00:00:00Z')`)
      .bind(token, device, user, await sha256Hex(token!)).run();
  }
  await db.prepare(`INSERT INTO locations (id, code, name, location_type) VALUES ('outer-2', 'O2', 'Outer 2', 'OUTER_GODOWN')`).run();
}, 30000);

afterEach(async () => { await proxy.dispose(); });

async function post(token: string, path: string, body: unknown = {}) {
  const response = await app.request(path, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }, { ...(proxy.env as object), DB: db } as never);
  return { status: response.status, body: await response.json() as any };
}

async function quantity(location: string): Promise<number> {
  const row = await db.prepare(`SELECT quantity FROM inventory_balances WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = 'FILLED_GOOD'`)
    .bind(location, cylinder).first<{ quantity: number }>();
  return row?.quantity ?? 0;
}

async function transaction(fields: Partial<InventoryTransaction>): Promise<InventoryTransaction> {
  const draft = { client_tx_id: crypto.randomUUID(), cylinder_type_id: cylinder, inventory_state_after: 'FILLED_GOOD' as const, client_timestamp: new Date().toISOString(), ...fields };
  return { ...draft, payload_hash: await canonicalPayloadHash(draft) } as InventoryTransaction;
}

const transfer = (destination: string, amount: number) => transaction({ transaction_type: 'TRANSFER', inventory_state_before: 'FILLED_GOOD', source_location_id: 'synthetic-outer', destination_location_id: destination, quantity: amount });
const receipt = () => transaction({ transaction_type: 'RECEIPT', destination_location_id: 'synthetic-outer', quantity: 100 });

async function sync(token: string, tx: InventoryTransaction) {
  return (await post(token, '/api/v1/sync/transactions', { transactions: [tx] })).body.results[0];
}

const reverse = (id: string) => post('admin', `/api/v1/inventory/transactions/${id}/reverse`, { transaction_id: id, reason: 'test' });

async function adjustment(amount: number) {
  const created = await post('admin', '/api/v1/stock-adjustments', { location_id: 'synthetic-outer', cylinder_type_id: cylinder, inventory_state: 'FILLED_GOOD', adjustment_quantity: amount, reason: 'test' });
  return created.body.stock_adjustment.id as string;
}
const approve = (id: string) => post('admin', `/api/v1/stock-adjustments/${id}/approve`);

describe('stock accounting on D1', () => {
  it('lets only an administrator record a receipt', async () => {
    expect((await post('staff', '/api/v1/sync/transactions', { transactions: [await receipt()] })).status).toBe(403);
    expect(await quantity('synthetic-outer')).toBe(10);
    expect(await sync('admin', await receipt())).toMatchObject({ state: 'ACCEPTED' });
    expect(await quantity('synthetic-outer')).toBe(110);
  });

  it('reverses a transfer only once, even when requested concurrently', async () => {
    const { transactionId } = await sync('admin', await transfer('outer-2', 5));
    const results = await Promise.all([reverse(transactionId), reverse(transactionId)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await reverse(transactionId)).status).toBe(409);
    expect([await quantity('synthetic-outer'), await quantity('outer-2')]).toEqual([10, 0]);
  });

  it('changes nothing when the stock to reverse has moved', async () => {
    const { transactionId } = await sync('admin', await transfer('outer-2', 5));
    await db.prepare(`UPDATE inventory_balances SET quantity = 0 WHERE location_id = 'outer-2'`).run();
    expect((await reverse(transactionId)).status).toBe(409);
    expect(await quantity('synthetic-outer')).toBe(5);
  });

  it('does not credit the loser of a race for the same stock', async () => {
    const repository = new D1InventoryRepository(db);
    const both = [await transfer('outer-2', 10), await transfer('synthetic-truck', 10)];
    const results = await Promise.all(both.map(tx => new InventoryService(repository).submit(tx, 'synthetic-device')));
    expect(results.map(r => r.state).sort()).toEqual(['ACCEPTED', 'REJECTED']);
    expect(await quantity('outer-2') + await quantity('synthetic-truck')).toBe(10);
    expect(await quantity('synthetic-outer')).toBe(0);
  });

  it('reports an impossible adjustment as failed', async () => {
    expect((await approve(await adjustment(-999))).status).toBe(409);
    expect(await quantity('synthetic-outer')).toBe(10);
  });

  it.each([5, -5])('posts an adjustment of %i once and makes it visible to sync', async amount => {
    const id = await adjustment(amount);
    const results = await Promise.all([approve(id), approve(id)]);
    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(await quantity('synthetic-outer')).toBe(10 + amount);
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM inventory_ledger WHERE server_sequence IS NOT NULL`).first<{ n: number }>();
    expect(row?.n).toBe(1);
  });
  it('dispatches mixed stock to an assigned staff member and posts an idempotent field return', async () => {
    const dispatch = await post('admin', '/api/v1/truck-trips', {
      trip_number: 'FIELD-001',
      source_location_id: 'synthetic-outer',
      truck_location_id: 'synthetic-truck',
      driver_user_id: 'synthetic-user',
      lines: [{ cylinder_type_id: cylinder, quantity: 4 }],
      note: 'Morning route'
    });
    expect(dispatch.status).toBe(201);
    const tripId = dispatch.body.trip.id as string;
    expect(await quantity('synthetic-outer')).toBe(6);
    expect(await quantity('synthetic-truck')).toBe(4);

    const report = {
      report_id: crypto.randomUUID(),
      lines: [{ cylinder_type_id: cylinder, quantity_sold: 2, good_empty_returned: 2, damaged_empty_returned: 1 }],
      note: 'Route completed'
    };
    const returns = await Promise.all([
      post('staff', `/api/v1/truck-trips/${tripId}/reconcile`, report),
      post('staff', `/api/v1/truck-trips/${tripId}/reconcile`, report)
    ]);
    expect(returns.map(result => result.status)).toEqual([200, 200]);
    expect(returns.every(result => result.body.status === 'CLOSED')).toBe(true);
    expect(await quantity('synthetic-outer')).toBe(8);
    expect(await quantity('synthetic-truck')).toBe(0);
    const empty = await db.prepare("SELECT quantity FROM inventory_balances WHERE location_id = 'synthetic-outer' AND cylinder_type_id = ? AND inventory_state = 'EMPTY_GOOD'").bind(cylinder).first<{ quantity: number }>();
    const damaged = await db.prepare("SELECT quantity FROM inventory_balances WHERE location_id = 'synthetic-outer' AND cylinder_type_id = ? AND inventory_state = 'EMPTY_DAMAGED'").bind(cylinder).first<{ quantity: number }>();
    expect(empty?.quantity).toBe(2);
    expect(damaged?.quantity).toBe(1);

    expect((await post('staff', `/api/v1/truck-trips/${tripId}/reconcile`, report)).body.already_processed).toBe(true);
    expect((await post('staff', `/api/v1/truck-trips/${tripId}/reconcile`, { ...report, report_id: crypto.randomUUID() })).status).toBe(409);
    expect((await post('staff', '/api/v1/inventory/transfers', { source_location_id: 'synthetic-outer', destination_location_id: 'outer-2', cylinder_type_id: cylinder, inventory_state: 'FILLED_GOOD', quantity: 1 })).status).toBe(403);
  });

});
