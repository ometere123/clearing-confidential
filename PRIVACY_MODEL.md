# Privacy model

## Terms

- **Confidentiality at rest/in transit:** encryption restricts plaintext access to key holders; it does not prove a computation correct.
- **Commitment:** a binding digest can link later disclosure or proof to a value. Hiding depends on randomness and construction assumptions; unsalted low-entropy hashes are guessable.
- **Input privacy:** observers learn no more about inputs than declared leakage. A commitment alone does not provide computation privacy.
- **Computation privacy:** the solver/prover does not learn raw inputs; this requires a validated MPC, FHE, or suitable TEE design and threat model.
- **Zero knowledge:** a verifier learns no witness information beyond statement truth, subject to proof system, circuit, setup and implementation assumptions and other metadata leakage.
- **Anonymity:** observers cannot link actions/participants to identities under a stated adversary model. Encryption and ZK alone do not imply it.
- **Settlement privacy:** public ledger observers cannot see sensitive cash amounts/parties. Public Stellar transfers do not provide this guarantee.

## Current visibility by artifact

| Information | Local envelope creator | Envelope recipient | Public chain observer | Proof operator | Proof verifier |
|---|---|---|---|---|---|
| Envelope plaintext | Yes | After decrypt | Not submitted by this prototype | No remote service; local creator knows it | None |
| Ciphertext, ephemeral public key, salt/nonce | Yes | Yes if shared | Not submitted by this prototype | No remote service | None |
| Groth16 amount and blinding witness | The local circuit/proof operator knows it | Not supplied by the experiment | Not in proof statement | **Yes** | Not revealed by a valid proof under Groth16 assumptions |
| Commitment and cap | If generating the proof | Not an envelope function | **Yes** | Yes | **Yes** |
| Proof bytes, caller, contract, timing and fee | N/A | N/A | **Yes** | Yes | Yes |
| Settlement and obligation graph | No such flow exists | No such flow exists | No such flow exists | No such flow exists | No such flow exists |

## Signed acceptance and inventory prototype

`packages/privacy-core` now has an off-chain Ed25519 acceptance API. Each side signs the same salted obligation commitment, network passphrase, contract, asset, round identifier and epoch, obligation and policy versions, and last valid ledger. The participant signs an inventory of sorted commitment digests; the off-chain verifier checks its Merkle root, signature, freshness, and exact coverage against the supplied bilateral acceptance pairs. The prototype exposes participant keys, counterparties, commitment digests, and inventory counts to whoever receives the bundle. Its completeness assertion is only as truthful as the participant's own inventory declaration. No service, circuit, stateful Soroban contract, balance oracle, optimizer, or settlement consumes these signatures today.

The ZK property is only for witness values in this single synthetic circuit, conditioned on correct constraints and setup. The public commitment/cap may enable external inference; the proof system does not hide transaction identity or timing. The setup was performed by one local operator and is not independently reviewed. No production security claim is warranted.

## Future leakage inventory

Any public root, proof size, output amount, wallet address, contract invocation, transaction time, fee sponsor, asset, event, state transition, repeated-round graph, failure, network request, database index or audit disclosure can leak fields or enable linkage. Small cohorts and public amounts can reveal private invoices by subtraction. Graph degree/edge presence may deanonymize even if names are relabeled. Padding can reduce some inference only after a measured study; it does not guarantee anonymity.

## Required per-tier disclosure

For each future mode, state who sees accepted input set, ciphertext, commitments, topology, amounts, policies, solver witness, proof inputs, settlement outputs, timing and audit openings; identify collusion thresholds, key holders, operator role and omitted classes. Public residual transfers remain observable unless a separately validated confidential-cash protocol covers them.
