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

## Groth16 bounded weighted-clearing proof experiment

The second circuit is a synthetic three-party, two-obligation relation. It commits to the two obligation amounts and private participant balances, reserves, spend caps, and receipt floors. It enumerates all four all-or-nothing subsets, enforces bounded policy feasibility, and proves that the public selected bits identify a feasible subset that lexicographically maximizes weighted discharge, then total discharge, then minimizes positive net debit. It has fixed weights 2 and 1, amounts/policies at most 200, fixed topology and no deadline or partial-discharge logic. It is not a general Clearing proof or a production protocol.

| Measurement | One recorded run | Scope / limit |
|---|---:|---|
| R1CS wires / constraints | 3,895 / 3,987 | Circom 2.2.3 / Circomlib 2.0.5 |
| Private / public inputs | 17 / 5 | Public inputs: domain tag, two commitments, and two selected bits |
| Proof / public-input size | 256 / 160 bytes | Groth16 BN254 |
| Witness generation + R1CS check | 0.523 s | One synthetic witness |
| Proof generation | 0.523 s | One run; no p50/p95 |
| Off-chain proof verification | 0.283 s | snarkjs; one run |
| Disposable setup | 48.924 s | Powers-of-tau and zkey each had one local contributor; not a production ceremony |
| Node orchestrator peak RSS | 187 MB | Whole generation run; peak RSS for child Circom/snarkjs processes was not measured |

`snarkjs` verified the valid proof. Witness generation rejected the wrong optimal subset and an infeasible 101-unit receipt floor; verification rejected an altered public obligation commitment. The benchmark uses the same two-obligation counterexample as the inherited optimizer and MP-SPDZ comparison. It does not prove full accepted-set completeness, participant identity or policy authorization, arbitrary graph/topology semantics, operator-private computation, or financial settlement. Selected-edge bits are public.

The five-input proof was verified by Soroban on CCC Stellar Testnet. In the recorded run, the valid simulation used 34,009,346 instructions; charged fee was 12,846 stroops (0.0012846 Testnet XLM), with a 3.187 s end-to-end client measurement. Four negative calls were included as failed transactions: altered public statement, altered proof point, noncanonical scalar and noncanonical point. Each used about 34.011 million simulated instructions and charged 12,843 stroops. These are single Testnet observations, not latency distributions or throughput claims. Contract, WASM/key hashes, transaction hashes, ledgers, fee breakdowns and resource data are recorded in [`deployments/testnet-groth16-weighted-subset.json`](deployments/testnet-groth16-weighted-subset.json). The stateless verifier writes no financial state and is not an atomic clearing or settlement contract.

## UltraHonk full-ZK weighted-clearing experiment

The Noir implementation at [`experiments/ultrahonk/src/main.nr`](experiments/ultrahonk/src/main.nr) encodes the same bounded financial relation: three indexed participants, two indivisible obligations with weights 2 and 1, spend caps, reserves, net receipt floors, and weighted-discharge / total-discharge / cash-movement ordering. Poseidon2 replaces the Circomlib Poseidon commitment hash used in the Groth16 circuit, so only the financial relation and bounded dataset are equivalent; the circuits are not identical. Amounts and policies are at most 200, and the selected bits are public.

The pinned Noir 1.0.0 / bb.js 5.3.0 benchmark used the single-threaded WASM backend and `verifierTarget: "evm"` (`disableZk: false`). Five distinct proofs verified. A nonoptimal selection and an impossible 101-unit receipt floor were rejected by witness generation; changing a public commitment was rejected by proof verification.

| Measurement | Recorded result | Scope |
|---|---:|---|
| ACIR gates / dyadic gates | 3,663 / 4,096 | Noir/UltraHonk counters; not directly comparable to Groth16 R1CS constraints |
| Proof / verification key | 7,232 / 1,888 bytes | Five public inputs; BN254 |
| Witness generation | 16.4 ms | One synthetic witness |
| Proof generation | 667.7 ms median; 794.2 ms p95 nearest-rank | Five runs; p95 equals the sample maximum |
| Verification | 114.6 ms median; 117.5 ms p95 nearest-rank | Five runs; includes verification-key recomputation in `UltraHonkBackend.verifyProof` |
| Peak process RSS | 614,023,168 bytes | Node + single-threaded bb.js WASM |
| Warm backend/SRS initialization | 1.158 s | Run used cached public CRS files; first-download time was not measured in this run |

Groth16 on the same financial fixture produced a 256-byte proof, with one 523 ms proving and 283 ms off-chain verification measurement; its valid Soroban call used 34,009,346 instructions. Those numbers do not establish a winner: the Groth16 sample is one run, the UltraHonk sample is five, commitment hashes differ, verifier paths differ, and UltraHonk has no measured Soroban implementation. Both use BN254, so there is no curve-security-margin improvement. UltraHonk replaces the per-circuit Groth16 setup with a universal KZG SRS; its source bytes are hash-pinned in `experiments/ultrahonk/fixtures/experiment-results.json`, while ceremony provenance and the trust assumption remain unreviewed.

## UltraHonk fixed three-edge accepted-inventory relation

`partial-cycle-v1` reconstructs fixed policy, inventory and accepted roots for three accepted divisible cycle records, evaluates all 125 bounded discharge candidates and binds two public net transfers. The proof statement has 98 fields: three 32-byte roots and two `u16` transfer values. The private circuit witness includes the three obligation amounts, policies, salts and discharge values. For the recorded fixture the optimizer/verifier return discharges 4/3/2 and transfers 1/1, while the proof exposes only the latter. The circuit's edge-order tie behavior is not shown to match Clearing for tied optima.

`partial-cycle-unique-v2` keeps the same finite objective search and adds an explicit uniqueness constraint: any distinct feasible candidate with the same weighted-discharge, total-discharge and cash tuple causes the relation to reject. Two local proofs measured 34.887–39.406 s proving; their in-process verifications measured 8.618–10.217 s, key generation 9.809–10.952 s and peak process RSS 913,051,648–1,005,428,736 B. A third proof with deterministic seed-7 amount/policy openings took 36.496 s to prove, 9.107 s to verify, and sampled 933,826,560 B peak RSS. It is 9,536 bytes (98 public inputs; 1,888-byte verification key), verified in a fresh public-only process, and rejected a changed public input. A deterministic CI harness now checks 16 distinct synthetic amount/policy scenarios against the same circuit source hash and inherited canonical optimizer/certificate verifier. One live proof-generation and verification run was captured continuously at 1920×1080; see `E-VIDEO-ULTRAHONK-PARTIAL-CYCLE-V2`. This removes the unvalidated tie-break from accepted V2 statements but leaves all tied optima unsupported. IDs, addresses, context, asset, graph shape and cardinality remain fixed; these measurements are not Soroban verification or settlement costs.

`partial-cycle-four-unique-v1` extends the same fixed three-participant cycle topology to four accepted records, enumerating 625 bounded discharge vectors. For `[4,3,2,1]` with weights `[2,1,3,2]`, the canonical optimizer/verifier and circuit agree on `(W,D,cash)=(19,10,3)` and public transfers `[2,1]`. The full-ZK proof is 9,920 bytes with 98 public inputs and a 1,888-byte verification key; local generation took 43.082 s, verification 12.863 s, key generation 11.695 s and sampled peak RSS 1,025,257,472 B. Fresh public-only verification passed and a changed public field was rejected. This is a single local proof and still fixes all metadata, graph shape, identities, ciphertext digests and bounds; it does not demonstrate dynamic round support, Soroban costs, settlement or operator privacy.

A second proof uses the same circuit source and four-record statement shape with a distinct deterministic balance/cap/reserve/receipt-floor opening (seed 7). It is also 9,920 bytes / 98 public inputs, with proof hash `2ebd3201f30db099fbabe9f424760af3a1365bf5b0f78f875ad3730d181ac9ec`. Proving took 45.784 s, verification 12.317 s, key generation 11.444 s and sampled peak RSS 1,095,512,064 B. Its public output remains `(W,D,cash)=(19,10,3)` and transfers `[2,1]`; fresh public-only verification passed and altered input was rejected. This demonstrates a second policy witness for the same fixed graph, not dynamic metadata or participant support.

### Exact-count cycle circuit

The `partial-cycle-dynamic-count-v1` source commits to exact inventory and accepted-root encodings for count branches 2, 3 and 4 in the same circuit. All three count branches passed witness-level differential checks against the inherited optimizer and certificate verifier. One count-2 proof was generated and verified in a fresh process using only public artifacts; altered public input was rejected. It is 9,920 bytes with 98 public fields and a 1,888-byte verification key. This single local run measured 62.938 s proving, 15.048 s public verification, 15.406 s key generation and sampled peak RSS 1,247,141,888 B; ACIR size was 434,988 gates (512K dyadic). Source hash `e59f93bf85c1a02550156b036bb386fc0aa7bc90a66396aff6af1c834ae5b3b1`, verification-key hash `bbfb2c6d3a343fd60b4e741dcb8075d8ebbb801b0ad0281e19acc526c87016d7`, proof hash `2fe2f751b5e10243d4b78b6262a66d8d3b4f125339d3d63616543ff7bb6b6bee`.

