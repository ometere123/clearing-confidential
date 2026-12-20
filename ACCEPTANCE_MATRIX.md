# PRD acceptance matrix

Status meanings: **Done** means evidence exists and the stated requirement's scope is met; **Partial** means bounded evidence exists but a listed acceptance gate remains; **Open** means no adequate evidence exists; **Blocked** means a concrete permission, access, or external dependency prevents the requirement. This table is a review aid, not a product completion claim.

## Main requirements

| PRD requirement | Status | Evidence and remaining gate |
|---|---|---|
| 1. Independent repository, pinned upstream baseline, license, environment | Partial | Two-parent merge `b989832c4c5b2c7db860b1867d7e9dd1dbd606fe` integrates upstream `main` at `a32bd52984b5949a0da6693bab698ec1acde8084` and retains prior confidential parent `51904a8dbfe1d63fca9d3448b6fb8937060c03d6`; it is pushed only to the product repository. Local builds, package tests and visual parity pass. Run `50585809852` passed Rust, TypeScript/API, guard, contract-build, and localnet jobs but browser QA remained stuck in API startup; a detached-session fix is committed for rerun. A clean-workspace reproduction and external validation remain. |
| 2. Independent Testnet wallets, contract, services, credentials and manifest | Partial | Five new faucet-funded Testnet wallets and an independent stateless verifier are in the manifest. Separate Vercel production deployment `dpl_7zLvRFDSbmUa9VddezEC6A542Ni3` is `READY` for CCC commit `3adc6d47f443d5718c79324a31403de1fe00ed9d`; five representative inherited/confidential routes returned HTTP 200 through a temporary authenticated link, which was revoked. Vercel SSO remains enabled. No hosted API, Cloudflare database, queue, or proof service exists. |
| 3. Literature, market and originality research | Partial | Full Bottazzi et al. paper, CAP-0080, selected PFMI principles, Sub Rosa/OpenZeppelin/SPP source-level material and an initial claim chart are recorded. Pinned Rift public wallet/landing source snapshots were searched; they do not evidence a netting engine, but private/unlinked implementation remains unknown and technical delivery is not assessed. The IBM/Cao publisher abstract is read, but the subscription-only full chapter, broader commercial/legal work and systematic claim chart remain. No global novelty claim. |
| 4. Cryptographic evaluation and genuine on-chain proof | Partial | One Groth16 amount-bound circuit and Soroban BN254 verifier were built and exercised on Testnet. Valid proof succeeds; wrong cap, altered valid-curve proof point, non-canonical scalar and non-canonical G1 coordinate fail. No equivalent candidate comparison, independent setup, or full clearing proof. |
| 5. Mathematical specification and independent verification | Partial | A bounded discrete integer solver and separate exhaustive checker verify exact optimality/infeasibility on small synthetic rounds. No authenticated accepted set, general optimizer, ZK optimality proof, large-network parity, or independent external implementation exists. |
| 6. Threat model and genuine confidentiality | Partial | Visibility and trust assumptions for the envelope and proof spike are documented. No MPC, private computation, selective audit disclosure, complete leakage capture or end-to-end protocol. |
| 7. Confidential obligation and settlement protocol | Partial | Stateless proof verifier exists on Testnet. There is no obligation lifecycle, state machine, settlement adapter, asset movement or receipt. |
| 8. Usable product, API, contracts, SDK, CLI, docs | Partial | Clearing's actual Next.js application, API, optimizer, contracts, SDK, CLI, docs infrastructure, and QA are now the workspace foundation. The confidential route and mode switch are integrated; local product API and inherited standard workflows require full verification. No confidential round workflow or settlement UI is implemented. |
| 9. Scaling, benchmarks and reliability | Partial | Three synthetic search sizes (6/6, 8/12, 12/18 participants/obligations) and one small proof-generation/on-chain experiment are measured. No repeated timing distribution, memory, actual instruction-consumption or failure-recovery benchmark. |
| 10. Security and adversarial validation | Partial | Five Soroban host tests and actual Testnet failures for wrong public statement, changed valid-curve proof point, scalar equal to the field modulus and point coordinate equal to the base-field modulus. Most specified adversarial classes, financial state invariance, fuzzing, independent review and external audit remain. |
| 11. Customer discovery and funding readiness | Partial | Segments, discovery questions and funding hypotheses are documented; there are no interviews, prospects, pilots, LOIs, revenue or validated pricing. |
| 12. Identity, documentation and launch media | Partial | The original Clearing visual identity and application are the primary product foundation. Existing documentation/research and proof video are preserved. Same-runner hosted parity passed on five routes at four widths and axe checks passed on 19 pages at two widths in run `50594363087`. Its docs UI then used the wrong localhost port; a corrected local docs UI check passed and awaits hosted rerun. A product launch video, captions, presentation deck and full walkthrough remain. |
| 13. Continuous original and sanitized video evidence | Partial | Current guarded-contract recordings show valid proof, wrong-cap rejection, altered-proof rejection and both non-canonical encoding failures. A new 1080p original browser recording and captioned sanitized cut show the inherited application, synthetic commitment lab, and no-settlement status. These do not show obligation acceptance end-to-end, multi-wallet settlement authorization, clearing, or recovery. |
| 14. Modular future integration | Partial | Shared application source is integrated from the pinned upstream main commit, while confidential modules remain isolated and a versioned adapter shape is documented. No completed confidential adapter or end-to-end compatibility fixtures exist. Original repository is unchanged. |
| 15. Named docs and execution evidence | Partial | The required document set is present and being updated with measured results; complete research, repeated runs and all evidence remain open. |
| 16. Adversarial review and independent-review readiness | Partial | Initial internal review and explicit limitations are recorded. Full system review, resolution of all critical/high findings, external audit and legal review remain. |

