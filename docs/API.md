# API Conventions

## Versioning

APIs are served under `/api/v1`. Breaking changes require a new major version.

## Authentication

Authentication is handled in middleware. RBAC permissions are resolved from trusted server records. Request paths are not authorization.

## Request validation

Request bodies and query parameters use runtime schemas. Validation failures return `400` with a stable error code and request ID.

## Response envelope

Success responses use HTTP status plus a JSON body. Errors use:

```json
{
  "error": {
    "code": "STABLE_ERROR_CODE",
    "message": "Safe human-readable message",
    "details": {},
    "request_id": "generated-or-provided-id"
  }
}
```

## Pagination

Collection endpoints use cursor pagination with explicit `next_cursor`. Sync endpoints use sequence cursors rather than timestamps alone.

## Initial endpoints

- `GET /health`
- `GET /api/v1/health`
- Authentication and enrollment
- Users/devices
- Products/cylinder types
- Locations
- Balances
- Inventory transactions
- Plant consignments
- Truck trips (`POST /api/v1/truck-trips`, `GET /api/v1/truck-trips`, `POST /api/v1/truck-trips/:id/reconcile`)
- Administrator godown transfers (`POST /api/v1/inventory/transfers`)
- Authenticated profile and named activity feed (`GET /api/v1/me`, `GET /api/v1/activity`)
- Reconciliation/count adjustments
- Audit history
- Attachments
- Synchronization

## Idempotency

Mutating sync submissions require `client_tx_id` and `payload_hash`. Duplicate and conflicting payload behavior follows `SYNC-PROTOCOL.md`.
