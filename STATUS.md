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
- Baseline and follow-up commits are pushed to the independent GitHub repository. GitHub Actions runs `50563250514`, `50565387743`, `50565726974`, `50566508511` and `50567023787` passed; the latest recorded run covers commit `b79e91b4d4693c33dcedfd63e63943dc6043f342`. Vercel project `clearing-confidential-web` is linked to `work` and reports a ready deployment at https://clearing-confidential-web.vercel.app.
- `packages/clearing-math` provides a small bounded exact solver and separate exhaustive checker. Its sample searches all 210 assignments (44 feasible); a fixed-seed test checks 1,000 additional small cases in 116.9 ms. All 15 current Node package tests pass in 302.2 ms; both pieces trust caller-supplied round flags and are unaudited.
- Three synthetic cases with 6/6, 8/12 and 12/18 participants/obligations completed all 64, 4,096 and 262,144 assignments respectively. Each solver result matched the separate exhaustive checker. These are single-run synthetic measurements with no memory or p50/p95 data, not general throughput bounds.

## Not yet a clearing product

No private obligation registry, accepted-set completeness protocol, private policy model, general multilateral optimizer, MPC, optimality or infeasibility circuit, selective-disclosure receipts, participant authorization, settlement contract, asset movement, API service, Cloudflare infrastructure, SDK, production CLI, multi-density or repeated scale benchmark, independent audit, customer validation, pilot or integration adapter exists. The exact reference solver is limited to 1,000,000 enumerated assignments and trusts caller-supplied accepted/authorized/live flags; it is not the production optimizer. The experimental Groth16 key setup is local and single-operator; it has no independent ceremony or production trust claim. It is not a selected production architecture.

## Boundaries and blockers

- All chain work is on Stellar Testnet; no real funds or paid provider resources were used.
- Cloudflare and Vercel accounts are available through connected provider tools. The Vercel site is a separate product project. Existing Clearing-named Cloudflare resources were only inspected to avoid collisions and have not been touched; no Cloudflare worker/database/queue resource is created. Cloudflare subscription/billing details require additional scope, so no plan change or service resource has been attempted. No external messages or funding applications were sent.
- The Testnet verifier proves only the circuit relation described in the cryptographic architecture. The public cap, commitment, proof, caller, contract and transaction timing are visible. It does not hide settlement, bind a network/asset/round/participant policy, or prevent replay.
- A continuous live recording and sanitized, captioned version cover all five guarded-contract Testnet calls. The video manifest binds both file hashes to source commit `0541b95631d315b1a185b6f8e96612cbd5130df4`. Obligation, multi-wallet, settlement, recovery and scale videos remain open because those product features do not exist. No external audit, legal assessment, interview or independent reproduction exists.

See [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md) and [`HANDOVER.md`](HANDOVER.md) for the open requirements and next executable work.
