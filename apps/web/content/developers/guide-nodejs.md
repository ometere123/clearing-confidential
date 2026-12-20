---
title: Node.js integration guide
group: Guides
order: 21
summary: Use the local SDK workspace to solve and verify synthetic snapshots.
---
## Install from the workspace

The package is private to this repository and is not available from npm:

```bash
pnpm install
pnpm --filter @clearing-confidential/sdk build
```

## Solve and verify without an account

```js
import { readFileSync } from "node:fs";
import { ClearingClient, parseSnapshot, verifyResult } from "@clearing-confidential/sdk";

const client = new ClearingClient({ baseUrl: "http://localhost:8787" });
const snapshot = parseSnapshot(JSON.parse(readFileSync("examples/flagship-snapshot.json", "utf8")));
const { result, verdict } = await client.solve(snapshot);
console.log(verdict.verified, result.D, result.W);
console.log(verifyResult(snapshot, result).verified);
```

`verifyResult` is an independent TypeScript verifier. It re-checks the result without sharing the Rust optimizer implementation.

## Verify a proof bundle

```bash
pnpm --filter @clearing-confidential/cli exec tsx src/main.ts verify-bundle bundle.json
```

Offline verification supports mathematical checks only. On-chain execution verification requires an explicitly configured independent trust anchor and public Testnet evidence.

## Authenticated calls from a server

Sign-in examples target the local Worker and a throwaway Stellar Testnet key. The API is not hosted for this product yet. Mutating methods require an idempotency key; reuse a key only for retries of the same logical operation.

## Runtime support

Workspace packages have not been released to a registry. Run typechecks and tests from the pinned Node and pnpm toolchain in the repository. Do not treat upstream Clearing package release records as Clearing Confidential release evidence.
