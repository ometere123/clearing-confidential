# @clearing-confidential/soroban

Soroban integration for Clearing: plan building, authorization preimages and checks, proof bundle v2 verification (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

## Experimental confidential-round interface (v1)

`ConfidentialRoundClient` exposes typed Soroban calls for the currently deployed inventory-only contract: open, register, accept/reject, preview roots, seal, cancel, expire and read a round. It validates 32-byte IDs/digests and sorts Stellar account participants by their raw Ed25519 key bytes to match the contract's order. Opening and sealing require exactly the participant signers read or supplied for that round.

```ts
import { ConfidentialRoundClient, TESTNET, Chain } from "@clearing-confidential/soroban";

const rounds = new ConfidentialRoundClient(new Chain(TESTNET), confidentialRoundContractId);
const roots = await rounds.previewRoots(relayer.publicKey(), roundId);
await rounds.sealRound(relayer, roundId, inventoryRootHex, acceptedRootHex, participantSigners);
```

This interface submits only participant/policy commitments, obligation IDs, commitment digests, ciphertext digests, roots and lifecycle calls. It has no settlement method, proof verifier, private optimizer, nullifier, token transfer or receipt. The implementation is an unaudited Testnet research API; do not treat a sealed inventory as a clearing certificate or use it for production funds.

## Experimental confidential-proof-gate interface (v1)

`ConfidentialProofGateClient` exposes typed open/verify/cancel/expire/read calls for the local proof-authorization contract. Opening fetches the gate's configured inventory contract, reads the selected round and requires the exact participant signer set. Verification checks five 32-byte public inputs, checks input zero against the gate's context-derived BLS Fr tag, validates the 96/192/96-byte proof encoding and requires all stored participants to authorize the exact proof call.

```ts
import { ConfidentialProofGateClient, TESTNET, Chain } from "@clearing-confidential/soroban";

const gate = new ConfidentialProofGateClient(new Chain(TESTNET), proofGateContractId);
await gate.openRound(relayer, gateRoundIdHex, sealedInventoryRoundIdHex, participantSigners);
// After a proof has been generated for the returned gate domain tag:
await gate.verifyRound(relayer, gateRoundIdHex, proof, publicInputs, participantSigners);
```

This package is not deployed. The SDK wrapper has tests against mocked RPC/client calls; its Soroban gate has separate local tests against the actual inventory contract with a test verifier. The candidate circuit still does not prove its private obligation and policy commitments derive from accepted records in the inventory root. The gate stores proof authorization only and does not transfer assets, verify financial outputs or issue a settlement receipt. Do not represent it as complete confidential clearing.