The `partial-cycle-private-ids-v1` circuit adds four private 32-byte IDs to the same bounded cycle relation. IDs are opened inside canonical obligation commitments and bound into accepted/inventory roots; active ID uniqueness is constrained. Count 2/3/4 witness checks passed, including a self-consistent duplicate-ID root attack. One count-4 seed-7 proof measured 66.135 s proving, 17.595 s public verification, 17.373 s key generation and sampled peak RSS 1,364,492,288 B. It is 9,920 bytes/98 public fields with a 1,888-byte VK and 456,617 ACIR gates (524K dyadic). Source hash `42796a62790a2e3f622a1b7ad3ecf04c8570b6db40fa54faf89af89ab5517ec6`; VK hash `db57aade375aa9f6c390501f67613efe0da532c9dbfb30f76599836067e8eddc`; proof hash `d13ad347c1d94b82342e24a82fc5f9a2743b97beb930ff4f59689c16a2e9a1fa`. One local run is not a latency distribution. Participant identities, cycle topology, round, asset label, ciphertext digests and policy set remain fixed; local witness visibility and missing participant-origin, ciphertext/opening, current-state, Soroban and settlement links mean this is not operator-private clearing.

The `partial-cycle-private-records-v1` relation adds private ciphertext-digest witnesses beside the private IDs and count 2/3/4. The digests are included in reconstructed inventory/accepted roots; a stale-root mutation failed, while a corresponding recomputed root passed. The count-4 seed-7 proof measured 66.445 s proving, 16.186 s verification, 18.806 s key generation and sampled peak RSS 1,305,100,288 B. It contains 9,920 proof bytes, 98 public fields and a 1,888-byte VK, with 457,152 ACIR gates (524K dyadic). Source hash `518d90cec58554a4387d98cc81f35717e9feb1ff21a4d7691506badf2a7b82f6`, VK hash `aaace65d479437deccd6dc2c3f439c768a469ad94d7a8617c806a174a42ef5fd`, proof hash `f4228d4fae768987bec03164efacd3a6d3b310b7491b6289ecc27d3ec44e146f`. The digest remains a synthetic witness and is not tied to an encrypted plaintext. This is a single local run, not a scalability result or proof of operator privacy.

The count is private but cryptographically constrained by the public inventory and accepted-root byte strings, including the count header. The experiment still fixes participant identities, IDs, topology, context and ciphertext digests in source; amount openings vary only inside the circuit's `[1,4]` range. It is not arbitrary accepted-set support, participant-origin authentication, ciphertext/opening consistency, live-state authentication, operator-private computation, Soroban verification or settlement. Tied optima are rejected. The 1.25 GB sampled peak on one host is material cost evidence for this circuit; it is not a network scale or on-chain result.

A second proof used the same source and verification key at count 4 with a deterministic seed-7 amount opening. Amounts remain private witness values in `[1,4]`; the public output changed to `(W,D,cash)=(18,10,5)` and transfers `[3,2]`. The 9,920-byte proof verified in a fresh process, and altered input was rejected. This run measured 64.107 s proving, 13.626 s verification, 16.566 s key generation and 1,225,334,784 B sampled peak RSS. Proof hash `927eb7909300fe02a0a4979dceb1d2dd88bd2afae978c771ca63399308e06cd7`; opening fingerprint `cc7f912768d3ac61754e6313b6d73de78d0cf9745cce314a52efbe9791ffecfa`. The result metadata contains a post-run correction to its supported-domain wording; the original proof run's script SHA-256 remains recorded and its proof/VK/source/public-input bytes were unchanged. These remain local single-run measurements, not settlement or scalability results.

| Measurement | Recorded result | Scope |
|---|---:|---|
| ACIR gates / dyadic gates | 236,193 / 262,144 | Fixed 3-edge relation |
| Proof / verification key | 9,536 / 1,888 bytes | BN254 UltraHonk EVM transcript |
| Public inputs | 98 fields | policy root, inventory root, accepted root, two transfer amounts |
| Proving / verification-key generation / verification | 35.019 / 9.979 / 9.583 s | One local run, single-threaded WASM |
| Peak process RSS | 943,345,664 bytes | One local run on AMD EPYC 9V74, five visible logical CPUs |

A fresh public-only process verified the fixture and rejected a changed public input. Witness checks rejected altered roots, an omitted record, a changed ciphertext digest, changed openings/policies, altered transfers and a nonoptimal discharge. The result metadata records `source_dirty: true`; the generated circuit source hash and verification-key hash are pinned and tested. This is not a Soroban verifier or chain benchmark. The compiled context, identities and three-record count are fixed; ciphertext plaintext equality, live state freshness, participant authorization, operator-private proving, recovery and settlement remain unimplemented. Public net transfers can still leak information. No asset was transferred.

## Groth16 equivalent weighted-clearing statement

Repeated measurements now exist for the exact same synthetic three-party/two-obligation weighted-clearing relation on BN254 and BLS12-381. Both circuits have 17 private and five public inputs and prove the same integer fixture, feasibility rules and selected subset. The BLS candidate uses the exact BLS12-381 Fr Poseidon2 width-3 parameters from pinned HorizenLabs source; the independent Rust known-answer test passed. This correct-field hash adds circuit work, so this is an end-to-end candidate comparison, not a curve-only microbenchmark. The older deployed BLS verifier that uses reduced BN254 Poseidon constants remains historical evidence and is excluded from this comparison.

| Measurement | Groth16 / BN254 | Groth16 / BLS12-381 Poseidon2 | Scope |
|---|---:|---:|---|
| R1CS constraints / wires | 3,987 / 3,895 | 7,245 / 7,153 | Equivalent financial relation; commitment hash differs |
| Private / public inputs | 17 / 5 | 17 / 5 | Fixed synthetic statement |
| Proof / public input bytes | 256 / 160 | 384 / 160 | Same five public fields |
| Verification key JSON | 3,936 B | 5,395 B | Candidate fixture |
| Proof generation, 5 runs | median 855.348 ms; p95 951.270 ms | median 1,251.140 ms; p95 1,353.812 ms | Single host, same statement; disposable setup reused |
| Proof verification, 5 runs | median 392.447 ms; p95 1,023.165 ms | median 348.644 ms; p95 535.753 ms | Same host; BN p95 includes one 1,023 ms sample |
| Circuit compile / witness check | 8,130.311 / 1,065.334 ms | 2,029.276 / 740.778 ms | Circom and witness input differ by field/hash specialization |
| Local one-contributor setup | 111.408 s | 408.223 s | Neither is production ceremony evidence |
| Orchestrator peak RSS | 275,505,152 B | 274,636,800 B | Prover/compile child peak RSS not measured |

These measurements were run on the same managed x86_64 AMD EPYC 9V74 workspace (5 visible vCPUs, 4-vCPU cgroup quota, 16 GiB memory), Node.js 24.22.3, Circom 2.2.3, circomlib 2.0.5, snarkjs 0.8.1 and pinned local tools. Each candidate used a separate one-contributor Powers-of-Tau/zkey setup, then reused its circuit and setup for five valid proof/verification samples. They are not a ceremony comparison and do not normalize source-hash cost away. Artifacts, timings and SHA-256 values are in `experiments/groth16/weighted-subset/fixtures/repeated-benchmark/experiment-results.json` and `experiments/groth16-bls381/fixtures/poseidon2/experiment-results.json`.

Reproduce each local candidate with the isolated Groth16 tool directory from `experiments/groth16/toolchain.json`. The BN254 command writes a new nested fixture directory; the BLS command requires explicit permission to replace its generated public candidate artifacts:

```sh
CC_GROTH16_TOOLS=/path/to/isolated/groth16-tools \
CC_GROTH16_WEIGHTED_FIXTURE_DIR="$PWD/experiments/groth16/weighted-subset/fixtures/repeated-benchmark" \
  node experiments/groth16/scripts/build-weighted-subset-proof.mjs

CC_GROTH16_TOOLS=/path/to/isolated/groth16-tools \
CC_GROTH16_BLS381_POSEIDON2_REPLACE_FIXTURES=1 \
  node experiments/groth16-bls381/build-and-prove.mjs
```

