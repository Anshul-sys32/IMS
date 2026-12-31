import type { InventoryTransaction } from '../../../packages/api-contracts/src/index.js';

export type InventoryRepository = {
  findByClientTxId(clientTxId: string): Promise<{ payloadHash: string; transactionId: string; state: 'ACCEPTED' | 'REJECTED'; reason?: string; serverSequence?: number } | null>;
  getBalance(locationId: string, cylinderTypeId: string, state: InventoryTransaction['inventory_state_before'] | InventoryTransaction['inventory_state_after']): Promise<number>;
  submitAccepted(transaction: InventoryTransaction, transactionId: string, payloadHash: string, serverSequence: number, deviceId: string): Promise<boolean>;
  submitRejected(clientTxId: string, payloadHash: string, deviceId: string, code: string, reason: string): Promise<void>;
  nextSequence(): Promise<number>;
};

export type InventoryResult =
  | { state: 'ACCEPTED'; transactionId: string; serverSequence: number }
  | { state: 'REJECTED'; code: string; reason: string };

export function validateTruckReconciliation(trip: {
  quantityTaken: number;
  quantitySold: number;
  unsoldFilledReturned: number;
  goodEmptyReturned: number;
  damagedEmptyReturned: number;
  missingUnreturnedEmpty: number;
}) {
  const filledEquation = trip.quantityTaken - trip.quantitySold - trip.unsoldFilledReturned;
  const exchangeEquation = trip.goodEmptyReturned + trip.damagedEmptyReturned + trip.missingUnreturnedEmpty - trip.quantitySold;
  return {
    valid: filledEquation === 0 && exchangeEquation === 0,
    discrepancies: {
      filled: filledEquation,
      emptyExchange: exchangeEquation
    }
  };
}

export class InventoryService {
  private readonly pending = new Map<string, Promise<InventoryResult>>();

  constructor(private readonly repository: InventoryRepository) {}

  async submit(transaction: InventoryTransaction, deviceId: string): Promise<InventoryResult> {
    const existing = this.pending.get(transaction.client_tx_id);
    if (existing) return existing;

    const submission = this.submitOnce(transaction, deviceId);
    this.pending.set(transaction.client_tx_id, submission);
    try {
      return await submission;
    } finally {
      this.pending.delete(transaction.client_tx_id);
    }
  }

  private async submitOnce(transaction: InventoryTransaction, deviceId: string): Promise<InventoryResult> {
    const existing = await this.repository.findByClientTxId(transaction.client_tx_id);
    if (existing) {
      if (existing.payloadHash !== transaction.payload_hash) {
        return { state: 'REJECTED', code: 'ID_PAYLOAD_CONFLICT', reason: 'The client transaction ID was reused with a different payload hash.' };
      }
      if (existing.state === 'REJECTED') {
        return { state: 'REJECTED', code: 'PREVIOUSLY_REJECTED', reason: existing.reason ?? 'This transaction was previously rejected.' };
      }
      return { state: 'ACCEPTED', transactionId: existing.transactionId, serverSequence: existing.serverSequence ?? 0 };
    }

    if (['ADJUSTMENT', 'REVERSAL', 'SALE'].includes(transaction.transaction_type)) {
      return this.reject(transaction, deviceId, 'DEDICATED_WORKFLOW_REQUIRED', 'Adjustments, reversals, and sales cannot be submitted through generic synchronization.');
    }

    if (!transaction.inventory_state_before || !transaction.inventory_state_after) {
      if (transaction.transaction_type !== 'RECEIPT') {
        return this.reject(transaction, deviceId, 'INVALID_STOCK_STATES', 'A movement requires explicit before and after inventory states.');
      }
    }

    if (transaction.transaction_type === 'RECEIPT') {
      if (transaction.source_location_id) {
        return this.reject(transaction, deviceId, 'INVALID_RECEIPT', 'A receipt may credit a destination but cannot debit a source location.');
      }
      if (!transaction.destination_location_id || !transaction.inventory_state_after) {
        return this.reject(transaction, deviceId, 'INVALID_STOCK_STATES', 'A receipt requires a destination location and inventory state.');
      }
    } else if (!transaction.source_location_id || !transaction.destination_location_id || !transaction.inventory_state_before || !transaction.inventory_state_after) {
      return this.reject(transaction, deviceId, 'INVALID_STOCK_STATES', 'A transfer, dispatch, or return requires source and destination locations and explicit before/after states.');
    }

    if (transaction.destination_location_id && !transaction.inventory_state_after) {
      return this.reject(transaction, deviceId, 'INVALID_STOCK_STATES', 'A destination credit requires an inventory state.');
    }

    if (transaction.source_location_id) {
      const sourceState = transaction.inventory_state_before;
      if (!sourceState) {
        return this.reject(transaction, deviceId, 'INVALID_STOCK_STATES', 'A source movement requires an inventory state.');
      }
      const available = await this.repository.getBalance(transaction.source_location_id, transaction.cylinder_type_id, sourceState);
      if (available < transaction.quantity) {
        return this.reject(transaction, deviceId, 'INSUFFICIENT_STOCK', 'The authoritative source balance is insufficient.');
      }
    }

    if (transaction.source_location_id && transaction.destination_location_id) {
      if (transaction.source_location_id === transaction.destination_location_id) {
        return this.reject(transaction, deviceId, 'INVALID_TRANSFER', 'Source and destination locations must differ.');
      }
    }

    const serverSequence = await this.repository.nextSequence();
    const transactionId = transaction.transaction_id ?? crypto.randomUUID();
    const accepted = await this.repository.submitAccepted(transaction, transactionId, transaction.payload_hash, serverSequence, deviceId);
    if (!accepted) {
      return this.reject(transaction, deviceId, 'INSUFFICIENT_STOCK', 'The authoritative source balance is insufficient.');
    }
    return { state: 'ACCEPTED', transactionId, serverSequence };
  }

  private async reject(transaction: InventoryTransaction, deviceId: string, code: string, reason: string): Promise<InventoryResult> {
    await this.repository.submitRejected(transaction.client_tx_id, transaction.payload_hash, deviceId, code, reason);
    return { state: 'REJECTED', code, reason };
  }
}

export async function canonicalPayloadHash(payload: unknown): Promise<string> {
  const canonicalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([key]) => key !== 'payload_hash')
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, canonicalize(child)]));
    }
    return value;
  };
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalize(payload)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
