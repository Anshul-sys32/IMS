# Security

## Threat model

Principal threats include lost or reused devices, unauthorized inventory dispatch, offline replay, ledger tampering, accidental negative stock, account compromise, attachment misuse, and conflicting client submissions.

## Authentication

The initial API will use established short-lived API authentication. Detailed cryptographic protocol is not invented here. Device possession should use asymmetric challenge-response through Android Keystore or protected Windows key storage. User role and permissions remain server-owned and are never accepted from enrollment or transaction payloads.

## Device enrollment

1. An administrator creates a short-lived, single-use enrollment code.
2. The Android app generates an asymmetric keypair with the private key in Android Keystore.
3. The app submits the public key and approved user/device identifier.
4. The backend binds the public key to a trusted device record and server-authorized user.
5. Later calls prove key possession.

Enrollment codes and public-key material are not reusable secrets. QR codes never contain permanent AES secrets or reusable credentials.

## RBAC

Suggested roles: `MASTER_ADMIN`, `ADMIN`, `STAFF`, `DRIVER`. Permission checks occur in API middleware and handlers. UI visibility is never authorization.

Initial permission boundaries:
- Admin: complete inventory and reporting access.
- Staff: authorized outer-godown operations.
- Driver: assigned truck-trip and return reconciliation operations.

Permissions are configurable in database records and can be tightened at deployment confirmation.

## Storage and audit

Do not log secrets or private keys. Store attachment metadata server-side and use time-limited access for R2 objects. Audit authentication, enrollment, authorization failures, inventory acceptance/rejection, adjustments, reversals, and administrative changes.
