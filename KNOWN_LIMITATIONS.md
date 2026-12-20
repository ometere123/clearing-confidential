# Known limitations and unresolved research

This repository contains an early research product checkpoint and one narrow on-chain proof experiment. It is not a clearing product or production release.

## Implemented scope

- A 716-constraint Circom/Groth16 statement proves that a private synthetic integer amount is in `[0, 2^64-1]`, no greater than a public 64-bit cap, and opens the public BN254 Poseidon commitment `Poseidon(amount, blinding)`. Amount and blinding are private witness fields; commitment and cap are public inputs.
- A fixed-key Soroban BN254 verifier with explicit canonical scalar and coordinate checks is deployed to Testnet. Valid proof succeeds; wrong cap, altered proof, a scalar equal to r and a coordinate equal to p fail on chain. The contract has no storage, obligation registration, authorization, asset transfer, settlement or replay state.
- A separate local library provides salted commitments and recipient encryption. It does not prove a computation or hide public ledger activity.

## Cryptography and privacy limits

- Groth16 is only an experimentally exercised candidate. Its local one-operator setup has no independently reviewed ceremony or production soundness/key-provenance claim. The contract and circuit have not had an external cryptographic audit.
- The public cap, commitment, proof, caller, contract, transaction and timing are visible. This experiment has no network, asset, participant, policy, accepted-set, epoch, output, or nullifier binding. It does not establish anonymity, private computation, confidential settlement or privacy from the operator who generated the witness.
- Non-canonical scalar and coordinate edge cases have been tested, but malformed on-curve/subgroup encodings, full adversarial vectors, timing/linkage and independent key governance have not been comprehensively tested.
- The recipient-envelope prototype has no sender authentication, audited key management, rotation/revocation/recovery workflow, or selective auditor disclosure. It must not receive real financial data.

## Mathematical, product and operational limits

- There is no obligation registry, consent protocol, optimizer, independent clearing verifier, accepted-set completeness rule, feasibility circuit or exact optimality/infeasibility proof. A cap check is not financial clearing.
- No MPC, FHE, TEE, distributed prover, confidential cash, balance/escrow verification, settlement adapter, asset movement, recovery workflow or receipt exists.
- No 3/6/12/25+ participant benchmark, competing proof-system benchmark, p50/p95, peak prover memory, actual VM instruction-consumption measurement or reliability test exists. The recorded resource instruction values are simulation budgets, not consumed instructions.
- No API, operational database, cloud environment, SDK, full CLI, customer workflow, independent reproduction, external audit, legal review, customer interview, pilot, verified pricing or adoption evidence exists.
- A live Testnet verifier recording and sanitized captioned copy exist. No video demonstrates obligation workflows, multi-wallet authorization, settlement, recovery or workload scaling because those features do not exist.
- Full IBM/Cao 2020 text, PFMI, broader literature, Rift implementation and systematic commercial research remain open. No global novelty, market-size, privacy, security, audit or scalability claim is supported.
- A Vercel static research site is live at https://clearing-confidential-web.vercel.app. Cloudflare billing-plan inspection requires additional connector scope, so no Worker, database or other Cloudflare resource was created. No paid resource or subscription was created.

See [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md) for requirement-by-requirement status and [`EVIDENCE_INDEX.md`](EVIDENCE_INDEX.md) for reproducible artifacts.
