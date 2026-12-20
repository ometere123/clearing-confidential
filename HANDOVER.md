# Handover

## Current state

This independent repository contains the required document set, a Vercel static site with local commitment demo, local privacy-core primitives, a bounded integer clearing reference solver/checker, a research-only Circom/Groth16 amount/cap circuit, and two Soroban verifier revisions deployed to Stellar Testnet. A valid proof succeeded and four hostile cases failed on the latest contract. The small reference solver has a complete synthetic example but no authenticated clearing or settlement flow. The attached PRD is extracted at `docs/source/Clearing_Confidential_PRD.txt`.

Start with [`STATUS.md`](STATUS.md), [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md), [`EXECUTION_LOG.md`](EXECUTION_LOG.md), [`CRYPTOGRAPHIC_ARCHITECTURE.md`](CRYPTOGRAPHIC_ARCHITECTURE.md), and [`KNOWN_LIMITATIONS.md`](KNOWN_LIMITATIONS.md).

## Independent reference and deployment

The original Clearing repository is cloned outside this repo at `/workspace/reference-clearing` and has not been modified. Pins are recorded in `STATUS.md`. Never reuse its operational infrastructure.

The latest canonical-guard Testnet verifier address, WASM hash, setup caveat and transaction IDs are recorded in `deployments/testnet-groth16-verifier-canonical.json`; the earlier verifier revision remains in `deployments/testnet-groth16-verifier.json`. The five Testnet wallets are in `deployments/testnet-wallets.json`; private seeds are outside Git at `/workspace/.cc-wallet-secrets-20261219`, with directory mode 0700 and files 0600. Never print, commit, upload or record those seeds.

## Reproducibility

Run the local Node test suite with `npm ci && npm test`; this includes 1,000 seeded small-round comparisons between the solver and exhaustive checker. Run the sample with `npm run clear:reference`. Run the Soroban host verifier tests from the repo root with `VERIFIER_VK_JSON=experiments/groth16/fixtures/verification-key.json cargo test --locked --manifest-path contracts/Cargo.toml -p clearing-confidential-groth16-verifier`. Rust 1.100.1 is pinned in `rust-toolchain.toml`; host tests do not require a Testnet key. The Testnet script reads the deployer seed only from the restricted external directory and has separate explicit deploy/valid/invalid modes; review it before use.

## Next executable steps

1. Complete full IBM/Cao and PFMI research, inspect Rift/commercial netting systems, and compare at least one viable alternative to Groth16 using equivalent statements.
2. Build ≥20 independent proof vectors, hostile point/scalar tests, and a clean-environment reproduction; review circuit, key provenance and Soroban serialization.
3. Extend the exact reference model with authenticated accepted-set completeness, consent, fees and freshness; validate against independent parity fixtures and the read-only reference optimizer. The current small checker is not a ZK optimality certificate.
4. Add replay-safe settlement lifecycle, authorization and receipts only after the statement is reviewed; keep all transactions on Testnet.
5. Capture real proof/transaction video evidence without secrets and preserve original plus sanitized version.
6. Continue independent product tests. Connected Cloudflare/Vercel accounts are available; create only distinct product-specific resources on confirmed no-cost paths. Cloudflare billing-scope access remains missing. Customer contact, public launch and funding submission need owner authorization.

## External or independent gates

Independent cryptographic/security audit, legal assessment, customer interviews and pilot consent, provider authorization, public launch, funding applications and later integration remain open. Do not represent any internal test as an external audit or product release.
