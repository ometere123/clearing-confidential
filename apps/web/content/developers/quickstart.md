---
title: Quickstart
group: Introduction
order: 2
summary: Build, solve and verify locally with the Clearing Confidential workspace.
---
## Install from this repository

```bash
git clone https://github.com/ometere123/clearing-confidential.git
cd clearing-confidential
pnpm install
pnpm --filter @clearing-confidential/web dev
```

The SDK and CLI packages use the independent `@clearing-confidential/*` workspace namespace. They have not been published to a package registry.

## Start the local API

In a second terminal, apply local D1 migrations and start Wrangler:

```bash
pnpm --filter @clearing-confidential/api db:migrate:local
pnpm --filter @clearing-confidential/api dev
```

The local API uses local D1 and Durable Objects. It connects to Stellar Testnet only when an operation needs chain access. No hosted API or original Clearing service is used.

## Solve and verify a synthetic snapshot

```bash
node examples/solve-and-verify.mjs
node examples/frontier.mjs
python3 examples/verify_certificate.py examples/flagship-result.json
```

The solver and independent certificate verifier use synthetic reference data. Feasibility and certificate verification do not establish confidential computation or optimality for unsupported discrete cases.

## API and CLI

The API origin is `http://localhost:8787`. The web app uses a same-origin rewrite only when `CLEARING_CONFIDENTIAL_API_ORIGIN` is configured; production has no default target.

Run the source CLI without publishing it:

```bash
pnpm --filter @clearing-confidential/cli exec tsx src/main.ts demo
```

The `demo` command uses local reference fixtures and does not settle Testnet assets.
