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

export const consignmentCreateSchema = z.object({
  challan_reference: z.string().min(1).max(200).optional(),
  invoice_reference: z.string().min(1).max(200).optional(),
  expected_filled_quantity: z.number().int().nonnegative(),
  empty_quantity_dispatched: z.number().int().nonnegative().default(0),
  dispatch_at: z.string().datetime().optional()
});

export const consignmentReceiptSchema = z.object({
  received_filled_quantity: z.number().int().nonnegative(),
  rejected_damaged_quantity: z.number().int().nonnegative().default(0),
  received_at: z.string().datetime(),
  discrepancy_quantity: z.number().int().optional()
});

export const truckReconciliationSchema = z.object({
  cylinder_type_id: z.string().min(1),
  quantity_taken: z.number().int().nonnegative(),
  quantity_sold: z.number().int().nonnegative(),
  unsold_filled_returned: z.number().int().nonnegative(),
  good_empty_returned: z.number().int().nonnegative(),
  damaged_empty_returned: z.number().int().nonnegative(),
  missing_unreturned_empty: z.number().int().nonnegative().default(0)
});

export const attachmentMetadataSchema = z.object({
  file_name: z.string().min(1).max(255),
  content_type: z.string().min(1).max(255).optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional()
});

export const stockCountSchema = z.object({
  location_id: z.string().min(1),
  cylinder_type_id: z.string().min(1),
  inventory_state: inventoryStateSchema,
  counted_quantity: z.number().int().nonnegative(),
  counted_at: z.string().datetime()
});

export const stockAdjustmentSchema = z.object({
  physical_count_id: z.string().min(1).optional(),
  location_id: z.string().min(1),
  cylinder_type_id: z.string().min(1),
  inventory_state: inventoryStateSchema,
  adjustment_quantity: z.number().int().refine(value => value !== 0, 'Adjustment quantity must be non-zero'),
  reason: z.string().min(1).max(1000),
  note: z.string().max(1000).optional()
});

export const reversalSchema = z.object({
  transaction_id: z.string().min(1),
  reason: z.string().min(1).max(1000)
});
