# Handover

## Current checkpoint

Latest pushed checkpoint is `1d5fb47851d333c9174d92644d72022e2310a992` on the independent `work` branch. Run `50917267279` completed all nine jobs successfully on its earlier source. Run `50922713326` is still in progress at the latest check; its Groth16 job failed before the profile guard was added, while its UltraHonk and generated-source jobs passed. The local pending fix scopes the 9,516 boundary test to V2 only. A complete successor run remains necessary.

## Current technical state

- The Groth16 generator is pinned and fails closed on source/R1CS/count drift. It resolves relative fixture paths under the experiment, separates canonical JSON and on-disk VK hashes, and exits cleanly after `snarkjs` worker cleanup. Randomized setup means proof and VK bytes vary; circuit/R1CS/public statement pins are the reproducibility target.
- `three-cycle.circom` remains the 3-edge baseline (3,947 constraints, 3,785 wires, six public inputs). `four-cycle-wide-potential.circom` is the 4-edge baseline (4,227/4,046). `four-cycle.circom` uses a 14-bit normalized dual potential derived from the 4-node residual graph and maximum absolute edge cost 3,172 (4,159/3,978). This is a graph-specific 68-constraint reduction; it does not generalize automatically.
- The optimized four-edge proof is 256 bytes with six public inputs and matches one inherited Clearing fixture objective `(W=19,D=10,cash=3)`. It passed 11/11 local Soroban host tests and Testnet. Testnet contract `CA66PNSY6COI26UQNM4644EBAITV2JBZLTJWFGQSJATFZXOISDZH5ITV` accepted a valid proof and rejected changed statement and proof-point transactions. Verification cost is 27.674M host CPU / 287,827 memory units and 29.388M declared Testnet instructions for the valid call. It is stateless and no assets moved.
- The new `four-cycle-bounded-potential-v2` adds an explicit `potential <= 9516` check: exact-bound witness accepted, 9517 witness rejected. It has 4,235 constraints / 4,046 wires versus 4,159 / 3,978 for V1, and the same six-input host verification cost; no Testnet deployment or cost benefit is claimed. This profile is a comparison, not selected architecture.
- The proof does not authenticate current accepted inventory, IDs, participant policies/signatures, ciphertext/opening equality, ledger freshness or settlement approvals. The local prover sees the entire witness; `(W,D,cash)` is public and may leak. The Groth16 setup is single-contributor and experimental. Do not treat this as operator-private clearing or architecture selection.
- The exact flow certificate test still checks 65 feasible and 17 infeasible tiny generated/fixed cases against direct exhaustive enumeration, and one divisible cycle against inherited Clearing. It now includes a two-vector equal-objective tie and exact `BigInt` arithmetic at `10^15` units. The tied result shows that primal/dual optimality alone does not establish the canonical record-level tie break. The 100-participant/200-edge host samples show substantial short-run variance; no throughput claim is made.
- The MP-SPDZ four-record, 625-candidate Rep3 experiment remains a same-host laboratory protocol. Seven scenarios match its exact Python oracle; it is not independently administered MPC and does not establish operator privacy.
- The previous dynamic accepted-inventory UltraHonk relations and all other research remain preserved. Their local prover visibility, fixed topology/policy bounds, public transfer inference, no matching Soroban verifier/state linkage, and lack of settlement remain outstanding.
- Historical generated-circuit CI failures were traced to deterministic stale checked-in source after generator edits, not random output. A single `regenerate-inventory-sources.mts --write` command now refreshes 18 synthetic sources; default mode checks all 18, and a separate eight-variant test checks witness-only input invariance. A context-specific Testnet source is excluded from the synthetic command. Local checks passed; the successor hosted run remains pending.

## Latest continuation update — 2026-12-21 23:37 UTC

The stronger root-packed tie relation now has a mask-10 fixture as well as mask-9. Fresh witness-free verification passed and the altered public input was rejected. It uses the existing fixed three-party/four-record synthetic relation, 10 public fields, 10,304-byte proof, 971,991 gates, 103.932 s one-run proof time and 2,399,002,624 B sampled peak RSS. It is not a Soroban proof or settlement authorization.

