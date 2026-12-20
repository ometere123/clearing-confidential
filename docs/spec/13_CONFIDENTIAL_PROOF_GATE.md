# Confidential proof gate (experimental)

`contracts/confidential-proof-gate` is a stateful verifier-authorization module. It is separate from the inherited financial clearing contract and does not embed a candidate verification key. An experimental instance is deployed on CCC Stellar Testnet at `CBL7QNPINAGWK3735J4IIZHUDCBP45T2LG7K3GVCE344YIG3YO6V77FP`, configured to call the BLS12-381 Poseidon2 candidate verifier and the CCC inventory contract. This deployment is a research gate, not a clearing or settlement contract.

## Interface

- Constructor fixes the candidate verifier contract and inventory contract.
- `open_round(gate_round_id, inventory_round_id)` loads a sealed inventory round from the fixed inventory contract. It rejects missing, open, cancelled, expired or malformed state. Every listed participant authorizes the same call.
- The returned public domain tag is a canonical BLS12-381 Fr scalar derived by rejection sampling. Its hash input binds the Testnet network id, gate and verifier addresses, inventory contract and round id, gate round id, accepted and policy roots, ordered participants and expiry ledger.
- `verify_round(gate_round_id, proof, public_inputs)` checks the exact five-input candidate shape and domain tag, re-reads the inventory state, then requires every stored participant to authorize the exact proof and public-input call. It invokes the configured verifier's fail-closed `require_valid` method.
- A successful candidate verification stores a statement digest, consumes one nullifier for the accepted-root/policy-root pair, emits `ProofAuthorized`, and changes the gate round to `Verified`. The only state changed is this proof-authorization state.
- `cancel_round`, `expire_round`, `get_round`, `verifier` and `inventory_contract` expose lifecycle and configuration checks.

The matching `ConfidentialProofGateClient` v1 is exported from `@clearing-confidential/soroban` and re-exported by `@clearing-confidential/sdk`. It checks Stellar account signer sets and candidate proof encodings before constructing calls. See [`packages/stellar/README.md`](../../packages/stellar/README.md).

## Security scope

Seven local Soroban host tests include a cross-contract call to the actual `confidential-round` package with an injected verifier test double. Four SDK tests cover signer-set, proof encoding and public-input validation. The pinned WASM is 17,502 bytes (SHA-256 `1fb1f315b635edb52a1fa3e48d245b7213327b1a36b9e4d2d0af9bb883ec3fd1`) and was built with Stellar CLI v30.0.1, Rust 1.100.1 and Soroban SDK 30.1.0. On Testnet, three participants opened a gate round bound to a sealed inventory round; an existing proof with a changed context public input was rejected during RPC simulation with error 10 and was not submitted. Readback showed that the gate round remained Open with no statement digest or nullifier. All three participants then authorized cancellation, which persisted on chain. Deployment and transaction hashes/fees are in [`deployments/testnet-confidential-proof-gate.json`](../../deployments/testnet-confidential-proof-gate.json).

No proof has yet verified successfully through this deployed gate. The negative test used a fixed proof whose public input did not match the gate-derived domain. It demonstrates fail-closed rejection, not a successful clearing proof, privacy from the operator or settlement.

This gate does not establish accepted-set completeness beyond the inventory contract's declared records, and the current candidate circuit does not prove its private obligation/policy commitments correspond to each accepted inventory entry. All participants must inspect and authorize the exact proof call; this remains an explicit trust dependency. The gate has no asset parameter, settlement outputs, token transfer, residual obligation state or independently verifiable financial receipt. It is not confidential settlement.
