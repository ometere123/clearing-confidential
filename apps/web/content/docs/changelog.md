---
title: Changelog
group: Help
order: 74
summary: Release notes.
---
## Documentation portals
- Replaced `/docs` and `/developers` with generated, source-linked portals. OpenAPI 3.1 is generated from the Worker's route registry and zod schemas; contract, SDK and CLI references are generated from the Soroban spec, TypeScript exports and CLI usage.

## Contract v2
- Scoped delegation (`grant_delegate`, `*_as`), cumulative budgets (`set_policy_v2`, `get_budget`), 36 documented errors, 11 events.

## Private rounds
- Three parties can settle a circle of debts on Stellar Testnet without publishing the amounts, from one guided [page](/private).
- The earlier confidential research clients and pages are archived.
