# Known limitations and unresolved research

This repository now inherits the Clearing application as its shared product foundation. It is not yet a confidential clearing system or a production release. The acceptance matrix tracks the unmet PRD requirements; this file summarizes the material limits.

## Implemented scope

- A local browser commitment demonstration hashes a domain-separated obligation preimage with a random salt. It uses synthetic values, sends nothing to an API, and proves no consent, truth, completeness, feasibility, optimality or settlement.
- A local X25519/HKDF-SHA-256/AES-256-GCM recipient envelope and an Ed25519-authenticated single-recipient wrapper have tamper, sender, recipient and context tests. They have no production key lifecycle or service integration; old ciphertext can be exposed if a recipient's long-term key is later compromised.
- A Circom/Groth16 amount-cap statement proves that a private synthetic integer is within 64-bit range, no greater than a public cap, and opens a public Poseidon commitment. Its local single-operator setup has no production ceremony claim.
- A stateless Soroban BN254 verifier experiment is deployed on Stellar Testnet. Valid proof succeeds; wrong cap, a changed valid-curve proof point and non-canonical field encodings fail. It contains no obligation state, replay protection, authorization, asset transfer, clearing logic or settlement receipt.
- A separate stateless BLS12-381 verifier for the same bounded weighted-subset experiment is also deployed on CCC Testnet. Its valid proof succeeds and altered proof/statement calls fail. One-run measurements put its simulated transaction budget at 63.393M instructions versus 34.009M for BN254. This remains a fixed-statement experiment, not a clearing protocol or a final architecture choice.
- The inherited optimizer and separate verifier provide a bounded exact reference for the documented discrete model. Existing synthetic cases through 12 participants and 18 obligations are differentially checked against a separate exhaustive traversal. They do not establish confidential computation or general large-network performance.
- The inherited Next.js application, Worker API, optimizer, verifier, contracts, SDK, CLI and documentation are the shared product foundation. The Standard/Confidential switch and research route are integrated. Standard mode has the inherited source, but end-to-end authenticated regression still needs CCC-specific fixtures.

## Cryptography, privacy and mathematics

- No production cryptographic architecture has been selected. Groth16/BN254, Groth16/BLS12-381, and an UltraHonk amount-cap prototype have experimental evidence, but they are not equivalent complete clearing statements. BLS uses BN254-derived Poseidon constants reduced into BLS Fr, a one-contributor setup, and one-run measurements, so its hash parameters and security ceremony are not production-ready. Bulletproofs, Halo2, STARK/zkVM, FHE, TEE and full hybrid alternatives remain open; MP-SPDZ so far has only single-host evidence.
- The current proof experiment does not hide its public cap, commitment, proof, caller, contract, transaction or timing. The prover sees the witness. It proves no participant, asset, policy, accepted-set, network, round, output or nullifier binding.
- The envelope prototype lacks audited participant key generation, authentication, rotation, revocation, recovery and selective auditor disclosure. It must not receive real financial data.
- A local Ed25519 layer can sign bilateral commitment acceptance and a participant-declared accepted-set inventory; it has no identity credential, service integration, on-chain enforcement, or proof of complete real-world books. It exposes public keys, counterparty relationships, digest lists and counts to bundle verifiers. No confidential multilateral optimizer, private feasibility/optimality certificate, MPC, distributed prover or operator-private computation exists.
- Stellar settlement amounts, addresses, timing and transaction metadata are public under the current integration. No confidential cash or confidential settlement mechanism has been implemented.
- There is no exact optimality proof for the broad constrained clearing problem. Unsupported discrete constraints must not be described as optimal; feasibility and optimality remain separate statuses.
- Drand tlock was tested with synthetic payloads on public Quicknet. Its future threshold signature makes decryption public after the target round. This can delay publication but cannot protect obligations over their full lifecycle or restrict post-round disclosure to an auditor. It is excluded as an invoice-confidentiality mechanism. No threshold auditor encryption, DKG/VSS, synchronized submission window, or cryptographically enforced disclosure policy is implemented.

## Security, scale and product limits

- No complete confidential round state machine, multi-party authorization, replay/nullifier handling, cancellation, dispute, expiry, recovery, selective disclosure or independently verifiable confidential receipt exists.
- Most specified hostile cases remain open: omitted/fabricated obligations, stale policy, unauthorized consent, duplicate discharge, balance manipulation, integer/field boundary faults, state replay, collusion, timing/linkage leakage and interrupted settlement.
- Candidate comparisons currently cover only fixed bounded statements. Groth16/BN254 and BLS12-381, and the UltraHonk experiment, do not yet establish a complete operator-private clearing statement. There are no repeated full-protocol p50/p95 measurements, independent-node communication results, proved peak-memory distributions or settlement throughput measurements. The Testnet budgets are simulated declared budgets, not actual VM instruction consumption.
- Local responsive QA and home-page upstream pixel comparison pass. The inherited authenticated app accessibility journey was not run because its upstream journey-wallet fixture is absent; no CCC-specific auth fixture has yet been created.
- The local Stellar Quickstart integration attempt failed before startup because Docker could not register an image layer due to storage exhaustion. No localnet integration result is claimed.
- The selected task environment has only one administrator/host and no second outbound identity or compute executor. A local container would still share the host and operator; an independent MPC trust boundary cannot be demonstrated here without separately administered, no-cost compute.
- No external cryptographic/security audit, legal assessment, clean-room reproduction, institutional interviews, pilot, revenue or validated pricing exists. No global novelty, anonymity, privacy, scale or market-adoption claim is made.

## Infrastructure limits

- All chain assets and accounts are on Stellar Testnet. Existing wallet seeds remain outside Git in restricted local storage. No real funds were used.
- The CCC Vercel project is independent. There is no hosted CCC API origin configured in the production application yet.
- Cloudflare subscription details are blocked by missing Billing Read scope. Read-only Workers event usage and D1 database listing work, but neither confirms the account plan nor remaining free-tier headroom. Cloudflare's current docs describe 100,000 Worker requests/day on Free, D1 Free limits of 5 million rows read/day, 100,000 rows written/day, 5 GB total and 10 databases, and SQLite-backed Durable Objects on Workers Free. Free-tier D1 limits reject queries when exceeded; a paid account can incur usage charges, and Workers Paid has a $5/month base charge. The Durable Objects pricing page identifies 2026-01-07 as the SQLite storage billing target date (no earlier). Since the account plan and headroom could not be verified, no Worker, D1, queue, storage or other Cloudflare resource was created. Existing resources belonging to Clearing or other work remain untouched. See `RESEARCH_REGISTER.md` R17.

See [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EVIDENCE_INDEX.md`](EVIDENCE_INDEX.md), and [`DEPLOYMENT_MANIFEST.md`](DEPLOYMENT_MANIFEST.md) for exact status and evidence.