## Detailed research and architecture gates

| PRD item | Status | Evidence / missing acceptance evidence |
|---|---|---|
| R01 Literature and IP | Partial | Full Bottazzi ePrint and selected PFMI principles read; the IBM/Cao chapter remains paywalled, broader secure-flow/ZK work and systematic claim chart remain. |
| R02 Candidate survey | Partial | Groth16 exercised; PLONK/UltraHonk, Bulletproofs, Halo2, STARK/zkVM, MPC, FHE and TEE not benchmarked on equivalent statements. |
| R03 Stellar capability | Partial | Testnet protocol 30, SDK/CLI pins, host bindings and real verifier calls recorded. Two non-canonical encodings are rejected; other hostile encodings, cost headroom, upgrade/governance and comparative verifier paths remain. |
| R04 Privacy validation | Partial | OpenZeppelin docs/source and SPP source inspected; preview circuits, audits and independently reproduced private-cash behavior remain. |
| R05 Math/crypto integration | Partial | Added a candidate root-arc circulation reduction and residual-potential conditions for a narrow continuous single-asset subproblem; a tiny 3-party exhaustive check matches direct net-debit enumeration and rejects nonoptimal zero flow. No comparison to the inherited optimizer, generalized proof, receipt disjunctions, aggregate budgets, indivisible branches, no-wrap bounds or full-model optimality is established. |
| R06 Institutional research | Open | No prospective-user interviews or recorded consent requirements. |
| C01 Groth16 baseline | Partial | Valid, wrong-cap and changed-valid-curve-point proof tests on Soroban/Testnet; local one-operator setup lacks independent ceremony provenance and broader vectors. |
| C02 PLONK/UltraHonk/zkVM | Open | No genuine comparable experiment. |
| C03 Pedersen/Bulletproofs | Open | No vetted construction or experiment. |
| C04 MPC | Open | No MPC framework benchmark or 3-node prototype. |
| C05 TEE/FHE | Open | No experiment; exclusions require documented comparison and cost/privacy basis. |
| Selection gate | Open | No comparative raw measurements or justified selected production architecture. |

## Detailed build, security, infrastructure and commercial gates

