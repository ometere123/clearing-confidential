# Handover

## Current checkpoint

Latest pushed checkpoint is `5b054022b0d7e4d16dfc779f5b2cf2c5e9162385` on independent `work`, with Vercel Git deployment disabled by ancestor `86e74021042da14db72f3f7b92c6bf5e5305be45`. Run `51004848010` has finished: all jobs passed except Rust Clippy's test-only indexed-loop lint; localnet three-signer integration passed and browser was skipped because Rust failed. Local commits since that checkpoint fix the lint and make the experimental bounded output gate require/recheck the sealed V2 root covering all four creditor assertions. Local formatting, gate Clippy, 13/13 gate tests and the real generated-proof/state-gate integration pass. The current local verification observation is 33,456,162 CPU / 801,364 memory-cost units. Batch these changes into one push and one successor hosted run; do not enable automatic Vercel deployment.

## Current technical state

- The Groth16 generator is pinned and fails closed on source/R1CS/count drift. It resolves relative fixture paths under the experiment, separates canonical JSON and on-disk VK hashes, and exits cleanly after `snarkjs` worker cleanup. Randomized setup means proof and VK bytes vary; circuit/R1CS/public statement pins are the reproducibility target.
- `three-cycle.circom` remains the 3-edge baseline (3,947 constraints, 3,785 wires, six public inputs). `four-cycle-wide-potential.circom` is the 4-edge baseline (4,227/4,046). `four-cycle.circom` uses a 14-bit normalized dual potential derived from the 4-node residual graph and maximum absolute edge cost 3,172 (4,159/3,978). This is a graph-specific 68-constraint reduction; it does not generalize automatically.
- The optimized four-edge proof is 256 bytes with six public inputs and matches one inherited Clearing fixture objective `(W=19,D=10,cash=3)`. It passed 11/11 local Soroban host tests and Testnet. Testnet contract `CA66PNSY6COI26UQNM4644EBAITV2JBZLTJWFGQSJATFZXOISDZH5ITV` accepted a valid proof and rejected changed statement and proof-point transactions. Verification cost is 27.674M host CPU / 287,827 memory units and 29.388M declared Testnet instructions for the valid call. It is stateless and no assets moved.
- The new `four-cycle-bounded-potential-v2` adds an explicit `potential <= 9516` check: exact-bound witness accepted, 9517 witness rejected. It has 4,235 constraints / 4,046 wires versus 4,159 / 3,978 for V1, and the same six-input host verification cost; no Testnet deployment or cost benefit is claimed. This profile is a comparison, not selected architecture.
- The proof does not authenticate current accepted inventory, IDs, participant policies/signatures, ciphertext/opening equality, ledger freshness or settlement approvals. The local prover sees the entire witness; `(W,D,cash)` is public and may leak. The Groth16 setup is single-contributor and experimental. Do not treat this as operator-private clearing or architecture selection.
- New bounded candidate `four-cycle-inventory-output-v1` has 8,288 constraints and 18 public inputs. Its generated proof passed the actual BN254 verifier through the actual local `confidential-round` and stateful gate contracts after four synthetic records were bilaterally accepted, sealed, and individually creditor-attested. The gate checks the sealed V2 attestation root before opening and again before verification; changed roots, outputs and malformed proofs fail closed, valid proof acceptance is followed by replay rejection. One updated local verification observation is 33,456,162 CPU instructions / 801,364 memory-cost units. Test authorization is mocked; context uses zero test network ID; setup is single-contributor. Creditor assertions are not decryption or ciphertext/plaintext proofs. There is no Testnet deployment, operator privacy or asset transfer evidence.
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

1. Let run `51001229673` finish; classify any non-format failure before push. The local format fix is committed as `d91fe9c` and its actual-round proof/gate test remains 1/1 locally.
2. Push `d91fe9c` and run one successor hosted CI. Do not re-enable Vercel automatic Git deployments; do not start additional full hosted experiments until the successor result is known.
3. Extend the proof relation from the fixed four-record instance to complete versioned accepted inventory and policy binding, ciphertext/opening consistency and the canonical Clearing semantics (weighted discharge, total discharge, cash minimization, exact ties). Keep unsupported domains fail-closed.
4. Continue authenticated distributed input/proof composition. Same-host MP-SPDZ/REP3 remains one-admin research; no operator-private guarantee is established.
5. Only after security-qualified proof-to-inventory/output/authorization/freshness and setup requirements are satisfied, implement proof-bound atomic Testnet settlement, receipts, recovery and inherited product workflows. Do not enable asset transfer from the current candidate.
6. Preserve exact CI, proof, Testnet, benchmark and video evidence. No new video was captured for this local CLI/host milestone; earlier footage remains preserved.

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

The root-packed decoder is now cross-checked against `encodePackedInventoryResearchPublicStatement` inside `inventory-verifier-policy-test.mts`; that local test passed. This assertion is a working-tree change after `22f4fe1`, so it still needs a commit/push and a hosted CI run.