The exact-parameter Poseidon2 verifier was separately deployed at `CDGDQ47CLFVMFHUPZSSVOQPZOULT5U6TU3ZSM26SKHDJ7QXZ5SFUCBAT` on CCC Testnet Protocol 30. Its Wasm is 14,564 B (`11e7f59d39e4a492aa25a447f6f91f82aec658b47805d06c2ff62af0ca88a029`). The valid proof returned `true` with a 63,357,089 simulated instruction budget and 21,929 stroops charged. Replacing proof C with another well-formed subgroup point and decrementing a public selection field both failed closed at 63,358,669 simulated instructions and 21,927 stroops each. Transactions, ledgers, resource details, fees, proof/VK hashes and deployment toolchain are in `deployments/testnet-groth16-bls381-poseidon2-verifier.json`. These are one valid plus two negative calls, not a repeated chain-cost benchmark. No full stateful settlement resource estimate exists. The results do not select an architecture: prover witness access, accepted-inventory completeness, setup trust, soundness, key governance, operator privacy and settlement binding remain unresolved.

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

## Exact-key BLS stateful proof-gate experiment

This is a repeatable, fixed 3-participant / 2-obligation synthetic proof relation. The public Groth16 proof is 384 bytes, has 5 public fields, and the R1CS has 7,245 constraints. One-contributor setup took 349.582 s. The setup key was reused only after checking the zkey hash, R1CS, specialized circuit and pinned Poseidon2 BLS12-381 parameter hash. Two fresh gate-domain runs produced the following local samples:

| Measurement | First live gate context | Replay-test context | Scope / limit |
|---|---:|---:|---|
| Proof generation median / nearest-rank p95 | 1,210.616 / 1,468.700 ms | 1,603.341 / 1,645.307 ms | Five runs per context on one host |
| Off-chain verification median / p95 | 292.983 / 343.636 ms | 279.071 / 380.919 ms | Matching one-contributor key |
| Orchestrator peak RSS | 75,227,136 bytes | 76,050,432 bytes | Child-process peak memory was not measured |
| Soroban invocation resource budget | 67,932,809 instructions; 432 disk-read bytes; 1,248 write bytes | N/A | Confirmed tx envelope budget, not measured VM consumption |
| Proof-gate verification fee | 1,587,260 stroops | Replay simulation had no submitted transaction or fee | Horizon Testnet record |

Testnet gate call `83fe5129afada31c33079798ec6cb0e8fcc3253736bc2e39df6a5d557445a079` at ledger 6351700 was accepted after three participant auth entries. A fresh-context proof for the same accepted/policy roots was rejected as replay in RPC simulation; that round remained Open with no statement hash/nullifier, then participants cancelled it. Six confirmed upload, deployment, open, verify and cancel transactions charged 13,347,892 stroops total. This stateful authorization cost is not directly comparable to the prior stateless verifier call. Full artifacts and resource records are in [`deployments/testnet-confidential-proof-gate-v1.json`](deployments/testnet-confidential-proof-gate-v1.json).

The experiment does not link private obligations to accepted inventory entries, prove complete canonical Clearing outputs, measure a private network, or settle assets. The local prover sees the synthetic witness; all participant wallets were operated on one laboratory host. The setup and circuit remain unaudited, including unresolved `circom2 --inspect` warnings. These results are not production-security or throughput evidence.

## Workload limits and next measures

No Clearing workload benchmarks exist for 3/6/12/25/50/100+ participant networks, varying density, repeated rounds, mobile devices or failure recovery. The MP-SPDZ sections below cover only small MPC predicates, not network scaling. No competing prover was measured on an equivalent full clearing statement. Peak Groth16 prover memory and actual VM instruction use were not captured. The 29M instruction figures are transaction budgets from simulation.

Next experiments need reproducible valid/invalid vectors, at least two viable candidates or an evidence-based exclusion, setup/ceremony provenance, prover p50/p95 and RSS, contract CPU/instructions and fees across statement sizes, transaction bytes, state-read/write costs, and clean-environment reproduction. Do not extrapolate the single small circuit to clearing workloads.

## MP-SPDZ three-party feasibility experiment

This experiment runs the same fixed arithmetic statement under MP-SPDZ v0.4.4 `mal-rep-ring` and MASCOT. It is not Clearing optimization. Three local party processes each input one `(amount, cap)` pair for a directed-cycle obligation. The program checks amount/cap bounds `[0,50]`, aggregate amount `≤50`, and positive participant net debit `≤ cap`, then opens one boolean. It does not consume accepted-obligation commitments, optimize, prove completeness, emit a public ZK proof, or settle.

| Runtime configuration | Repeated protocol time | Measured runtime communication | Sampled memory | Result |
|---|---:|---:|---:|---|
| MP-SPDZ `mal-rep-ring`, ring 64, statistical parameter 40, 3 local parties | Valid: five runs 20.407–28.479 ms, median 27.317 ms. Invalid cap: three runs 18.798–23.796 ms. | Valid and invalid: party 0 0.18867 MB; all parties 0.56601 MB; about 54 rounds. Compiler estimates 0.109968 MB online + 0.44916 MB offline. | Valid sampled process-group RSS 56.95–63.39 MB; largest process 44.72–50.96 MB. | Valid outputs `1` five times; invalid cap outputs `0` three times. |
| MP-SPDZ MASCOT, prime field 128, 192-bit representation, statistical parameter 40, 3 local parties | One valid run 6.0844 s; one invalid-cap run 5.6323 s. | Both: party 0 658.84 MB; all parties 1,975.38 MB; about 539 rounds. Compiler estimates 0.906912 MB online + 1,972.15 MB offline. | Valid sampled group RSS 1,533.90 MB; invalid sampled group RSS 1,519.18 MB; largest process about 505–507 MB. | Valid outputs `1`; invalid cap outputs `0`. |

The test ran on Debian GNU/Linux 13.7, Linux 6.18.64, x86_64 AMD EPYC 9V74; 5 CPUs visible, cgroup quota 4 CPUs, 16 GiB memory, Python 3.12.14. MP-SPDZ official v0.4.4 release commit `113c4e47dd94bca9ecab029d2f0abe649bea5c52`; archive SHA-256 `73d6473526101b4433999fc4f7521fdfdc53ddf018e5f64480518d6293f62760`. Full raw values, commands, fixtures and harness are in [`experiments/mp-spdz`](experiments/mp-spdz).

All parties and input files shared one host, so the operator could access every input. This does not demonstrate an independent multi-organization trust boundary or operator privacy. Rep3 and MASCOT use different arithmetic domains and security models, so these measurements do not establish a security-normalized winner. Protocol runtime includes preprocessing and online work; separate preprocessing timing could not be built because `clang++` and libsodium development headers were unavailable. The harness samples RSS every 50 ms and may miss spikes or double-count shared pages. Values are bounded enough not to wrap the ring for this fixture; these bounds do not establish product-wide arithmetic safety.

## MP-SPDZ weighted subset optimizer experiment

The second MPC program uses the exact two-edge snapshot in `examples/canonical-weighted-counterexample.json`. It privately reads the two obligation amounts and each party's balance, reserve, spend cap and receipt floor, enumerates all four public subsets, and applies the inherited objective ordering: weighted discharge, total discharge, then minimum cash movement. It opens only feasibility and the selected edge bits. The program's domain is bounded to two all-or-nothing obligations, three parties, amounts and policies in `[0,200]`, and public weights 2 and 1.

On the valid fixture, the inherited optimizer and certificate verifier returned `OPTIMAL` with `high-small=0` and `lower-large=100`; snapshot hash is `4c0001ec885e99985d0e9a78d3fdbe0057d96a3adf53263c0f6159c5d3cbbb1d`, certificate hash `cbbfddf20eed680f368b031c0f99c70e939782aca3a8013392031d506156a3fe`. Rep3 selected bits `[0,1]` in five runs. Runtime was 88.679–158.321 ms (median 95.424 ms), global traffic 4.22349 MB, about 147 rounds, sampled group RSS 71.04–81.60 MB. MASCOT ran the same statement once per scenario: valid 32.6951 s and infeasible-floor 31.8785 s, 15,200 MB global traffic each, approximately 2,921/2,933 rounds and 1.36 GB sampled group RSS; outputs matched Rep3. With an infeasible 101-unit receipt floor, three Rep3 runs returned infeasible and `[0,0]` in 66.924–85.388 ms. This is one constructed parity fixture; it does not cover general optimizer semantics, accepted-set authentication, ZK proof generation, participant-specific outputs, or settlement. The selected-edge bits reveal graph selection, and no chain transaction was made. Raw results and source hashes are in `experiments/mp-spdz/RESULTS-2026-12-20.json`.

## drand tlock public-release experiment

The pinned `experiments/time-control` harness ran two synthetic payloads through tlock-js 0.9.0 and public drand Quicknet. Both attempts to decrypt before the chosen round were rejected; after the publicly emitted BLS beacon, both messages decrypted. Two encryption timings were 382/447 ms, early checks 1/2 ms and post-round decryption 259/533 ms. Each armored ciphertext was 670 bytes. This confirms the specific timed-public-release behavior; it does not indicate permanent confidentiality, private computation, selective auditor access, or a Stellar feature. The package's testnet drand endpoint returned HTTP 403 in this environment, so the run used public drand Quicknet. It did not create a Stellar transaction. Exact rounds, chain hash and SHA-256 are in `experiments/time-control/README.md`.

