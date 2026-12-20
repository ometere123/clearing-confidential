# Confidential proof gate (experimental)

`contracts/confidential-proof-gate` is a stateful verifier-authorization module. It is separate from the inherited financial clearing contract and does not embed a candidate verification key. V2 is deployed on CCC Stellar Testnet at `CBMCUPYYQIL4X5DJIK6M245OHP7MBJYW62Z67EQVCPKVM6TYMLT3U5XF`, linked to the independent inventory contract `CC4LX2C65H4OFMSSNTDNRWHXANSOWWMGJZG3SQUYRHSP2J3MQBPOVTFH` and BLS12-381 verifier `CDGDQ47CLFVMFHUPZSSVOQPZOULT5U6TU3ZSM26SKHDJ7QXZ5SFUCBAT`. It is a research gate, not a clearing or settlement contract.

## Interface

- Constructor fixes the candidate verifier contract and inventory contract.
- `open_round(gate_round_id, inventory_round_id)` loads a sealed inventory round from the fixed inventory contract. It rejects missing, open, cancelled, expired or malformed state. Every listed participant authorizes the same call.
- The deployed v2 gate returns a canonical BLS12-381 Fr scalar derived by rejection sampling. Its domain tag binds the Testnet network id, gate and verifier addresses, inventory contract and round ids, gate round id, complete inventory root, accepted and policy roots, declared and accepted counts, ordered participants and expiry ledger.
- `verify_round(gate_round_id, proof, public_inputs)` checks the exact five-input candidate shape and domain tag, re-reads the inventory state, then requires every stored participant to authorize the exact proof and public-input call. It invokes the configured verifier's fail-closed `require_valid` method.
- A successful candidate verification stores a statement digest, consumes one nullifier for the accepted-root/policy-root pair, emits `ProofAuthorized`, and changes the gate round to `Verified`. The only state changed is this proof-authorization state.
- `cancel_round`, `expire_round`, `get_round`, `verifier` and `inventory_contract` expose lifecycle and configuration checks.

### Deployed interface v2

The gate stores the complete sealed inventory root and declared/accepted counts in the gate round, includes them in the V2 domain tag and replay nullifier, and compares them on every verification call. Opening rejects a missing inventory root or accepted count greater than declared count. Regression coverage mutates the stored root and each count after opening and expects verification to fail before changing gate state. The SDK response type is versioned to v2 and validates these fields. Deployment parameters and exact transaction evidence are in [`deployments/testnet-confidential-proof-gate-v2.json`](../../deployments/testnet-confidential-proof-gate-v2.json).

The v2 nullifier includes inventory, accepted and policy roots. This improves state binding and replay identity; it still does not bind the proof's remaining public inputs to these roots or to an authorized clearing result. The stored `statement_hash` hashes the submitted proof and public inputs after the configured verifier accepts them; it is not a canonical settlement statement or proof of an output transfer plan.

The matching `ConfidentialProofGateClient` v2 is exported from `@clearing-confidential/soroban` and re-exported by `@clearing-confidential/sdk`. It checks Stellar account signer sets, candidate proof encodings, root lengths and count consistency before constructing calls. See [`packages/stellar/README.md`](../../packages/stellar/README.md).

## Security scope

The deployed V2 WASM is 18,513 bytes (SHA-256 `6b2f1aaebff756b2ef5e22e5e2b236074ecbaa5d151e98da4c960777370622ec`); its exact upload and deployment hashes are in the manifest. On Testnet, three participants opened a gate round and the stored inventory/accepted/policy roots, counts and expiry matched the sealed inventory. A proof with altered context was rejected during RPC simulation with error 10 and was not submitted. Readback showed the gate remained Open with no statement hash or nullifier; all three participants then cancelled it on chain. No positive proof was generated for the V2 context. The earlier v1 experiment and its different WASM/transactions remain documented at [`deployments/testnet-confidential-proof-gate-v1.json`](../../deployments/testnet-confidential-proof-gate-v1.json).

No proof has verified successfully through that original V2 gate. A later separate V2 gate was deployed with the recovered exact-key verifier and accepted a context-bound synthetic proof; same-root replay was rejected in simulation. Its evidence is in [`deployments/testnet-confidential-proof-gate-v2-key-v1.json`](../../deployments/testnet-confidential-proof-gate-v2-key-v1.json). Neither gate establishes a clearing proof, privacy from the operator or settlement.

This gate does not establish accepted-set completeness beyond the inventory contract's declared records, and the current candidate circuit does not prove its private obligation/policy commitments correspond to each accepted inventory entry. All participants must inspect and authorize the exact proof call; this remains an explicit trust dependency. The gate has no asset parameter, settlement outputs, token transfer, residual obligation state or independently verifiable financial receipt. It is not confidential settlement.
