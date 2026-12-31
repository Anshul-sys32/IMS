# Roadmap

## Phase 1 — Foundation

- [x] Repository structure and architecture documentation
- [x] Normalized D1 schema and migration validation
- [x] Hono health/version/type/error foundation
- [x] Core domain invariant tests

## Phase 2 — Identity and inventory

- Implement enrollment/authentication
- Implement RBAC permissions
- Implement cylinder, location, and balance CRUD
- Implement atomic D1 transfer and idempotent ledger processing

## Phase 3 — Operational workflows

- Plant consignment receipts and discrepancies
- Truck trips and reconciliation rules
- Counts, adjustments, reversals, and audit history
- Offline queues and sync acknowledgements

## Phase 4 — Clients

- Android MVP and enrollment
- Windows Admin WPF MVP
- Web responsive MVP
- Restricted UI role surfaces

## Outstanding decisions

- Confirm cylinder/category and state nomenclature.
- Confirm truck one-to-one exchange rules and damaged/missing handling.
- Confirm staff/admin/driver operational permission boundaries.
- Confirm document workflow and R2 retention requirements.
- Confirm external authentication provider or internal challenge protocol.
