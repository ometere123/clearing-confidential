# Benchmarks and experiments

## Groth16 amount-commitment experiment

This is one small proof statement, not a financial network benchmark. It proves that a private 64-bit synthetic amount is at most the public cap and opens the public Poseidon commitment. It contains no participant graph, balances, policy mix, optimization or settlement transition.

| Measurement | Recorded result | Limit |
|---|---:|---|
| R1CS wires / constraints | 716 / 716 (436 nonlinear, 280 linear) | One circuit only |
| Private witness fields | 2 | Amount and blinding |
| Public signals | 2 (commitment, cap) | No network, asset, epoch, root or nullifier binding |
| Groth16 proof bytes | 256 | BN254 Groth16 only |
| One proof generation | 0.668 s real; 0.675 s user, 0.413 s system | One run; no p50/p95; memory not measured |
| Latest valid Testnet simulation | 212 ms | One request in this environment; earlier sample was 217 ms |
| Latest valid call end-to-end | 3.091 s | Includes RPC submission and ledger confirmation wait |
| Declared instruction budget | 29,122,492 | Simulation resource budget; not actual instruction count |
| Valid call fee charged | 11,118 stroops (0.0011118 Testnet XLM) | Testnet fee; no real value |
| Wrong-cap call | 5.492 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | Transaction status was `FAILED`; single sample |
| Valid-curve proof-point replacement | 7.808 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | Replaced proof point C with another valid G1 point; transaction status `FAILED`; single sample |
| Non-canonical scalar | 7.713 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | Public input exactly equalled BN254 scalar modulus r; transaction status `FAILED`; single sample |
| Non-canonical point coordinate | 5.652 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | A G1 coordinate exactly equalled BN254 base-field modulus p; transaction status `FAILED`; single sample |
| Contract WASM | 18,438 bytes | Canonical input guards; optional WASM optimizer disabled |

Hardware/runtime: managed x86_64 workspace, 5 available vCPUs, AMD EPYC 9V74, about 18.9 GB RAM; Node 24.22.3; Circom 2.2.3; circomlib 2.0.5; snarkjs 0.8.1; Rust 1.100.1; Soroban SDK 30.1.0; Stellar CLI 30.0.1; Testnet Protocol 30. The local Groth16 setup is single-operator and is not production ceremony evidence.

Chain receipts, proof/input sizes, fees, resource budgets and hashes are in [`deployments/testnet-groth16-verifier-canonical.json`](deployments/testnet-groth16-verifier-canonical.json). The earlier build is preserved in [`deployments/testnet-groth16-verifier.json`](deployments/testnet-groth16-verifier.json). The proof, public inputs and key are under [`experiments/groth16/fixtures`](experiments/groth16/fixtures). The private synthetic witness and setup intermediates were not committed.

## Local privacy-core tests

Command: `npm ci && npm test`, Node.js 24.22.3 on 2026-12-20. Result: **7 passed, 0 failed**, 109.6 ms. Cases cover commitment byte layout, opening/value/context, randomized salt and key-order canonicalization, unsafe numeric inputs/empty context, X25519/HKDF/AES-GCM envelope round-trip, context mismatch/tampering, wrong recipient/modified authenticated metadata. These checks are not an audit and do not validate the Groth16 circuit.

## Local Soroban verifier tests

Command: `VERIFIER_VK_JSON=/workspace/clearing-confidential/experiments/groth16/fixtures/verification-key.json cargo test --locked --manifest-path contracts/Cargo.toml -p clearing-confidential-groth16-verifier`. Result: **5 passed, 0 failed**. A valid fixture verified; a decremented cap, a different valid G1 proof point, a scalar equal to r, a G1 coordinate equal to p and an incorrect public-input count were rejected. These are host tests, not independent review.

## Formatting, scripts and reproducible build

`cargo fmt --manifest-path contracts/Cargo.toml --all -- --check`, `node --check scripts/testnet-groth16-verifier.mjs`, `node --check experiments/groth16/scripts/build-and-prove.mjs`, and `git diff --check` pass. Stellar CLI 30.0.1 built the canonical-guard Testnet WASM at 18,438 bytes with SHA-256 `6f8c5754eee4fd6972eac1dd999eddce6f7836e2dc0a26a2dd47677cfcec2c06`, matching the deployment manifest. This is local reproducibility with the same toolchain, not an independent clean-machine build.

## Workload limits and next measures

No benchmarks exist for 3/6/12/25+ participant networks, varying density, policies, discrete obligations, repeated rounds, MPC, mobile devices or failure recovery. No competing prover was measured on an equivalent statement. Peak prover memory and actual VM instruction use were not captured. The 29M instruction figures are transaction budgets from simulation.

Next experiments need reproducible valid/invalid vectors, at least two viable candidates or an evidence-based exclusion, setup/ceremony provenance, prover p50/p95 and RSS, contract CPU/instructions and fees across statement sizes, transaction bytes, state-read/write costs, and clean-environment reproduction. Do not extrapolate the single small circuit to clearing workloads.
