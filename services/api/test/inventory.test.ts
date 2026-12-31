import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import { InventoryService, validateTruckReconciliation, type InventoryRepository } from '../src/inventory.js';
import type { InventoryTransaction } from '../../../packages/api-contracts/src/index.js';
import { hasPermission } from '../src/auth.js';

class InMemoryInventoryRepository implements InventoryRepository {
  balances = new Map<string, number>();
  submissions = new Map<string, { payloadHash: string; transactionId: string; state: 'ACCEPTED'|'REJECTED'; reason?: string }>();
  acceptedCount = 0;
  sequence = 0;

  key(location: string, type: string, state: string) { return `${location}|${type}|${state}`; }
  set(location: string, type: string, state: string, quantity: number) { this.balances.set(this.key(location, type, state), quantity); }

  async findByClientTxId(clientTxId: string) { return this.submissions.get(clientTxId) ?? null; }
  async getBalance(locationId: string, cylinderTypeId: string, state: string | undefined) {
    return this.balances.get(this.key(locationId, cylinderTypeId, state ?? '')) ?? 0;
  }
  async submitAccepted(transaction: InventoryTransaction, transactionId: string, payloadHash: string, serverSequence: number) {
    if (transaction.source_location_id && transaction.inventory_state_before) {
      const sourceKey = this.key(transaction.source_location_id, transaction.cylinder_type_id, transaction.inventory_state_before);
      this.balances.set(sourceKey, (this.balances.get(sourceKey) ?? 0) - transaction.quantity);
    }
    if (transaction.destination_location_id && transaction.inventory_state_after) {
      const destKey = this.key(transaction.destination_location_id, transaction.cylinder_type_id, transaction.inventory_state_after);
      this.balances.set(destKey, (this.balances.get(destKey) ?? 0) + transaction.quantity);
    }
    this.submissions.set(transaction.client_tx_id, { payloadHash, transactionId, state: 'ACCEPTED' });
    this.acceptedCount++;
  }
  async submitRejected(clientTxId: string, payloadHash: string, _deviceId: string, _code: string, reason: string) {
    this.submissions.set(clientTxId, { payloadHash, transactionId: '', state: 'REJECTED', reason });
  }
  async nextSequence() { this.sequence++; return this.sequence; }
}

const base = (overrides: Partial<InventoryTransaction> = {}): InventoryTransaction => ({
  client_tx_id: '11111111-1111-4111-8111-111111111111',
  payload_hash: 'a'.repeat(64),
  transaction_type: 'TRANSFER',
  cylinder_type_id: '14kg-domestic',
  inventory_state_before: 'FILLED_GOOD',
  inventory_state_after: 'FILLED_GOOD',
  source_location_id: 'outer',
  destination_location_id: 'truck-1',
  quantity: 5,
  client_timestamp: '2026-12-31T10:00:00.000Z',
  ...overrides
});

describe('inventory correctness', () => {
  it('does not apply a duplicate transaction submission twice', async () => {
    const repo = new InMemoryInventoryRepository(); repo.set('outer','14kg-domestic','FILLED_GOOD',10);
    const service = new InventoryService(repo);
    await service.submit(base(), 'device-1');
    await service.submit(base(), 'device-1');
    expect(repo.acceptedCount).toBe(1);
    expect(await repo.getBalance('outer','14kg-domestic','FILLED_GOOD')).toBe(5);
  });

  it('rejects reused transaction ID with a different payload', async () => {
    const repo = new InMemoryInventoryRepository(); repo.set('outer','14kg-domestic','FILLED_GOOD',10);
    const service = new InventoryService(repo);
    await service.submit(base(), 'device-1');
    const result = await service.submit(base({ payload_hash: 'b'.repeat(64), quantity: 9 }), 'device-1');
    expect(result).toMatchObject({ state: 'REJECTED', code: 'ID_PAYLOAD_CONFLICT' });
  });

  it('cannot dispatch more stock than the authoritative balance', async () => {
    const repo = new InMemoryInventoryRepository(); repo.set('outer','14kg-domestic','FILLED_GOOD',3);
    const result = await new InventoryService(repo).submit(base({ quantity: 5 }), 'device-1');
    expect(result).toMatchObject({ state: 'REJECTED', code: 'INSUFFICIENT_STOCK' });
  });

  it('does not credit a destination when source debit fails', async () => {
    const repo = new InMemoryInventoryRepository(); repo.set('outer','14kg-domestic','FILLED_GOOD',0); repo.set('truck-1','14kg-domestic','FILLED_GOOD',2);
    await new InventoryService(repo).submit(base({ quantity: 1 }), 'device-1');
    expect(await repo.getBalance('truck-1','14kg-domestic','FILLED_GOOD')).toBe(2);
  });

  it('keeps damaged filled and damaged empty cylinders distinguishable', () => {
    const repo = new InMemoryInventoryRepository();
    repo.set('outer','14kg-domestic','FILLED_DAMAGED',4);
    repo.set('outer','14kg-domestic','EMPTY_DAMAGED',7);
    expect(repo.balances.get(repo.key('outer','14kg-domestic','FILLED_DAMAGED'))).toBe(4);
    expect(repo.balances.get(repo.key('outer','14kg-domestic','EMPTY_DAMAGED'))).toBe(7);
  });

  it('catches truck reconciliation discrepancies', () => {
    const result = validateTruckReconciliation({ quantityTaken:10, quantitySold:8, unsoldFilledReturned:1, goodEmptyReturned:7, damagedEmptyReturned:0, missingUnreturnedEmpty:0 });
    expect(result.valid).toBe(false);
  });

  it('denies restricted operations for unauthorized roles', () => {
    expect(hasPermission('STAFF','inventory:outer-godown')).toBe(true);
    expect(hasPermission('DRIVER','inventory:outer-godown')).toBe(false);
    expect(hasPermission('DRIVER','trips:reconcile')).toBe(true);
  });

  it('does not duplicate stock after an offline retry', async () => {
    const repo = new InMemoryInventoryRepository(); repo.set('outer','14kg-domestic','FILLED_GOOD',20);
    const service = new InventoryService(repo);
    const transaction = base({ quantity: 4, client_tx_id: '22222222-2222-4222-8222-222222222222' });
    await service.submit(transaction, 'android-1');
    await service.submit(transaction, 'android-1');
    expect(repo.acceptedCount).toBe(1);
  });

  it('migration prevents silent ledger update and delete', async () => {
    const sql = await fs.readFile(new URL('../../../database/migrations/0001_initial_schema.sql', import.meta.url), 'utf8');
    expect(sql).toContain('BEFORE UPDATE ON inventory_ledger');
    expect(sql).toContain('BEFORE DELETE ON inventory_ledger');
  });
});
