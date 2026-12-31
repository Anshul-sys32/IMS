# IMS Implementation Progress

Last updated: 2026-12-31

## Completed

- Created monorepo directory structure.
- Added repository README, coding conventions, ignore/editor configuration, environment placeholders, and progress tracking.
- Documented architecture, database, security, synchronization, inventory workflows, API conventions, and roadmap.
- Added initial GitHub Actions CI foundation.
- Added normalized initial D1/SQLite migration with inventory states, immutable ledger triggers, indexes, and system roles.
- Initialized Hono/Wrangler API foundation with health endpoints, versioned routing, Zod contracts, request IDs, and JSON errors.
- Added inventory domain rules and an in-memory invariant test repository.
- Added nine domain/migration tests covering the primary requested invariants.
- Installed workspace dependencies and generated `package-lock.json`.
- Added D1 guarded inventory repository and device-bound synchronization route foundation.
- Added server canonical payload hash validation.
- Expanded domain/migration tests covering the primary requested invariants.
- Added consignment, truck trip/reconciliation, attachment, sync cursor, and device enrollment routes.
- Added dedicated atomic server sequence migration and trusted identity resolution.
- Concurrent D1 duplicate submissions: passed; one ledger and one sync record remained.
- Bearer session revocation: passed; synchronization returned 401 after revocation.
- Device key rotation and revoke routes: implemented with audit records.
- Stock counts, adjustments, approvals, and reversals: implemented with server-side RBAC.
- API integration tests: health, 404, bearer absence, P-256, and concurrent retry coverage added.

## In progress / remaining

### Stage A — Repository foundation

- [x] Repository structure and documentation.
- [x] Coding conventions and environment templates.
- [x] API CI and migration validation foundations.
- [x] Platform-specific Android, WPF, and web build setups.
- [x] GitHub Actions jobs for web, Android, and Windows WPF builds.

### Stage B — Database foundation

- [x] Initial normalized D1 migration.
- [x] Apply migration to a local D1 database.
- [x] Add synthetic seed fixtures.
- [x] Add migration regression test beyond static SQL checks.

### Stage C — Backend foundation

- [x] Hono and Wrangler package setup.
- [x] Health and versioned API routing.
- [x] Zod request validation and consistent error middleware foundations.
- [x] D1 repository foundation and active-device check.
- [x] Full authentication middleware and role authorization.
- [x] P-256 challenge, signature verification, and short-lived bearer session foundation.
- [x] Production key lifecycle and bearer revocation workflow.
- [x] Remaining inventory sync race/concurrency validation.
- [x] Attachments/R2 implementation.
- [x] Trusted device-to-user-role lookup and inventory submit permission check.
- [x] Active-device and trusted role lookup.
- [x] Local D1 migration and synthetic seed execution.
- [x] Full proof-of-possession authentication middleware.

### Stage D — Domain foundation

- [x] Idempotency and payload conflict domain logic.
- [x] Negative-stock preflight and truck reconciliation domain rules.
- [x] RBAC permission helper.
- [x] D1 guarded `batch` repository foundation.
- [x] D1 race/concurrency validation with an actual local database.
- [x] Remaining inventory workflow endpoints and approval rules.

### Not started

- UI implementation for Android, WPF, and web.
- Production asymmetric device authentication protocol integration.
- Real operational workflow confirmation with distributor.

## Verification record

- Migration validator: passed; 1 migration validated.
- Migration application: passed in in-memory SQLite; 21 tables created.
- API and contract type-check: passed.
- API lint/type-check: passed (the lint script currently runs `tsc --noEmit`).
- Vitest: passed; 1 test file and 10 invariant tests passed.
- Wrangler: passed dry-run build; no configuration warnings after D1 migration configuration correction.
- npm install: passed. npm reported 10 dependency audit findings, including 2 critical, requiring follow-up dependency review rather than force-upgrade.
- .NET: SDK 8.0.133 is installed, not the requested .NET 10 SDK; WPF is scaffolded but cannot build here and requires a Windows-targeting .NET 10 SDK/workload.
- Android: Gradle 8.14.3 and Android SDK 36 build the debug APK successfully in this environment.
- Local Wrangler D1 migration: passed; 36 migration statements executed.
- Synthetic seed loading: passed; 6 statements executed.
- Device-to-user-role join: passed for `synthetic-device` as `STAFF`.
- Local sync smoke test: passed; one transfer debited 3 cylinders and credited 3 cylinders.
- Duplicate retry smoke test: passed; ledger count remained 1 and sync count remained 1.
- Local sequence migration: passed; 4 migration statements executed.
- Negative-stock sync: passed; quantity remained unchanged and no ledger entry was created.
- Reused ID with changed canonical payload: passed; `ID_PAYLOAD_CONFLICT` returned.
- Consignment create/receipt: passed locally with synthetic fixtures.
- Truck trip/reconciliation: passed locally with a balanced reconciliation.
- R2 attachment upload: passed locally with D1 metadata persisted.
- Enrollment create/complete/approve: passed locally with synthetic P-256 public-key fixture.
- P-256 challenge proof: passed locally; Android-compatible P1363 signature issued a bearer session.
- Bearer-authenticated sync: passed locally; one synthetic transfer accepted with server sequence 2.
- React web production build: passed.
- Android Gradle configuration and debug APK build: passed locally with the provisioned Android SDK.
- WPF scaffold: created; build blocked on Linux and the uninstalled .NET 10 SDK/WPF workload.
- Final Vitest suite: passed; 16 tests across 2 test files.
- Responsive web MVP: passed production build.
- Android final debug APK build: passed with SDK 36.

## Blockers / verification needed

- Supply or confirm a compatible .NET 10 SDK and Android SDK for platform builds.
- Create a local/preview D1 database and binding ID for actual Wrangler local migration execution.
- Confirm distributor operational rules before enabling production reconciliation workflows.
- Review npm vulnerabilities and pin/upgrade dependencies with a compatible release plan.

## GitHub Actions

- CI includes backend, web, Android, migration, and Windows-hosted WPF jobs.
- WPF: GitHub Actions uses `windows-latest` with .NET 10.0.x so the local Linux machine no longer needs the Windows SDK or WPF workload.

## External confirmation required

- Distributor confirmation of truck reconciliation equations and missing/damaged handling.
- Distributor confirmation of approval boundaries and official document usage.
- Production Cloudflare account, D1 database, R2 bucket, and CORS origin values.
- Production deployment approval and backup/monitoring configuration.

## Notable changes

- [x] Android generic cylinder/location transfer fields and Room rejected-entry controls.
- [x] Android bearer/device metadata uses Android Keystore-backed AES-GCM storage.
- [x] Web consignment/trip creation controls.
- [x] WPF consignment/trip loading and creation controls.
- [x] Deployment and external setup documentation.
