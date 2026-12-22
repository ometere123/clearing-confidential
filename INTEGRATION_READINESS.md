# Integration readiness

## Current upstream baseline

The product workspace now uses the actual Clearing application source as its shared foundation. Its application baseline is `ometere123/clearing` `main` at `a32bd52984b5949a0da6693bab698ec1acde8084`, recorded as a merge parent alongside confidential research checkpoint `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`. The latest consolidated `main`, fetched and reviewed on 2026-12-20, is `e650d5c3ae2265a267596f0279a7ee22397b70ea`. A scoped source diff found no newer app, API, package, contract or root manifest changes; the upstream delta is mostly Clearing-specific operational evidence, service monitoring and a Testnet CSV workflow and is excluded to keep CCC infrastructure independent. Its generic QA signer decline injection was adopted into the QA-only signer and locally validated. The reference checkout at `/workspace/reference-clearing` remains read-only; all implementation changes belong to `ometere123/clearing-confidential`.

The imported MIT-licensed application includes the Next.js app and component system, Worker API, Rust optimizer, Soroban clearing and smart-account contracts, verifier, SDK, CLI, docs generators, integration scripts, and browser QA. Confidential research and artifacts remain in this repository. `UPSTREAM_ALIGNMENT.md` describes the import and repeatable update procedure; `THIRD_PARTY_NOTICES.md` retains licensing provenance.

## Separation and integration boundaries

- Standard mode retains the inherited Clearing workflows and routes.
- A selector in the inherited workspace header and sign-in screen leads to the experimental confidential information route. The public site header remains visually aligned with upstream. The selector does not imply that private clearing or settlement is available.
- Research-only commitment demonstrations remain under the inherited lab navigation.
- Confidential commitments/envelopes, optimization, proofs, verification, authorization, settlement, receipts, and user experience must remain separate modules with versioned interfaces.
- The experimental `confidential-proof-gate` is an isolated contract module with constructor-fixed verifier and inventory addresses. It reads and rechecks the sealed inventory round, then requires all participants to authorize one exact proof call. Earlier Testnet instances exercised context-bound candidate verification and replay rejection. A newer local integration registers the actual BN254 verifier, actual `confidential-round` contract and gate, creates/accepts/seals four synthetic records, and accepts the matching bounded proof; changed output, malformed proof and post-acceptance replay fail. Test authorization is mocked, the proof setup is single-contributor, and this fixed topology is not Testnet evidence. The experimental gate/SDK is not wired into the inherited API or interactive UI. Ciphertext/opening consistency, operator-private computation, general canonical semantics, settlement and receipts remain absent.
- API rewrites have no hosted Clearing default. Local API access is explicit, and active Worker configuration uses the `clearing-confidential` name and local-only D1 binding.
- The product manifest has no independent clearing settlement contract or token yet. Existing stateless Groth16 verifier deployments are research evidence only and cannot authorize clearing.
- The current bounded gate artifact is local-only and is not a deployment manifest entry. The actual local gate now requires and rechecks the sealed V2 root covering all four creditor assertions; the circuit proof is matched to four record IDs, amount commitments and three policy commitments in the current sealed inventory. This does not prove encrypted-ciphertext/plaintext equality or successful decryption, complete organization-wide inventory, general canonical tie behavior, operator-private computation or any live Testnet state.
- Remote Worker deployment is disabled until separate free-tier resources and credentials can be verified. No inherited deploy workflow is used to publish to standard Clearing.

## Compatibility work still required

The inherited solver and independent verifier are the baseline for differential fixtures. The confidential adapter must version its input/output schema, preserve exact units and objective semantics, and return `OPTIMAL`, `FEASIBLE_ONLY`, `INFEASIBLE`, or `UNKNOWN` without upgrading feasibility to optimality. It must reject unsupported constraints and bind accepted-set roots, policy versions, network, asset, round, outputs, and nullifiers as the eventual protocol requires.

Before a future integration review:

1. Generate at least 20 independent valid/invalid proof vectors and reproduce them from a clean checkout.
2. Differential-test all supported confidential cases against the inherited optimizer and verifier, including unsupported discrete policy cases.
3. Define and version the confidential API, SDK, CLI, contract, receipt, and adapter schemas.
4. Exercise replay, stale state, authorization, cancellation, recovery, and no-downgrade behavior against Testnet.
5. Rebase or merge the confidential work into a disposable checkout of the then-current upstream `main`, run its full CI, and report source conflicts and regressions.
6. Obtain independent cryptographic, financial-security, legal, and integration reviews before real funds or actual upstream integration.

## Present gate

Application-source alignment is implemented, and a local responsive/visual regression run passes against the pinned upstream home page at four viewport widths. TypeScript workspace tests, generated docs checks, infrastructure checks, and the inherited app production build pass. A local Quickstart attempt was blocked by Docker storage exhaustion before any chain process started. A local fixed-context proof now traverses the actual inventory lifecycle and state gate, but independent participant authorization, operator-private computation, a Testnet proof-to-inventory run, proof-bound asset settlement, receipts, hosted API isolation, a clean-room reproduction and a disposable latest-upstream integration rehearsal remain open. Hosted CI for the current checkpoint is being resolved. No changes have been pushed to the original repository; Vercel automatic Git deployments are disabled.