## MP-SPDZ bounded three-edge cycle

`cc_bounded_cycle.mpc` models three partial obligations on a directed 3-cycle, with fixed weights `[2,1,3]`. Each edge amount is entered by its debtor and creditor and equality is checked inside Rep3; both endpoints submit an acceptance bit and each party privately submits its own balance/reserve/spend-cap/net-receipt-floor tuple. The program exhaustively evaluates the finite integer discharge space and applies Clearing's canonical objective order: weighted discharge, total discharge, then lower positive net debit. A separate Python oracle enumerates the same valid fixture. `reveal_to(owner)` sends each participant its own feasibility bit and net position, without opening per-edge discharges or objective aggregates. The local harness reads all three per-party logs, so the common operator can still inspect every output.

| Scenario | Rep3 protocol seconds | Aggregate traffic | Approx. rounds | Sampled group RSS | Oracle / expected output |
|---|---:|---:|---:|---:|---|
| Valid, 3 runs | 1.804–2.257 | 91.5104 MB each | 2,903 | 186.45–186.71 MB | Each owner receives its own net in `[2,-1,-1]`; independent oracle evaluates the objective |
| Mismatched opening | 2.481 | 91.5104 MB | 2,903 | 186.50 MB | Rejected; owner outputs zeroed |
| Missing acceptance | 2.767 | 91.5104 MB | 2,903 | 186.46 MB | Rejected; owner outputs zeroed |
| Infeasible receipt floors | 1.842 | 91.5104 MB | 2,903 | 186.70 MB | Rejected; owner outputs zeroed |
| Amount outside `[1,4]` | 3.243 | 91.5104 MB | 2,903 | 186.74 MB | Rejected; owner outputs zeroed |

Measurements are from MP-SPDZ 0.4.4 `mal-rep-ring` (64-bit ring, three localhost processes) on AMD EPYC 9V74, five visible CPUs and ~18.4 GB available memory. Full timings, wall measurements, compiler estimate, fixture values, exact software/source hashes, environment and limitations are in [`experiments/mp-spdz/RESULTS-2026-12-21-bounded-cycle.json`](experiments/mp-spdz/RESULTS-2026-12-21-bounded-cycle.json). Reproduce on an external MP-SPDZ 0.4.4 checkout with `python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program bounded-cycle --scenario valid --runs 3`; repeat with `mismatched-opening`, `unaccepted-edge`, `infeasible-floors` and `invalid-range` for the rejection cases.

## MP-SPDZ four-record cycle

`cc_four_record_cycle.mpc` extends the fixed cycle to four directed obligations (`0→1`, `1→2`, `2→0`, and a parallel `0→1` edge) across three parties. It checks endpoint agreement on amounts and acceptance, participant balances/reserves/spend caps/net receipt floors, and exhaustively evaluates all 625 bounded discharge vectors with the inherited lexicographic objective order: maximize weighted discharge, then total discharge, then minimize cash movement. Each participant receives only its own feasibility flag and net position through `reveal_to(owner)`. The local harness reads every party's output file to check all owners, so this does not establish operator privacy.

| Scenario | Rep3 seconds | Aggregate traffic | Approx. rounds | Sampled process-group RSS | Oracle result |
|---|---:|---:|---:|---:|---|
| All accepted | 7.399 | 469.13 MB | 14,263 | 563.57 MB | Feasible; W=19, D=10, cash=3, nets `[3,-2,-1]` |
| Parallel tie | 7.304 | 469.13 MB | 14,263 | 563.50 MB | Feasible; W=2, D=1, cash=1, nets `[1,-1,0]` |
| Accepted empty | 8.482 | 469.13 MB | 14,263 | 563.54 MB | Feasible; all nets zero |
| Mismatched opening | 8.302 | 469.13 MB | 14,263 | 563.52 MB | Rejected; outputs zeroed |
| Inconsistent acceptance | 7.272 | 469.13 MB | 14,263 | 563.62 MB | Rejected; outputs zeroed |
| Infeasible floors | 8.486 | 469.13 MB | 14,263 | 563.54 MB | Rejected; outputs zeroed |
| Invalid range | 7.113 | 469.13 MB | 14,263 | 563.44 MB | Rejected; outputs zeroed |

The all-accepted case independently matches Clearing's inherited optimizer and certificate verifier, with discharges `[4,3,2,1]`. These are one-run lab samples from MP-SPDZ 0.4.4 `mal-rep-ring` on three localhost processes (AMD EPYC 9V74, five visible CPUs); aggregate traffic includes preprocessing and localhost communication. Reproduce each case with `python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-cycle --scenario <scenario> --runs 1`. Exact fixture, hashes and environment are in [`experiments/mp-spdz/RESULTS-2026-12-21-four-record-cycle.json`](experiments/mp-spdz/RESULTS-2026-12-21-four-record-cycle.json). Same-host inputs remain visible to one administrator; inputs have no signatures or authenticated inventory root, the program emits no standalone optimality certificate or ZK proof, and no Soroban verification, wallet authorization, settlement, receipt or recovery was executed. The fixed tiny domain does not establish institutional workload scalability.

## Restricted primal/dual flow certificate

The experimental min-cost circulation in [`experiments/flow-dual/netting-certificate.mjs`](experiments/flow-dual/netting-certificate.mjs) scalarizes weighted discharge, total discharge and cash minimization using derived `BigInt` bounds. For the divisible-obligation subset, it supports debit caps, protected reserves, participant net receipt floors and an optional shared period cash limit. Its exact primal/dual verifier checks conservation, capacities and reduced costs for all residual arcs. Seeded differential execution compared two fixed cases and 80 generated cases against direct exhaustive search: 65 feasible and 17 infeasible cases agreed; the largest direct candidate set was 216, while certificates in this small oracle set contained at most 21 flow-plus-potential entries. A separate three-party cycle in `canonical.test.ts` matches Clearing's inherited optimizer and certificate verifier.

Three host timing samples ran on fixed sparse topologies with two obligations per participant. The measured 100-participant/200-obligation case used 501 flow-plus-potential entries, with 44.377 ms median and 44.924 ms maximum across three runs. This is optimizer plus host verifier time, not proof or chain time; three samples do not establish stable latency. These compact witnesses are a candidate proof representation for a restricted network-flow class, not evidence that the full canonical model is an LP: indivisible obligations and unmodeled policy/tie semantics remain outside the formulation. The experiment has no ZK/MPC composition, Soroban measurement, authenticated inventory or settlement. See [`experiments/flow-dual/results-certificate.json`](experiments/flow-dual/results-certificate.json) for reproducibility metadata and [`README.md`](experiments/flow-dual/README.md) for exact limits.

## UltraHonk accepted opening-root relation V1

The `partial-cycle-opening-root-v1` relation binds four public roots (policy, inventory, accepted set and opening-attestation aggregate) and two public net-transfer amounts. Four fixed private obligation openings are checked against commitments and root encodings; a bounded 625-candidate search proves the unique canonical objective optimum for one fixed three-party cycle. It rejects objective ties. The 9,920-byte UltraHonk proof has 130 public fields and a 1,888-byte VK; the circuit reported 358,013 ACIR gates (524,288 dyadic). One local run measured 49.437 s proof generation, 11.562 s public verification, 13.170 s key derivation and 1,051,803,648 B sampled peak RSS. Fresh public-only verification passed and modified public input failed. Source/VK/proof SHA-256 pins and reproduction steps are in [`experiments/ultrahonk/inventory-link/README.md`](experiments/ultrahonk/inventory-link/README.md).

This is a synthetic fixed-shape witness experiment, not a live Testnet proof or Soroban benchmark. Assertion digests are private witness inputs; signature verification and digest derivation are trusted to the V3 contract's authorization path. Roots were synthesized locally and not checked against current contract state. The proof does not establish ciphertext/plaintext equality or operator-private computation, and settlement remains disabled. One local sample is not a latency distribution.

This is a fixed three-edge private-computation experiment, not a comparison of end-to-end architectures. All processes and party input files are under one administrator. It omits identity signatures, accepted-set roots/completeness, ciphertext-opening consistency, general graph topology, indivisible branches, deadline-derived weights, cumulative budgets, zero-knowledge proof composition, Soroban verification and settlement. Participant net positions may reveal information, and the harness/operator reads all owner-scoped logs. These measurements do not establish operator privacy or scalable confidential clearing.

## Collaborative co-noir proof timeout for the current four-record relation

Hosted workflow run `50803820698` used co-noir v0.7.0 REP3 with merged synthetic inputs for `partial-cycle-private-records-v1`. The pinned binary and generated circuit hashes are recorded in [`experiments/co-noir-inventory/fixtures-partial-cycle-private-records-v1-timeout-50803820698.json`](experiments/co-noir-inventory/fixtures-partial-cycle-private-records-v1-timeout-50803820698.json). On a 4-vCPU AMD EPYC 7763 runner with a 4-GiB per-process virtual-memory cap, all three proof processes exceeded the 1,800-second phase limit and exited 124. Peak sampled RSS was 2,011,904, 1,520,232 and 1,469,804 KiB. Synthetic witness generation completed in 4.77 seconds per party; verification-key generation took 5.783 seconds. No proof was emitted, so independent proof verification was not possible.

