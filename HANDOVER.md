# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the pre-alignment CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The latest pushed checkpoint before this continuation was `10cff58c42aa6b7317e28f16476ede60450b621a` on the independent `work` branch; the original repository and infrastructure remain untouched. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Groth16/BN254 and Groth16/BLS12-381 remain bounded weighted-subset experiments with stateless Testnet verifier evidence; Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. MP-SPDZ has same-host Rep3/MASCOT baselines, and Drand time-lock decryption was tested only with synthetic payloads. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. The V2 stateful gate is deployed and binds sealed inventory roots/counts into its context and replay state, but its candidate proof is not linked to accepted records or canonical outputs. These experiments do not hide data from the prover or implement settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

The independently named Testnet inventory v2 contract has sealed synthetic rounds. A separate V2 proof gate accepted a context-bound candidate proof and rejected a replay in simulation; that proof does not link accepted openings to canonical outputs. See `deployments/testnet-confidential-proof-gate-v2-key-v1.json`. The independent Cloudflare Worker has a five-minute Cron with observed idle-path telemetry; the contract and asset are unset and there is no confidential settlement. The inherited Vercel application remains independent. Do not modify upstream Clearing or its infrastructure.

The fixed-shape local UltraHonk research proof now has indivisible and partial variants for one synthetic two-edge star. The partial variant's weight-2-first then weight-1 allocation is exact only for that fixed graph, zero reserves/floors and bounded 100–199 values. Seeded runs 0–15 match the inherited optimizer/verifier and a public-only fixture verifies. The source, key and proof hashes are pinned. Its preflight reconstructs roots from a caller-supplied snapshot but authenticates no RPC response, participant approval or state freshness. The fixed synthetic round does not exist on Testnet, ciphertext plaintext is not proven, public transfers reveal per-obligation discharge, no Soroban UltraHonk verifier is available, and the single prover sees all witness data. Settlement remains disabled. A second co-noir SHA experiment merged two separately split synthetic inputs and produced a separately reverified proof; it is still a same-host semi-honest single SHA demonstration. The public proof helper and limitations are indexed in `EVIDENCE_INDEX.md`.

## Reproduction

From the repository root with Node/pnpm, Rust 1.100.1 and the pinned toolchain:

```sh
pnpm install --frozen-lockfile
pnpm -r --if-present typecheck
pnpm -r --if-present test
pnpm docs:check
node scripts/check-infrastructure-isolation.mjs
pnpm --filter @clearing-confidential/web build
node apps/web/qa/qa.cjs
```

The browser QA expects the built web app at `http://localhost:3100`. It checks 9 routes at 390/768/1024/1440 px, mode selection, a synthetic local commitment round-trip, console errors, horizontal overflow, and pixel parity of the inherited home page against the pinned upstream baseline. The original research verifier tests use the public verification key fixture and no Testnet secret.

## Next executable work

1. Check hosted CI for the latest partial-star proof/verifier commit; `50750187323` passed for its parent `10cff58`, not for the subsequent circuit and CI changes.
2. Reproduce the co-noir inventory failure locally from the pinned tool and synthetic grouped inputs. Hosted run `50750197837` returned an allow-listed artifact with failure, empty categories and no diagnostics TSV, locating the failure before diagnostic initialization but not the exact preflight guard. The local input partition passed for seed 11. The runner now records safe preflight outcomes and telemetry presence; shell syntax, strict-summary tests and the preflight integration test pass. Push these changes, retry `merge_inputs=true`, and resolve the reported failure without uploading raw logs.
3. Generalize the accepted-inventory-to-canonical-output proof relation beyond the fixed star graph while preserving exact weighted/total/cash semantics, explicit arithmetic bounds, authenticated completeness, policy correctness and output binding. Current UltraHonk is off-chain and no compatible Soroban verifier exists; do not enable asset transfers.
4. Continue distributed computation and collaborative proving under a clearly stated trust model. Existing co-noir/MP-SPDZ runs are same-host and semi-honest, so an independent administrative boundary is not established. Restore disk space only if necessary and never remove prior evidence or private user artifacts.
5. Continue into proof-bound atomic settlement, receipts, selective disclosure, recovery and UI/API/SDK/CLI workflows only after the relevant proof/state bindings exist. Maintain the dependency backlog and exact limitations; no final architecture is selected.

External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.

## Latest hosted research result

Hosted parser run `50697389465` built current co-noir and parsed the fixed inventory circuit; it did not generate a witness or proof. Runs `50698972938`, `50699518159`, `50748506059` and `50750197837` failed in the collaborative experiment. The latest sanitized run had no diagnostic TSV, so it failed before the instrumentation point and its exact preflight guard is unresolved; raw process logs remain unavailable. Full CI run `50750187323` passed all eight jobs for `10cff58`; run `50752485871` is the full CI for pushed partial-star commit `8a43d32` and was queued at handover preparation. The newer runner-instrumentation changes still need hosted validation. All MPC experiments remain synthetic, same-host and single-administrator; they do not establish operator privacy or settlement.
