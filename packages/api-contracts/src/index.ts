import { z } from 'zod';

export const inventoryStateSchema = z.enum([
  'FILLED_GOOD', 'EMPTY_GOOD', 'FILLED_DAMAGED', 'EMPTY_DAMAGED'
]);

export const inventoryTransactionSchema = z.object({
  transaction_id: z.string().uuid().optional(),
  client_tx_id: z.string().uuid(),
  payload_hash: z.string().regex(/^[a-f0-9]{64}$/),
  transaction_type: z.enum(['RECEIPT','TRANSFER','DISPATCH','SALE','RETURN','ADJUSTMENT','REVERSAL']),
  cylinder_type_id: z.string().min(1),
  inventory_state_before: inventoryStateSchema.optional(),
  inventory_state_after: inventoryStateSchema.optional(),
  source_location_id: z.string().min(1).optional(),
  destination_location_id: z.string().min(1).optional(),
  quantity: z.number().int().positive(),
  client_timestamp: z.string().datetime(),
  reason: z.string().max(1000).optional(),
  reference_type: z.string().max(100).optional(),
  reference_id: z.string().max(200).optional(),
  attachment_id: z.string().max(200).optional()
}).refine(value => value.source_location_id !== value.destination_location_id, {
  message: 'Source and destination locations must differ'
});

export type InventoryTransaction = z.infer<typeof inventoryTransactionSchema>;

export const syncBatchSchema = z.object({
  transactions: z.array(inventoryTransactionSchema).min(1).max(100)
});

export type SyncBatch = z.infer<typeof syncBatchSchema>;
