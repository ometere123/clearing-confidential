# Confidential round inventory contract (experimental)

The independently namespaced Soroban package `contracts/confidential-round` implements a pre-settlement round and accepted-obligation inventory. It is an architecture-independent protocol component; the production cryptographic architecture remains unselected.

## State and calls

`open_round` stores a sorted participant list with versioned policy commitments and an expiry ledger. Every listed account authorizes the same call. The policy root includes the Stellar network ID, this contract address, round ID, participant addresses, versions and commitments.

`register_obligation` requires the debtor's authorization and records only an obligation ID, debtor and creditor addresses, a commitment digest, a ciphertext digest, version and status. It does not accept or store invoice amounts, plaintext policy values or ciphertext. `accept_obligation` and `reject_obligation` require the named creditor and an exact current version. The current Testnet harness computes a salted SHA-256 obligation commitment and an authenticated X25519/HKDF-SHA-256/AES-256-GCM envelope off-chain; a creditor signs its recipient-key fingerprint with the same Ed25519 key used for the on-chain creditor authorization. The recipient opens the envelope and checks the commitment locally before digests are registered.

`preview_roots` computes two SHA-256 roots over the declared records in registration order: an inventory root over accepted, rejected and unresolved entries, and an accepted root over accepted entries only. Each root is bound to the network, contract, round, policy root and expiry. `seal_round` refuses unresolved proposals, checks caller-supplied roots against its state, then requires authorization from every listed participant to seal those exact roots. `cancel_round` likewise requires every participant; anyone may expire an open or sealed round after its expiry ledger.

The configured bound is 2–64 participants and up to 512 declared obligations per contract instance. Root ordering follows the on-chain registration sequence. The current interface has no append-after-seal or reopen transition.

## Guarantees and limits

The contract prevents a relayer from silently changing the participant/policy commitment set after round opening, changing an accepted on-chain record without a version change, omitting a record that was registered in this round from the computed roots, or sealing without every listed participant authorizing the exact roots. Duplicate IDs within a round, stale acceptance versions, unresolved proposals, expiry and mismatched roots fail closed. Four local Soroban host tests passed. Four separate three-wallet Testnet rounds were sealed against the deployed contract; the two latest rounds used encrypted synthetic obligations. Testnet RPC simulations rejected a wrong root, duplicate registration and stale acceptance; those failed calls were not submitted.

The inventory is complete only relative to the records that participants declared in this contract and the participant list they signed. It cannot detect obligations that an institution failed to declare. The contract does not validate that commitment digests are produced by a hiding scheme or that ciphertext hashes correspond to those commitments. Those links require authenticated client-side envelope construction and later proof verification.

Public observers see participant addresses, round timing, policy commitment digests, obligation IDs, ciphertext digests, acceptance/rejection status, record counts, transaction timing, and both roots. The encrypted commercial terms are never submitted to this contract, but this alone does not establish permanent confidentiality, operator-private computation, anonymity, or selective auditor disclosure. Participant wallet and host logs remain separate leakage surfaces.

The Testnet script uses throwaway X25519 recipient keys that exist only in process memory; it does not persist the envelope or key material. The synthetic invoice values are not recorded in the manifest. This harness demonstrates ciphertext creation, intended-recipient key authorization, local recipient opening and on-chain digest binding, but no institution key lifecycle or operator-private computation. The operator executing this harness sees the synthetic plaintext. The illustrative `native:XLM:stellar-testnet` label is signed in the off-chain acceptance statement; the contract does not store or bind an asset because it does not settle.

This contract does **not** verify a ZK proof, check canonical Clearing optimality or financial feasibility, authorize settlement outputs, maintain settlement nullifiers, transfer tokens, or produce a financial receipt. A sealed root is not a clearing certificate. No settlement amount is hidden by this component, and it must not be described as an end-to-end confidential clearing round.

## Validation and continuation

Four local Soroban tests cover bilateral acceptance, root binding across all declared entries, stale/duplicate/unresolved/tampered cases, debtor and all-participant authorization, contract-domain separation and expiry. The optimized 16,849-byte WASM (SHA-256 `4d770a0bf84edd97f807b9b2b34b704c1a80ff162aa1125bf9dbf017a2ba7feb`) is deployed on CCC Stellar Testnet at `CCHP6REGWBV3X2OJ26PBCLKRZTW2GWFGJU6NTAHJARZWBRNMIYKD6O4J`; exact txs, roots and charged fees are in `deployments/testnet-confidential-round.json`. The next integration must bind a proven Clearing result to these roots, policy versions, participants, network, asset, contract, round, expiry and outputs, then add replay-safe authorization and atomic Testnet settlement without exposing invoice plaintext.
