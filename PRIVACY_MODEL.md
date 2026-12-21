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
| Weighted subset circuit obligation amounts/policies | The local circuit/proof operator knows them | Not supplied by the experiment | Not in the circuit statement | **Yes** | Not revealed by a valid proof under Groth16 assumptions; fixed participant topology and selected edges remain exposed |
| Commitment and cap | If generating the proof | Not an envelope function | **Yes** | Yes | **Yes** |
| Weighted circuit domain tag, obligation/policy commitments, selected bits | Yes | No real obligation exists | **Yes** in the Testnet verifier call; selected bits/commitments are public and synthetic | **Yes** | **Yes** |
| Proof bytes, caller, contract, timing and fee | N/A | N/A | **Yes** | Yes | Yes |
| Settlement and obligation graph | No such flow exists | No such flow exists | No such flow exists | No such flow exists | No such flow exists |

Canonical statement V2 is a local research artifact; it is not returned by the public Worker API and is not currently emitted as a Soroban event or receipt. Its serialized form contains the round context, sealed roots/counts, local verification labels, and public transfer addresses/amounts. It omits the invoice identifiers, per-invoice discharge and residual values, private policy values, snapshot hash and certificate hash. Because public transfers may equal or closely track invoice amounts, their addresses and values remain an inference channel. Existing Standard-mode API responses, events and receipts continue to expose Standard clearing data by design; they are not used as a confidential endpoint or confidential receipt.

At this checkpoint, the deployed Worker still has Cloudflare invocation logging enabled. Cloudflare documents that invocation logs capture request URL, headers and related metadata; cookie/auth-like values are heuristically redacted, but client IPs can remain. The deployment is only serving the inherited Standard API and no confidential witnesses or obligation plaintext are sent to it. A source configuration change now disables automatic invocation logs, enables query-string redaction and lowers trace sampling; it passed the isolated Worker dry-run and infrastructure guard, but is not effective until hosted CI and a new deployment complete. Keep confidential requests off this Worker until the deployed settings are rechecked.

For the latest Testnet inventory rounds, the contract emits no invoice plaintext or envelope bytes. It stores and exposes debtor/creditor addresses, commitment digest, ciphertext-envelope hash, statuses, counts and roots; transaction observers also see invocation timing, fee and participant relationship. The single script process handled all synthetic plaintexts and recipient private keys during the test. The recipient successfully decrypted its own synthetic payload, but the scenario did not create independent operator trust. A proof generator was not involved in these inventory-only rounds.

The off-chain signed statements contain the illustrative `native:XLM:stellar-testnet` asset label, but the inventory contract has no asset field and does not bind roots to an asset. That statement binding therefore must not be treated as an on-chain settlement-asset authorization.

## MP-SPDZ feasibility experiment visibility

In `experiments/mp-spdz`, each of three party processes reads its input values from a file and secret-shares them through the selected MP-SPDZ runtime. One relation reveals a feasibility bit. A second tests two fixed all-or-nothing obligations against the weighted/total/cash-movement objective and reveals feasibility plus selected-edge bits. For the recorded experiments, all party processes, input files, and the operator were on one machine. The host operator therefore had access to all raw inputs despite MPC protocol execution. The experiments do not establish the intended separation between organizations, nor do they hide the disclosed feasibility/selection outputs.

| Information | Party process | Co-located host operator | Other party through protocol | Public observer |
|---|---|---|---|---|
| Its local input pair | Yes | Yes (same-host file/process access) | Not directly disclosed by the MPC relation | No blockchain transaction exists |
| Other parties' input pairs | Not intentionally output by the program | Yes (same-host access defeats this boundary) | Not directly disclosed by the MPC relation | No blockchain transaction exists |
| Feasibility bit and selected-edge bits (weighted optimizer run) | Yes | Yes | Yes | No blockchain transaction exists |
| Obligation amounts | Each input owner | Yes (same-host file/process access) | Not intentionally disclosed by MPC; some counterparties know their own obligations | No blockchain transaction exists |
| Obligation identifiers, policy versions, identity and proof | Fixed public graph only; no identifiers beyond fixture order | Same fixed graph | Same fixed graph | No blockchain transaction exists |

This is a framework feasibility benchmark, not operator-private clearing. It has no authenticated commitment inventory, optimizer, output binding, public ZK proof, auditor disclosure, settlement, or independent deployment. The measured MPC modes and their trust assumptions are documented in `experiments/mp-spdz/README.md`; no production architecture is selected.

## Signed acceptance and inventory prototype

`packages/privacy-core` now has an off-chain Ed25519 acceptance API. Each side signs the same salted obligation commitment, network passphrase, contract, asset, round identifier and epoch, obligation and policy versions, and last valid ledger. The participant signs an inventory of sorted commitment digests; the off-chain verifier checks its Merkle root, signature, freshness, and exact coverage against the supplied bilateral acceptance pairs. The prototype exposes participant keys, counterparties, commitment digests, and inventory counts to whoever receives the bundle. Its completeness assertion is only as truthful as the participant's own inventory declaration. No service, circuit, stateful Soroban contract, balance oracle, optimizer, or settlement consumes these signatures today.