This is a bounded performance timeout, not a soundness failure or successful distributed proof. The three processes were hosted under one administrator and the job merged input; no independent operator privacy was tested. Do not include this run among successful proof benchmarks.

## Soroban verifier input arity and native MSM

A test-only Groth16 benchmark uses an equivalent 130-Boolean R1CS statement on BN254 and BLS12-381. The verifier now uses Soroban SDK 30.1.0 G1 MSM for five or more public scalars. At 130 public fields, MSM lowered native host-model CPU cost from 226.441M to 69.255M on BN254 and 567.416M to 234.835M on BLS12-381. BN254 then fit the pinned Soroban host 30.0.1 default 100M budget; BLS12-381 did not. A one-field little-endian packing of the same 130 bits measured 25.951M on BN254 and 44.153M on BLS12-381 and fit that local budget, but reveals the complete bit vector as a public scalar.

The 5-field weighted-subset fixtures also saw CPU-model reductions (BN254 32.171M to 27.340M; BLS12-381 60.379M to 50.043M) with higher memory accounting. These host figures are not network fee or live transaction measurements. The synthetic relation does not establish clearing correctness, privacy or production setup quality. Full measurements and caveats are in [`host-cost-results.json`](experiments/groth16/verifier-scale-bench/host-cost-results.json).

The contract job in hosted run `50889995603` successfully built four optimized `wasm32v1-none` candidates without deployment and passed all four matching valid/invalid proof and host-budget tests. BN254 130-input/1-input sizes were 20,756/12,550 B; BLS12-381 sizes were 26,300/13,964 B. SHA-256 hashes and the artifact bundle are recorded in the result JSON. The run completed with only its Rust job failing at the contract-workspace formatting check; that formatting is fixed locally. Its hosted localnet integration passed. No benchmark key or verifier was deployed.

## Root-packed accepted-inventory public statement experiment

The new `partial-cycle-opening-root-dynamic-subset-rootpack-v1` source transforms the existing fixed four-record dynamic-subset relation. Each of the four SHA-256 roots is split into two 16-byte big-endian limbs constrained as `u128`, preserving the complete 256-bit root injectively; two bounded `u16` transfer fields remain public. This reduces the statement from 130 to 10 public fields. A deterministic seed-11 mask-3 full-ZK UltraHonk/EVM proof is 10,304 B, with 964,105 ACIR gates in a 1,048,576 dyadic circuit and a 1,888 B verification key. Source SHA-256 is `f03a07a75d9c7ee95db7ba092483ddb6e5dc227c0132b38a6fbb0144ac53c1eb`; VK SHA-256 is `d3f20ba455dc8e576953b0a3f077c4167812071cb3f4b740787ea5547d37416c`; proof SHA-256 is `ce7251ac3be552eab99060788a612e26ecbd0e79c04efb9b227e6211f936fa41`. One local sample took 109.790 s to prove, 28.593 s to verify and 29.065 s to derive the VK, with sampled peak RSS 2,219,950,080 B. A fresh witness-free process verified the artifact and rejected a changed public limb. The source generator was rerun with the pinned seed and reproduced the source SHA; root/witness and canonical-oracle checks passed.

This is a public-input arity reduction, not a confidentiality improvement: the two public transfers `[1,3]` still reveal the narrow fixture's discharges. The local prover sees the complete synthetic witness. The circuit uses an EVM-target UltraHonk verifier and is not wired to a Soroban verifier, authenticated live inventory, chain freshness, participant signatures, ciphertext/opening consistency or settlement. Its fixed topology, payer branch, ranges and unique-optimum limitation remain. The experiment has not established that a 10-field representation fits Soroban for this proof system; it only validates root-to-limb binding in this circuit and in the separate local Soroban Groth16 arity microbenchmark. Fixture and exact environment provenance are in `experiments/ultrahonk/inventory-link/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-v1/result.json`.

A later varied-ID review found a soundness gap in this original V1 relation: private `record_id` witnesses are inserted into inventory and opening roots, but the accepted obligation commitment preimage is still generated with the fixed template ID. The checked-in V1 fixture uses those same template IDs, but the relation does not enforce that equality for arbitrary witnesses. Do not use V1 as evidence of exact record-ID-to-opening linkage. Its historical proof remains preserved. The separate tie relation below patches the private record ID into the commitment preimage and passes four varied-ID witness checks, but remains a fixed-topology research circuit.

The separate `partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1` fixture exercises the equal-objective parallel-edge case from the inherited optimizer's adversarial test. In this graph/policy fixture, it selects the lexicographically greater ID. The bounded base-5 score models that selection and each private record ID is included in the corresponding obligation-commitment preimage. Four additional ID seeds (1, 2, 7, 15) passed canonical witness checks with identical generated source bytes; the canonical math test checks the same graph under all 24 ID permutations. This is not a global tie-break specification. The 10-field proof is 10,304 B with 971,991 ACIR gates / 1,048,576 dyadic and a 1,888 B VK. Source/VK/proof SHA-256 values are `480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158`, `2ddc2a182686cecfa2c51f878939a04478896aed6b77f9ad13df42c3a8f72d23`, and `30b2f32c29a40a497414429ad955e0fe1bb586977421dc42376821c98c15091b`. One local run used 107.840 s to prove, 25.630 s to verify, 31.315 s to derive the VK and 2,520,596,480 B sampled peak RSS. Fresh public-only verification passed and rejected a changed public input. No Soroban verification, operator privacy, or settlement is established.

### Matched fixed-instance dual-certificate comparison

The root-packed tie and residual-dual UltraHonk fixtures use the same seed-11 synthetic four-record cycle, accepted mask 9, policies, ten public fields, root packing and public outputs. Their difference is the optimality check: the tie circuit evaluates all 625 bounded discharge vectors and applies the fixture's ID-based tie score; the dual circuit checks residual reduced costs using a private potential witness. Both were compiled/proved once on Linux 6.18.64, Node 24.22.3, Noir 1.0.0+275d3ab1a5c916c6ea73e8d6b943f685f574500c and the same five-logical-CPU AMD EPYC 9V74 host.

| Metric | Exhaustive tie | Residual dual | Change with dual |
|---|---:|---:|---:|
| ACIR gates | 971,991 | 956,934 | −1.55% |
| Proof size | 10,304 B | 10,304 B | unchanged |
| Proof generation | 107.840 s | 116.021 s | +7.59% |
| Public verification | 25.630 s | 31.093 s | +21.31% |
| Verification-key derivation | 31.315 s | 30.568 s | −2.39% |
| Sampled peak RSS | 2,520,596,480 B | 2,070,609,920 B | −17.85% |

This single-run result shows a small gate reduction and lower measured peak memory, while proof generation and verification were slower. It does not establish that dual certificates improve UltraHonk throughput. The separate co-noir comparison is now wired with the same public statement and synthetic inventory/policies to test collaborative REP3 proving behavior; its dual run is still active and the exhaustive tie baseline has not yet run. Both are same-host, one-administrator, semi-honest experiments; no operator-private or independent-domain conclusion follows. The fixed graph and tie model are bounded research cases, not general canonical optimality proofs.

### Co-noir root-packed dual proving attempt

Hosted co-noir run `50959679590` used the 956,934-gate root-packed dual relation, seed 11, accepted mask 9, merged synthetic inputs and pinned TACEO co-noir v0.7.0. On a 4-vCPU Intel Xeon 6975P-C runner under a 4-GiB per-process virtual-memory cap, shared-witness generation succeeded in 4.62 s per party (about 40–46 MiB peak RSS). Verification-key generation took 7.938 s. Each proof process then exited nonzero after 1,262.76–1,262.93 s with 1.93–2.31 GiB peak RSS; the configured 1,800 s phase timeout was not reached. Two failures were coarsely categorized as MPC transport and one as unclassified. No proof was emitted, so public proof verification and altered-public-input rejection were not run. The full sanitized result and hashes are in [`experiments/co-noir-inventory/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1-transport-failure-50959679590.json`](experiments/co-noir-inventory/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1-transport-failure-50959679590.json).

Raw process logs were discarded by the runner to avoid publishing private shares or witness material, so the underlying transport error cannot be identified from this run. The public GitHub artifact endpoint returned HTTP 403 when the sanitized artifact was fetched from this environment; the runner's safe categories, timings and public hashes remain in the action log. This is a collaborative runtime failure, not a proof soundness failure, timeout, or evidence of operator privacy. A matched exhaustive-tie REP3 run with the same seed and accepted mask is in progress to check whether the failure is specific to the dual circuit.

