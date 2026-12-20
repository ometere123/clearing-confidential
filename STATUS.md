# Status

As of 2026-12-20 UTC. This is an evidence-based research and implementation checkpoint, not a product release assessment.

## Demonstrated

- Read the complete attached 12-page PRD; extracted text is in [`docs/source/Clearing_Confidential_PRD.txt`](docs/source/Clearing_Confidential_PRD.txt).
- Kept the original Clearing clone outside this repository at `/workspace/reference-clearing`, read-only. Pinned `main` `8ff1677d646ed8ea9c50d972dad96e762082a228` and `work` `9531c61e8f010356fba4b68ffc8b4f766e7f6847`; inspected the integer optimizer, certificate checker, contract and policy docs. No original repo source or infrastructure was changed or imported.
- Read the full Bottazzi et al. trade-credit MPC paper and inspected current Sub Rosa, OpenZeppelin confidential-token and Nethermind Stellar Private Payments sources/docs. Existing prior art and open research are recorded without broad novelty claims.
- Pinned Rust 1.100.1, Soroban SDK 30.1.0, Stellar CLI 30.0.1, and an external Circom/snarkjs toolchain. Public Stellar Testnet RPC reported Protocol 30.
- Built a 716-constraint Groth16 circuit for a synthetic 64-bit amount, a public Poseidon commitment and a public cap. Five local Soroban host tests pass: valid proof, wrong cap, changed valid-curve proof point, non-canonical scalar, non-canonical point coordinate, and malformed public-input count (the valid case also checks the wrong cap).
- Deployed a canonical-guard stateless BN254 pairing verifier to Testnet at `CDLXSLGYSOBAC6WHWBHG6DEUQDBFU44VSUJE7GELSUHD4L3K23SWSVVA`. The valid proof succeeded. Four invalid `require_valid` calls failed: wrong cap, changed valid-curve proof point, scalar equal to r, and G1 coordinate equal to p. Hashes, ledgers, fees and resource budgets are in [`deployments/testnet-groth16-verifier-canonical.json`](deployments/testnet-groth16-verifier-canonical.json); the earlier revision is preserved separately.
- Generated five separate Testnet wallet identities through official Friendbot. Public evidence is in [`deployments/testnet-wallets.json`](deployments/testnet-wallets.json); seeds remain in owner-only files outside Git at `/workspace/.cc-wallet-secrets-20261219`.
- A static product site now distinguishes a local SHA-256 commitment demo from the live Groth16 experiment and links to public Testnet evidence. Neither interface supports obligation settlement.

## Not yet a clearing product

No private obligation registry, accepted-set completeness protocol, private policy model, multilateral optimizer, MPC, optimality or infeasibility circuit, selective-disclosure receipts, participant authorization, settlement contract, asset movement, API service, cloud infrastructure, SDK, production CLI, scale benchmark, independent audit, customer validation, pilot or integration adapter exists. The experimental Groth16 key setup is local and single-operator; it has no independent ceremony or production trust claim. It is not a selected production architecture.

## Boundaries and blockers

- All chain work is on Stellar Testnet; no real funds or paid provider resources were used.
- Cloudflare and Vercel accounts are available through connected provider tools. Existing Clearing-named resources were only inspected to avoid collisions and have not been touched; no `clearing-confidential` cloud resource is created yet. Cloudflare subscription/billing details require additional scope, so no paid-plan change or service resource has been attempted. GitHub push access remains unverified. No external messages or funding applications were sent.
- The Testnet verifier proves only the circuit relation described in the cryptographic architecture. The public cap, commitment, proof, caller, contract and transaction timing are visible. It does not hide settlement, bind a network/asset/round/participant policy, or prevent replay.
- Existing live desktop recordings cover the earlier verifier revision’s valid proof and wrong-cap rejection. A current canonical-guard recording, captions and recorded-source commit association remain open. No external audit, legal assessment, interview or independent reproduction exists.

See [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md) and [`HANDOVER.md`](HANDOVER.md) for the open requirements and next executable work.
