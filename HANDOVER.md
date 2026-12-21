# Handover

## Current checkpoint

The project continues from the independent `work` branch in `ometere123/clearing-confidential`. Latest pushed commit is `a807181`; hosted run `50901099989` passed all eight CI jobs, including UltraHonk, Rust/contracts, TypeScript/docs, browser/accessibility and localnet. This commit corrects an ID-to-opening linkage gap in the bounded tie relation, archives the failed predecessor, updates source/VK/proof pins and CI, adds a canonical tie regression, and refreshes the generated SDK index. The later four-record MPC and primal/dual experiments below remain local and unpushed.

The working application still inherits Clearing's architecture and visual identity while keeping wallets, contracts, Workers, databases, deployment keys and Vercel project separate. Original Clearing remains read-only. Existing Testnet inventory, V3 creditor assertion and V2 gate deployments are recorded in `DEPLOYMENT_MANIFEST.md` and deployment JSON. This work made no Testnet state changes and settlement remains disabled.

## Technical state

- The bounded dynamic accepted-inventory UltraHonk relation has mask-3 and all-accepted mask-15 full-ZK public fixtures. Both verify without witnesses and reject changed public inputs. Hosted CI passed for the all-accepted fixture. The relation remains fixed to three participants/four cycle records, restricted payer topology, narrow integer/policy bounds and unique optima; roots/context are synthetic, and the local prover sees all private openings/policies.
- The relation does not prove participant signatures, ciphertext/opening equality, authenticated live state, operator-private computation, or settlement outputs safe for on-chain authorization. Public net transfers can reveal invoice information.
- Generic Groth16 verifiers now use native G1 MSM at five or more public inputs; the two-input path stays unchanged. On native Soroban host 30.0.1, 130 public fields measured 69.255M CPU cost for BN254 (fits its local 100M default budget) and 234.835M for BLS12-381 (does not). One-field packing of the same 130 public bits measured 25.951M and 44.153M, but reveals all bits. These are verifier microbenchmarks, not clearing proofs or live Testnet results. See `experiments/groth16/verifier-scale-bench/README.md` and `host-cost-results.json`.
- The BLS and BN setup material is disposable and single-contributor; it is not security-qualified. Only public proof artifacts are in the repository. Do not deploy those synthetic keys.
- The current workflow compiles optimized WASM for the 130-input and packed variants and reruns proof/default-budget tests without deploying. Local Stellar CLI 30.0.1 plus DBus/udev development headers are unavailable, so official optimized WASM size evidence awaits hosted CI.
- `packages/privacy-core/src/proof-field-encoding.mjs` maps SHA-256 root bytes injectively to two zero-extended 128-bit big-endian field scalars and rejects over-width decoding. The SDK export typechecks and privacy-core/SDK tests pass. A separate root-packed Noir relation binds all four 32-byte roots to eight `u128` limbs and two `u16` outputs, reducing its UltraHonk public statement 130→10. The proof/VK/source pins and fixture are in `experiments/ultrahonk/inventory-link/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-v1/` and `inventory-verifier-policy.mts`. It has not been verified by Soroban; it still has synthetic context and the local prover sees the complete witness.
- The first root-packed tie source/proof is preserved as `*-pre-id-binding`; varied-ID review showed that the ID was not patched into the accepted obligation commitment preimage. Do not use it as exact record-ID-to-opening linkage evidence.
- Corrected `partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1` patches each private record ID into its commitment preimage. Its deterministic source hash is `480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158`; VK hash is `2ddc2a182686cecfa2c51f878939a04478896aed6b77f9ad13df42c3a8f72d23`; proof hash is `30b2f32c29a40a497414429ad955e0fe1bb586977421dc42376821c98c15091b`. The 10,304-byte UltraHonk/EVM proof has 10 public inputs and 971,991 gates (1,048,576 dyadic). One run took 107.840 s to prove, 25.630 s to verify, 31.315 s to derive the VK and sampled 2,520,596,480 B peak RSS. Fresh public-only verification passed and rejected altered input. Source/witness/canonical checks passed for varied ID seeds 1, 2, 7 and 15 with identical source hash.
- This corrected fixture covers only a synthetic three-party/four-record mask-9 parallel-edge tie, bounded amounts/policies and one payer. It has no authenticated live state, participant signature proof, ciphertext/plaintext relation, Soroban verification, operator-private prover, or settlement. The local prover sees the full witness; public transfers can leak invoice facts. Do not extend this fixture's claim beyond its fixed case.
- The current uncommitted follow-up adds `experiments/mp-spdz/cc_four_record_cycle.mpc`, a 625-candidate 4-record/3-participant Rep3 search. Seven full/tie/empty/malformed/infeasible scenarios matched an independent exact Python oracle. Rep3 samples were 7.113–8.486 s, 469.13 MB traffic, about 14,263 rounds and 563.44–563.62 MB sampled process-group RSS. The full-inventory case also matches Clearing's inherited optimizer and independent certificate verifier. Parties were local processes under one administrator; this is not operator-private deployment evidence.
- A local restricted min-cost circulation experiment now provides exact BigInt primal flow and residual dual potentials for divisible obligations, debit caps/reserves, receipt floors and optional aggregate cash budget. The verifier checks conservation, capacities and all residual reduced costs. Seed `0x5c1ea2` yielded 65 feasible and 17 infeasible cases matching direct exhaustive search, with malformed primal and dual witnesses rejected; a separate divisible three-party cycle matches the inherited Clearing optimizer/verifier. A 100-participant/200-obligation sparse sample produced 501 flow-plus-potential entries and 44.377 ms median host solve-plus-verify over three runs. This is host-side research only and does not cover indivisible obligations, all canonical policy/tie semantics, ZK/MPC, Soroban or settlement.

## Next executable work

1. Finalize local checks for the four-record MPC and restricted primal/dual additions, refresh evidence manifests, then commit/push and resolve successor CI.
2. Build a matching clearing-specific Groth16/Soroban circuit for the root-packed statement or establish a measured incompatibility; do not extrapolate from Boolean public-input arity tests. Keep UltraHonk as a separate candidate.
3. Generalize accepted inventory shapes and payer branches while preserving weighted/total/cash objectives. Bind participant-origin acceptance, ciphertext/opening equality and authenticated fresh state.
4. Continue collaborative MPC/ZK composition and independent administration work; same-host protocol tests are not independent trust-domain evidence.
5. Only after sound proof/inventory/output/authorization/freshness linkage, implement proof-bound atomic Testnet settlement, receipts, recovery and participant workflows. Do not enable settlement sooner.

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
