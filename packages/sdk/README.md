# @clearing-confidential/sdk

TypeScript SDK for Clearing: API client, local WASM solver, independent verifier and CSV import (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

The SDK re-exports `ConfidentialRoundClient` v2 for the inventory-only Soroban ABI, `ConfidentialProofGateClient` v2 for the deployed experimental proof-authorization gate, and trusted-opening canonical adapters. `solveAndVerifySignedAcceptedInventory` first checks signed accepted-record coverage, the participant roster and endpoint identities against a supplied sealed snapshot, then runs the inherited optimizer and independent certificate verifier. The caller must authenticate the RPC snapshot and institutional identity mapping. The result is tagged `trusted-openings` because the caller's process sees the full plaintext witness; it is not operator-private, a zero-knowledge proof, or settlement. The gate still does not establish accepted-record-to-witness linkage or bind a canonical output and asset settlement. See `packages/clearing-math/README.md`, the Soroban package notes and [`docs/spec/13_CONFIDENTIAL_PROOF_GATE.md`](../../docs/spec/13_CONFIDENTIAL_PROOF_GATE.md) for limits.

The SDK also re-exports experimental Node-side obligation acceptance, signed accepted-inventory roster, two-owner consent and selective-disclosure helpers from `privacy-core`. They perform local signature/root checks and encrypted delivery only: callers must independently authenticate owner identities, participants, the auditor and its key, the exact statement and current ledger, and must manage key custody, disclosure-ID freshness and any revocation policy. A recipient can retain plaintext after authorization expires. Packet metadata is sensitive; do not log it or publish it on chain. These helpers have not had an independent security audit and do not provide a confidential-clearing proof or settlement workflow. See `packages/privacy-core/README.md`.
