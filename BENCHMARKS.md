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

The reproducible 12-participant workload `examples/clearing-round-12p18.json` has 18 directed obligations over 12 participants (directed density 18/132 = 0.136 repeating), all-or-nothing 25-unit discharges, three priority tiers, participant receipt/debit/reserve constraints and a 250-unit period discharge budget. Its full binary search space is 262,144 assignments. On the hardware/runtime stated above, one Node process measured 1,142.1 ms for the solver and 929.3 ms for the separate exhaustive checker; both traversed the full space, agreed on `OPTIMAL`, and counted 199,140 feasible assignments. The selected objective discharged 250 units: priority 3 = 150, priority 2 = 100, priority 1 = 0. The saved input SHA-256 is `a6f2c25f34683e99ad54d96d575be461c29d809246756da260333d21acb2a74c`; the result SHA-256 is `1617faa9103262e865761d9a66152abcc344b23a93dccf169f963175be08ccdc`. These are single-run synthetic measurements without warmup/repetition, p50/p95, memory or a competing implementation. They are evidence for this enumerated case, not a general 12-party throughput claim.

Reproduce the fixture and single-run timing with `node scripts/generate-clearing-workload.mjs > examples/clearing-round-12p18.json` followed by `npm run benchmark:clearing-reference -- examples/clearing-round-12p18.json`. The benchmark command checks the full solver output with the separate checker and writes the recorded result file.

`npm test` includes 1,000 seeded, small, two-obligation rounds (xorshift32 seed `0x5eed1234`). The latest run took 116.9 ms for those comparisons and 254.8 ms for all 15 package tests. The preceding clean-`npm ci` run completed 14 tests in 202.4 ms. This tests small arithmetic instances only. The workload above is a separate, synthetic participant-count measurement; the solver rejects search spaces over 1,000,000 candidate assignments.

## Local Soroban verifier tests

Command: `VERIFIER_VK_JSON=/workspace/clearing-confidential/experiments/groth16/fixtures/verification-key.json cargo test --locked --manifest-path contracts/Cargo.toml -p clearing-confidential-groth16-verifier`. Result: **5 passed, 0 failed**. A valid fixture verified; a decremented cap, a different valid G1 proof point, a scalar equal to r, a G1 coordinate equal to p and an incorrect public-input count were rejected. These are host tests, not independent review.

## Formatting, scripts and reproducible build

`cargo fmt --manifest-path contracts/Cargo.toml --all -- --check`, `node --check scripts/testnet-groth16-verifier.mjs`, `node --check experiments/groth16/scripts/build-and-prove.mjs`, and `git diff --check` pass. Stellar CLI 30.0.1 built the canonical-guard Testnet WASM at 18,438 bytes with SHA-256 `6f8c5754eee4fd6972eac1dd999eddce6f7836e2dc0a26a2dd47677cfcec2c06`, matching the deployment manifest. This is local reproducibility with the same toolchain, not an independent clean-machine build.

## Workload limits and next measures

No benchmarks exist for 3/6/12/25+ participant networks, varying density, policies, discrete obligations, repeated rounds, MPC, mobile devices or failure recovery. No competing prover was measured on an equivalent statement. Peak prover memory and actual VM instruction use were not captured. The 29M instruction figures are transaction budgets from simulation.

Next experiments need reproducible valid/invalid vectors, at least two viable candidates or an evidence-based exclusion, setup/ceremony provenance, prover p50/p95 and RSS, contract CPU/instructions and fees across statement sizes, transaction bytes, state-read/write costs, and clean-environment reproduction. Do not extrapolate the single small circuit to clearing workloads.
