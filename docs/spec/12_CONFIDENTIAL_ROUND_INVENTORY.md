# Confidential round inventory contract (experimental)

The independently namespaced Soroban package `contracts/confidential-round` implements a pre-settlement round and accepted-obligation inventory. It is an architecture-independent protocol component; the production cryptographic architecture remains unselected.

## State and calls

`open_round` stores a sorted participant list with versioned policy commitments and an expiry ledger. Every listed account authorizes the same call. The policy root includes the Stellar network ID, this contract address, round ID, participant addresses, versions and commitments.

`register_obligation` requires the debtor's authorization and records only an obligation ID, debtor and creditor addresses, a caller-provided commitment digest, a ciphertext digest, version and status. It does not accept or store invoice amounts, plaintext policy values or ciphertext. `accept_obligation` and `reject_obligation` require the named creditor and an exact current version.

`preview_roots` computes two SHA-256 roots over the declared records in registration order: an inventory root over accepted, rejected and unresolved entries, and an accepted root over accepted entries only. Each root is bound to the network, contract, round, policy root and expiry. `seal_round` refuses unresolved proposals, checks caller-supplied roots against its state, then requires authorization from every listed participant to seal those exact roots. `cancel_round` likewise requires every participant; anyone may expire an open or sealed round after its expiry ledger.

The configured bound is 2–64 participants and up to 512 declared obligations per contract instance. Root ordering follows the on-chain registration sequence. The current interface has no append-after-seal or reopen transition.

## Guarantees and limits

The contract prevents a relayer from silently changing the participant/policy commitment set after round opening, changing an accepted on-chain record without a version change, omitting a record that was registered in this round from the computed roots, or sealing without every listed participant authorizing the exact roots. Duplicate IDs within a round, stale acceptance versions, unresolved proposals, expiry and mismatched roots fail closed. These are contract-level properties tested in the local Soroban host model.

The inventory is complete only relative to the records that participants declared in this contract and the participant list they signed. It cannot detect obligations that an institution failed to declare. The contract does not validate that commitment digests are produced by a hiding scheme or that ciphertext hashes correspond to those commitments. Those links require authenticated client-side envelope construction and later proof verification.

Public observers see participant addresses, round timing, policy commitment digests, obligation IDs, ciphertext digests, acceptance/rejection status, record counts, transaction timing, and both roots. The encrypted commercial terms are never submitted to this contract, but this alone does not establish permanent confidentiality, operator-private computation, anonymity, or selective auditor disclosure. Participant wallet and host logs remain separate leakage surfaces.

This contract does **not** verify a ZK proof, check canonical Clearing optimality or financial feasibility, authorize settlement outputs, maintain settlement nullifiers, transfer tokens, or produce a financial receipt. A sealed root is not a clearing certificate. No settlement amount is hidden by this component, and it must not be described as an end-to-end confidential clearing round.

## Validation and continuation

Four local Soroban tests cover bilateral acceptance, root binding across all declared entries, stale/duplicate/unresolved/tampered cases, debtor and all-participant authorization, contract-domain separation and expiry. The Testnet-compatible WASM build and live deployment are separate acceptance steps; only a Testnet manifest and observed transactions can establish those steps. The next integration must bind a proven Clearing result to these exact roots, policy versions, participants, network, asset, contract, round, expiry and outputs, then add replay-safe authorization and atomic Testnet settlement without exposing invoice plaintext.
