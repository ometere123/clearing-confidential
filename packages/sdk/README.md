# @clearing-confidential/sdk

TypeScript SDK for Clearing: API client, local WASM solver, independent verifier and CSV import (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

The SDK re-exports `ConfidentialRoundClient` v2 for the inventory-only Soroban ABI, `ConfidentialProofGateClient` v2 for the experimental proof-authorization gate source, and `solveAndVerifyAcceptedInventory` for the trusted-opening adapter. The gate v2 client validates full inventory-root and count fields, but the source revision is not deployed; current Testnet evidence is for gate v1. The inventory client reads bounded pages and reconstructs the sealed policy, inventory and accepted roots. The adapter checks private commitment openings, constructs a canonical Clearing snapshot and runs the inherited optimizer plus independent verifier. It is tagged `trusted-openings` because the caller's process sees the full plaintext witness; it is not operator-private, a zero-knowledge proof, or settlement. The gate can verify only its current candidate proof statement and does not establish accepted-record-to-witness linkage or asset settlement. See `packages/clearing-math/README.md`, the Soroban package notes and [`docs/spec/13_CONFIDENTIAL_PROOF_GATE.md`](../../docs/spec/13_CONFIDENTIAL_PROOF_GATE.md) for limits.
