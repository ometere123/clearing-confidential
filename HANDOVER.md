# Handover

## Current checkpoint

This is an independently deployable Clearing application fork with the confidential research history retained as a parent. Its application source is aligned to `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`; the previous CCC checkpoint is `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The original repository and its infrastructure remain untouched. See [`UPSTREAM_ALIGNMENT.md`](UPSTREAM_ALIGNMENT.md) for provenance and the repeatable update process.

The inherited Next.js app, Worker API, optimizer, verifier, Soroban contracts, SDK, CLI and documentation are now the application foundation. The shared workspace contains an explicit Standard/Confidential selector and a research-only route. A local browser commitment demonstration uses synthetic defaults and does not register obligations or settle funds. It is not a confidential clearing workflow.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md).

## Independent chain and service state

Five independently generated Stellar Testnet wallets and two stateless Groth16 verifier experiments remain in this repository's deployment manifests. The verifier accepts one bounded amount/commitment statement; it is not an obligation, clearing or settlement proof. Its private setup inputs are not committed. The separate Vercel project is linked only to `ometere123/clearing-confidential`. Local Worker and D1/DO development uses CCC-specific identifiers. No remote Cloudflare resource has been created because the connected account lacks the billing/quota read scope needed to confirm a free path.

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

1. Obtain lawful access to the full IBM/Cao chapter; expand primary research and compare viable proof/MPC/computation designs on an equivalent exact statement before architecture selection.
2. Extend the local signed commitment/inventory primitive to an identity- and policy-authorized protocol, while explicitly bounding what participant-declared inventories can prove.
3. Build and adversarially test the confidential protocol adapter, proof statements, authorized round lifecycle and replay-safe Soroban state transitions.
4. Add a separate confidential workflow to the inherited API, SDK, CLI and UI without altering Standard mode behavior.
5. Test authenticated flows with CCC-specific fixtures, complete a disposable integration rehearsal against the then-current upstream main, and repeat exact visual and full CI checks.
6. Provision only separately named free-tier infrastructure after availability is confirmed. Deploy only to Stellar Testnet and record actual transaction evidence.

External cryptographic/financial security audits, legal review, customer discovery, pilot consent, public launch and funding submissions remain independent gates. Do not represent internal evidence as external review or institutional adoption.
