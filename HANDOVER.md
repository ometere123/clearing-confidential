# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the pre-alignment CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The latest verified application/gate source checkpoint is `c33c4c82260c5a0af9eb95c968806728e1b7b500` on the independent `work` branch. The original repository and its infrastructure remain untouched. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Groth16/BN254 and Groth16/BLS12-381 remain bounded weighted-subset experiments with stateless Testnet verifier evidence; Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. MP-SPDZ has same-host Rep3/MASCOT baselines, and Drand time-lock decryption was tested only with synthetic payloads. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. The V2 stateful gate is deployed and binds sealed inventory roots/counts into its context and replay state, but its candidate proof is not linked to accepted records or canonical outputs. These experiments do not hide data from the prover or implement settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

The independently named Testnet inventory v2 contract has sealed synthetic rounds. A separate V2 proof gate accepted a context-bound candidate proof and rejected a replay in simulation; that proof does not link accepted openings to canonical outputs. See `deployments/testnet-confidential-proof-gate-v2-key-v1.json`. The independent Cloudflare Worker has a five-minute Cron with observed idle-path telemetry; the contract and asset are unset and there is no confidential settlement. The inherited Vercel application remains independent. Do not modify upstream Clearing or its infrastructure.

The fixed-shape local UltraHonk research proof now links two synthetic accepted openings and three policy openings to V2-style roots and two public transfers. The local preflight reconstructs roots from a caller-supplied snapshot and checks exact public fields, but authenticates no RPC response, participant approval or state freshness. The fixed synthetic round does not exist on Testnet, ciphertext plaintext is not proven, no Soroban UltraHonk verifier is available, and the single prover sees all witness data. Settlement remains disabled. The 59.8-second original and captioned 1080p local-proof recording and the second same-host semi-honest co-noir SHA proof are indexed in `EVIDENCE_INDEX.md`.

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

1. Check the latest hosted CI for the pushed `work` revision. The last fully green run was `50692668984` for `62f594c`; subsequent runs may have been superseded by newer pushes. Do not infer a passing result while jobs are pending.
2. Connect a compatible proof verifier to authenticated current on-chain inventory, exact output and participant authorization; prove ciphertext-opening linkage and enforce replay-safe freshness in the same state transition before enabling settlement. The fixed synthetic relation and its caller-supplied snapshot preflight are not sufficient.
3. Continue distributed optimization and collaborative proof composition. The pinned co-noir v0.7.0 three-process SHA experiment is reproducible but semi-honest and same-host; current co-noir uses a newer Noir format. Restore sufficient workspace disk capacity before building current source, and preserve any existing user evidence and private artifacts. An independently administered trust domain remains external.
4. Extend canonical mathematical and adversarial coverage, then implement authenticated proof-bound atomic settlement, receipts, selective disclosure, recovery and inherited product workflows only as supported. Continue the machine-readable dependency backlog in `EXECUTION_BACKLOG.json`; no final architecture is selected.
5. Preserve artifacts, original/captioned video, honest limitations and independent Testnet configuration; commit and push verified progress. Do not claim operator privacy, confidential transfers or a completed product.

External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.

## Latest hosted research result

Hosted parser run `50697389465` built current co-noir and parsed the fixed inventory circuit; it did not generate a witness or proof. Synthetic witness/proof run `50698137203` successfully reached its witness phase, where all three processes exited 1 immediately. Private logs were discarded, so the cause is not proven. The harness used the older release's TLS configuration format, whereas the pinned current source requires `[network.tls]` with a key and indexed certificates. Run `50698460634` had the same obsolete configuration and was cancelled to avoid repeating it. The corrected generator and schema tests are ready; push and dispatch `collaborative-inventory.yml`, then inspect the actual result and continue. All experiments use synthetic input and one administrator; they do not establish operator privacy or on-chain settlement. Latest full CI run `50698698190` was in progress when recorded; inspect its actual status for the latest pushed source.