Neither run has a per-phase network-byte measurement: the first predates public telemetry capture, and the tie workflow was dispatched from the same pre-instrumentation commit. `communication.tsv` now records aggregate loopback Rx/Tx byte deltas for future runs. These host-level counters are not per-party payload sizes and may include other localhost activity; a matched repeat of both relations is needed before comparing communication cost.


## Bounded netting-dual Groth16 / Soroban experiment

`experiments/groth16/netting-dual/three-cycle.circom` is a fixed, bounded three-party directed-cycle relation with obligations weighted `[2,1,3]`. It constrains three private obligation amounts, partial discharges, three policy tuples, cash debit/credit flows and four residual dual potentials. The cost scalarization orders weighted discharge, total discharge, then cash movement for this narrow domain; the relation checks exact conservation and residual reduced costs. It proves the objective triple for this fixed graph, but does not implement the inherited optimizer's deterministic discharge-vector tie-break.

The pinned circuit has SHA-256 `e4f1074d9dbda41f16c2d663cfa7817241ff5ed3d9d897232b020a2984a2f5aa`; its deterministic R1CS has SHA-256 `6d8226378b02f3497c740a3479bfc55d27754ff02c97108ade51d3903ada0adb` (3,947 constraints, 3,785 wires, 6 public and 30 private inputs). The Circom 2.2.3 toolchain is pinned by `experiments/groth16/package-lock.json` and `netting-dual/toolchain.json`. Two fresh local generations matched both hashes and the exact 192-byte public-input vector. Groth16 setup randomness means proof/VK hashes differ between runs; byte-for-byte proof reproducibility is not expected. The generator now labels compact canonical-JSON and pretty-printed VK file hashes separately, resolves relative fixture paths under the experiment directory, and exits after flushing output because `snarkjs` proving workers otherwise keep Node alive.

For the final exit-clean reproduction, compile/setup/witness/prove/public-verify took 5.069 s / 46.859 s / 773 ms / 688 ms / 426 ms. The proof is 256 B and the six public fields are a domain tag, amount and policy Poseidon commitments, and `(weighted=17,total=9,cash=2)`. A local Soroban 30.1.0 host-model test verified the proof in three samples at 27,674,520 CPU-cost units and 287,827 memory-cost units per sample; it also passed the default host budget. This measures only the verifier, not proving memory or an atomic settlement transaction.

The optimized verifier WASM (14,270 B; SHA-256 `407059c65103936c8a6bb8a5f9b72f14eadad5d0ed571add5f1be76a0402215a`) was deployed as an isolated stateless verifier on CCC Stellar Testnet. A fresh setup also produced a matching, testnet-compatible 14,270-byte local WASM (`3c3abf7e27ce71c10ffe3f76874d4041a7b114a6e5f969173014e57a13eab562`); its randomized VK differs, and that second WASM was not deployed. The valid proof returned true at ledger 6,373,340, using a 29,388,413-instruction declared resource budget and 11,547 stroops charged. At ledgers 6,373,342 and 6,373,362, respectively, a changed public output and a proof with a different valid G1 point failed; each failed call declared 29,389,994 instructions and charged 11,544 stroops. The verifier wrote no ledger entries. Contract ID, upload/deploy/verification transaction hashes, resource and fee records are in [`deployments/testnet-groth16-netting-dual-v1.json`](deployments/testnet-groth16-netting-dual-v1.json).

This result is not the 10-field root-packed accepted-inventory relation. The circuit fixes topology and weights, does not bind obligation IDs or current accepted inventory/policy roots to Soroban state, does not prove participant-origin signatures or ciphertext/opening equality, and does not bind asset/round freshness or participant outputs. The proving key came from a disposable single-contributor setup; the prover sees every witness value. Aggregate objectives are public and may leak. No MPC composition, settlement, receipts, selective disclosure or operator privacy is established. Hosted run `50912090326` passed all nine jobs for predecessor `8f591b57c37626560c6f4e9b2b9594af24823339`, including pinned Groth16 regeneration and Soroban host verification. Keep settlement disabled.

### Nine-public-field net-output candidate on Testnet

The versioned `four-cycle-net-outputs-v1` candidate adds offset-encoded participant nets to the fixed four-obligation Groth16 statement. It has 4,183 constraints / 3,999 wires, 9 public and 32 private inputs, and a 256-byte proof. Source/R1CS SHA-256: `bea02ac9dda068b7a962dfcdbc925a4751e03672f1c34943e625766ab9370530` / `427385bc4a2965180f6c509025aaec799f842b36be4b68d97e988c835e455496`. The fixture binds `(W,D,cash)=(19,10,3)` and net positions `[3,-2,-1]`, encoded `[19,14,15]`. Local host verification passed the default budget at 28,702,921 CPU-model / 298,565 memory-model units.

An isolated stateless verifier for this exact verification key is deployed at `CBW5PZQNPTAGKMBAVMZMWSQ4V62PW7WMP6ISUZOBFX6DUAP7I3PLU3L6`; its 26,020-byte WASM is SHA-256 `1c5d0122f30f139c27bc58262e1a6f8d7a49e870d51dda8968e5eaaeebeab83d`. On Stellar Testnet, the valid proof returned true at ledger `6374596` (30,536,607 declared instructions; 12,152 stroops charged). A decremented public field failed at ledger `6374598`, and a proof with a different valid G1 point failed at ledger `6374600` (each 30,538,188 declared instructions; 12,150 stroops charged). The 9-input call used 1,148,194 more declared instructions than the prior 6-input V1 measurement (29,388,413), about 3.9%; this is one fixed synthetic candidate measurement, not an end-to-end settlement budget. Exact transactions, fees, VK/proof hashes and source provenance are in [`deployments/testnet-groth16-netting-dual-four-net-outputs-v1.json`](deployments/testnet-groth16-netting-dual-four-net-outputs-v1.json).

The three nets and aggregate objective/cash values are public. This candidate still uses synthetic Poseidon commitments rather than deployed SHA-256 roots and has a fixed topology and narrow bounds. It does not bind accepted inventory, participant signatures, ciphertext openings, live state or asset/round freshness; it does not prove uniqueness or the inherited record-ID tie-break. The setup is disposable and single-contributor, and the prover sees the witness. The contract is stateless and no asset moved. Testnet verification of this candidate does not authorize clearing settlement; keep settlement disabled.

### Four-obligation comparison and bounded circuit optimization

The four-record cycle fixture adds a second parallel `0→1` obligation to the three-party graph and matches one inherited Clearing all-accepted fixture at `(weighted=19,total=10,cash=3)` with nets `[3,-2,-1]`. Its public input vector remains six fields; the 256-byte proof hides the private amount/discharge/policy witness behind two Poseidon commitments while exposing aggregate objective values. It still has fixed endpoints and weights and does not bind the live accepted inventory root, participant IDs, signatures, ciphertext openings or chain state.

Two pinned R1CS profiles make the dual-range optimization reproducible. The original 16-bit potential / 17-bit reduced-cost baseline [`four-cycle-wide-potential.circom`](experiments/groth16/netting-dual/four-cycle-wide-potential.circom) is 4,227 constraints / 4,046 wires, source SHA `d166c0c863c6f5e77c610c371084c18f9bb031bb0536b6146fbbee4b52a5143d`, R1CS SHA `f9a27f768d224d1628ca5f5012c52927adeb153435a8de93932b232d4f269fb2`. The optimized [`four-cycle.circom`](experiments/groth16/netting-dual/four-cycle.circom) uses 14-bit normalized potentials and 14-bit reduced-cost comparisons: source SHA `df3f1a5bd77b9fe20abc69675cafa2d793fe7211069b9f7acb233fb4cb3a35a4`, R1CS SHA `9065a211d16e6665a66f021b40f7281002ef0ff6e40e2dee0cf2128432adf1e4`, 4,159 constraints / 3,978 wires. The fixed graph has four residual nodes and maximum absolute edge cost 3,172. If the residual graph has no negative cycle, shortest-path duals can be chosen as simple paths of at most three arcs, shifted into `[0,9516]`; potential-plus-cost terms stay below 12,688. This justifies the narrower ranges for this graph. It is not a bound for arbitrary clearing networks. The change removes 68 constraints (1.61%) and wires; both setups still require powers-of-tau power 13, and no setup or proving latency improvement is established by one sample.

The optimized profile generated a valid proof with one-run compile/setup/witness/prove/public-verify times of 5.664 s / 92.004 s / 574 ms / 599 ms / 377 ms; setup uses a disposable single contributor. Amount `5`, balance `101`, an out-of-range potential, altered objective and inconsistent dual witnesses were rejected. Its matching 14,270-byte WASM (`f79d7e65c7c0ab14c6da541de92042074e37d2ae9a3b8707685361cf32d107ae`) passed 11/11 Soroban host tests. The wide-potential baseline also builds to 14,270 bytes (`3defe1f4accdb9d251b8b120d01f7fc7b2c90606873b0267817d5d70514c4c1d`); it was not deployed. Host verification remained 27,674,520 CPU-cost units / 287,827 memory-cost units in each of three samples, the same cost as the three-obligation six-input verifier.