| PRD item | Status | Evidence / missing acceptance evidence |
|---|---|---|
| B05 authenticated obligation envelopes and commitments | Partial | `packages/privacy-core` now creates Ed25519 debtor/creditor signatures over one salted commitment and exact Testnet, contract, asset, round, epoch, obligation/policy version, and last-valid-ledger fields. Positive, mismatched-statement, expired, and wrong-key cases are unit tested. No production identity binding, policy/balance verification, service wiring, or on-chain authorization exists. |
| B06 versioned accepted-set/batch root | Partial | Participants can sign sorted commitment-digest inventories with domain-separated Merkle roots. The off-chain verifier checks duplicate rejection and exact coverage by supplied bilateral signatures and rejects stale or cross-round bundles. This does not prove a participant's real-world inventory was complete; no stateful on-chain root, authenticated status transition, or ZK/MPC completeness proof exists. |
| B07 confidential settlement witness and public statement | Partial | Amount/blinding witness and commitment/cap public signals in isolated circuit; no obligations, policy, outputs, root, nullifier or authorized settlement. |
| B08 encryption lifecycle | Partial | X25519/HKDF/AES-GCM prototype and format tests; no audit, participant key lifecycle, revocation, rotation or recovery. |
| B09 selective auditor disclosure | Open | No mechanism. |
| B10 threat matrix and leakage testing | Partial | Threat actors and observable proof/cap/caller/timing recorded; no end-to-end capture or inference probes. |
| B11 versioned clearing-round lifecycle | Open | No lifecycle state. |
| B12 clearing constraints and proof statement | Partial | The reference solver enforces its documented small integer budget, spend cap, reserve, receipt-floor, conservation and residual semantics. The on-chain circuit still only proves an amount is at most a public cap and opens a commitment; no signed authorization or ZK clearing proof exists. |
| B13 verifier binding, replay/state safety | Partial | Fixed VK embedded in stateless contract; no network/asset/epoch/root/policy/nullifier binding, key governance, duplicate prevention or protected state transition. |
| B14 asset settlement | Open | No settlement or asset transfers. |
| B15 distributed proving/MPC | Open | No MPC or distributed prover; current proof witness was known to local experiment operator. |
| B16 UI/SDK/receipt | Partial | Static identity, local commitment demo and Testnet evidence links; no participant workflow or verified receipt. |
| B17 parity and vector counts | Partial | Five host test cases plus one valid and four failed Testnet transactions. A deterministic 1,000-case small-round suite compares the solver with its separate checker; no 20-proof vector set, general optimizer parity or large-case suite exists. |
| B18 adversarial classes | Partial | Wrong public cap, a proof with C replaced by a different valid G1 point, public scalar equal to the BN254 scalar modulus, G1 coordinate equal to the base-field modulus, and incorrect public-input count are rejected. Remaining specified malformed, stale, replay, authorization, arithmetic and settlement cases untested. |
| B19 leakage probes | Partial | Public cap, commitment, proof, caller, contract and timing are identified; no XDR/event/indexer/log/browser/storage/round linkage capture. |
| B20 workload benchmarks | Partial | Three synthetic network sizes with 64, 4,096 and 262,144 complete assignments plus single proof and Testnet calls are measured; no repeated timing distribution, prover RSS, actual VM instruction count or MPC data. |
| B21 performance/usability hypotheses | Partial | One proof generated in 0.668 s and verification fits one invocation; one run only, no p95, UX progress/cancel or 12-party envelope. |
| B22 release gates | Partial | Actual valid and invalid proof transactions exist, including a tampered proof. There is no settlement receipt, independent key review, full security review, clean reproduction or audit. |
| I01 independent repository and CI | Partial | Independent repository and previous passing GitHub runs are recorded. Run `50590057560` passed Rust, TypeScript/benchmark, contract, infrastructure guards, actionlint, and real localnet integration. Browser failed because the separate runner lacked solver WASM; the workflow now downloads it from the Rust job. Full browser CI, branch protection and signed release remain unverified. |
| I02 Testnet wallets | Partial | Five unique Testnet wallets funded using official Friendbot and documented. No Test asset or secret-manager-backed deployment workflow. |
| I03 Cloudflare | Blocked | Read-only Workers usage and D1 metadata listing are available but do not establish the account plan or remaining free quota; subscription read requires unavailable Billing Read scope. Current Free limits and pricing were reviewed in R17. No product resources were created and existing Clearing-named resources were left untouched. |
| I04 Vercel/Render | Partial | Distinct Vercel project is linked to `ometere123/clearing-confidential`; deployment reports ready at `clearing-confidential-web.vercel.app`. No Render identity/resource or custom domain. |
| I05 CI/CD and namespace guards | Partial | Local repository, lockfiles, CI and Testnet safeguards exist; no hosted secrets, deploy identity, release, secret scan or full resource denylist in CI. |
| I06 free-only provisioning | Partial | No paid resources created. Cloud resources remain blocked by missing provider access. |
| D01 baseline/research | Partial | Reference, wallets, verifier and docs exist; full research and selection gate remain. |
| D02 private clearing core/product | Open | No clearing proof, exact auth binding, solver, service or SDK. |
| D03 private computation/cash/pilot | Open | No MPC, cash adapter or pilot. |
| D04 continued adversarial review | Partial | Narrow internal checks recorded; full matrix/release gates open. |
| M01 customer profiles | Partial | Target roles and use-case hypotheses documented; no verified institutions. |
| M02 discovery and pilots | Open | No actual outreach, interviews or candidate pilots. |
| M03 adoption and launch | Open | No beta, measured onboarding, launch or adoption. |
| M04 commercial sizing and funding | Partial | Pricing hypotheses and future budget categories recorded; no validated economics, TAM or funding submission. |

## Release evidence deliberately absent

No internally generated status substitutes for external cryptographic/security audit, qualified legal review, consented customer discovery, independent clean-room reproduction, production ceremony review, or owner approval to contact prospects, publish, or apply for funding. No item above claims production readiness.
