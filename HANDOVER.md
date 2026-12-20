# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the previous CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The original repository and its infrastructure remain untouched. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. The canonical math adapter delegates to the inherited optimizer and independent verifier. Local browser commitment and MPC feasibility demonstrations use synthetic data and do not register obligations or settle funds. They are not a confidential clearing workflow.

Two bounded proof-system experiments are preserved: Groth16/BN254 has a weighted-subset proof accepted by a stateless CCC verifier on Stellar Testnet, while Noir/UltraHonk has five locally verified full-ZK proofs of the corresponding fixed financial relation. UltraHonk uses an EVM-target transcript and has no Soroban cost evidence; its KZG SRS provenance is unreviewed. Neither experiment proves an authenticated complete inventory, hides data from the prover, or implements settlement. No final privacy architecture has been selected.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

Five independently generated Stellar Testnet wallets and the verifier/gate experiments are recorded in product manifests. The newest gate accepted a context-specific synthetic candidate with three participant auth entries and rejected a replay in RPC simulation; it is not linked to accepted invoice commitments and does not settle assets. Confidential inventory v2 is also deployed and read back across bounded pages; its manifest records two accepted synthetic records and the exact Testnet fees. Vercel production `dpl_G7ioRyQPKos6i3EadWRbENvG9EXs` is READY for `34eaaef8db1d076e13a595b8f025b4d3fcfbe2a0`; stable `/v1/config` returns HTTP 200 from Worker release `4c02d38444ba64b26bfba4ef06e822add2a17989`. The Worker has no settlement contract/asset or confidential computation. Cron scheduling is unavailable because all five Workers Free account slots are occupied; no paid plan was enabled. Billing/usage read remains unavailable. See [`deployments/clearing-confidential-services.json`](deployments/clearing-confidential-services.json) for service identifiers and exact state.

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
4. Extend the signed commitment/inventory prototype into a versioned participant-authorized protocol, while explicitly bounding what declarations can prove. Implement a stateful replay-safe Soroban round and settlement only after its public statement and authorization model are specified.
5. Add a functional confidential workflow to the inherited API, SDK, CLI and UI without changing Standard behavior, and connect only capabilities that have protocol evidence.
6. Run `pnpm testnet:confidential-round:v2` to deploy the v2 inventory page ABI at a separate Testnet address and exercise complete paginated reads against real sealed rounds; then connect accepted record commitments and policy openings to a proof relation bound to canonical Clearing outputs.
7. Implement stateful proof-bound settlement and receipts only after that proof relation has sound inventory linkage; continue independently administered MPC experiments, larger parity fixtures, adversarial testing and integration rehearsal. Do not treat co-located processes as independent operators.

External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.