The current uncommitted Groth16 fix restricts the exact 9,516/9,517 boundary mutation to the V2 profile that declares enforcement. Local V1 fresh proof and V2 boundary checks pass. The current `50922713326` run for the pre-fix commit has failed its Groth16 job for this test mismatch, while UltraHonk passed; it is still running other jobs. Next: finish the run, commit and push the fix plus mask-10 artifact/docs, then resolve a full hosted successor.

## Net-output proof continuation

- Circuit/R1CS SHA-256 `bea02ac9dda068b7a962dfcdbc925a4751e03672f1c34943e625766ab9370530` / `427385bc4a2965180f6c509025aaec799f842b36be4b68d97e988c835e455496`; 4,183 constraints, 3,999 wires, 9 public fields.
- Local fixture matches `(W,D,cash)=(19,10,3)` and net positions `[3,-2,-1]`, offset-encoded as `[19,14,15]`. 256-byte proof; 86.680 s disposable setup, 585 ms witness, 794 ms prove, 339 ms verify. Local Soroban host verification fits default budget and is 28.703M CPU / 298,565 memory units in each of three samples.
- It does not prove canonical ID tie-break or uniqueness, uses synthetic Poseidon roots, and is not operator-private or linked to live accepted inventory. No Testnet deployment or settlement.

## Next executable work

1. Complete local docs/type/format and source-family validation; add the explicit dual-bound proof to hosted artifact/host verification, commit/push, and resolve every successor CI job.
2. Implement a bounded exact relation that links the complete accepted inventory and authenticated policy roots to the canonical public outputs. Compare it with the 10-field root-packed UltraHonk statement; do not treat the fixed-cycle commitments as accepted-root linkage.
3. Add participant-origin acceptance, ciphertext/opening consistency and authenticated current-state/freshness binding. Preserve the canonical optimizer's weighted/total/cash ordering and make unsupported ties explicit.
4. Continue collaborative MPC/ZK proving experiments with authenticated distributed inputs, inconsistent-share and dropout cases. Same-host processes remain same-admin research.
5. Only after proof-to-inventory/output/authorization/freshness linkage, implement proof-bound atomic Testnet settlement, receipts, recovery and participant workflows. Do not enable settlement before those gates.
6. Keep recording exact Testnet, benchmark and CI artifacts; no video was captured for the latest CLI-only milestone, and existing footage remains preserved.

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

## Continuation from local dual-certificate checkpoint

Local branch `work` is at `3b2360d043da43aa644beb3f9c7d47dcb31ce09b`; remote `origin/work` is at `d4983ea92fcff724c3001b7ecfa2f86b526a2030` and is an ancestor. The local branch is 21 commits ahead. The most recent hosted success is run `50937848239` for `165b60c`, all nine jobs green; it does not include the dual relation or current uncommitted proof-policy test changes. The proof fixture/source and result JSON are committed through the local dual-proof commit, while `STATUS.md`, the timing/hash-test adjustment and a fixture refresh remain uncommitted.

The next immediate action is to run local focused source checks (policy test, 13-variant generator invariance, all 19 source families), then typecheck and workspace tests, commit all updates, push by fast-forward to `origin/work`, and resolve the new hosted workflow. Preserve the source/VK pins but do not pin random proof hashes or one-run timing/RSS. No additional Testnet deployment is appropriate yet. Then resume accepted inventory/output linkage and collaborative proof integration. Do not enable settlement: the current UltraHonk proof reconstructs the inventory contract's SHA-256 root encodings over synthetic fixture values, has fixed topology, no participant signature/ciphertext binding or authenticated freshness, and no Soroban verifier. No new video could be recorded because the CUA runtime failed; existing footage remains preserved.

## 2026-12-22 Testnet-context continuation

The latest completed hosted checkpoint `f23fcf84bf8c9afdf22935d21e8cb418b7ad9fbf` passed all nine jobs in run `50943384872`. The local successor adds the reproducible per-round source fix and a fresh context-bound proof fixture `fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-ce1cf53bf603`. The proof hash is `839dcbdccb1ec49c877136d8b5537e8285becabb24112ee3bde71488d456d002`; circuit/VK hashes and exact run settings are in `result.json`. Fresh public verification regenerated the exact circuit and key, rejected a changed root, then bound the statement to one current public RPC response. It did not authenticate ledger inclusion, invoke a Soroban proof verifier, or submit settlement. The local prover saw all synthetic openings.

