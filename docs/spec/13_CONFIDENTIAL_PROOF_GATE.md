# Confidential proof gate (experimental)

`contracts/confidential-proof-gate` is a stateful verifier-authorization module. It is separate from the inherited financial clearing contract, does not embed a candidate verification key, and is not deployed.

## Interface

- Constructor fixes the candidate verifier contract and inventory contract.
- `open_round(gate_round_id, inventory_round_id)` loads a sealed inventory round from the fixed inventory contract. It rejects missing, open, cancelled, expired or malformed state. Every listed participant authorizes the same call.
- The returned public domain tag is a canonical BLS12-381 Fr scalar derived by rejection sampling. Its hash input binds the Testnet network id, gate and verifier addresses, inventory contract and round id, gate round id, accepted and policy roots, ordered participants and expiry ledger.
- `verify_round(gate_round_id, proof, public_inputs)` checks the exact five-input candidate shape and domain tag, re-reads the inventory state, then requires every stored participant to authorize the exact proof and public-input call. It invokes the configured verifier's fail-closed `require_valid` method.
- A successful candidate verification stores a statement digest, consumes one nullifier for the accepted-root/policy-root pair, emits `ProofAuthorized`, and changes the gate round to `Verified`. The only state changed is this proof-authorization state.
- `cancel_round`, `expire_round`, `get_round`, `verifier` and `inventory_contract` expose lifecycle and configuration checks.

The matching `ConfidentialProofGateClient` v1 is exported from `@clearing-confidential/soroban` and re-exported by `@clearing-confidential/sdk`. It checks Stellar account signer sets and candidate proof encodings before constructing calls. See [`packages/stellar/README.md`](../../packages/stellar/README.md).

## Security scope

Seven local Soroban host tests include a cross-contract call to the actual `confidential-round` package with an injected verifier test double. Four SDK tests cover signer-set, proof encoding and public-input validation. The contract WASM builds with the pinned Stellar CLI v30.0.1 and is not deployed.

This gate does not establish accepted-set completeness beyond the inventory contract's declared records, and the current candidate circuit does not prove its private obligation/policy commitments correspond to each accepted inventory entry. All participants must inspect and authorize the exact proof call; this remains an explicit trust dependency. The gate has no asset parameter, settlement outputs, token transfer, residual obligation state or independently verifiable financial receipt. It is not confidential settlement.
