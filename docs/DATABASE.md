# Database

## Core entities

- `users`, `roles`, `role_permissions`, `permissions`: server-owned identity and RBAC.
- `devices`, `device_enrollments`: registered device keys and enrollment lifecycle.
- `cylinder_types`, `product_categories`: separated capacity/category definitions.
- `locations`: godowns, temporary locations, or truck locations.
- `inventory_balances`: authoritative quantity by location/type/state.
- `inventory_ledger`: immutable accepted movements.
- `plant_consignments`, `receipt_line_items`: dispatch and receipt reconciliation.
- `truck_trips`, `truck_trip_inventory`: truck location state and reconciliation.
- `physical_stock_counts`, `stock_adjustments`: count and approved correction evidence.
- `audit_logs`: security and administrative event history.
- `attachments`: document references.
- `sync_transactions`, `device_sync_cursors`: acknowledgement and sync sequencing.

## Inventory states

Every balance and ledger product quantity uses one of:

- `FILLED_GOOD`
- `EMPTY_GOOD`
- `FILLED_DAMAGED`
- `EMPTY_DAMAGED`

Cylinder capacity and product category are always represented separately; a product ID and state never alias a different capacity/category.

## Ledger invariants

- `transaction_id` is unique.
- `client_tx_id` is unique and stable.
- `payload_hash_sha256` uniquely identifies the submitted payload.
- Server and client timestamps are both retained; only server timestamp is authoritative.
- Source and destination may not be identical.
- Reversals and corrections reference the superseded/related transaction.
- Ledger rows cannot be updated or deleted by application SQL; triggers reject mutation after insert.

## Idempotency invariants

On replay:

1. Same `client_tx_id` plus same hash returns the existing acknowledgement.
2. Same ID plus different hash is rejected as a conflict.
3. The duplicate insert is not followed by balance mutation.

## Indexing strategy

Indexes prioritize `(location_id, cylinder_type_id, state)`, ledger lookups by transaction, client ID, location, type, and server sequence, and sync cursor queries by device and sequence. Migrations add indexes as usage is proven rather than creating speculative large indexes.

## Migration policy

Migrations are forward-only, timestamped SQL files. The migration validator checks ordering and disallows ledger `UPDATE`/`DELETE` statements outside immutable table trigger definitions. Seed data is synthetic and never distributed inventory data.
