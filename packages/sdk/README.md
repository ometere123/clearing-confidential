# @clearing-confidential/sdk

TypeScript SDK for Clearing: API client, local WASM solver, independent verifier and CSV import (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

The SDK re-exports `ConfidentialRoundClient` v1 for the inventory-only Soroban ABI and `ConfidentialProofGateClient` v1 for the experimental stateful proof-authorization gate. The gate client reads the configured inventory round, checks that the exact listed participants sign, validates the candidate 5-input BLS12-381 Groth16 encoding and context-derived domain tag, and exposes open/verify/cancel/expire/read calls. See the Soroban package notes and [`docs/spec/13_CONFIDENTIAL_PROOF_GATE.md`](../../docs/spec/13_CONFIDENTIAL_PROOF_GATE.md) for limits. The gate is not deployed, the candidate proof does not establish accepted-record-to-witness linkage, and its verified state is not asset settlement.