The additional `four-cycle-bounded-potential-v2` profile explicitly constrains each normalized potential to `0..9,516`. Its source/R1CS hashes are `84f8563395327c6295c45a89963267ef7cb4bf40ba5602b74d99581425eae24d` / `384282f58c08fc99c0b7389613e41f59e47eca3756b8704adc00e8a847a0f9c1`; it has 4,235 constraints / 4,046 wires. A witness at the exact bound was accepted and the same translated witness at 9,517 rejected. One fresh local run took 4.452 s to compile, 88.830 s for disposable setup, 600 ms for witness generation, 711 ms to prove and 294 ms to verify. Its 256-byte proof passed 11/11 native Soroban host tests, with the same three-sample verifier accounting of 27,674,520 CPU / 287,827 memory units. The explicit bound is an alternative encoding of the shortest-path normalization assumption; no false-accepting V1 witness was observed. It adds 76 constraints relative to narrow V1 and 8 relative to the wide baseline, with identical six-input verifier arity. This candidate is not deployed on Testnet and is not a resource optimization.

The separate optimized-profile Testnet verifier is `CA66PNSY6COI26UQNM4644EBAITV2JBZLTJWFGQSJATFZXOISDZH5ITV`. Its valid proof succeeded at ledger 6,373,699 with a 29,388,413-instruction declared budget and 11,547 stroops charged. A changed public output and a different valid G1 proof point failed at ledgers 6,373,701 and 6,373,703; each declared 29,389,994 instructions and charged 11,544 stroops. All calls were stateless and wrote no ledger data. Upload/deploy/verification receipts are in [`deployments/testnet-groth16-netting-dual-four-narrow-v1.json`](deployments/testnet-groth16-netting-dual-four-narrow-v1.json). This confirms practical verification of the larger fixed statement, not settlement capacity or full protocol support.

The host-side primal/dual experiment now rejects malformed range witnesses and non-BigInt primal/dual fields without throwing, and checks exact `BigInt` objectives at unit size `10^15`: `(weighted=9×10^15,total=3×10^15,cash=0)`. Its two parallel equal-weight obligations admit two different optimal discharge vectors with valid primal/dual certificates and the same `(W,D,cash)` tuple, confirming that this certificate proves the objective tuple but does not choose Clearing's deterministic record-level tie-break. Short-run 100-participant / 200-edge host medians varied substantially: the prior three-sample run was 44.377 ms and this run measured 122.524 ms (samples 106.865–140.569 ms) on the same declared host. Treat the variance as a warning against claiming stable throughput from these small samples; neither run measured ZK or chain execution. Updated exact data is in [`results-certificate.json`](experiments/flow-dual/results-certificate.json).


## Root-packed accepted-set mask-10 proof

The mask-10 variant of `partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1` was generated from commit `1d5fb47851d333c9174d92644d72022e2310a992` with Noir `1.0.0+275d3ab1a5c916c6ea73e8d6b943f685f574500c`, bb.js 5.3.0, Node v24.22.3 and single-threaded WASM on an AMD EPYC 9V74 runner with five logical CPUs. The pinned circuit source is `480dce130add265964abc12985f1f55197cf600ac98ff6c95c76c382e8002158`; proof and VK SHA-256 are `6b49a7508fe4237fbc44643795bedd7877f01923ec9030c5169208f73b070e36` and `2ddc2a182686cecfa2c51f878939a04478896aed6b77f9ad13df42c3a8f72d23`.

| Metric | One-run result | Scope |
|---|---:|---|
| Public fields / proof / VK | 10 / 10,304 B / 1,888 B | Root-packed UltraHonk/EVM artifact |
| Circuit gates | 971,991 (1,048,576 dyadic) | Fixed 3-party, 4-record relation |
| Proof generation / public verification / VK derivation | 103.932 / 26.368 / 29.418 s | One measurement each |
| Sampled peak process RSS | 2,399,002,624 B | Sampling-based, not allocator peak |
| Fresh public-only verification | Pass; altered public input rejected | Does not authenticate live roots |

This proves one additional accepted-mask branch under the existing fixed circuit. The public fixture discloses its transfer amount, the local prover holds the witness, and this UltraHonk artifact has no matching Soroban verifier. It is not evidence of operator privacy, end-to-end confidential computation, or settlement capacity. The exact fixture and software/resource metadata are in [`result.json`](experiments/ultrahonk/inventory-link/fixtures-partial-cycle-opening-root-dynamic-subset-rootpack-tie-v1-mask10/result.json).


## Groth16 proof with participant net outputs

The versioned `four-cycle-net-outputs-v1` candidate extends the fixed BN254 Groth16 flow relation with three public signed participant net positions encoded as `net + 16`. Its current public statement is domain tag, two synthetic Poseidon commitments, `(weighted,total,cash)`, and encoded net positions `[19,14,15]`, corresponding to `[3,-2,-1]`. Circuit/R1CS SHA-256 are `bea02ac9dda068b7a962dfcdbc925a4751e03672f1c34943e625766ab9370530` and `427385bc4a2965180f6c509025aaec799f842b36be4b68d97e988c835e455496`; the proof is 256 B with 4,183 constraints, 3,999 wires, 9 public and 32 private inputs. This adds 24 constraints and 21 wires to the narrow six-input profile.

One local run used 86.680 s for single-contributor disposable setup, 585 ms for witness generation, 794 ms for proof generation and 339 ms for public verification. A fresh Soroban SDK 30.1.0 host test verified the proof under the default budget and repeated verification three times at exactly 28,702,921 CPU-model units and 298,565 memory-model units. This is local host accounting, not a Testnet transaction or fee. The public root fields are Poseidon commitments from the existing synthetic circuit, not the deployed SHA-256 inventory-contract roots.

The proof binds participant net positions to the witness but does not implement Clearing's record-ID tie-break; canonical compatibility is limited to unique-optimum inputs, and this proof does not itself prove uniqueness. The relation has a fixed graph and narrow ranges, one-contributor setup, local prover visibility and no authenticated accepted inventory, identity/acceptance signatures, ciphertext-opening equality, live-state binding, operator-private computation, atomic transfer or receipt. Net positions are public and may disclose aggregate financial exposure. This is a comparison candidate only; no architecture is selected and settlement remains disabled.

### Net-receipt-floor semantic correction

An audit found that `four-cycle-net-outputs-v1` could satisfy a positive receipt floor using gross credit while also debiting the participant. The 0-floor fixture deployed above did not exercise that case. A regression fixture now reproduces the counterexample in V1 and rejects it in `four-cycle-net-outputs-net-floor-v2`, which adds `debit[i] * credit[i] == 0`; with conservation, this makes the credit-floor check equivalent to the canonical net-receipt condition in this bounded graph. A valid positive-floor witness remains accepted. V1 is preserved as a historical verifier-arity experiment and is not suitable for nonzero receipt floors.

The V2 source/R1CS SHA-256 values are `0e20c57249b72f6810df44172b4263a5ba4dbc6b65df57e3ddf3b848cceb4100` / `cc2c365d86967ea2e5e206d6932a81b705075367f012b32d0139af5f46389184` (4,186 constraints, 3,999 wires, 9 public and 32 private inputs; 256-byte proof). A fresh local run used 88.305 s for disposable single-contributor setup, 770 ms for witness generation, 688 ms to prove and 256 ms to verify. The matching SDK 30.1.0 Soroban host test passed the default budget with three identical samples at 28,702,921 CPU-model / 298,565 memory-model units. `net-receipt-floor-audit.mjs` recompiles both versions, checks exact source/R1CS hashes and shapes, and verifies the semantic counterexample. The V2 candidate has not yet been deployed; hosted CI and a matching V2 contract remain pending. It still uses a fixed synthetic graph/Poseidon roots, does not link to complete accepted inventory or signatures/ciphertexts, and has no operator-private proving or settlement.

## MPC verification of a primal/dual certificate

The secret-shared MP-SPDZ `four-record-dual-certificate` experiment validates the fixed four-record network's proposed flows and node potentials. V2 scalarizes weighted discharge, total discharge, cash movement, and descending record-ID discharge using fixture-domain bounds (scales 648,125 / 38,125 / 625 and base-5 tie weights). Five valid Rep3 runs took 79.895–115.409 ms (median 101.431 ms; nearest-rank p95 115.409 ms), with 4.05823 MB global communication, about 158 rounds, and 62.65–74.52 MB sampled process-group RSS. The canonical greater-ID tie passed; the lower-ID equal-objective alternative was rejected. Positive net-receipt floors passed, while invalid dual, primal, floor, opening and tie cases were rejected with owner outputs zeroed. Source, harness hashes, environment and scenario results are in [`RESULTS-2026-12-22-dual-certificate.json`](experiments/mp-spdz/RESULTS-2026-12-22-dual-certificate.json).

