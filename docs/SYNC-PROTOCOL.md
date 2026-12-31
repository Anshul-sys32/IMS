# Offline Synchronization Protocol

## Client queue

Each client stores local transactions with:

- stable `client_tx_id` (UUID)
- canonical payload JSON
- payload SHA-256 hash
- pending/accepted/rejected state
- client timestamp
- server acknowledgement, sequence number, timestamp, or rejection reason

## Submission

1. Client POSTs `/api/v1/sync/transactions` with a batch.
2. Server canonicalizes or securely hashes the relevant payload fields.
3. Server resolves `client_tx_id`:
   - same hash: existing acknowledgement or in-progress result
   - different hash: conflict/rejected result
   - unknown: validate, execute atomically, and acknowledge
4. Each result is explicit and independent.

## Ordering

The server assigns a monotonically increasing `server_sequence` to accepted committed transactions. Clients maintain a device-specific cursor. Pagination uses the cursor and sequence, never timestamps alone. Multiple transactions may share a server timestamp.

## Conflict handling

The server rejects negative-stock operations and payload-ID conflicts. The client retains rejected records separately and never silently retries a payload whose hash changed.

## Negative stock while offline

Offline outbound stock is not committed. Implement an explicit strategy before production use:
- device-specific allocated stock quotas, or
- online confirmation for high-risk operations.

This repository does not assume pending transactions reserve stock.

## Retry semantics

Accepted transactions are acknowledged by stable ID and survive retries. Rejected transactions are retried only after a payload correction and a new client transaction ID unless a business correction explicitly creates a reversal.
