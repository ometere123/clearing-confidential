# Contributing

Stellar Testnet only. Never commit secrets, seeds or Mainnet material.

- Money moves only with a valid proof and every signature, exactly as proven, once. A change that weakens this will not be accepted.
- `spec/INTERFACE.md` is the source of truth, and only the project lead changes it.
- Every feature change comes with tests. The 240 example in `circuits/fixtures/rounds.json` drives the optimizer, circuit, contract and page tests. Never use its salts in a live round.
- If the circuit changes, the keys, `manifest.json`, the verifier and the deployed contracts change with it. `pnpm circuit:check` fails when they disagree.
- Nothing may import from `archive/`.
- Money is always a `bigint` or a whole-number string, never a floating-point number.

Before opening a change:

```bash
pnpm typecheck && pnpm test && pnpm docs:check
cargo test --workspace --locked && cargo test --manifest-path contracts/Cargo.toml --workspace --locked
pnpm --filter @clearing-confidential/web build && scripts/test-private-page.sh   # settles on Testnet
```
