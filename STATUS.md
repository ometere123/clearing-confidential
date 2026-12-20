# Status

This is an implementation checkpoint, not a product release or completion claim. The attached PRD remains the acceptance source; see [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md).

## Foundation realignment

- Clearing Confidential now uses the actual Clearing application tree from upstream `origin/main` commit `a32bd52984b5949a0da6693bab698ec1acde8084`. Two-parent product merge `b989832c4c5b2c7db860b1867d7e9dd1dbd606fe` preserves both that history and the prior confidential checkpoint `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`; it is pushed to the independent repository.
- The upstream tree supplies the Next.js app, design system, routes, API/Worker, Rust optimizer, independent certificate verifier, Soroban contracts, SDK, CLI, docs tooling, and browser QA. Confidential code remains separately namespaced and its operational manifest remains independent.
- `/app/confidential` is an honest experimental-mode page inside the inherited workspace. The Standard/Confidential switch is in the shared workspace header and standard sign-in screen. The public Clearing site header remains aligned with upstream. The commitment lab uses inherited UI components and the shared domain-separated encoding.
- The public product manifest has no independent clearing settlement contract or asset. The existing Testnet Groth16 deployment is a stateless amount-cap verifier experiment; it is not used as a clearing settlement contract.

## Independent infrastructure

- Five independently generated, Friendbot-funded Testnet wallets and the two historical stateless verifier deployments remain in product manifests. Private seeds are outside Git in a restricted local directory.
- Local Worker/D1/DO development is configured with product-specific names and blank contract/token IDs. Local migrations and the API can run. Remote Worker deployment remains disabled.
- Cloudflare subscription/billing read scope is unavailable; no Cloudflare resource or paid service was created. Separate Vercel project `clearing-confidential-web` reports deployment `dpl_2tFiFjCUqoZ1r6eCZNMpANi3sNMG` as `READY` for CCC commit `421bce9469bab86e421f420b7accc97f79f7199f`. Root, `/demo`, `/developers`, `/app`, and `/app/confidential` returned Vercel platform 404s through the stable alias and an authenticated temporary share link. The project had `framework: null`; only its framework preset was changed to Next.js. SSO settings and domain configuration remain unchanged. A production rebuild is pending after this correction.
- All chain evidence remains Stellar Testnet; no real funds were used. Clearing's application source is inherited, while its wallets, contracts, databases, relayers, credentials, and hosting remain untouched and are not reused.

## Validation checkpoint

- The inherited web app production build passed. The full TypeScript workspace typecheck and all 300 package tests pass, including nine privacy-core tests. Rust formatting, clippy, and seven optimizer/reference tests pass; the separate clearing, smart-account, and Groth16 contract host suites passed 34, 3, and 5 tests. Cargo emits an existing warning about the inherited unused `workspace.package.rust-version` field.
- Generated docs pass link/schema/coverage checks. The infrastructure isolation guard passes across 228 active source/config files, and the no-legacy-database check passes. Responsive browser QA passes across 9 routes at 390, 768, 1024 and 1440 px; pixel comparison against pinned upstream passes on `/`, `/demo`, `/lab`, `/developers`, and `/docs`. Axe WCAG A/AA checks pass on 19 routes at phone and desktop widths; docs interactions and mocked mutation-safety browser checks pass. The authenticated app accessibility journey was not run because the upstream-only journey-wallet fixture is absent.
- Local Stellar Quickstart did not start: Docker failed to register its image layer with `no space left on device`. No localnet settlement test ran, and no Testnet or financial transaction was attempted by that check.

An off-chain Ed25519 acceptance and signed-inventory primitive was added to `packages/privacy-core`. Local tests validate statement binding, two-party signature agreement, expiry, duplicate rejection, root integrity, exact coverage of supplied pairs, and stale/cross-round rejection. The primitive is not connected to an API, optimizer, stateful Soroban contract, or settlement.

The complete official CPMI-IOSCO PFMI text was downloaded and selected principles reviewed. The IBM/Cao FC 2020 publisher abstract confirms direct prior art, but the chapter remains subscription-only through currently available access; no full-text protocol assessment is claimed.

## Confidential capability limits

The system now has a local bilateral signature and declared-inventory integrity primitive, but no registered confidential obligations, accepted-set completeness proof, confidential multilateral optimizer, private optimality/infeasibility proof, MPC computation, participant-authorized confidential round state machine, replay-safe clearing contract, confidential cash flow, selective disclosure, or independently verified confidential settlement receipt. The signature prototype cannot reveal a participant's undisclosed real-world obligations. The browser commitment and amount-cap proof experiments do not establish the missing properties. The central prover sees the witness for the current proof experiment; ledger-visible proof, commitment, cap, caller, and timing remain public.

The cryptographic architecture has not passed a comparative selection gate. Full IBM/Cao protocol text, equivalent-statement cryptographic benchmarks, broader commercial and competitor research, institutional interviews, independent cryptographic review, legal assessment, external security audit, and customer/pilot validation remain open. PFMI applicability to a future product requires qualified legal and institutional review. No global novelty, anonymity, private computation, private settlement, commercial adoption, or production security claim is made.

## Current external gates

Cloudflare free-tier eligibility cannot yet be verified through the connected billing scope. Independent API hosting, a new clearing contract/asset, end-to-end confidential Testnet settlement, external audits, customer discovery, public launch, and funding applications remain outstanding or require external review. The Vercel framework preset correction needs a production redeploy and route verification. No readiness score is assigned.
