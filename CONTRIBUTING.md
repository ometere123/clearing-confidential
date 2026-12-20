# Contributing

Clearing Confidential is a Stellar **Testnet-only** project. Never commit secrets, seeds or mainnet material.

- Toolchain: versions pinned in `rust-toolchain.toml`, `package.json` and `pnpm-lock.yaml`. The CCC verifier and any future independent settlement deployment belong in `deployments/`.
- Before opening a change: `cargo fmt --all --check`, `cargo clippy --workspace -- -D warnings`, `cargo test --workspace --profile ci --locked`, `pnpm typecheck`, `pnpm test`, and `node scripts/check-infrastructure-isolation.mjs`.
- Money is always `bigint`/decimal strings. No floating point in any financial path.
- Local D1 is the only configured application database and is never authoritative for settlement state; only the reconciler, reading chain evidence, may write `CONFIRMED`. No remote CCC database is currently configured.
- Report security issues privately; see `SECURITY.md`.
