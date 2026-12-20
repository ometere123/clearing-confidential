# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the previous CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The original repository and its infrastructure remain untouched. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Two bounded proof-system experiments are preserved: Groth16/BN254 has a weighted-subset proof accepted by a stateless CCC verifier on Stellar Testnet, while Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. Neither experiment proves an authenticated complete inventory, hides data from the prover, or implements settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

Five independently generated Stellar Testnet wallets and the verifier/gate experiments are recorded in product manifests. The deployed inventory v2 contract has five two-record synthetic rounds. On the latest clean `b2e43fc` run, the harness verified sealed roots, opened three participant policies and two accepted synthetic obligations in process memory, then got an `OPTIMAL` result from the inherited optimizer and independent verifier (weighted discharge 323,000,000; total discharge 198,000,000; cash movement 125,000,000 stroops). The harness operator saw all openings; no proof gate or settlement ran. The separate gate's BLS candidate is still unlinked to accepted invoice commitments and does not settle assets. Vercel production `dpl_DexUC92uugTj9KS21BRdmMKPWht4` is READY for `b2e43fc63d24755f7f84165066c0df39ed83a1b9`; stable `/v1/config` returns HTTP 200 from Worker release `4c02d38444ba64b26bfba4ef06e822add2a17989`. The Worker has no settlement contract/asset or confidential computation. Cron scheduling is unavailable because all five Workers Free account slots are occupied; no paid plan was enabled. Billing/usage read remains unavailable. See [`deployments/clearing-confidential-services.json`](deployments/clearing-confidential-services.json) for service identifiers and exact state.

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

1. Expand canonical optimizer parity fixtures across weights, receipt floors, reserves, balances, deadline weights and indivisible branches, then compare outputs/statuses against the pinned upstream implementation.
2. Grow private computation experiments from one feasibility predicate to canonical Clearing constraints. Move from co-located test processes to separately controlled test parties, measure protocol/security trade-offs, and address input authentication, output leakage, dropout and operator privacy.
3. Compare viable proof systems on an equivalent clearing statement; prove no-wrap arithmetic bounds and determine whether a clearing proof can be produced without one operator learning the full witness.
4. Extend the inventory-to-solver link into an accepted-record-complete proof relation over canonical outputs. The current Testnet harness checks openings locally but does not establish operator privacy or public ZK soundness.
5. Add a functional confidential workflow to the inherited API, SDK, CLI and UI without changing Standard behavior, and connect only capabilities that have protocol evidence.
6. Keep the v2 Testnet ABI and exact fee evidence; test proof candidates against the new sealed-inventory-to-canonical-solver fixture without exposing its synthetic witness in logs or recordings.
7. Implement stateful proof-bound settlement and receipts only after that proof relation has sound inventory linkage; continue independently administered MPC experiments, larger parity fixtures, adversarial testing and integration rehearsal. Do not treat co-located processes as independent operators.

External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.
