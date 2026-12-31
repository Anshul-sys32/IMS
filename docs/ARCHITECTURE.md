# Architecture

## Components

- **Clients**: WPF, Android, and React applications queue operations locally where offline support is needed and call versioned REST APIs for committed operations.
- **API**: Hono on Cloudflare Workers validates requests, enforces RBAC, creates audit records, and executes guarded D1 transactions.
- **D1**: authoritative relational inventory, identity, ledger, document, and synchronization data.
- **R2**: optional supporting document and attachment object storage; database rows contain references and metadata.

## Trust boundaries

The API is the source of truth. Clients do not submit server-computed balances or roles and cannot access D1 or R2 directly. Authentication proof, permissions, timestamps, and inventory acceptance are server-controlled.

## Inventory invariants

1. Every accepted movement inserts an immutable ledger record and updates only authoritative server balances atomically.
2. A stable `client_tx_id` ensures retries are idempotent.
3. Payload hashes reject ID reuse with different content.
4. Transfers debit and credit through guarded statements in the same D1 batch.
5. Balances must not be negative for an outbound movement.
6. Server sequence numbers, not client timestamps, define sync order.

## D1 transaction strategy

D1 does not expose interactive `BEGIN`/`COMMIT`. The API therefore uses `env.DB.batch(...)` for atomic statement sequencing and preflight/guarded SQL. Before mutation, it validates the same server state and uses `UPDATE ... WHERE balance >= quantity` with a zero-row/`meta.changes` check. A ledger insert and balance mutations form one batch; no direct balance API is exposed.

## Initial layering

- `routes`: HTTP parsing and middleware
- `domain`: inventory validation and reconciliation rules
- `repositories`: D1 statements and result mapping
- `contracts`: OpenAPI schemas and shared types

## Assumptions to confirm

- Final cylinder states and exact category nomenclature.
- Distributor-specific truck exchange equations.
- Whether R2 or an external document repository is available.
- Approval and reversal workflows.
