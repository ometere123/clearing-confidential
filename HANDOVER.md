# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the pre-alignment CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The latest verified application/gate source checkpoint is `c33c4c82260c5a0af9eb95c968806728e1b7b500` on the independent `work` branch. The original repository and its infrastructure remain untouched. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Groth16/BN254 and Groth16/BLS12-381 remain bounded weighted-subset experiments with stateless Testnet verifier evidence; Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. MP-SPDZ has same-host Rep3/MASCOT baselines, and Drand time-lock decryption was tested only with synthetic payloads. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. The V2 stateful gate is deployed and binds sealed inventory roots/counts into its context and replay state, but its candidate proof is not linked to accepted records or canonical outputs. These experiments do not hide data from the prover or implement settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

Five independently generated Stellar Testnet wallets and the verifier/gate experiments are recorded in product manifests. The deployed inventory v2 contract has synthetic sealed rounds. A clean `b2e43fc` harness opened three participant policies and two accepted synthetic obligations in process memory, then got an independently verified canonical `OPTIMAL` result; the operator saw all openings and no proof gate or settlement ran. V2 gate `CBMCUPYYQIL4X5DJIK6M245OHP7MBJYW62Z67EQVCPKVM6TYMLT3U5XF` is deployed against inventory v2, but no matching V2 proof was generated and no accepted-record/output link exists. Canonical statement V2 omits per-invoice fields, but its transfer addresses/amounts remain public. The independent Worker is release `c33c4c8`, has no settlement contract/asset or confidential computation, and only this CCC Worker has schedule `*/5 * * * *`; successful events were observed at 18:55 and 19:00 UTC. Since the contract is unconfigured, indexing and reconciliation skipped; the 19:00 event measured only idle hourly housekeeping. The Vercel app/API route remains independently configured and `execute:false`. Billing/usage reads remain unavailable; no paid plan was enabled. See [`deployments/clearing-confidential-services.json`](deployments/clearing-confidential-services.json) for exact state.

A new 11.76-second 1920×1080 original/captioned evidence recap re-queries all six latest Testnet receipts and renders the canonical result stored in the clean `b2e43fc` harness manifest. It is not a live solver replay; its exact scope, hashes and driver are in `EVIDENCE_INDEX.md`. GitHub run `50657359462` exposed stale generated SDK reference output in the localnet docs gate. `pnpm docs:gen`, docs check, workspace typecheck and clearing-math tests now pass locally; follow-up hosted CI remains necessary.

The product's independent clearing contract and settlement asset fields are empty. No confidential settlement has been attempted. The local Stellar Quickstart integration attempt failed before startup because the Docker image layer could not be stored (`no space left on device`); this produced no chain evidence.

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

1. Confirm the CCC Cron after Cloudflare's documented propagation window. Query only the CCC Worker; record actual invocation, aggregate counts and duration before calling the schedule operational or revising cadence.
2. Push the V2 public-statement projection and Worker telemetry privacy config, then resolve hosted CI failures. Disable automatic invocation logs, redact query strings and verify deployed settings before any confidential request path is introduced. Do not expose the trusted-opening artifact as an API response.
3. Define and implement a bounded accepted-set-complete proof relation that reconstructs the exact sealed inventory commitment, private participant policies and canonical public transfer output under explicit integer bounds; preserve the unproven, unsettled gate until positive/negative proof tests are bound end-to-end.
4. Continue collaborative proving research using licensed implementations or clean implementations only. Include the 2026 collaborative LegoGro16/CP-Bulletproof construction as a research-only lead; its unlicensed academic code is not a product dependency, and local processes do not evidence independent administration.
5. Grow differential canonical fixtures and privacy-preserving computation experiments; obtain independent operator domains before claiming operator privacy. Keep the V2 inventory/gate modular and do not change Standard mode.
6. Add a functional confidential workflow to inherited API/SDK/CLI/UI only after each visible state maps to a verified protocol capability. Implement proof-bound atomic settlement and receipts only after sound inventory/output linkage is established.
7. Continue adversarial, scale, recovery and disposable integration rehearsal work; do not treat co-located processes or an isolated ZK proof as complete confidential clearing.

External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.
