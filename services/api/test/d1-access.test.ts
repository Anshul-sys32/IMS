import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index.js';
import { sha256Hex } from '../src/auth.js';

const database = new URL('../../../database/', import.meta.url);
const publicKey = JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43) });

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

async function session(token: string, device: string, user: string) {
  await db.prepare(`INSERT INTO auth_sessions (id, device_id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?, '2099-01-01T00:00:00Z')`)
    .bind(token, device, user, await sha256Hex(token)).run();
}

beforeEach(async () => {
  proxy = await getPlatformProxy({ configPath: new URL('../wrangler.toml', import.meta.url).pathname, persist: false });
  db = (proxy.env as { DB: D1Database }).DB;
  const files = fs.readdirSync(new URL('migrations/', database)).sort().map(f => `migrations/${f}`);
  for (const file of [...files, 'seeds/001_synthetic_inventory.sql']) {
    for (const sql of statements(fs.readFileSync(new URL(file, database), 'utf8'))) await db.prepare(sql).run();
  }
  await db.prepare(`INSERT INTO users (id, display_name, role_id) VALUES ('master', 'Master', 'role-master-admin')`).run();
  await db.prepare(`INSERT INTO devices (id, user_id, name, platform, status) VALUES ('master-device', 'master', 'Master', 'WEB', 'ACTIVE')`).run();
  await session('admin', 'synthetic-admin-device', 'synthetic-admin');
  await session('master', 'master-device', 'master');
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

const createEnrollment = (token: string, user: string) => post(token, '/api/v1/device-enrollments', { user_id: user, platform: 'ANDROID' });

async function enroll(token: string, user: string) {
  const { enrollment } = (await createEnrollment(token, user)).body;
  const done = await post('', `/api/v1/device-enrollments/${enrollment.code}/complete`, { public_key: publicKey });
  return { enrollmentId: enrollment.id as string, deviceId: done.body.device.id as string };
}

const approve = (token: string, id: string) => post(token, `/api/v1/device-enrollments/${id}/approve`);
const revoke = (token: string, id: string) => post(token, `/api/v1/devices/${id}/revoke`);
const status = async (id: string) => (await db.prepare(`SELECT status FROM devices WHERE id = ?`).bind(id).first<{ status: string }>())?.status;

describe('device access on D1', () => {
  it('approves a pending device but never reactivates a revoked one', async () => {
    const { enrollmentId, deviceId } = await enroll('admin', 'synthetic-user');
    expect((await approve('admin', enrollmentId)).status).toBe(200);
    expect((await revoke('admin', deviceId)).status).toBe(200);
    expect((await approve('admin', enrollmentId)).status).toBe(409);
    expect(await status(deviceId)).toBe('REVOKED');
  });

  it('stops an admin enrolling or revoking master admin devices', async () => {
    expect((await createEnrollment('admin', 'master')).status).toBe(403);
    expect((await revoke('admin', 'master-device')).status).toBe(403);
    expect(await status('master-device')).toBe('ACTIVE');
  });

  it('stops an admin approving a master admin device', async () => {
    const { enrollmentId, deviceId } = await enroll('master', 'master');
    expect((await approve('admin', enrollmentId)).status).toBe(403);
    expect(await status(deviceId)).toBe('PENDING');
    expect((await approve('master', enrollmentId)).status).toBe(200);
  });
});
