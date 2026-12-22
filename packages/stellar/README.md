# @clearing-confidential/soroban

Soroban integration for Clearing: plan building, authorization preimages and checks, proof bundle v2 verification (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

## Experimental confidential-round interface (v2)

`ConfidentialRoundClient` exposes typed Soroban calls for the inventory-only contract: open, register, accept/reject, preview roots, seal, cancel, expire and read a round. The v2 ABI adds bounded inventory-page reads and a client method that fetches every declared record from a sealed round, rejects duplicate or incomplete pages, and compares counts and root values with the sealed snapshot. It validates 32-byte IDs/digests and sorts Stellar account participants by their raw Ed25519 key bytes to match the contract's order. Opening and sealing require exactly the participant signers read or supplied for that round.

```ts
import { ConfidentialRoundClient, TESTNET, Chain } from "@clearing-confidential/soroban";

const rounds = new ConfidentialRoundClient(new Chain(TESTNET), confidentialRoundContractId);
const roots = await rounds.previewRoots(relayer.publicKey(), roundId);
await rounds.sealRound(relayer, roundId, inventoryRootHex, acceptedRootHex, participantSigners);
```

This interface submits only participant/policy commitments, obligation IDs, commitment digests, ciphertext digests, roots and lifecycle calls. The complete-inventory read returns public participant and commitment metadata. The SDK independently recomputes the participant-policy root and the v1 inventory and accepted roots from page records and sealed round context, then cross-checks the `preview_roots` view from the contract. This verifies public inventory-byte integrity under the published encoding; it is not an independent proof that private witness values open the stored commitments. It has no settlement method, proof verifier, private optimizer, nullifier, token transfer or receipt. The v2 contract is deployed on Stellar Testnet at `CC4LX2C65H4OFMSSNTDNRWHXANSOWWMGJZG3SQUYRHSP2J3MQBPOVTFH`; three recorded synthetic rounds each read back their two obligations across bounded pages. This is inventory lifecycle evidence only. It is an unaudited research API; do not treat a sealed inventory as a clearing certificate or use it for production funds.

`bindInventoryOutputStatementToCurrentState` is an additional read-only experiment for the bounded four-field UltraHonk candidate. It reconstructs every declared record, checks the sealed root preview and expiry, and compares the proof's public inventory root and two transfers with current round state. Its result is explicitly `state_bound_proof_unverified`: it does not verify the proof, authenticate RPC ledger inclusion, enforce the statement in Soroban, link the separate opening-attestation root, or authorize settlement. The proof remains EVM-target and settlement remains unavailable.

`bindRootPackedDualStatementToCurrentState` accepts the experimental ten-field UltraHonk public-input encoding (four SHA-256 roots split into zero-extended big-endian `u128` limbs, followed by two public `u16` transfers), decodes it strictly, then checks it against the complete sealed inventory and opening-attestation state. This prevents callers from hand-mapping roots or accepting noncanonical limbs. It still returns `state_bound_proof_unverified`: it does not verify the proof, authenticate the RPC snapshot, bind an asset/contract/network statement inside the proof, or authorize settlement. The proof is synthetic, fixed-topology and EVM-target; the public transfers remain visible.

The opt-in Testnet exercise is `pnpm testnet:confidential-round:v2`. It writes a separate v2 manifest and contract address, and it records whether the readback covered every declared record. `pnpm testnet:confidential-round:v2:reuse` appends another round only after the recorded contract and WASM hash match.

## Experimental confidential-proof-gate interface (v1)

`ConfidentialProofGateClient` v2 exposes typed open/verify/cancel/expire/read calls for the deployed experimental proof-authorization contract. Its round view includes inventory, accepted and policy roots plus declared/accepted counts; verification validates their shape, checks the first of five 32-byte public inputs against the context-derived BLS Fr tag, validates the 96/192/96-byte proof encoding and requires all stored participants to authorize the exact proof call. CCC Testnet deployment and negative-path evidence are recorded in [`deployments/testnet-confidential-proof-gate-v2.json`](../../deployments/testnet-confidential-proof-gate-v2.json). No positive proof was generated for its context. The SDK checks are preflight validation and do not establish that the proof's other public inputs bind accepted records to a Clearing result or public transfer plan.

```ts
import { ConfidentialProofGateClient, TESTNET, Chain } from "@clearing-confidential/soroban";

const gate = new ConfidentialProofGateClient(new Chain(TESTNET), proofGateContractId);
await gate.openRound(relayer, gateRoundIdHex, sealedInventoryRoundIdHex, participantSigners);
// After a proof has been generated for the returned gate domain tag:
await gate.verifyRound(relayer, gateRoundIdHex, proof, publicInputs, participantSigners);
```

This package is not deployed. The SDK wrapper has tests against mocked RPC/client calls; its Soroban gate has separate local tests against the actual inventory contract with a test verifier. The candidate circuit still does not prove its private obligation and policy commitments derive from accepted records in the inventory root. The gate stores proof authorization only and does not transfer assets, verify financial outputs or issue a settlement receipt. Do not represent it as complete confidential clearing.

## Experimental bounded inventory/output gate

`BoundedOutputProofGateClient` and the associated codec cover the provisional fixed three-participant/four-record BN254 statement. `deriveBoundedOutputDomainTag` mirrors the Soroban gate's network, contract, round, expiry and participant-policy-version domain; `encodeBoundedOutputPublicInputs` emits exactly 18 canonical BN254 fields in circuit order; and `boundedOutputRecordIdScalar` mirrors the gate's record-ID conversion. A Rust/Soroban and TypeScript test vector checks the XDR and SHA-256 encoding byte-for-byte. `stellarNetworkIdFromPassphrase` hashes the exact Stellar network passphrase.

The public statement includes the context scalar, four domain-derived record-ID scalars, four accepted amount commitments, three accepted policy commitments, weighted/total/cash aggregates, and three offset-encoded net positions. The gate checks the four-record sealed inventory and policy commitments before calling its configured verifier, then requires all participant signatures and stores a replay-protected verification receipt. A synthetic fixed-context proof now passes through the actual BN254 verifier inside the stateful gate in a local Soroban integration test using the actual `confidential-round` contract ABI to create, accept, seal and serve inventory records. Mutated output and malformed proof are rejected; replay after acceptance fails. That harness uses mock test authorization, a fixed zero network ID, synthetic amounts and a single-contributor lab setup. It does not represent a deployed ledger round, independently operated prover, encrypted commercial data, atomic asset settlement, or a financial receipt. The gate has no transfer entrypoint and must remain separate from settlement until ciphertext/opening integrity, operator-private computation and complete canonical output binding are established.
