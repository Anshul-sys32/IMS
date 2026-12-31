# Contributing

## Principles

- Inventory correctness and auditability take priority over convenience.
- The central API is the source of truth.
- Never edit or delete committed inventory ledger rows; implement reversals/corrections.
- Keep migrations forward-only.
- Do not commit secrets or real employee/distributor data.

## Development workflow

1. Create a focused branch.
2. Add or update tests for domain behavior before implementation.
3. Run formatting, lint, type-check, tests, and migration validation.
4. Keep UI work secondary until the API and domain foundations are reviewed.

## Commit expectations

Use small commits with imperative summaries, for example `Add guarded stock transfer SQL`.

## Documentation

Update architecture or protocol documents when an operational assumption or API contract changes. Clearly label distributor-confirmation assumptions.