Immediate continuation: resolve hosted CI for this successor, then extend the proof relation to an on-chain-verifiable accepted-inventory-to-canonical-output statement. Current evidence does not authorize asset movement. Continue collaborative MPC/ZK experiments; same-host results remain non-independent. Preserve the separate owner-only salt handoff outside Git if this exact proof must be regenerated; the committed public fixture can be verified without that handoff. The bounded context proof exposes roots and transfers `[2,1]` but omits objective aggregates and private openings from its fixture metadata. No video recording was captured for this CLI run because the desktop recorder is unavailable.

## Continuation from output-only candidate checkpoint

Local `work` is at `48e1220` with uncommitted proof-verifier/source-reproducibility fixes, an output-only candidate fixture and associated CI/docs updates. `origin/work` was fetched at `d4983ea`. The fresh offline candidate verifier passed and rejected changed root and transfer fields; workspace typecheck passed. Source-family local regressions were started and their session must be checked before commit. The clean-run source fix and candidate verifier have not yet passed hosted successor CI.

Immediate actions: (1) collect session `13692` result; (2) run workspace tests and `git diff --check`/infrastructure guard; (3) commit and push to `origin/work`; (4) inspect and resolve every hosted CI job. Then implement a Soroban-compatible authenticated accepted-inventory-to-canonical-output relation and operator-private distributed input/proof composition. Do not enable settlement: no current-state authentication, complete participant-origin proof, Soroban UltraHonk verification, atomic transfer, receipt or independent MPC trust boundary is present. The four-field proof and benchmark are intermediate research evidence only.

## Continuation after integrated MPC dual-certificate experiment

The pushed source checkpoint is `ef0fa3f` (output-only proof verifier and reproducibility repair). Hosted CI run `50951717333` had actionlint, guards, Rust and UltraHonk green; TypeScript inventory proof and contract resource jobs were still running at last check. Current worktree has a new uncommitted integrated Rep3 program and comparison: `cc_four_record_dual_optimizer.mpc`, `benchmark.py` extension, exact result artifact and result-oracle test. Its local all-accepted runs, canonical tie, mismatched-opening rejection and infeasible-floor cases matched the oracle. Run `git diff --check`, the MP-SPDZ Python regressions, full workspace checks, docs check and infrastructure guard; update the CI workflow and docs/backlog, then commit/push and resolve hosted CI.

The MP-SPDZ experiment keeps primal and dual witnesses secret-shared during one same-host computation, but does not establish operator privacy because a single administrator can inspect every input/process/log. It also has no authenticated complete inventory, participant signatures, public proof, Soroban verifier, settlement, receipts, or independently operated nodes. The four-field UltraHonk candidate remains separate and cannot authorize transfers. Continue to those protocol requirements; do not enable settlement.

A second follow-up adds the read-only output-statement adapter in `packages/stellar/src/confidential-round.ts` and two tests. Targeted Soroban SDK tests (121) and typecheck passed; docs check passed. It is only a mock-tested snapshot/root comparison and labels proof status unverified. It has not run against an active live round, and there is no authenticated ledger proof, Soroban proof verification, settlement or receipt. Preserve that distinction when continuing.

Hosted run `50951717333` for `ef0fa3f` is now fully green across nine jobs, including browser and localnet. It validates the output-only fixture offline verifier and the regenerated round-specific source/VK path. It does not include `c977f24` or the following SDK state adapter. Push a verified successor after local checks and resolve its complete hosted run.


The next local edit adds `decodeConfidentialRootPackedDualPublicInputs` and `bindRootPackedDualStatementToCurrentState`, mapping the 10-field UltraHonk public input vector into the full-root state-binding path. Tests now pass 122/122 and package typecheck passes. It is uncommitted and not covered by hosted run `50955322174` (which covers `cd82e99` only). Preserve the exact caveat: this bridge checks a mocked RPC snapshot but neither verifies the proof nor authorizes settlement.
