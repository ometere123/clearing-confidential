# Handover

## Current checkpoint

Latest local checkpoint is `7e88db05c81510985390ea3b51b142622d772310`, following `4dc1f9f6ada53b62b6a32c6f5152cbdfe48aacd8`. Hosted CI run `50850925736` passed all eight jobs for `4dc1f9f6`. The dynamic relation uses one UltraHonk source/VK for exact accepted counts 2/3/4; four public fixtures were independently verified without witness files, and one count-4 fixture varies private IDs/ciphertext digests. It binds synthetic policy/inventory/accepted/opening-root values to bounded canonical outputs but does not authenticate live state, prove participant signatures/ciphertext-opening equality, hide data from the local prover, or verify/settle on Soroban. Count-2 public transfers expose both discharges exactly. Commit `7e88db0` corrects the leakage evidence and adds a regression that decodes the actual public input fields; this follow-up is not yet hosted-validated.

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the pre-alignment CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. Fetched `origin/work` at `e92762a` is an ancestor of the verified local successor (24 commits ahead, zero behind at this checkpoint). That history retains the separate bounded reserve/floor proof experiment and recipient attestation v2. A normal fast-forward push is appropriate; do not force-push.

The V3 Soroban creditor assertion registry is deployed at `CAMMDOHB2FEXWEVIDIZKNANCVCOOACTPOTHKWNV5GSH5Y6LSRN4IPOLK`. Testnet round `7acb66c6b9c911d3d8515bbeb56b4dcae7ce92a772bda3efe0c583abb522b2ef` recorded two synthetic creditor assertions and an all-participant aggregate root; missing assertion, stale version and duplicate-root calls were rejected in RPC simulation. Exact transactions and fees are in [`deployments/testnet-confidential-round-v3.json`](deployments/testnet-confidential-round-v3.json). A read-only SDK verifier independently recomputed the live root without loading wallet secrets or submitting transactions. The V3 harness and evidence were pushed in `5082191`; hosted run `50836882559` passed all eight jobs. The root is a participant assertion only: it does not prove ciphertext decryption or commitment opening. The harness held all wallet secrets and synthetic openings in one process; no clearing proof against that root or settlement was submitted. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable upstream update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Groth16/BN254 and Groth16/BLS12-381 remain bounded weighted-subset experiments with stateless Testnet verifier evidence; Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. MP-SPDZ has same-host Rep3/MASCOT baselines, and Drand time-lock decryption was tested only with synthetic payloads. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. The V2 stateful gate is deployed and binds sealed inventory roots/counts into its context and replay state, but its candidate proof is not linked to accepted records or canonical outputs. These experiments do not hide data from the prover or implement settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_BACKLOG.json`](EXECUTION_BACKLOG.json), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

The independently named Testnet inventory v2 contract and separate V3 creditor-assertion contract have sealed synthetic rounds. A separate V2 proof gate accepted a context-bound candidate proof and rejected a replay in simulation; that proof does not link accepted openings to canonical outputs. See `deployments/testnet-confidential-proof-gate-v2-key-v1.json`. The independent Cloudflare Worker has a five-minute Cron with observed idle-path telemetry; no confidential settlement contract is integrated with it. The inherited Vercel application remains independent. Do not modify upstream Clearing or its infrastructure.

The fixed-shape local UltraHonk research proof now has indivisible, partial and policy-bound partial variants for one synthetic two-edge star. Policy V2 binds debtor reserve and recipient receipt-floor commitments in `[0,9]`; amounts, balances and caps remain `[100,199]`. Seeds 0, 7 and 15 match the inherited optimizer/verifier, and an exhaustive oracle covers 59,136 feasible and 26,880 infeasible policy cases with 887,216 feasible assignments. A 9,536-byte policy-V2 public fixture verifies and rejects an altered public input. Its exact source/key/proof hashes and resource measurements are in `EVIDENCE_INDEX.md`. This remains fixed-shape research: the preflight does not authenticate live roots, participant authorization or ciphertext-to-opening equality; transfers reveal per-obligation discharge; no Soroban UltraHonk verifier or settlement exists; one local prover sees all witness data. Settlement remains disabled. A second co-noir SHA experiment merged two separately split synthetic inputs and produced a separately reverified proof; it remains a same-host semi-honest single-SHA demonstration.

The policy-star V2 relation also completed a hosted co-noir merged-input run (`50764775307`). Three REP3 processes generated identical 9,536-byte proofs; separate public verification passed and changed input failed. Proving took 431.05–431.13 seconds per process at 3.34–3.38 GiB peak RSS on a four-vCPU runner. Public artifacts and sanitized result are preserved in `experiments/co-noir-inventory/fixtures-partial-star-policy-v2-merge-v1/`. All processes share one host/administrator, the partitioner sees the whole synthetic witness, and public star transfers expose per-edge discharge. This is not operator-private or on-chain clearing.

The `partial-cycle-unique-v2` relation preserves a fixed three-party / three-record graph and checks 125 bounded discharge candidates, rejecting tied objective outcomes. Its seed-7 proof is a third local fixture; all three V2 proofs passed fresh public-only verification and reject altered public inputs. The `partial-cycle-dynamic-count-v1` relation supports counts 2/3/4; `partial-cycle-private-ids-v1` adds private IDs and duplicate-ID rejection; `partial-cycle-private-records-v1` includes private ciphertext digests in roots. The four-record `partial-cycle-opening-root-v1` and new two-record `partial-cycle-opening-root-count2-v1` bind a reconstructed creditor-attestation aggregate root and public net transfers. Both use synthetic context, do not prove signatures, ciphertext/plaintext equality or live current state, and offer no operator-private prover or Soroban verification.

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

1. Push `7e88db0` as a fast-forward after confirming `origin/work` is still at or behind `4dc1f9f`; inspect the resulting hosted run and repair any failures.
2. Replace fixed synthetic round/context encodings in the generated relation with a versioned, dynamic context representation that matches the contract's canonical root encoding. Add a proof preflight that compares decoded public roots/context to fresh V3 state and labels the result unverified until a chain verifier exists.
3. Build participant-origin acceptance integrity: either prove signatures in the relation or specify and test the exact contract-authenticated assertion boundary. Prove commitment/ciphertext/opening consistency; creditor assertion digests alone are insufficient.
4. Continue distributed optimization/proof-composition work under explicit collusion/abort assumptions; same-host MPC processes do not establish operator privacy.
5. Measure a sound verifier on Soroban, then only after exact proof-to-inventory/output/current-state binding implement proof-bound atomic settlement, residuals, receipts, selective disclosure and recovery. Keep settlement disabled until those checks pass.

External security audits, legal review, institutional discovery, pilot consent, public launch and funding submission remain separate gates. Do not represent internal evidence as external review or adoption.

## Earlier hosted research result

Hosted parser run `50697389465` built current co-noir and parsed the fixed inventory circuit; it did not generate a witness or proof. Runs `50698972938`, `50699518159`, `50748506059` and `50750197837` failed in the collaborative experiment. The latest sanitized run had no diagnostic TSV, so it failed before the instrumentation point and its exact preflight guard is unresolved; raw process logs remain unavailable. Full CI run `50750187323` passed all eight jobs for `10cff58`; run `50752485871` is the full CI for pushed partial-star commit `8a43d32` and was queued at handover preparation. The newer runner-instrumentation changes still need hosted validation. All MPC experiments remain synthetic, same-host and single-administrator; they do not establish operator privacy or settlement.

## Current validation state

Hosted run `50850925736` for `4dc1f9f6` passed all eight jobs. The `7e88db0` privacy regression and document correction are local and await hosted validation. Locally, the dynamic-count source was witness-checked at counts 2/3/4 with varied amounts, policies, IDs and ciphertext digests; the source/VK policy test and four public-only fixture verifications passed, each rejecting altered public input. Workspace tests, typecheck and docs check pass. A read-only Testnet V3 root check returned two accepted records and root `9df3fb25d21fdcbb904c00d078dea86161c654161eeeee98bb1ec4a57307d97e` without wallet secrets or transaction submission; this is metadata-root verification only. New proof roots/context are synthetic, not live Testnet state. Participant-signature proof, ciphertext/opening consistency, arbitrary record support, Soroban verification, operator privacy and settlement remain open.
