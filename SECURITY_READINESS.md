# Security readiness

No external cryptographic or security audit has been conducted. The code and deployment are research-only and must not process real obligations or funds.

## Current controls and gaps

| Area | Present evidence | Gap / release condition |
|---|---|---|
| Circuit | Amount and cap are each constrained to 64 bits; the private amount is constrained not to exceed public cap; commitment relation is Poseidon(amount, blinding). Hostile amount above cap fails witness generation. | Independent circuit review, ≥20 vectors, domain/network/asset/round and accepted-set binding, consent, policies, conservation and state relation are absent. |
| Setup and proof | Local single-operator Groth16 setup; valid proof passes off-chain and on Soroban. Mutated cap fails off-chain and on-chain. | Ceremony provenance and toxic-waste assumptions are not independently reviewed; no production key. No external soundness/zero-knowledge audit. |
| Soroban verifier | Fixed VK embedded in WASM; exact public-input count and canonical BN254 scalar/G1/G2 coordinate ranges are checked before host conversion. Changed statement and a different valid G1 point for proof C return false; scalar equal to r and coordinate equal to p are rejected. All four cases were submitted to the latest Testnet build and failed closed. No storage or asset mutation exists. | Other malformed/on-curve/subgroup encodings, fuzzing and differential review remain. No replay, state, network, asset, policy, accepted-root, nullifier or upgrade controls exist. |
| Signed acceptance prototype | Ed25519 debtor/creditor signatures bind one salted commitment to network, contract, asset, round/epoch, obligation/policy versions, and an expiry ledger; local Merkle inventories detect duplicates and omitted pairs relative to the declared inventory. Nine local tests pass. | Keys are not credentials and are not bound to Stellar accounts, organization identity, or a policy authorization. Completeness cannot be inferred for undisclosed real-world liabilities. No API, on-chain state, replay protection, or settlement consumes the signatures; independent review is required. |
| Confidentiality | Experimental proof hides amount from a verifier for a valid ZK proof under the specific Groth16/setup assumptions; commitment and cap are public. A local recipient envelope uses X25519/HKDF/AES-GCM. A bounded MP-SPDZ feasibility predicate ran under Rep3 and MASCOT. | Groth16 prover/operator knows the witness. MPC parties were co-located with inputs on one host, so the operator could inspect them; operator-private computation is not established. Public proof metadata is linkable. Envelope lacks sender authentication, lifecycle/recovery and audit; no component has independent review. |
| Arithmetic | `Num2Bits(64)` bounds amount and cap and comparator enforces `amount <= cap`. | No full money solver, conservation, balances, reserve/floor/budget semantics, signed arithmetic, accepted-set no-wrap proof or independent implementation. |
| Infrastructure | Testnet only, isolated public keys and verifier address, no paid services. | No hosted API, data store, secret manager, monitoring, CI deployment identity, backups or recovery drills. |
| Supply chain | Rust lockfile, npm lockfile, pinned compiler/proof toolchain, third-party license notices. | Clean-run provenance, build attestation, source review and dependency/security scanning remain. |
| External review | None. | Independent cryptographic and application security audits, legal/operational review and pilot gates remain. |

## Required adversarial acceptance

Test wrong root/asset/network/version/nonce/expiry; altered proof/public input; malformed points and non-canonical scalars; wrong verifier key; negative/wrapped values; duplicate/replayed identifiers; unauthorized/omitted obligations; invalid policies; false optimality/infeasibility; stale balance/policy; invalid nullifier; partial execution; malformed envelope; key rotation/revocation; service interruption; plaintext leakage; collusion; and recovery/cancellation. A future stateful implementation must prove that rejected calls leave authoritative financial state unchanged.

Current evidence covers a valid proof, changed cap, altered valid-curve proof point, non-canonical scalar, non-canonical G1 coordinate and wrong public-input count. The stateless contract has no financial state to mutate. Host tests and the Testnet experiment are not an audit. See [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md) and [`THREAT_MODEL.md`](THREAT_MODEL.md).
