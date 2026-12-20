# Clearing Confidential roadmap

This roadmap tracks the current inherited Clearing application and confidential extension. Acceptance status and evidence live in [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md); this file does not mark a phase complete without the evidence that acceptance requires.

## Current checkpoint

- [x] Merge the consolidated Clearing `main` baseline into the independent CCC repository with upstream ancestry and retain the previous CCC history.
- [x] Make the inherited Clearing application and workspace the product foundation; add the experimental mode entry using inherited components.
- [x] Preserve the existing Groth16 verifier experiment, bounded optimizer, research, Testnet wallets and evidence.
- [x] Add locally tested bilateral acceptance and signed inventory primitives, with their trust and completeness limits documented.
- [x] Deploy the inherited app through the separate Vercel project and verify representative inherited/confidential routes. Current verified deployment is `dpl_7zLvRFDSbmUa9VddezEC6A542Ni3` for commit `3adc6d47f443d5718c79324a31403de1fe00ed9d`.
- [x] Finish hosted CI for the weighted verifier changes. Run `50603112456` passed contract, guards, actionlint, Rust tests/Clippy, TypeScript/API, localnet, same-runner upstream parity, accessibility and docs UI.
- [x] Record the bounded full-ZK UltraHonk/Noir experiment with five valid proofs and three negative cases. Its off-chain EVM-target evidence keeps it in the candidate set but does not establish Soroban compatibility or select an architecture.
- [x] Add a modular stateful proof gate that reads and rechecks a sealed inventory round, binds the BLS Fr context tag, requires all participant proof-call authorizations, and consumes a one-time root/policy nullifier. Seven local Soroban host tests pass, including invocation of the actual inventory contract. Two experimental instances are deployed on CCC Testnet; one context-bound synthetic proof was accepted and same-root replay was rejected. The circuit still does not establish accepted-record-to-proof linkage or settlement.

## 1. Upstream alignment and isolated operations

- [x] Pin the exact upstream `main` baseline and record the inspected `work` commit.
- [x] Complete a hosted production deployment using the independent CCC Vercel project.
- [x] Investigate the 404 with an authorized temporary access path, revoke that link immediately, and correct the Vercel framework preset without changing SSO.
- [x] Redeploy after the framework preset correction and verify representative inherited/confidential routes through a temporary authenticated path; revoke the link after use.
- [ ] Verify API runtime isolation when the independent CCC API is deployed.
- [ ] Add a repeatable upstream refresh rehearsal against a disposable reference checkout; record changed paths and conflicts without pushing upstream.
- [ ] Obtain read-only verification that free-tier Cloudflare resources are available before provisioning anything. If unavailable, retain local Worker/D1/DO execution and record the concrete gate.
- [ ] Add automated checks for all imported release scripts and workflows against CCC-only resource identifiers and Testnet endpoints.

## 2. Research and architecture selection

- [x] Read the full official PFMI source and record the sections reviewed and SHA-256.
- [x] Obtain and read the full IBM/Cao FC 2020 paper, including formulation, protocol, security analysis and appendices; record its proof measurements and exact privacy/objective limits.
- [ ] Complete primary-source review of confidential multilateral netting, commercial systems, Stellar ecosystem work, selective disclosure, auditability and institutional controls.
- [ ] Extend the measured MP-SPDZ predicate to canonical Clearing constraints and compare viable private-computation/proof designs on equivalent exact statements. Preserve versions, hardware, parameters, measurements and failed runs.
- [ ] Compare proof generation, memory, proof size, verification resources, setup assumptions, data privacy and Stellar fit before selecting a clearing architecture.
- [ ] Document why nonviable FHE, TEE, MPC, STARK/zkVM and proof candidates fail or remain open; do not infer private computation from a proof-of-knowledge demo.

## 3. Mathematical and confidential clearing protocol

- [x] Retain the inherited optimizer, certificate verifier and bounded independent integer reference model.
- [x] Add a canonical adapter that calls the inherited optimizer and separate verifier; add explicit counterexamples for weighted-vs-tier objective and net-vs-gross receipt semantics.
- [x] Add focused canonical tests for inherited deadline-v1 weight derivation and partial versus indivisible discharge. Broader generated parity across policies, capacities, statuses and arithmetic bounds remains open.
- [x] Specify the current Ed25519 statement and participant inventory prototype with exact round, network, asset, contract, policy and expiry binding.
- [x] Implement an experimental stateful Soroban round inventory with commitment-only obligation registration, bilateral acceptance, all-participant root sealing, cancellation and expiry; four local host tests pass. It does not validate commitment hiding or settle assets.
- [ ] Define a canonical obligation/policy schema, bilateral acceptance and participant identity binding.
- [ ] Integrate the on-chain declared-inventory root with the off-chain accepted-obligation schema and specify what participant signatures can and cannot attest about undisclosed obligations.
- [ ] Build seeded and adversarial differential parity fixtures for canonical weights, net receipt floors, reserves, balances, deadline-derived weights, indivisible branches, unsupported statuses and arithmetic bounds. The adapter currently has only flagship/malformed and two targeted divergence tests.
- [ ] Build independent feasibility and bounded optimality checks, with explicit unsupported optimization classes and discrete arithmetic bounds.
- [ ] Select and implement a privacy architecture that protects obligation inputs from the clearing operator, or report why the available evidence does not establish that property.
- [ ] Add authenticated encryption, participant key lifecycle and authorized selective disclosure only after their threat model and recovery behavior are specified.

