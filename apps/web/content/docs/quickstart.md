---
title: Quickstart
group: Getting started
order: 2
summary: Run the synthetic optimizer sample and check its certificate locally.
---
## 1. Solve and verify the synthetic sample locally

The reference snapshot is synthetic and contains no deployed CCC contract or token. Build the workspace, then use the CLI to solve it with the Rust WASM optimizer and the independent TypeScript verifier:

```bash
pnpm install --frozen-lockfile
pnpm exec tsx packages/cli/src/main.ts solve examples/flagship-snapshot.json
```

The checked-in sample result can be inspected in [Downloads](/developers/downloads). It is a mathematical example only and contains no Testnet execution evidence.

Expected values: **210** discharged, **20** cash moved, **30** outstanding, verification `true`.

## 2. Explore the cash/discharge trade-off

```bash
node examples/frontier.mjs
```

The [Clearing Frontier](/docs/frontier) sweeps a cash cap and reports the best achievable discharge at each point. These are local optimizer calculations, not Testnet settlement results.

## 3. Verify a proof bundle offline

```bash
pnpm exec tsx packages/cli/src/main.ts verify-bundle path/to/your-proof-bundle.json
```

Exit code `0` means `EXECUTION_VERIFIED`, `3` means `MATHEMATICALLY_VERIFIED` only, and `1` means an invalid or unavailable bundle. No CCC execution bundle is currently published. See [Independent proof verification](/docs/proof-verification).

## 4. Try the web app

The [Lab](/lab) includes the inherited public Standard-mode Testnet demonstration. It is not private. For that, open a [private round](/private). The organization app (`/app`) requires a Stellar wallet and a configured CCC API/contract deployment; those hosted settlement resources are not currently available.
