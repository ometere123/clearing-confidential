# Upstream alignment

## Baseline and boundaries

The application foundation was fetched from the reference clone's `origin/main` at `a32bd52984b5949a0da6693bab698ec1acde8084`. The read-only clone's local `main` pointer is older at `8ff1677d646ed8ea9c50d972dad96e762082a228`; it was not used as the baseline. The available `origin/work` pointer `9531c61e8f010356fba4b68ffc8b4f766e7f6847` was inspected for context but not merged because the requested base is consolidated `main`. Clearing Confidential was at `51904a8dbfe1d63fca9d3448b6fb8937060c03d6` before alignment. Product merge `b989832c4c5b2c7db860b1867d7e9dd1dbd606fe` has both as parents and is pushed to `ometere123/clearing-confidential`; the original repository and its remote infrastructure remain read-only.

The product repository has an independent root package, `@clearing-confidential/*` workspace packages, a `clearing-confidential` CLI command, separate deployment manifests, and its own Testnet verifier evidence. Standard Clearing deployment manifests and hosted evidence are not present in the active product tree. Upstream provenance and full commit ancestry are retained through the merge parent; only the independent product's manifests and evidence are used by build or runtime paths.

## Active integration changes

- The full upstream Next.js application, API, optimizer, certificate verifier, SDK, CLI, Soroban contracts, docs, and QA structure are the application foundation.
- A Standard/Confidential selector uses the inherited workspace header and sign-in components. The public site header remains unchanged. `/app/confidential` states what is experimental and what is not implemented.
- The former commitment page is served under `/lab/confidential-commitment`; it is no longer the main application experience.
- The web app has no default hosted API origin. A rewrite is enabled only by `CLEARING_CONFIDENTIAL_API_ORIGIN` or by the local development default.
- Wrangler identifies `clearing-confidential-api` and binds local placeholder D1 identifiers. The package deployment command is disabled until independent infrastructure and free-tier eligibility are confirmed.
- `deployments/clearing-confidential-testnet.json` is the product manifest. Its settlement contract and token fields remain empty because no independent clearing settlement contract has been deployed.
- SDK online execution verification has no trusted settlement deployments by default. The existing Groth16 verifier address is kept separate and is not treated as a clearing or settlement contract.
- Upstream settlement receipts are not shown as confidential proof evidence. `/proof/*` clearly reports that no confidential settlement round has been completed.
- The manual release workflow builds a validation artifact only. It has no npm, Vercel, or Cloudflare publish step.
- Rust keeps the upstream Clearing, smart-account, and confidential verifier manifests in separate workspaces so their pinned Soroban SDK versions are preserved. CI names each manifest explicitly; it does not alter upstream SDK pins to force a single resolution.

## Repeating the upstream update

1. In the read-only reference clone, fetch `main` and record its exact SHA. In the product repository, update the fetch-only `clearing-upstream` remote. Its push URL is blocked.
2. Review the upstream commit range and the paths that changed. Do not copy upstream environment files, secrets, project IDs, deployment manifests, or service bindings into active product configuration.
3. Create a product branch and merge the fetched commit with `--allow-unrelated-histories` when ancestry has not yet been connected. Preserve the product parent and resolve conflicting research documents against the current CCC acceptance state.
4. Review deployment scripts and workflows. Run `node scripts/check-infrastructure-isolation.mjs`, the workspace tests, API checks, web build, docs checks, and visual regression at 390, 768, 1024, and 1440 pixels.
5. Update this file with the new baseline, changed paths, compatibility notes, and verification evidence before committing.

Never push a merge, release, or deployment commit to the original Clearing repository. Remote service deployment remains a separate product action and must use independently provisioned Testnet resources only.
