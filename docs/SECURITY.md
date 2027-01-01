# Security

## Threat model

Principal threats include lost or reused devices, unauthorized inventory dispatch, offline replay, ledger tampering, accidental negative stock, account compromise, attachment misuse, and conflicting client submissions.

## Authentication

Protected API routes require a short-lived bearer session created only after a P-256 challenge-response proof. Session resolution verifies that the session, device, and user are active and that the session user is the device owner. Device IDs are identifiers only; an `X-Device-Id` header is never accepted as authentication.

Enrollment codes and authentication challenges are single-use and have short expirations. The Android private key remains in Android Keystore. Bearer tokens are stored in Android secure preferences and held only in memory by the web client. Tokens are revocable and expire after 30 minutes.

## Device enrollment

1. An authenticated administrator creates a short-lived, single-use enrollment code.
2. The Android app generates an asymmetric keypair with the private key in Android Keystore.
3. The app submits the public key with the one-time enrollment code.
4. The backend binds the public key to the server-authorized user and a pending device record.
5. An administrator approves the device before it can authenticate. Only a pending device can be approved, so a revoked or lost device stays blocked. Only a master admin can enroll, approve or revoke a master admin's device.
6. Later calls prove key possession to obtain a short-lived bearer session.

Enrollment completion and challenge consumption are guarded against concurrent replay. QR codes never contain permanent AES secrets or reusable credentials.

## RBAC

Suggested roles: `MASTER_ADMIN`, `ADMIN`, `STAFF`, `DRIVER`. Permission checks occur in API handlers. UI visibility is never authorization.

Current implementation uses a code-defined role permission matrix in `services/api/src/auth.ts`; the `role_permissions` database tables are not yet the runtime source of permissions. Do not describe permissions as administrator-configurable until database-backed permission resolution and migration/seed coverage are implemented.

Current fail-closed boundaries:
- Admin: broad inventory and reporting access, subject to bearer authentication.
- Staff: can read active outer-godown balances and only their assigned truck trips. Staff cannot submit generic inventory transactions, transfer stock, adjust stock, access inner-godown records, create dispatches, or manage users/devices.
- Staff return reports are accepted only for trips assigned to the authenticated user; the API derives the actor from the authenticated device session.
- Driver: same field boundary as Staff; only assigned trips and own activity are visible, and only the dedicated return-report endpoint can post field returns.

## Inventory workflow safety

Generic synchronization rejects adjustments, reversals, and sales; those require dedicated approval/business workflows. Transfers, dispatches, and returns require both source and destination locations. Receipts cannot debit a source location, and only roles with `inventory:approve` can record them. A ledger entry can be reversed once; reversals cannot be reversed.

Plant receipt, truck dispatch, and truck reconciliation endpoints currently return `501 LEDGER_POSTING_NOT_IMPLEMENTED`. This is intentional fail-closed behavior: these operations must not update workflow metadata without atomically posting the corresponding inventory ledger movements. Do not enable these endpoints for live operations until their ledger postings, assignment checks, and distributor-confirmed reconciliation rules are implemented and tested.

## Storage and audit

Do not log secrets or private keys. Attachment upload size is limited, but production MIME validation, orphan cleanup, authorized download, retention policy, and restore testing must be verified before production use. Store attachment metadata server-side and use time-limited access for R2 objects. Audit authentication, enrollment, authorization failures, inventory acceptance/rejection, adjustments, reversals, and administrative changes.

## Production gate

The repository is not production-ready while Cloudflare production bindings, independent D1/R2 backups, restore tests, real D1 concurrency tests, role/location/trip integration tests, and operational workflow postings remain incomplete. Never deploy live stock operations based solely on a successful client build or unit-test suite.