This checks a supplied certificate; it does not privately discover the optimum, prove the result publicly, authenticate current accepted inventory, or authorize settlement. The existing exhaustive four-record MPC optimizer uses 625 candidates and one all-accepted run took 7.399 s / 469.13 MB / about 14,263 rounds. The dual check's lower observed cost is not an equivalent end-to-end comparison because it verifies an externally supplied witness; a distributed solver must still produce and secret-share primal and dual witnesses. The bounded tie encoding aligns this fixed graph's record positions with the observed greater-ID tie, but does not establish arbitrary ID ordering, dynamic topology or discrete/indivisible branches. All three Rep3 processes were local under one administrator. No operator privacy or production trust boundary is established.

## Root-packed residual-dual candidate comparison

The new `partial-cycle-opening-root-dynamic-subset-rootpack-dual-v1` candidate replaces the prior 625-vector exhaustive search with exact bounded primal feasibility plus residual-arc dual potentials over a fixed three-participant, four-record graph. It uses 10 public fields, a 10,304-byte proof and 956,934 circuit gates (1,048,576 dyadic). A fresh, witness-free public verification succeeded and changed public input was rejected. One local run on the declared AMD EPYC 9V74 / five logical CPU environment measured 116.021 s proving, 31.093 s verification, 30.568 s VK derivation and 2,070,609,920 B sampled peak RSS.

For a rough same-machine, same-toolchain single-run comparison, the existing root-packed record-tie relation had 971,991 gates, 107.840 s proving, 25.630 s verification, 31.315 s VK derivation and 2,520,596,480 B sampled RSS. The dual candidate therefore reduced the reported gate count by 15,057 (about 1.55%) and sampled RSS by about 17.9%, while proving was about 7.6% slower and verification about 21.3% slower. Both proofs are 10,304 B with 10 public fields. There is one run per candidate, so these differences are noisy observations, not stable performance claims. Root hashing still dominates circuit work; no Soroban UltraHonk verifier or on-chain cost is measured. Full environments and exact pins are in each fixture's `result.json`.

The candidate's certificate proves the scalarized objective for the supported fixed network and rejects the tested lower-ID objective tie. Its circuit reconstructs fixed contract-format SHA-256 root bytes from synthetic fixture records, but does not bind to live authenticated contract records. It does not bind arbitrary record-ID ordering to the inherited optimizer's global tie semantics, general graph topology or all policy configurations. The same-host MP-SPDZ measurements validate supplied certificate predicates rather than solving and proving the equivalent complete relation. No architecture selection follows from these experiments.

## Round-specific Testnet-context proof and source reproducibility

The mixed partial/indivisible four-record relation was instantiated for CCC V3 round `ce1cf53bf6034bfd22e3d8be211a1eb3e04b135d0fb0d8c91244d2e31831e530`. The circuit source is intentionally round-specific because contract ID, round ID, expiry and participant keys are compiled into the current relation. The generator now stores a separate deterministic source under the external proof-work directory for each round and includes the public `circuit.nr` bytes in the proof fixture. The regression runs two different round contexts twice each: each reproduces identical bytes for its own round, the two sources do not collide, and their hashes differ. Thirteen existing witness-only variants and the historical static source/VK pins continue to pass.

| Metric | One-run result | Scope |
|---|---:|---|
| Circuit source / VK / proof SHA-256 | `62ed3bfd25846401b149d4b0c4296c04547b96301930166d51c2e8d5e0ba4562` / `a861ac46b356186718fb172ae4a6e91b60315a5f7a00a4184c8ef3262b6e84de` / `839dcbdccb1ec49c877136d8b5537e8285becabb24112ee3bde71488d456d002` | Exact public artifacts in the fixture |
| Public fields / proof / VK | 130 / 10,304 B / 1,888 B | UltraHonk EVM-target artifact |
| Circuit gates | 605,193 (1,048,576 dyadic) | Three participants, four accepted cycle records |
| Proof generation / verification / VK derivation | 72.001 / 16.436 / 19.340 s | One measurement each |
| Sampled peak process RSS | 1,602,871,296 B | Sampling-based, not allocator peak |
| Fresh Testnet state read | ledger 6,375,948; round expires at 6,376,817 | One public RPC response matched all four roots and two transfer fields |

Fresh-context verification re-derived the circuit from its public context, re-derived the matching verification key, verified the public proof without a witness, rejected a changed root, and bound the statement to currently sealed Testnet state through the read-only SDK adapter. The RPC response is not authenticated ledger inclusion; no Soroban UltraHonk verifier or settlement ran. The prover saw all synthetic openings. The public statement exposes roots and transfers `[2,1]`; the exact fixed topology permits inference. This does not establish operator privacy or institutional-scale capacity. Evidence is in [`fixture`](experiments/ultrahonk/inventory-link/fixtures-partial-cycle-opening-root-mixed-testnet-context-v1-ce1cf53bf603/) and [`read-only verification`](evidence/testnet/confidential-opening-root-context-proof-ce1cf53bf603.json).

## Bounded output-only statement candidate

The same three-participant/four-record Testnet-context witness was re-proved with a transformed relation whose public statement is the 32-byte inventory root (two `u128` limbs) and two public transfers. The relation retains the bounded accepted-opening, policy, and residual-dual checks. It omits duplicate policy and accepted roots because those are in the inventory-root preimage; it also omits the opening-attestation root, which must be checked against current contract state by a future verifier/settlement adapter. This reduction is not a complete proof-to-live-state binding.

| Metric | Four-root context relation | Output-only candidate | Difference |
|---|---:|---:|---:|
| Public fields | 130 | 4 | -126 |
| Circuit gates | 605,193 | 478,180 | -21.0% |
| Proof bytes | 10,304 | 9,920 | -3.7% |
| Key derivation | 19.340 s | 15.247 s | -21.2% |
| Proving | 72.001 s | 55.124 s | -23.4% |
| Sampled peak RSS | 1,602,871,296 B | 1,413,466,240 B | -11.8% |

These are single-run, same-host, same-toolchain observations, not stable performance claims. The output-only candidate's source/VK/proof hashes are `14efc2e4b2bc4aa95504dac158a86e5d4b2447b3da9c6fcf512f40957a7fd9ad`, `5713fa7ffcd5070d5f6ad3abeaa3042d2d02f9fda44fca896694a2949dbcb47f`, and `162437ab663a51ecd70a3148301ef8901fd283f82ec782d613a1926f75e33ec9`; the committed fixture records the full run configuration and limitations. Its UltraHonk EVM-target proof has been verified locally without a witness and changed inventory root and transfer outputs are negative verification cases. This is not Soroban verification, current authenticated ledger state, operator-private computation, hidden settlement, atomic settlement, or a receipt. Public transfers remain visible and may disclose invoice information. No settlement was submitted.

## Integrated MPC optimizer and residual-dual certificate

The MP-SPDZ Rep3 experiment now performs an exact bounded search on secret shares, constructs a four-node residual potential inside the MPC computation, and checks the certificate before revealing one feasibility bit and owner-scoped participant net positions. It covers the same fixed four-record/three-party all-accepted workload as `cc_four_record_cycle.mpc`, plus the canonical parallel-edge tie and an infeasible receipt-floor case.

| Configuration | Runs | Protocol time | Aggregate traffic | Approx. rounds | Sampled peak RSS |
|---|---:|---:|---:|---:|---:|
| Existing exhaustive four-record optimizer | 3 | 7.144–7.908 s; median 7.888 s | 469.130 MB | 14,263 | 562.61–562.68 MB |
| Scalarized optimizer + in-MPC dual construction/check | 3 | 6.078–9.058 s; median 7.597 s | 400.321 MB | 8,867 | 561.10–561.17 MB |

The integrated variant matched the exact oracle's all-accepted net positions `[3,-2,-1]`, selected the greater-position parallel obligation in the tie (`[1,-1,0]` nets), and returned infeasible with zero outputs for impossible receipt floors. The residual graph has ten arcs (four obligations, three debit, three receipt); bounded costs make the simple-path potential shift safe in this fixture. See the reproducible artifact [`RESULTS-2026-12-22-dual-optimizer.json`](experiments/mp-spdz/RESULTS-2026-12-22-dual-optimizer.json).

These measurements do not isolate the certificate's marginal cost: the integrated variant also replaces the baseline's nested objective comparisons with exact scalarization that includes its fixed record-position tie score. Its median is 3.69% lower in this small sample, traffic is 14.67% lower and approximate rounds are 37.83% lower; no broad efficiency or scalability conclusion follows. MPC parties do not reconstruct the complete witness within the protocol, but all processes and logs run under one host administrator, so operator privacy and independent administrative trust are not established. This is not a public ZK proof and it does not bind authenticated accepted inventory or settle funds on Stellar.