Current continuation (2026-12-22 02:52 UTC): the root-packed SDK decoder parity test and docs are uncommitted from the previous checkpoint. I also fixed verifier workspace isolation and extended the co-noir manual workflow/runner to the existing root-packed dual-certificate relation. Local Python harness tests pass. Root cause for recurring generated-circuit CI failures was a verifier compiling from a project directory that `--check-source-only` intentionally never created; current verifier writes a `Nargo.toml` and source into a fresh temporary package. Hosted run `50951717333` already passed the earlier correction, and `50955924902` remains active for the SDK decoder successor. The larger co-noir proof has not been attempted; local free disk was about 419 MB and the pinned co-noir binary/source are not installed. Immediate continuation: run the full local typecheck/docs/guard/specific circuit source checks, inspect and finish `50955924902`, then use the manual `collaborative-inventory` workflow for the root-packed dual relation if Actions quota permits. Same-host REP3 must remain labeled one-admin/semi-honest. Do not enable settlement or treat the proof relation as complete accepted-inventory-to-live-state linkage.


Latest verification update (2026-12-22 02:58 UTC): hosted run `50955924902` failed at API typecheck with exactly three implicit-any callback errors from Cloudflare Worker Buffer typings. Explicit `number` annotations fixed these locally; full workspace typecheck and `pnpm -r --if-present test` pass. Docs check and pinned actionlint 1.7.7 pass. Source reproducibility passed 13 witness variants and two different Testnet-context circuits; root-packed dual generated source SHA is pinned and reproduced. All 23 co-noir inventory harness tests pass. The root-packed dual REP3 proof is still unattempted because local co-noir is absent and free disk is about 419 MB. The temporary actionlint executable has been removed. A real seeded synthetic root-packed relation run now creates the 320-byte public statement and its private group partitions; schema recombination passed after fixing the generator to serialize only canonical hex root limbs. Next, inspect and commit the diff, push the successor and resolve hosted CI; then use the manual co-noir workflow. Experimental same-host REP3 is not operator-private; do not enable settlement from current proofs/adapters.


Root-packed dual public circuit export was compiled locally with the pinned source/hash and Noir 1.0.0; machine-readable hashes are in `experiments/co-noir-inventory/results/rootpack-dual-public-circuit-export-v1.json`. The circuit export does not contain a witness/proof and does not establish collaborative proving. Current next step remains a manual co-noir run after the verified branch push.

The disposable-workspace regression was reproduced successfully locally for both proof paths: the Testnet-context proof verified with altered-root rejection, and the output-only proof verified with changed-root/changed-transfer rejection. Both scripts created unique temporary package dirs, derived the matching VKs, used no witness and removed scratch afterward. Neither path is a Soroban verifier or settlement.

## Continuation — 2026-12-22 06:05 UTC

Resume from pushed `5541f9d4ea296009fb1e1d3dd7dbed60c78287d5` plus current local changes. Predecessor CI `50981413177` is green across all nine jobs, but does not cover the current root V2 work.

Current verified work:

- Added independent contract/SDK fixed-four V2 root codec and `seal_opening_v2_bounded4` / `get_opening_root_v2_bounded4`. Four-record host-model root sealing measured 991,569 CPU instructions and 275,862 memory-cost units; this excludes proof verification and transaction costs.
- Added the matching bounded full-ZK UltraHonk relation. Proofs for accepted masks 9 and 7 share source hash `ff39d6ff13d8785dee0dcee4aea8403a12cfc73c07fb0026662ef9a42d6fd61a` and VK hash `9d325e9bba8de3f42b2ff93ac81c85a76b60d83b7d548e7b7bdbf781a69291f6`. Both pass separate source/VK regeneration and public-only verification with all eight public-field mutations rejected. The mask-9 measurement is 290,837 gates / 524,288 dyadic size, 9,920 proof bytes, 39.461 s proving and 950,923,264 B sampled RSS (one run; not a stable benchmark).
- The first root V2 attempt failed because Noir preimages retained four extra zero bytes after two u32 counts. Fixed the accepted/opening preimage sizes to 213/379 bytes and added a source regression test. Added a witness-only export path that exits before invoking the earlier full prover/fixture writer, removing a reproducibility failure caused by fixture collision.
- Local typecheck, SDK suite 21/21, contract suite 9/9, source transform regression, docs check and `git diff --check` pass. GitHub `actionlint` is not installed locally; the successor CI job will validate workflow syntax.

Next executable steps:

1. Review the final diff and commit/push to `origin work`; preserve both public-only proof fixtures and all source provenance.
2. Resolve successor hosted CI `ts`, `contract`, `browser`, `localnet`, `ultrahonk`, Rust/Groth16 and actionlint jobs.
3. Compare a full-ZK Soroban verifier feasibility path against Groth16/BN254 and BLS12-381 candidates for the exact V2-root-bound statement. Do not equate root-sealing host cost with proof verification cost.
4. Continue authenticated accepted-inventory-to-canonical-output binding, collaborative operator-private proving, live V2 deployment and participant authorization. Do not submit settlement; V2 is not deployed or Soroban-verified and there is no authenticated current-state proof binding.
