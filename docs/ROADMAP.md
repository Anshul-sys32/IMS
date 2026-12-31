# Roadmap

## Phase 1 — Foundation

- [x] Repository structure and architecture documentation
- [x] Normalized D1 schema and migration validation
- [x] Hono health/version/type/error foundation
- [x] Core domain invariant tests

## Phase 2 — Identity and inventory

- [x] Enrollment/authentication foundation
- [x] RBAC permissions
- [x] Locations, cylinder types, and inventory balance reads
- [x] Atomic D1 transfer and idempotent ledger processing

## Phase 3 — Operational workflows

- [x] Plant consignment receipts and discrepancies
- [x] Truck trips and reconciliation rules
- [x] Counts, adjustments, reversals, and audit history
- [x] Offline sync acknowledgements and cursors

## Phase 4 — Clients

- [x] Complete Android role-interface foundation and offline queue
- [x] Complete Windows Admin role-interface foundation and MVVM API inventory view
- [x] Web responsive inventory MVP

## Outstanding decisions

- Confirm cylinder/category and state nomenclature.
- Confirm truck one-to-one exchange rules and damaged/missing handling.
- Confirm staff/admin/driver operational permission boundaries.
- Confirm document workflow and R2 retention requirements.
- Confirm external authentication provider or internal challenge protocol.
