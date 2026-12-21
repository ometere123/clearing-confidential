# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the pre-alignment CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. Latest pushed `work` commit is `0a47b45829a96bb340065c1091a1eda1cf448011`. Hosted run `50791783464` passed all eight jobs, including localnet and browser/accessibility QA. This resolves the prior hosted TypeScript inventory-root failure on `7341c24`. The current uncommitted follow-up adds a pinned private-ID relation and fresh public proof; count 2/3/4 witness checks pass, and a count-4 seed-7 proof has been independently verified from public artifacts with changed-input rejection. Full local typecheck, workspace tests, docs, infrastructure isolation and diff checks passed. The private-ID follow-up still needs its own hosted run. No Testnet or original Clearing infrastructure changed. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Groth16/BN254 and Groth16/BLS12-381 remain bounded weighted-subset experiments with stateless Testnet verifier evidence; Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. MP-SPDZ has same-host Rep3/MASCOT baselines, and Drand time-lock decryption was tested only with synthetic payloads. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. The V2 stateful gate is deployed and binds sealed inventory roots/counts into its context and replay state, but its candidate proof is not linked to accepted records or canonical outputs. These experiments do not hide data from the prover or implement settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

The independently named Testnet inventory v2 contract has sealed synthetic rounds. A separate V2 proof gate accepted a context-bound candidate proof and rejected a replay in simulation; that proof does not link accepted openings to canonical outputs. See `deployments/testnet-confidential-proof-gate-v2-key-v1.json`. The independent Cloudflare Worker has a five-minute Cron with observed idle-path telemetry; the contract and asset are unset and there is no confidential settlement. The inherited Vercel application remains independent. Do not modify upstream Clearing or its infrastructure.

The fixed-shape local UltraHonk research proof now has indivisible, partial and policy-bound partial variants for one synthetic two-edge star. Policy V2 binds debtor reserve and recipient receipt-floor commitments in `[0,9]`; amounts, balances and caps remain `[100,199]`. Seeds 0, 7 and 15 match the inherited optimizer/verifier, and an exhaustive oracle covers 59,136 feasible and 26,880 infeasible policy cases with 887,216 feasible assignments. A 9,536-byte policy-V2 public fixture verifies and rejects an altered public input. Its exact source/key/proof hashes and resource measurements are in `EVIDENCE_INDEX.md`. This remains fixed-shape research: the preflight does not authenticate live roots, participant authorization or ciphertext-to-opening equality; transfers reveal per-obligation discharge; no Soroban UltraHonk verifier or settlement exists; one local prover sees all witness data. Settlement remains disabled. A second co-noir SHA experiment merged two separately split synthetic inputs and produced a separately reverified proof; it remains a same-host semi-honest single-SHA demonstration.

The policy-star V2 relation also completed a hosted co-noir merged-input run (`50764775307`). Three REP3 processes generated identical 9,536-byte proofs; separate public verification passed and changed input failed. Proving took 431.05–431.13 seconds per process at 3.34–3.38 GiB peak RSS on a four-vCPU runner. Public artifacts and sanitized result are preserved in `experiments/co-noir-inventory/fixtures-partial-star-policy-v2-merge-v1/`. All processes share one host/administrator, the partitioner sees the whole synthetic witness, and public star transfers expose per-edge discharge. This is not operator-private or on-chain clearing.

The `partial-cycle-unique-v2` relation preserves a fixed three-party / three-record graph and checks 125 bounded discharge candidates, rejecting tied objective outcomes. Its seed-7 proof is a third local fixture; all three V2 proofs passed fresh public-only verification and reject altered public inputs. A deterministic CI harness checks 16 distinct synthetic amount/policy openings against the same source hash and the inherited optimizer/certificate verifier. It does not vary identities, context, asset or inventory cardinality. Exact fixture limits and metrics are in `STATUS.md` and `EVIDENCE_INDEX.md`. The `partial-cycle-four-unique-v1` relation extends the fixed graph to four records and checks 625 bounded discharge vectors. `partial-cycle-dynamic-count-v1` proves exact accepted counts 2/3/4, and its count-2 and count-4 varied-amount proofs both verified from public inputs alone. The uncommitted `partial-cycle-private-ids-v1` additionally makes four private 32-byte IDs witness inputs, binds them through obligation openings and inventory/accepted roots, and checks uniqueness; count 2/3/4 witness checks and a fresh public-only count-4 proof pass. It still fixes identities, context, asset, cycle topology, ciphertext digests and policy set; no participant-origin proof, ciphertext/opening equality, live-root authentication, operator privacy, Soroban verifier or settlement is established. The local prover saw the full synthetic witness.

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

1. Finish the full local typecheck/tests/docs/isolation checks and source/key pin/public-only private-ID verification.
2. Push the private-ID relation, proof fixture, source mapping, verifier tests and CI witness/negative checks with accurate provenance.
3. Resolve its own hosted run, including localnet/browser parity.
4. Continue to participant-origin authorization, ciphertext/opening equality, variable identities/record fields and authenticated current-root binding. Fixed ID variation does not establish general inventory completeness.
5. Continue participant-held distributed computation and collaborative proving under explicit collusion/abort assumptions; same-host co-noir/MP-SPDZ do not establish operator privacy.
6. Implement proof-bound atomic settlement, receipts, selective disclosure and recovery only after sound proof/state binding and a measured Soroban-compatible verifier exist. Keep settlement disabled; no final architecture is selected.
External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.

## Earlier hosted research result

Hosted parser run `50697389465` built current co-noir and parsed the fixed inventory circuit; it did not generate a witness or proof. Runs `50698972938`, `50699518159`, `50748506059` and `50750197837` failed in the collaborative experiment. The latest sanitized run had no diagnostic TSV, so it failed before the instrumentation point and its exact preflight guard is unresolved; raw process logs remain unavailable. Full CI run `50750187323` passed all eight jobs for `10cff58`; run `50752485871` is the full CI for pushed partial-star commit `8a43d32` and was queued at handover preparation. The newer runner-instrumentation changes still need hosted validation. All MPC experiments remain synthetic, same-host and single-administrator; they do not establish operator privacy or settlement.

## Current validation state

Co-noir run `50764775307` passed with `merge_inputs=true` for `partial-star-policy-v2`; its public-only fixture is preserved with separate verifier/altered-input rejection. Full CI `50781247105` for `5c6c308` passed all eight jobs. Run `50785548338` for `3f72d14` passed all eight. Run `50789280680` for `7341c24` failed its TypeScript inventory step and skipped localnet/browser; run `50791783464` for `0a47b45` passed all eight and contains the regression fix. The current private-ID follow-up has local source/VK pin, proof verification, full workspace tests/typecheck, docs and isolation checks, but needs a successor hosted run. Same-host trust limits, arbitrary record support, Soroban verification and settlement remain. No Testnet state or infrastructure changed.
