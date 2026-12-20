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
| Latest valid Testnet simulation | 596 ms | One request in this environment; prior recorded sample was 212 ms |
| Latest valid call end-to-end | 3.930 s | Includes RPC submission and ledger confirmation wait |
| Declared instruction budget | 29,122,492 | Simulation resource budget; not actual instruction count |
| Valid call fee charged | 11,118 stroops (0.0011118 Testnet XLM) | Testnet fee; no real value |
| Wrong-cap call | 5.860 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | Transaction status was `FAILED`; latest of two recorded samples |
| Valid-curve proof-point replacement | 3.661 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | Replaced proof point C with another valid G1 point; transaction status `FAILED`; latest of two recorded samples |
| Non-canonical scalar | 3.675 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | Public input exactly equalled BN254 scalar modulus r; transaction status `FAILED`; latest of two recorded samples |
| Non-canonical point coordinate | 5.608 s end-to-end; 29,124,073 budget instructions; 11,117 stroops | A G1 coordinate exactly equalled BN254 base-field modulus p; transaction status `FAILED`; latest of two recorded samples |
| Contract WASM | 18,438 bytes | Canonical input guards; optional WASM optimizer disabled |

Hardware/runtime: managed x86_64 workspace, 5 available vCPUs, AMD EPYC 9V74, about 18.9 GB RAM; Node 24.22.3; Circom 2.2.3; circomlib 2.0.5; snarkjs 0.8.1; Rust 1.100.1; Soroban SDK 30.1.0; Stellar CLI 30.0.1; Testnet Protocol 30. The local Groth16 setup is single-operator and is not production ceremony evidence.

Chain receipts, proof/input sizes, fees, resource budgets and hashes for the latest run are in [`deployments/testnet-groth16-verifier-canonical.json`](deployments/testnet-groth16-verifier-canonical.json). The earlier guarded run is preserved in [`deployments/testnet-groth16-verifier-canonical-first-run.json`](deployments/testnet-groth16-verifier-canonical-first-run.json), and the earlier build in [`deployments/testnet-groth16-verifier.json`](deployments/testnet-groth16-verifier.json). The proof, public inputs and key are under [`experiments/groth16/fixtures`](experiments/groth16/fixtures). The private synthetic witness and setup intermediates were not committed.

## Local privacy-core tests

Command: `npm run test:privacy-core`, Node.js 24.22.3 on 2026-12-20. Result: **7 passed, 0 failed**, 109.6 ms. Cases cover commitment byte layout, opening/value/context, randomized salt and key-order canonicalization, unsafe numeric inputs/empty context, X25519/HKDF/AES-GCM envelope round-trip, context mismatch/tampering, wrong recipient/modified authenticated metadata. These checks are not an audit and do not validate the Groth16 circuit.

## Bounded clearing reference

The feasible synthetic example `examples/clearing-round.json` has three participants and three obligations. The complete discrete search space has 210 assignments; 44 satisfy the implemented balance, reserve, debit cap, budget, receipt and conservation rules. Both the solver and separate checker examine all 210 and agree on priority-tier discharges 60, 50 and 0. The result is saved in `examples/clearing-round-result.json`. `examples/clearing-round-infeasible.json` checks all 210 assignments and finds none feasible; its result is saved alongside it.

Three reproducible synthetic network sizes were checked in full. The inputs use all-or-nothing 25-unit discharges, three priority tiers, participant receipt/debit/reserve constraints, and directed edges formed from a ring plus deterministic skip edges. On the hardware/runtime stated above:

| Participants / obligations | Directed density | Candidates | Feasible | Solver | Separate exhaustive checker | Result |
|---|---:|---:|---:|---:|---:|---|
| 6 / 6 | 0.200 | 64 | 57 | 4.587 ms | 3.340 ms | `OPTIMAL`, 100 units discharged |
| 8 / 12 | 0.214 | 4,096 | 3,302 | 54.765 ms | 33.681 ms | `OPTIMAL`, 175 units discharged |
| 12 / 18 | 0.136 | 262,144 | 199,140 | 1,242.850 ms | 915.036 ms | `OPTIMAL`, 250 units discharged |

