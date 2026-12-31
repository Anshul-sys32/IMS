# Deployment and External Setup

No production resources are created or deployed by this repository foundation.

## Required Cloudflare setup

1. Create a Cloudflare account and project owner-controlled API token.
2. Create a D1 database and replace the placeholder binding ID in `services/api/wrangler.toml`.
3. Create an R2 bucket and replace the local placeholder binding name if needed.
4. Set `ENVIRONMENT=production` and exact web CORS origins as deployment variables.
5. Run migrations only against the intended database after backup verification.

## Client build configuration

- Windows Admin: set `IMS_API_BASE_URL` to the HTTPS Worker URL in the Windows process environment.
- Web: set `VITE_API_BASE_URL` at build time.
- Android debug: uses `http://10.0.2.2:8787` for the local Android emulator.
- Android release: requires `IMS_API_BASE_URL` to be a production HTTPS Worker URL. A release build fails closed if it is missing or not HTTPS; it must never ship with the emulator URL.

For a signed Android release, configure these repository Actions secrets:
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `IMS_API_BASE_URL` (production HTTPS Worker URL)

The workflow verifies the APK signature and compares its signer certificate SHA-256 fingerprint with the certificate exported from the configured keystore before uploading the signed artifact.

## GitHub Actions

The CI workflow runs:

- Backend migration, type-check, lint, and tests on Ubuntu.
- React production build on Ubuntu.
- Android debug APK build with Android SDK 36.
- Signed Android release build only when the signing secrets and production HTTPS API URL are configured.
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
