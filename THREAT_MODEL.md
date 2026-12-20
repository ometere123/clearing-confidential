# Threat model

This model covers three limited artifacts: a local recipient-encrypted envelope/commitment prototype, an off-chain bilateral acceptance and signed inventory prototype, and a synthetic amount-bound Groth16 experiment with a stateless Soroban verifier. It does not describe a deployed clearing protocol.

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
| MPC coalition | No MPC exists. | No threshold, corruption model, malicious security, abort policy or collusion guarantee exists. |
| Auditor | No selective disclosure facility. | No key or disclosure policy exists. |
| Key/device holder | Local prototype relies on recipient and sender processes/keys. | Endpoint compromise, key rotation and recovery are not handled. |

## Threats requiring design and tests

Cross-network or cross-contract replay; omitted/duplicated accepted obligations; forged/stale policies and balances; non-canonical scalars or invalid curve points; arithmetic wrap; circuit underconstraint; false optimum; stale state; double discharge; partial-lifecycle inconsistency; collusion; graph degree and topology inference; public amount/address/timing linkage; weak-commitment dictionary attacks; plaintext in logs, telemetry, browser state, backups or crash dumps; denial of service; key loss and recovery failure.

## Goals and limits

The envelope prototype provides authenticated ciphertext to a holder of the recipient private key and randomized salted commitments for local use. It does not authenticate the sender, establish legal obligation, hide parties from transport metadata, prove a computation or give forward secrecy after recipient-key compromise. The acceptance primitive verifies possession of Ed25519 signing keys and exact statement agreement. The participant's signed inventory detects mismatch with the submitted accepted-pair bundle; it cannot detect a liability omitted before the inventory was signed. Neither primitive is connected to clearing state or settlement.

The proof experiment establishes only that the witness amount is a 64-bit field value, is no greater than a public 64-bit cap, and hashes with a private blinding value to the public Poseidon commitment. The proof generator knows the witness. The deployed contract has no state transition. No clearing, authorization, accepted-set completeness, policy satisfaction, optimum, asset conservation or settlement claim follows.

## Evidence required for a future tier

Publish the exact statement/adversary model; audit circuit and setup; demonstrate hostile proof and state-transition tests; capture XDR, events, RPC/indexer, browser/network, database/object contents, logs, crash reports, video, exports, proof bytes and timing; run known-value/dictionary/linkage probes across repeated rounds; test key rotation/recovery, interruptions and abort behavior. Independent review is required before strong ZK or institutional privacy claims.
