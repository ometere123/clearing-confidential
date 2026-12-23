# Groth16 / BLS12-381 bounded clearing experiment

This experiment compares Groth16 over BLS12-381 on the same bounded 3-party/2-obligation weighted-subset financial relation used by the BN254 fixture. The original run reused BN254-generated Circomlib Poseidon constants in BLS12-381 Fr. Those artifacts remain as historical evidence under `fixtures/`; they are not an acceptable BLS-field commitment construction and are not used by the new candidate run.

The current candidate uses the Poseidon2 width-3 parameter set for BLS12-381 Fr from the pinned [HorizenLabs/poseidon2](https://github.com/HorizenLabs/poseidon2/tree/055bde3f4782731ba5f5ce5888a440a94327eaf3) source. The parameter file stores exact canonical decimal strings, and the local implementation matches the pinned upstream Rust known-answer test for permutation input `[0, 1, 2]`. A rate-2 field sponge binds input length and distinct obligation/policy domain tags before absorbing the same private inputs. A separate JavaScript field-arithmetic implementation is cross-checked against the Circom circuit. An earlier lossy parameter import was rejected; its artifacts remain under [`fixtures/poseidon2-rounded-constants-invalid`](fixtures/poseidon2-rounded-constants-invalid). This is still an unaudited candidate commitment, not a final architectural selection.

The local Powers-of-Tau and zkey ceremonies each have one contributor. By default, witness, setup and entropy data are transient and excluded from the repository. Only synthetic public proof/key fixtures and measurements are recorded. Never use this single-contributor setup for financial assets.

To regenerate the parameter JSON from a checkout of the exact upstream commit, pass its `poseidon2_instance_bls12.rs` path to the importer. It checks both the upstream blob ID and SHA-256 before writing exact decimal strings:

```sh
node experiments/groth16-bls381/scripts/import-poseidon2-params.mjs \
  /path/to/poseidon2/plain_implementations/src/poseidon2/poseidon2_instance_bls12.rs
```

To reproduce with the pinned Groth16 tools described in [`../groth16/toolchain.json`](../groth16/toolchain.json):

```sh
CC_GROTH16_TOOLS=/path/to/isolated/groth16-tools \
  node experiments/groth16-bls381/build-and-prove.mjs
```

For an additional candidate run, `CC_GROTH16_BLS381_DOMAIN_TAG` accepts a canonical decimal BLS Fr value or `0x`-prefixed 32-byte lowercase hex, and `CC_GROTH16_BLS381_FIXTURE_DIR` selects a new directory beneath `experiments/groth16-bls381/fixtures`. Each default run performs a fresh one-contributor setup, so its verification key differs from any existing deployment and must be used to build/deploy a matching verifier.

For a round-bound experiment that must reuse one deployed verifier key across setup and proving, set `CC_GROTH16_BLS381_EXPORT_ZKEY` to a new path outside the repository on the setup run. The script exports that proving key with mode `0600` plus a hash/circuit sidecar; this file is a public proving artifact, not a private witness, but it remains outside Git. On the later proving run, set `CC_GROTH16_BLS381_REUSE_ZKEY` to that exact file. The runner checks its hash, the compiled R1CS hash, specialized circuit hash and pinned Poseidon2 parameter hash before using it. The domain tag must be copied from the matching gate's `open_round` result. This does not prove that private obligations/policies correspond to accepted inventory records, and a one-contributor setup is not security-qualified.

`fixtures/proof-gate-key-v1/` is the bootstrap key/proof pair compiled into a separate CCC Testnet verifier. It used domain tag `0` before any gate round existed, so its proof is not round-bound. The verifier accepted that synthetic public proof on Testnet; a live gate run must reuse its proving key and regenerate the proof for the fresh tag returned by that live gate. The initial `circom2 --inspect` run reported unused comparator-internal signals and branch-local amount inputs on constant-zero TAKE branches. Both amount witnesses are independently range-constrained and included in the public commitment relation; the warnings are retained as review evidence, not dismissed as an audit. The full circuit still requires independent underconstraint review.

The host verifier support is documented in Stellar [CAP-0059](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0059.md). BLS12-381 pairing support predates the BN254 extensions: CAP-0059 requires Protocol 22, while CAP-0080's BN254 MSM/scalar arithmetic and curve membership extensions require Protocol 26. Protocol 30 supports both.

## Historical BLS verifier and Testnet evidence

`contracts/groth16-bls381-verifier` embeds the fixed BLS verification key and uses the Soroban SDK 30.1.0 BLS G1/G2 and pairing host functions. The historical key below uses BN254-derived Poseidon constants reduced into BLS Fr. Five focused host tests plus one cost probe passed for that configuration. The valid proof was accepted on CCC Stellar Testnet Protocol 30; replacing proof C with another well-formed subgroup point and decrementing the final public selection input both failed closed. This is a stateless verifier test, not a clearing state transition or settlement.

| Measurement | Recorded result | Scope / limit |
|---|---:|---|
| Circuit | 3,895 wires; 3,987 constraints; 17 private / 5 public inputs | Same source, financial fixture and public input layout as BN254; scalar field and commitment parameterization differ |
| Proof / public input | 384 / 160 bytes | Groth16 over BLS12-381 |
| Verification key JSON | 5,397 bytes | Public `snarkjs` JSON; embedded contract point bytes use the host encoding |
| Witness/check, prove, verify | 683.604 / 1,281.483 / 526.478 ms | One run; the local setup is one-contributor |
| Soroban host-model cost | 60,378,633 CPU instructions; 301,341 memory bytes | One native test-host measurement; SDK warns native Rust may underestimate equivalent Wasm VM cost |
| Testnet valid call | 63,393,425 declared/simulated instruction budget; 21,940 stroops charged | One Protocol 30 invocation, transaction `02058b050799c53f4a5900b82b58bcf4038a5482d991413b0436758cc7c9df51`, ledger 6347399 |
| Testnet invalid calls | Both failed, each at 63,395,006 simulated instructions | Well-formed wrong proof and altered public statement; receipts in the deployment manifest |
| Wasm | 23,447 bytes; SHA-256 `0671662855b1735f190ff4eb2d45e91d82b1b97d72b1ef14a47f9f2387f5bfda` | Stellar CLI 30.0.1, optimize disabled |

The five Soroban host tests reject wrong statements, invalid points, noncanonical inputs and wrong arity. The exact deployed contract, transactions, resource budgets and fees are recorded in [`deployments/testnet-groth16-bls381-verifier.json`](../../deployments/testnet-groth16-bls381-verifier.json). That deployment embeds the historical BN254-derived commitment fixture's verification key. The new Poseidon2 proof fixture is generated into `fixtures/poseidon2/` and has not yet been verified by a separately deployed Soroban contract. Reproduction of the prover and host tests is separate from the Testnet deployment script, [`scripts/testnet-groth16-bls381-verifier.mjs`](../../scripts/testnet-groth16-bls381-verifier.mjs).

The comparable legacy BN254 host probe reports 32,171,360 CPU instructions and 202,732 memory bytes for its weighted-subset statement. That verifier used 34,009,346 Testnet instructions, versus 63,393,425 for this legacy BLS verifier. These are one-run results and are not controlled fee benchmarks. The exact-parameter Poseidon2 circuit and verifier are a separate candidate; do not use this legacy deployment's host or chain costs as its result.

The exact-parameter candidate uses BLS12-381 Fr Poseidon2 constants from the pinned upstream Rust implementation. Its exact importer and external known-answer test are described above. The candidate has 7,245 constraints versus 3,987 in BN254's Circomlib-Poseidon circuit. Five-run proof generation was median/p95 1.251/1.354 s; verification was 0.349/0.536 s; one-contributor setup took 408.223 s. The controlled same-host BN254 comparison is in [`BENCHMARKS.md`](../../BENCHMARKS.md). Six Soroban host tests passed against the candidate key and fixture. The candidate key was then deployed separately on CCC Testnet: the valid proof succeeded and a changed proof plus changed public statement failed. Valid and invalid calls used 63,357,089 / 63,358,669 simulated instructions and charged 21,929 / 21,927 stroops, respectively. The exact deployment and transactions are in [`deployments/testnet-groth16-bls381-poseidon2-verifier.json`](../../deployments/testnet-groth16-bls381-poseidon2-verifier.json). This remains a stateless fixed-statement verifier, not confidential clearing or settlement. The candidate Groth16 setup still has one contributor and is not production trusted-setup evidence.

## Parameter provenance and limits

The parameter source is the MIT/Apache-2.0 licensed `plain_implementations/src/poseidon2/poseidon2_instance_bls12.rs` at commit `055bde3f4782731ba5f5ce5888a440a94327eaf3`, blob `67ccd0a96278a6c64677fd77f4c0fbe76bb7ca82`. The local JSON preserves the width-3, degree-5, 8-full-round, 56-partial-round values and their field elements. This provenance supports reproducibility, not an independent cryptographic audit. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

See [`fixtures/experiment-results.json`](fixtures/experiment-results.json) for exact pins, setup warnings, proof sizes, timing, memory scope and hashes.
