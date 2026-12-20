# @clearing-confidential/sdk

TypeScript SDK for Clearing: API client, local WASM solver, independent verifier and CSV import (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

The SDK re-exports the experimental `ConfidentialRoundClient` v1 for the inventory-only Soroban ABI. It supports participant-authorized round opening, commitment/ciphertext digest registration, bilateral accept/reject, root preview and seal, cancel/expire, and round reads. See the Soroban package notes for limits: this interface has no clearing-proof verification or asset settlement.