## 4. Soroban authorization and Testnet settlement

- [x] Preserve the stateless Groth16 amount-cap verifier experiment and its positive and negative Testnet evidence.
- [x] Build and deploy the experimental confidential-round WASM to Testnet under independent CCC wallets. Four participant-authorized rounds are recorded with Horizon-confirmed transactions, exact roots and fees; the latest two register encrypted synthetic obligation envelopes after recipient opening and signature checks.
- [x] Add a stateful verifier-composition contract and verify its inventory-contract call path with local Soroban integration tests. It remains a proof-authorization research component; Testnet context-bound proof acceptance and replay rejection are recorded, while no asset transfer has occurred.
- [ ] Bind verified Clearing outputs to the stateful round's exact roots, policy versions, network, asset, participants and expiry; the current contract only seals declared roots and does not move assets.
- [ ] Enforce participant authorization, stale-version rejection, nullifier/replay protection, duplicate discharge prevention and fail-closed cancellation/recovery.
- [ ] Test proof and authorization failures against unchanged financial state on a disposable local Stellar network.
- [ ] Deploy only to Stellar Testnet from independent CCC wallets, using an independent settlement asset if required and no real funds.
- [ ] Demonstrate a complete multi-participant private-obligation round, proof verification, wallet authorization, atomic settlement and independent receipts. Record actual transaction hashes and disclosure limits.

## 5. Inherited product integration

- [x] Inherit the Clearing application shell, routes, UI system, API/Worker, optimizer, verifier, Soroban code, SDK, CLI and docs infrastructure.
- [x] Add an honest experimental confidential route and preserve the prior commitment lab under a development/lab path.
- [ ] Implement a usable Standard/Confidential workflow without changing Standard behavior or representing experimental features as ready.
- [x] Add versioned confidential inventory client v1 to the inherited Soroban SDK and a read-only Testnet round-inspection CLI command.
- [ ] Add confidential API endpoints and interactive participant workflows with compatibility fixtures against inherited Clearing schemas.
- [ ] Add authorized disclosure settings, verifiable receipts and recovery UI after protocol support exists.
- [ ] Run automated parity and accessibility checks across desktop, tablet and mobile on every inherited application change.

## 6. Security, performance and operational evidence

- [x] Pass current local package, Rust, documentation, isolation, visual, accessibility and mutation-safety checks; preserve their exact scope in status/evidence.
- [x] Record hosted GitHub Actions run `50603112456`, which passed contract, guards, actionlint, Rust/Clippy, TypeScript/API, localnet, browser parity/accessibility and docs UI jobs for the weighted Groth16 verifier changes.
- [ ] Add automated, pinned and reproducible CI execution for the separate UltraHonk experiment, or document a concrete dependency blocker and keep it isolated from default CI if its SRS download or resource profile is unsuitable.
- [ ] Run local network authorization and settlement acceptance once container storage is available; last attempt stopped before startup with Docker `no space left on device`.
- [ ] Add malformed input, omitted/fabricated/duplicated obligation, hostile policy, stale state, compromised key, collusion, interruption and recovery tests.
- [ ] Benchmark 3/6/12/25/50 participant workloads and larger feasible cases with repeat runs, memory/communication data, on-chain resource use and raw artifacts.
- [x] Capture continuous 1080p evidence of Testnet-confirmed encrypted synthetic obligation acceptance, three-wallet round opening/sealing, and simulated invalid-root/duplicate/stale rejection; preserve original, captioned video, VTT and machine receipts.
- [ ] Capture live proof generation, product wallet-interface authorization, asset settlement and recovery after those protocol components exist.
- [ ] Complete an internal adversarial review; record independent cryptographic/security audit as an external requirement.

## 7. Institutional, commercial and integration readiness

- [ ] Complete consent-based discovery with actual participants before claims about market fit or pricing.
- [ ] Assess legal, accounting, data retention, default, settlement finality and applicable PFMI questions with qualified institutional and legal reviewers.
- [ ] Update market, funding hypotheses, budget and pilot plan from validated evidence. Do not submit funding applications without owner authorization.
- [ ] Rehearse integration from a clean checkout against the latest upstream Clearing main; publish API/schema conflicts, migrations and regression results.
- [ ] Maintain a final review package with exact source baseline, contracts, environment separation, benchmark reproduction and unresolved dependencies.

## Immediate next actions

1. Extend the canonical proof statement and compare verifier options on Soroban; independently review UltraHonk SRS provenance and verify through an independent implementation.
2. Extend MPC/proof generation across separately administered hosts so the operator does not learn the complete witness; measure collusion, dropout, communication and output leakage.
3. Extend the circuit to prove completeness and exact linkage to accepted inventory and canonical Clearing policies/outputs; then add proof-bound atomic Testnet asset settlement and independently verifiable receipts.
