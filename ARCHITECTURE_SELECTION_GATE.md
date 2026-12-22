# Cryptographic architecture selection gate

**Decision: open. No candidate has passed.** This gate is evaluated over a complete architecture (inputs, confidential computation, proof generation, verification, authorization, disclosure and settlement), not over a primitive or an isolated proof.

## Mandatory acceptance conditions

All conditions must pass before selecting a production architecture. Speed, proof size, or a successful Soroban pairing check cannot offset a failure.

1. **Operator privacy:** the clearing operator and each proof generator must not receive the complete plaintext obligation graph or policies. The design must state its corruption and collusion threshold, input-authentication assumptions, output leakage, abort behavior, and which individual machines can reconstruct a witness. A same-host multi-process experiment does not satisfy this condition.
2. **Canonical financial semantics:** for the declared supported domain, the proof or independently checkable certificate must preserve Clearing's priority-weighted discharge objective, total discharge secondary objective, cash-movement minimization, net receipt floors, spend caps, reserves, cumulative budgets, deadlines, partial/indivisible rules and exact integer arithmetic. Differential tests against the inherited optimizer and verifier must pass. Any unsupported case must return an honest non-optimal/unknown status.
3. **Complete authenticated input set:** bilateral acceptance, authenticated participant identity, policy versions, and an inventory-completeness mechanism must prevent an operator or participant from silently omitting, fabricating, duplicating or replaying an accepted obligation within the declared round. Completeness must be scoped to an institutionally authenticated inventory declaration; cryptography cannot establish facts outside that declaration.
4. **Exact statement binding:** every proof and authorization must bind the accepted-set root, participant and policy versions, network, contract, asset, round/epoch, validity window, settlement outputs, objective version and a replay-safe state identifier. A proof for one statement must not authorize a different statement or stale state.
5. **Arithmetic soundness:** all financial values and intermediate expressions need explicit integer bounds, range constraints and overflow proofs. Field wraparound must not admit a false financial result. Feasibility and optimality must be distinguished; optimality is claimed only for supported discrete branches and a verified certificate.
6. **Authorized atomic settlement:** independent participants must authorize the exact result, invalid proofs and stale/duplicate transitions must fail without financial state changes, and supported Testnet transfers must execute atomically. Public transfers must be described as public; confidential invoices do not imply confidential asset movements.
7. **Lifecycle confidentiality and disclosure:** ciphertext storage, access, recovery, key rotation, participant exit and auditor disclosure must be defined. Time release or threshold custody must not imply private computation and must not reveal invoices publicly after settlement unless that is the explicitly authorized policy. Disclosure already received cannot be cryptographically revoked.
8. **Security and operations:** security estimates for the proof system, curves, hash, MPC and transport must be sourced and reviewed together; setup and CRS provenance, implementation maturity, licensing, upgrade/recovery path, availability, DoS/abort handling and operational dependencies must be documented. The planning target is at least 128-bit classical security, consistent with NIST SP 800-57 Part 1 Rev. 5's projected minimum of 128 bits for data protected in 2031 and later. That NIST guidance is not itself a security estimate or approval of a pairing curve; lower published estimates cannot be silently treated as meeting the project target and need explicit cryptographic review before selection.
9. **Stellar feasibility:** the complete verifier and state transition must build against the pinned supported protocol, fit measured contract resource limits with headroom, and succeed on Testnet. Host-model costs alone do not satisfy this gate.

## Minimum comparative evidence

For each candidate that remains technically viable:

- run the same supported Clearing statement, witness distribution, input size, public outputs and privacy goal; report any unavoidable hash or encoding differences;
- run at least three clean proof-generation trials after warm-up, reporting median, p95, peak resident memory (including child processes), proof/public-input/key sizes and hardware/software versions;
- measure off-chain verification separately from actual Soroban verification, transaction resource use, fees and settlement latency;
- report setup or universal-SRS assumptions and provenance, security estimates, trust/collusion thresholds, communication bytes, participants required, dropout behavior and observable metadata;
- demonstrate valid and adversarially invalid workflows, including a changed input set, output, policy version, round and network;
- include a reproducible artifact, command, raw results and independent certificate check.

Comparisons with a different mathematical relation, commitment hash, disclosure policy, or verification target remain informative but are not a controlled winner comparison. No unmeasured item is inferred from a proof demo or candidate table.

## Current candidate gate status

| Candidate / composition | Evidence already available | Mandatory blockers |
|---|---|---|
| Groth16/BN254 | Bounded synthetic proof; local and Testnet verification; compact proof; invalid-statement rejection | Central prover sees witness; per-circuit setup provenance is one contributor; estimated curve security is below the 128-bit planning target; no accepted-set, full-output or state binding; not complete clearing. |
| Groth16/BLS12-381 | Same bounded circuit shape on Testnet; invalid proof and statement rejected | Central prover sees witness; setup is one contributor; current Poseidon constants are an experimental reduction from BN254; one-run comparison; no complete binding or settlement. Curve estimate alone does not establish system security. |
| UltraHonk | Five full-ZK proofs for the bounded relation; rejected non-optimal/infeasible cases; repeated local timings | No compatible Soroban verifier for the tested full-ZK flavor or on-chain cost. The published `ultrahonk_soroban_verifier` 0.1.1 targets Barretenberg 0.87 `UltraKeccakFlavor`, explicitly non-ZK, and says it provides no witness-hiding guarantee; it cannot be substituted for the tested ZK proofs. Universal KZG SRS provenance is unresolved; central prover sees witness; different commitment hash from Groth16. |
| MP-SPDZ Rep3 / MASCOT | Small private predicates and weighted subset search; repeated local results | All processes share one host/operator; no ZK output proof or Testnet authorization; the new contract authenticates a declared on-chain inventory but does not prove enterprise-wide input completeness or compose with MPC; frameworks have different corruption assumptions and are not a normalized architecture comparison. |
| MPC + ZK, threshold disclosure or other hybrid | Literature and component studies plus an architecture-independent stateful declared-inventory contract | No end-to-end private computation, independent compute domains, distributed proving, composition proof, complete adversarial model or measured Stellar settlement path. The contract does not make a central prover private. |

Therefore no architecture is selected. Next executable selection work is a standard BLS-field commitment hash and repeated controlled BN254/BLS comparison, plus a full-ZK-compatible Soroban verifier path for the same clearing statement. A published non-ZK UltraKeccak verifier is not a privacy-preserving substitute. Independent compute-domain work follows if a separately administered no-cost environment becomes available. Architecture-independent protocol work continues without treating any current verifier as the product verifier.
