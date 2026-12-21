# Handover

## Current checkpoint

The project continues from the independent `work` branch in `ometere123/clearing-confidential`. Latest pushed commit is `3d1b73e`. Hosted run `50889995603` completed with localnet, contract WASM/resource checks, TypeScript, UltraHonk, guards and actionlint passed; the Rust job failed only the explicit contract-workspace formatting check. The two formatting differences are fixed locally. The local tree contains a tested SHA-256-root-to-two-u128 codec and a generated root-packed dynamic-subset circuit. The latter's 10-field proof was verified in a fresh witness-free process, changed input rejected, and deterministic source regeneration reproduced the source hash. It is not a Soroban verification path and it exposes the public transfers `[1,3]`, which reveal the two discharges in this restricted topology.

The working application still inherits Clearing's architecture and visual identity while keeping wallets, contracts, Workers, databases, deployment keys and Vercel project separate. Original Clearing remains read-only. Existing Testnet inventory, V3 creditor assertion and V2 gate deployments are recorded in `DEPLOYMENT_MANIFEST.md` and deployment JSON. This work made no Testnet state changes and settlement remains disabled.

## Technical state

- The bounded dynamic accepted-inventory UltraHonk relation has mask-3 and all-accepted mask-15 full-ZK public fixtures. Both verify without witnesses and reject changed public inputs. Hosted CI passed for the all-accepted fixture. The relation remains fixed to three participants/four cycle records, restricted payer topology, narrow integer/policy bounds and unique optima; roots/context are synthetic, and the local prover sees all private openings/policies.
- The relation does not prove participant signatures, ciphertext/opening equality, authenticated live state, operator-private computation, or settlement outputs safe for on-chain authorization. Public net transfers can reveal invoice information.
- Generic Groth16 verifiers now use native G1 MSM at five or more public inputs; the two-input path stays unchanged. On native Soroban host 30.0.1, 130 public fields measured 69.255M CPU cost for BN254 (fits its local 100M default budget) and 234.835M for BLS12-381 (does not). One-field packing of the same 130 public bits measured 25.951M and 44.153M, but reveals all bits. These are verifier microbenchmarks, not clearing proofs or live Testnet results. See `experiments/groth16/verifier-scale-bench/README.md` and `host-cost-results.json`.
- The BLS and BN setup material is disposable and single-contributor; it is not security-qualified. Only public proof artifacts are in the repository. Do not deploy those synthetic keys.
- The current workflow compiles optimized WASM for the 130-input and packed variants and reruns proof/default-budget tests without deploying. Local Stellar CLI 30.0.1 plus DBus/udev development headers are unavailable, so official optimized WASM size evidence awaits hosted CI.
- `packages/privacy-core/src/proof-field-encoding.mjs` maps SHA-256 root bytes injectively to two zero-extended 128-bit big-endian field scalars and rejects over-width decoding. The SDK export typechecks and privacy-core/SDK tests pass. A separate root-packed Noir relation binds all four 32-byte roots to eight `u128` limbs and two `u16` outputs, reducing its UltraHonk public statement 130→10. The proof/VK/source pins and fixture are in `experiments/ultrahonk/inventory-link/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-v1/` and `inventory-verifier-policy.mts`. It has not been verified by Soroban; it still has synthetic context and the local prover sees the complete witness.

## Next executable work

1. Finish the hosted run and record optimized WASM sizes/hashes and verifier results. The local Rust formatting failure is corrected and hosted `actionlint` passed.
2. Commit/push the format fix and root codec after the current run completes; rerun hosted CI to validate both.
3. Add a separate packed-root circuit variant: recompute every full SHA-256 root, constrain its high/low limbs, preserve the 130-field circuit as a baseline, and run mutation and Soroban host resource tests.
4. Continue the accepted-inventory-to-canonical-output relation: broaden topology and payer branches, prove participant-origin acceptance/policy binding and ciphertext/opening equality, and preserve canonical optimizer/verifier semantics.
5. Continue collaborative MPC/ZK composition and independent-administration deployment procedures. Same-host results remain same-host evidence.
6. Add authenticated current-state proof binding. Only after sound proof-to-inventory/output/authorization/freshness linkage, implement atomic Testnet settlement, receipts, recovery and participant workflows.

## Reproduction commands

From the repository root, use pinned dependencies and no live secrets:

```sh
pnpm -r --if-present test
pnpm -r --if-present typecheck
pnpm docs:check
node scripts/check-infrastructure-isolation.mjs
cargo fmt --manifest-path contracts/Cargo.toml --all -- --check
cargo fmt --manifest-path contracts/groth16-verifier/Cargo.toml -- --check
cargo fmt --manifest-path contracts/groth16-bls381-verifier/Cargo.toml -- --check
```

The 130-field and packed Groth16 host tests use the commands in `experiments/groth16/verifier-scale-bench/README.md`. The packed fixtures can be regenerated with Circom 2.2.3 and snarkjs 0.8.1 via `scripts/generate-packed-fixtures.mjs`; it writes only public artifacts and uses temporary setup/witness material outside Git.

Start future work with `EXECUTION_BACKLOG.json`, then check `STATUS.md`, `ACCEPTANCE_MATRIX.md`, `EXECUTION_LOG.md`, `EVIDENCE_INDEX.md`, `KNOWN_LIMITATIONS.md` and `DEPLOYMENT_MANIFEST.md`. Do not claim completion from hosted CI, an isolated proof or a benchmark. Do not modify or deploy into original Clearing.