The 12-participant case selects 150 / 100 / 0 units across priority tiers 3 / 2 / 1. The 6/6 input and result SHA-256 values are `512213d720bd7192e6779f759f8439063a9f9165700d898978249b454bcf11a8` and `a8b3f9541a063155aba1c891c52a1fc4a70e0bf61daa3f8f2e0feace93471b3b`; 8/12 hashes are `1955eb0fee4205e8d34f8860e07e8cc3ce2b3e7790f5b0676631fd149ff36717` and `17198033b2b7797ec49ffeb6fe05ffca0c650a5bb222ea47667770109cb157e1`; 12/18 hashes are `a6f2c25f34683e99ad54d96d575be461c29d809246756da260333d21acb2a74c` and `1617faa9103262e865761d9a66152abcc344b23a93dccf169f963175be08ccdc`. These are one-run measurements without warmup/repetition, p50/p95, memory or a competing implementation. The graphs do not isolate density from participant count and do not establish general throughput bounds.

Reproduce the 6/6, 8/12 and 12/18 fixtures respectively with `node scripts/generate-clearing-workload.mjs 6 6`, `node scripts/generate-clearing-workload.mjs 8 12`, and `node scripts/generate-clearing-workload.mjs 12 18`, redirecting each output to its matching `examples/clearing-round-*.json` file. Then run `npm run benchmark:clearing-reference -- examples/<fixture>.json`. The benchmark command checks the full solver output with the separate checker and writes the matching recorded result file.

`npm test` includes 1,000 seeded, small, two-obligation rounds (xorshift32 seed `0x5eed1234`). The latest run took 116.9 ms for those comparisons and 302.2 ms for all 15 package tests. The preceding clean-`npm ci` run completed 14 tests in 202.4 ms. This tests small arithmetic instances only. The workload above is a separate, synthetic participant-count measurement; the solver rejects search spaces over 1,000,000 candidate assignments.

## Local Soroban verifier tests

Command: `VERIFIER_VK_JSON=/workspace/clearing-confidential/experiments/groth16/fixtures/verification-key.json cargo test --locked --manifest-path contracts/Cargo.toml -p clearing-confidential-groth16-verifier`. Result: **5 passed, 0 failed**. A valid fixture verified; a decremented cap, a different valid G1 proof point, a scalar equal to r, a G1 coordinate equal to p and an incorrect public-input count were rejected. These are host tests, not independent review.

## Formatting, scripts and reproducible build

`cargo fmt --manifest-path contracts/Cargo.toml --all -- --check`, `node --check scripts/testnet-groth16-verifier.mjs`, `node --check experiments/groth16/scripts/build-and-prove.mjs`, and `git diff --check` pass. Stellar CLI 30.0.1 built the canonical-guard Testnet WASM at 18,438 bytes with SHA-256 `6f8c5754eee4fd6972eac1dd999eddce6f7836e2dc0a26a2dd47677cfcec2c06`, matching the deployment manifest. This is local reproducibility with the same toolchain, not an independent clean-machine build.

## Workload limits and next measures

No benchmarks exist for 3/6/12/25+ participant networks, varying density, policies, discrete obligations, repeated rounds, MPC, mobile devices or failure recovery. No competing prover was measured on an equivalent statement. Peak prover memory and actual VM instruction use were not captured. The 29M instruction figures are transaction budgets from simulation.

Next experiments need reproducible valid/invalid vectors, at least two viable candidates or an evidence-based exclusion, setup/ceremony provenance, prover p50/p95 and RSS, contract CPU/instructions and fees across statement sizes, transaction bytes, state-read/write costs, and clean-environment reproduction. Do not extrapolate the single small circuit to clearing workloads.
