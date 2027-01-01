import type { InventoryTransaction } from '../../../packages/api-contracts/src/index.js';
import type { InventoryRepository } from './inventory.js';

export class D1InventoryRepository implements InventoryRepository {
  constructor(private readonly db: D1Database) {}

  async findByClientTxId(clientTxId: string): Promise<{
    payloadHash: string;
    transactionId: string;
    state: 'ACCEPTED' | 'REJECTED';
    reason?: string;
    serverSequence?: number;
  } | null> {
    const row = await this.db.prepare(`
      SELECT client_tx_id, transaction_id, payload_hash_sha256, state,
             rejection_code, rejection_reason, server_sequence
      FROM sync_transactions
      WHERE client_tx_id = ?
    `).bind(clientTxId).first<{
      transaction_id: string | null;
      payload_hash_sha256: string;
      state: 'ACCEPTED' | 'REJECTED';
      rejection_code: string | null;
      rejection_reason: string | null;
      server_sequence: number | null;
    }>();

    if (!row) return null;
    return {
      payloadHash: row.payload_hash_sha256,
      transactionId: row.transaction_id ?? '',
      state: row.state,
      reason: row.rejection_reason ?? row.rejection_code ?? undefined,
      serverSequence: row.server_sequence ?? undefined
    };
  }

  async getBalance(locationId: string, cylinderTypeId: string, state: InventoryTransaction['inventory_state_before'] | InventoryTransaction['inventory_state_after']): Promise<number> {
    if (!state) return 0;
    const row = await this.db.prepare(`
      SELECT quantity FROM inventory_balances
      WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = ?
    `).bind(locationId, cylinderTypeId, state).first<{ quantity: number }>();
    return row?.quantity ?? 0;
  }

  async nextSequence(): Promise<number> {
    const row = await this.db.prepare(`
      INSERT INTO server_sequence (id, value) VALUES (1, 1)
      ON CONFLICT(id) DO UPDATE SET value = value + 1
      RETURNING value
    `).first<{ value: number }>();

    if (!row) throw new Error('SEQUENCE_ALLOCATION_FAILED');
    return row.value;
  }

  async submitAccepted(
    transaction: InventoryTransaction,
    transactionId: string,
    payloadHash: string,
    serverSequence: number,
    deviceId: string
  ): Promise<boolean> {
    const device = await this.db.prepare(`
      SELECT user_id, status FROM devices WHERE id = ?
    `).bind(deviceId).first<{ user_id: string; status: string }>();

    if (!device || device.status !== 'ACTIVE') {
      throw new Error('DEVICE_NOT_ACTIVE');
    }

    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [];

    if (transaction.source_location_id) {
      statements.push(this.db.prepare(`
        UPDATE inventory_balances
        SET quantity = quantity - ?, updated_at = ?
        WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = ?
          AND quantity >= ?
      `).bind(
        transaction.quantity,
        now,
        transaction.source_location_id,
        transaction.cylinder_type_id,
        transaction.inventory_state_before,
        transaction.quantity
      ));
    }

    const ledgerCondition = transaction.source_location_id ? 'WHERE (SELECT changes()) = 1' : 'WHERE 1 = 1';
    statements.push(this.db.prepare(`
      INSERT INTO inventory_ledger (
        transaction_id, client_tx_id, payload_hash_sha256, transaction_type,
        cylinder_type_id, inventory_state_before, inventory_state_after,
        source_location_id, destination_location_id, quantity,
        user_id, device_id, server_timestamp, client_timestamp,
        server_sequence, reason, reference_type, reference_id, attachment_id
      )
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      ${ledgerCondition}
    `).bind(
      transactionId,
      transaction.client_tx_id,
      payloadHash,
      transaction.transaction_type,
      transaction.cylinder_type_id,
      transaction.inventory_state_before ?? null,
      transaction.inventory_state_after ?? null,
      transaction.source_location_id ?? null,
      transaction.destination_location_id ?? null,
      transaction.quantity,
      device.user_id,
      deviceId,
      now,
      transaction.client_timestamp,
      serverSequence,
      transaction.reason ?? null,
      transaction.reference_type ?? null,
      transaction.reference_id ?? null,
      transaction.attachment_id ?? null
    ));

    if (transaction.destination_location_id && transaction.inventory_state_after) {
      statements.push(this.db.prepare(`
        INSERT INTO inventory_balances (
          location_id, cylinder_type_id, inventory_state, quantity, updated_at
        )
        SELECT ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ? AND client_tx_id = ?)
        ON CONFLICT(location_id, cylinder_type_id, inventory_state)
        DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at
      `).bind(
        transaction.destination_location_id,
        transaction.cylinder_type_id,
        transaction.inventory_state_after,
        transaction.quantity,
        now,
        transactionId,
        transaction.client_tx_id
      ));
    }

    statements.push(this.db.prepare(`
      INSERT INTO sync_transactions (
        client_tx_id, transaction_id, device_id, payload_hash_sha256,
        state, server_sequence, received_at, accepted_at
      )
      SELECT ?, ?, ?, ?, 'ACCEPTED', ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ? AND client_tx_id = ?)
    `).bind(
      transaction.client_tx_id,
      transactionId,
      deviceId,
      payloadHash,
      serverSequence,
      now,
      now,
      transactionId,
      transaction.client_tx_id
    ));

    const results = await this.db.batch(statements);
    const ledgerResult = results[transaction.source_location_id ? 1 : 0];
    return (ledgerResult?.meta.changes ?? 0) === 1;
  }

  async submitRejected(
    clientTxId: string,
    payloadHash: string,
    deviceId: string,
    code: string,
    reason: string
  ): Promise<void> {
    await this.db.prepare(`
      INSERT INTO sync_transactions (
        client_tx_id, transaction_id, device_id, payload_hash_sha256,
        state, server_sequence, rejection_code, rejection_reason, received_at
      ) VALUES (?, NULL, ?, ?, 'REJECTED', NULL, ?, ?, ?)
      ON CONFLICT(client_tx_id) DO NOTHING
    `).bind(
      clientTxId,
      deviceId,
      payloadHash,
      code,
      reason,
      new Date().toISOString()
    ).run();
  }
}
