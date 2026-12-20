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
