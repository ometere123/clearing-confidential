---
title: Overview
group: Introduction
order: 1
summary: What the Clearing API, SDK, CLI and contract offer, and what they do not.
---
Clearing exposes four integration surfaces. All run against **Stellar Testnet**.

| Surface | Use it for | Reference |
|---|---|---|
| HTTP API `/v1` (Cloudflare Worker) | Stateless solve/verify/frontier, organizations, snapshots, proposals, approvals, chain reads | [API reference](/developers/api/system) |
| TypeScript SDK (`@clearing-confidential/*` packages) | Typed client, local transaction building, authorization preimages, verification | [SDK](/developers/sdk) |
| CLI | Local solve, certificate/bundle verification, XDR inspection, CSV import | [CLI](/developers/cli) |
| Soroban contract `clearing` v2 | Direct on-chain integration | [Contract](/developers/contract) |

**Base URL:** `http://localhost:3000/v1` (proxied to the Worker) or `http://localhost:8787/v1`.

> **Not implemented:** API keys, webhooks, a hosted Python/other-language SDK, and server-side wallet transaction preparation (those three `prepare` endpoints return `501 NOT_IMPLEMENTED`). Build and sign transactions locally.

> **Note:** Every endpoint page is generated from the Worker's route registry and zod validation schemas, and its examples are captured from the real Worker in tests. A CI check fails if a mounted route is undocumented.
