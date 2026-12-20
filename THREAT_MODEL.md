# Threat model

This model covers limited artifacts: a local recipient-encrypted envelope/commitment prototype, an off-chain bilateral acceptance and signed inventory prototype, a synthetic amount-bound Groth16 experiment with a stateless Soroban verifier, a synthetic two-obligation weighted-optimality circuit, co-located MP-SPDZ runs, and a deployed Soroban proof-authorization gate. It does not describe a deployed clearing protocol.

## Assets

Future sensitive assets include invoice amount, payer/payee identity and relationship, asset, due date, reference, partial-payment terms, priority, liquidity caps/reserves/floors/budgets, consent and signing keys. Correctness and replay resistance of settlement transitions are also assets. The current experiment has only synthetic amount/blinding witness values, public proof inputs and a fixed verification key.

## Actors and observed information

| Actor | What is known or visible now | Trust or missing protection |
|---|---|---|
| Public chain observer | Contract and caller addresses, transaction timing/fees, proof bytes and public commitment/cap inputs. Public Testnet transactions are queryable. | No anonymity or settlement confidentiality. There are no settlement outputs in the experiment. |
| Other participant | A counterparty can verify both signatures on the same public commitment and round statement; the recipient sees its envelope after decrypting. | Local signatures do not prove a legal obligation, participant identity, asset ownership, real-world inventory completeness, policy approval, balance, or settlement. Public keys/counterparties and salted digests are visible to bundle recipients. |
| Local proof generator/operator | Knows the synthetic amount and blinding witness, generated proof and local setup. | It can observe all witness values used in this experiment. No private computation is claimed. |
| Proof verifier | Receives proof and public commitment/cap and checks the fixed relation. | Groth16 ZK is conditional on circuit correctness and setup assumptions. No independent setup/circuit review. |
| Infrastructure provider | No application service, database or proof worker has been deployed. | Any future host may observe request metadata or plaintext unless architecture and operations prevent it. |
| MPC coalition | A tiny MP-SPDZ feasibility program ran under Rep3 and MASCOT with three local processes. Inputs and processes share one host and the experiment operator can inspect them. | This does not establish production privacy or separate operator/participant trust. No clearing optimizer, authenticated accepted set, dropout recovery, public proof, end-to-end corruption study or deployment exists. Backend thresholds are framework assumptions, not guarantees for this co-located harness. |
| Auditor | No selective disclosure facility. | No key or disclosure policy exists. |
| Key/device holder | Local prototype relies on recipient and sender processes/keys. | Endpoint compromise, key rotation and recovery are not handled. |

## Threats requiring design and tests

Cross-network or cross-contract replay; omitted/duplicated accepted obligations; forged/stale policies and balances; non-canonical scalars or invalid curve points; arithmetic wrap; circuit underconstraint; false optimum; stale state; double discharge; partial-lifecycle inconsistency; MPC collusion beyond the selected threshold; malicious input shaping; selective abort/dropout; graph degree and topology inference; output inference; public amount/address/timing linkage; weak-commitment dictionary attacks; plaintext in logs, telemetry, browser state, backups or crash dumps; denial of service; key loss and recovery failure.

## Goals and limits

The envelope prototype provides authenticated ciphertext to a holder of the recipient private key and randomized salted commitments for local use. It does not authenticate the sender, establish legal obligation, hide parties from transport metadata, prove a computation or give forward secrecy after recipient-key compromise. The acceptance primitive verifies possession of Ed25519 signing keys and exact statement agreement. The participant's signed inventory detects mismatch with the submitted accepted-pair bundle; it cannot detect a liability omitted before the inventory was signed. Neither primitive is connected to clearing state or settlement.

The amount-bound proof establishes only that a synthetic amount is a 64-bit field value, is no greater than a public cap, and hashes with a private blinding value to a public Poseidon commitment. The separate weighted-subset proof establishes feasibility and lexicographic optimality only across four fixed subsets of two all-or-nothing obligations, three fixed participant slots, fixed weights 2 and 1, and values bounded at 200. The proof generator sees every witness. The weighted proof has not been verified on Soroban or Testnet. Neither circuit proves accepted-set completeness, legal participant identity, state freshness, settlement authorization, full Clearing parity, or asset movement.

The MP-SPDZ experiments establish only that three-party processes can evaluate one bounded feasibility relation under two framework protocols and a two-obligation weighted subset search under Rep3. The latter matched one canonical inherited optimizer fixture and revealed feasibility plus selected-edge bits. All input files and processes were on the same host; an operator with host access can inspect every input. No independent organizations, network separation, identity authentication, accepted-set protocol, ZK output proof, state transition or Testnet settlement was exercised. These results do not support an operator-confidentiality claim.

The proof gate reads the sealed round from an inventory-contract address fixed at construction, derives the circuit's BLS Fr domain input from network id, gate/verifier/inventory addresses, gate and inventory round ids, declared roots, ordered participants and expiry, then calls a configured verifier. It rechecks that inventory state remains sealed with the same roots and participants. Its one-time nullifier is keyed by the declared accepted root and policy root and would record proof authorization only. On Testnet, three participants opened a gate round and all three authorized a candidate proof call in RPC simulation; the fixed proof with an altered context was rejected by the nested verifier before transaction submission. State readback showed the round remained Open with no statement hash/nullifier, then the same participants cancelled the round in a confirmed transaction. No valid proof was accepted. The gate still does not prove that a candidate witness corresponds to each accepted record; no asset or balance state is mutated. Local host integration uses a verifier test double. These results establish a narrow Testnet failure/recovery path only, not operator privacy, accepted-set completeness, verified discharge or settlement.

## Evidence required for a future tier

Publish the exact statement/adversary model; audit circuit and setup; demonstrate hostile proof and state-transition tests; capture XDR, events, RPC/indexer, browser/network, database/object contents, logs, crash reports, video, exports, proof bytes and timing; run known-value/dictionary/linkage probes across repeated rounds; test key rotation/recovery, interruptions and abort behavior. Independent review is required before strong ZK or institutional privacy claims.