The research package also provides a sender-authenticated single-recipient envelope. The sender's Ed25519 signature covers the ciphertext, context, ephemeral key and a domain-separated fingerprint of the intended X25519 recipient key; the recipient verifies it before decryption and must supply the expected context instead of trusting envelope metadata. This prevents undetected ciphertext/context substitution for a recipient who already knows the expected sender key. It does not prove that this key belongs to a named organization, establish Stellar-account authorization, conceal the sender/context from a storage service, or provide forward secrecy against later compromise of the recipient's long-term key. There is no rotation, revocation, recovery, secure deletion, multi-recipient workflow, audit policy, or service integration. The plain envelope API remains unauthenticated.

The four-round Testnet inventory harness adds a round-bound creditor signature over the X25519 recipient-key fingerprint. Its debtors and creditors use the same Ed25519 seed material as their Testnet accounts, and on-chain registration/acceptance requires those corresponding Stellar addresses. Two later rounds used synthetic invoice-shaped plaintext in one script process: the creditor key binding, debtor envelope signature, recipient opening, salted commitment, and bilateral signatures were checked before submitting only the commitment and ciphertext digests. The temporary recipient keys and envelope were not persisted. This demonstrates authenticated data handling for synthetic inputs, not operator privacy: the script operator can observe the plaintext, the wallet owner controls all participant test keys, and the chain still exposes the participant graph, commitments, digests, roots, timing and fees. There is no long-term ciphertext storage or on-chain proof that the submitted digests correspond to the encrypted payload.

The ZK property is only for witness values in the synthetic circuits, conditioned on correct constraints and setup. In the weighted subset circuit, the domain tag, obligation and policy commitments, two selected-edge bits, and proof bytes are public; the fixed three-party topology is implicit in the circuit. The public commitment/cap in the earlier circuit may enable external inference. Neither proof hides transaction identity or timing, and the local proof generator learns every witness. The setups were performed by one local operator and are not independently reviewed. No production security claim is warranted.

The `trusted-openings` clearing-math bridge validates policy and accepted-obligation commitment openings against a sealed inventory, derives a canonical Clearing snapshot, and runs the inherited optimizer and verifier. A clean Testnet harness run consumed ephemeral synthetic openings and verified the canonical result. The process executing it saw every balance, limit, amount, weight and partial-payment rule. No operator privacy, MPC separation, zero-knowledge proof or settlement privacy follows from this path. Openings and salts were not retained in the manifest or repository.

The adapter now checks each accepted record against a supplied authenticated recipient envelope: it verifies the debtor signing key (derived from the on-chain debtor account), exact round context, envelope signature and canonical envelope hash against the sealed `ciphertext_hash`. It also verifies the creditor-signed recipient-key binding and v2 opening attestation over the exact network, contract, asset, round, versions, expiry, obligation ID, mutable inventory-record version, commitment digest and ciphertext digest. SDK `attestAcceptedObligationOpening` checks the accepted record and exact account endpoints, decrypts and validates the commitment, then returns only this signed statement. An honest participant client can attest to the opening it accepted; the adapter rejects substitution against that signature. This is not cryptographic proof of decryption or key possession because a signer may bypass the helper and sign a false assertion. The operator still receives every plaintext opening. No sound relation binds an arbitrary solver witness to the ciphertext and canonical result; this remains a single-process trusted-opening path.

## Context-bound proof-gate Testnet observation

The V1 gate experiment put a context-specific proof on chain after the proof generator had already seen its synthetic witness. The transaction exposed the gate and verifier contracts, proof points and public inputs, participant authorization addresses, timing, fee and state transition. The gate stored a public statement digest and nullifier; its source inventory contract exposes declared participant/root state. A fresh-context same-root proof was rejected in RPC simulation before submission. V2 was later deployed against the V2 inventory contract and read back its roots, counts and expiry; a context-altered proof was rejected before submission and the three participants cancelled the test round. No matching V2 proving key was available, so V2 has no positive proof result. Both gate generations remain fixed research relations: neither proves that private commitments match every accepted inventory entry nor that outputs match canonical Clearing, and neither transfers assets. The wallets were operated on one laboratory host, so this gives no independent-operator privacy evidence.

## Future leakage inventory

Any public root, proof size, output amount, wallet address, contract invocation, transaction time, fee sponsor, asset, event, state transition, repeated-round graph, failure, network request, database index or audit disclosure can leak fields or enable linkage. Small cohorts and public amounts can reveal private invoices by subtraction. Graph degree/edge presence may deanonymize even if names are relabeled. Padding can reduce some inference only after a measured study; it does not guarantee anonymity.

## Required per-tier disclosure

For each future mode, state who sees accepted input set, ciphertext, commitments, topology, amounts, policies, solver witness, proof inputs, settlement outputs, timing and audit openings; identify collusion thresholds, key holders, operator role and omitted classes. Public residual transfers remain observable unless a separately validated confidential-cash protocol covers them.
