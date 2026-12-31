# Deployment and External Setup

No production resources are created or deployed by this repository foundation.

## Required Cloudflare setup

1. Create a Cloudflare account and project owner-controlled API token.
2. Create a D1 database and replace the placeholder binding ID in `services/api/wrangler.toml`.
3. Create an R2 bucket and replace the local placeholder binding name if needed.
4. Set `ENVIRONMENT=production` and exact web CORS origins as deployment variables.
5. Run migrations only against the intended database after backup verification.

## GitHub Actions

The CI workflow runs:

- Backend migration, type-check, lint, and tests on Ubuntu.
- React production build on Ubuntu.
- Android debug APK build with Android SDK 36.
- WPF Release build on Windows with .NET 10.

Production deployment is intentionally not enabled. Add deployment credentials only through GitHub Actions secrets after infrastructure and operational approval.

## Required distributor confirmations

- Actual truck reconciliation equations and damaged/missing handling.
- Approval boundaries for adjustments and reversals.
- Authorized official records and documents.
- Attachment retention and recovery requirements.
- Offline outbound movement quota or online confirmation strategy.

## Security checklist

- No private keys or secrets in repository files.
- No reusable enrollment codes in QR codes.
- Device keys remain protected by Android Keystore or Windows protected storage.
- Bearer tokens are short-lived and revocable.
- Production CORS origins are exact, not wildcards.
- D1 and R2 backups and incident response are configured before live use.
