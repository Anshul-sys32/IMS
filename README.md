# IMS

IMS (Inventory Management System) is a production-minded inventory platform for an Indane LPG distributor operating under Indian Oil Corporation Limited (IOCL). Its primary goal is accurate, auditable stock accounting across warehouse locations and trucks.

This repository is an implementation in progress. It is not a claim of regulatory compliance or a replacement for official IOCL records, portals, dispatch documents, or mandated procedures.

## Architecture

- `apps/windows-admin`: C# / .NET 10 WPF desktop administration client (scaffold pending)
- `apps/android`: Kotlin / Jetpack Compose Android client (scaffold pending)
- `apps/web`: React / TypeScript / Vite web client (scaffold pending)
- `services/api`: TypeScript Hono API on Cloudflare Workers
- `packages/api-contracts`: shared OpenAPI / contract definitions
- `database/migrations`: authoritative D1/SQLite migration scripts
- `database/seeds`: development fixtures only
- `docs`: architecture, security, synchronization, workflow, and operational documentation

Cloudflare D1 is the authoritative backend inventory store. Clients may queue transactions offline, but pending client entries are never committed inventory until the API validates and atomically acknowledges them.

## License

IMS is proprietary software. All rights are reserved; no public license to use, copy, modify, or redistribute the project is granted. See [LICENSE](LICENSE). Third-party components remain subject to their respective licenses; see [Third-Party Notices](docs/THIRD-PARTY-NOTICES.md).

**Copyright:** Copyright (c) 2026 [Copyright Holder]. All Rights Reserved. Replace this placeholder with the verified legal copyright holder before relying on the notice.

## Status

Stage A repository and documentation foundation is in progress. The D1 schema, Hono API foundation, and domain invariant implementation are being established next. No UI application is considered implemented at this stage.

## Local prerequisites

- Node.js 22+
- npm 12+
- Cloudflare Wrangler (installed from the API workspace)
- A compatible Cloudflare account only for remote deployments; local development does not require production resources
- .NET 10 and Android tooling are not needed to run the API foundation

## Setup

```sh
npm install
npm run validate:migrations
npm run typecheck
npm run test
npm run lint
```

## API development

```sh
cd services/api
npx wrangler dev
```

The local health endpoint is `GET /health` and versioned APIs will use `/api/v1`.

## Environment

Copy `.env.example` files to local environment files only as needed. Never commit credentials, private keys, or real employee/distributor data.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database](docs/DATABASE.md)
- [Security](docs/SECURITY.md)
- [Synchronization protocol](docs/SYNC-PROTOCOL.md)
- [Inventory workflows](docs/INVENTORY-WORKFLOWS.md)
- [API conventions](docs/API.md)
- [Implementation progress](docs/PROGRESS.md)
- [Roadmap](docs/ROADMAP.md)

## CI and platform builds

GitHub Actions runs backend checks on Ubuntu, the React build on Ubuntu, Android on Ubuntu with Java 21 and Android 36, and WPF on `windows-latest` with .NET 10.0.x. The WPF job uploads the Release build as an artifact. Windows WPF is therefore built in CI without requiring a Windows SDK on the local Linux development machine.
