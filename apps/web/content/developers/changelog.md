---
title: API changelog
group: Changelog
order: 90
summary: Changes to the HTTP API, SDK, CLI and contract.
---
## v1 (current)
- 46 documented endpoints; 3 deliberately `NOT_IMPLEMENTED` (wallet prepare stubs).
- Request schemas shared between validation and documentation (`apps/api/src/schemas.ts`).
- OpenAPI 3.1 generated at `/spec/openapi.json`.

## Contract v2
- Scoped delegation, cumulative budgets, `*_as` entry points, 36 errors, 11 events.
