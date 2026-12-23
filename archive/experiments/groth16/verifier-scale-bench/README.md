# 130-input Soroban verifier resource experiment

This experiment isolates the generic Groth16 verifier's public-input accumulation cost. It is not a clearing circuit, does not prove financial facts, and is not security-qualified. The one-contributor local setup is deliberately disposable. Its proof and key must not be used for financial authorization or deployment.

The public circuit statement has 130 Boolean scalar inputs, each constrained by `x * (x - 1) = 0`. The BN254 and BLS12-381 fixtures use equivalent R1CS statements and the same public input vector. The previous verifier path accumulated one scalar multiplication/addition per public field. Soroban SDK 30.1.0 also exposes native G1 multi-scalar multiplication (MSM); the verifier now uses it for five or more public fields and keeps the measured two-input path unchanged. The purpose is to estimate contract verifier overhead as statement arity grows, not to compare proof-system soundness or complete clearing proofs.

## Fixture provenance

The fixtures under `fixtures/{bn254,bls12381}` contain only a public proof, 130 public scalars, a verification key and a manifest. The `*-packed` fixtures contain a proof for the identical 130-bit Boolean vector represented by one little-endian packed field scalar. No witness, proving key or ceremony material is included. The BN254 setup used Circom 2.2.3 and snarkjs 0.8.1 with a disposable single-contributor setup. The BLS12-381 setup used the same tool versions and a disposable one-contributor phase-1/phase-2 and Groth16 setup. Neither setup establishes a production trusted setup. Exact fixture hashes are in each `manifest.json`.

To recreate the packed fixtures, install the tool versions above in an isolated directory and run `CC_GROTH16_TOOLS=/absolute/tool/path CC_GROTH16_PACKED_FIXTURE_ROOT=/tmp/cc-packed-repro node experiments/groth16/verifier-scale-bench/scripts/generate-packed-fixtures.mjs`. The output-root override prevents replacement of checked-in public fixtures. The runner checks Circom 2.2.3, snarkjs 0.8.1, the circuit source SHA and each curve's expected R1CS SHA before packaging. It makes fresh disposable one-contributor setups and writes only public proof artifacts to the selected directory. Verification keys and proof hashes are expected to differ because each run uses fresh random setup contributions; matching source/R1CS plus snarkjs and contract verification establish relation-level reproducibility, not byte-identical proof output. Run the Soroban host tests with the generated verification-key and fixture directory paths to check the regenerated proofs against the actual contract verifier. To recreate the uncompressed 130-input fixture, compile `public-bool-130.circom` with Circom 2.2.3 for `bn128` and `bls12381`, using `--r1cs --wasm --sym --inspect`, then use snarkjs 0.8.1 to create a local powers-of-tau file of at least power 10, contribute once, verify and prepare phase 2; run Groth16 setup and a local zkey contribution. Calculate a witness for a public vector alternating 0 and 1, generate a proof, and verify it with snarkjs before converting to Soroban byte ordering. Keep setup, witness and proving key outside the repository and remove them after the test. All setups here are functional host benchmarks only.

## Soroban host-model benchmark

The ordinary verifier build remains limited to its existing 2/5-input statements. Benchmark branches only activate with the explicit `VERIFIER_RESOURCE_BENCH=130` or `VERIFIER_RESOURCE_BENCH=packed-130` setting and the matching synthetic verification key. They are used for local host-budget tests and CI-only WASM compilation. Never deploy these synthetic keys to Testnet or use them to authorize financial statements.

Run each curve separately:

```sh
VERIFIER_RESOURCE_BENCH=130 \
VERIFIER_VK_JSON="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bn254/verification-key.json" \
VERIFIER_PROOF_FIXTURE_DIR="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bn254" \
cargo test --manifest-path contracts/groth16-verifier/Cargo.toml -- --nocapture

VERIFIER_RESOURCE_BENCH=130 \
VERIFIER_VK_JSON="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bls12381/verification-key.json" \
VERIFIER_PROOF_FIXTURE_DIR="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bls12381" \
cargo test --manifest-path contracts/groth16-bls381-verifier/Cargo.toml -- --nocapture

VERIFIER_RESOURCE_BENCH=packed-130 \
VERIFIER_VK_JSON="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bn254-packed/verification-key.json" \
VERIFIER_PROOF_FIXTURE_DIR="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bn254-packed" \
cargo test --manifest-path contracts/groth16-verifier/Cargo.toml -- --nocapture

VERIFIER_RESOURCE_BENCH=packed-130 \
VERIFIER_VK_JSON="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bls12381-packed/verification-key.json" \
VERIFIER_PROOF_FIXTURE_DIR="$PWD/experiments/groth16/verifier-scale-bench/fixtures/bls12381-packed" \
cargo test --manifest-path contracts/groth16-bls381-verifier/Cargo.toml -- --nocapture
```

## Result and implication

Three fresh native Soroban host-model verifications produced identical samples per case. “Sequential” was measured before the MSM change on the same fixtures. The 5-field sequential baselines are retained from the earlier Groth16 experiment notes; the other rows are the repeated measurements made in this experiment.

| Curve | Accumulation path | Public fields | CPU instruction cost | Memory cost | Default 100M host budget |
| --- | --- | ---: | ---: | ---: | --- |
| BN254 | Sequential baseline, 130 fields | 130 | 226,440,519 | 288,492 | Rejected |
| BN254 | Native G1 MSM, 130 fields | 130 | 69,254,910 | 727,514 | Accepted |
| BN254 | Sequential baseline, 5-field clearing fixture | 5 | 32,171,360 | 202,732 | Accepted |
| BN254 | Native G1 MSM, same 5-field fixture | 5 | 27,340,234 | 285,360 | Accepted |
| BN254 | Same 130 bits packed little-endian, current path | 1 | 25,951,048 | 199,820 | Accepted |
| BLS12-381 | Sequential baseline, 130 fields | 130 | 567,415,779 | 399,181 | Rejected |
| BLS12-381 | Native G1 MSM, 130 fields | 130 | 234,835,158 | 907,939 | Rejected |
| BLS12-381 | Sequential baseline, 5-field fixture | 5 | 60,378,633 | 301,341 | Accepted |
| BLS12-381 | Native G1 MSM, same 5-field fixture | 5 | 50,043,335 | 421,745 | Accepted |
| BLS12-381 | Same 130 bits packed little-endian, current path | 1 | 44,152,711 | 298,125 | Accepted |

The 100M limit is the default in pinned Soroban host 30.0.1 source; the tests reset to this budget explicitly. This is not a Testnet transaction simulation or a claim that the live network has identical settings. Native MSM reduced cost at 130 fields about 3.27x for BN254 and 2.42x for BLS12-381; it also reduced cost on the existing five-field fixtures by about 15% and 17%, respectively. It increases host-model memory cost because it materializes point/scalar vectors. BN254's MSM path fit the local default budget at 130 fields; BLS12-381's did not. The one-field packed statement passed on both curves and reduced the sequential 130-field cost about 8.7x for BN254 and 12.9x for BLS12-381. Packing preserves the Boolean vector's full public information: the scalar still reveals all bits. It says nothing about private clearing, optimality or operator privacy. Packing reduces statement arity, while cryptographic roots are still needed to bind larger structured values. Contract tests accept valid proofs and reject changed public inputs. No benchmark contract was deployed, and no Testnet state changed.

Hosted run `50889995603` successfully compiled all four optimized no-deployment WASM candidates and reran the matching host/proof tests in its contract job. Sizes and hashes are preserved in `host-cost-results.json`; the contract artifact bundle is `verifier-arity-benchmark-wasm`. The source run's overall result is not green because its Rust job caught two contract-workspace formatting differences, now fixed locally; its TypeScript, UltraHonk, guard and actionlint jobs passed, and localnet was still running at the time of this update.

For the packed relation, the largest reconstructed integer is `2^130 - 1`, below both BN254 Fr and BLS12-381 Fr moduli. The bit decomposition therefore has no field-wrap alias in this bounded statement. The test is not evidence that an arbitrary multi-field clearing statement can be packed into one scalar without a hash/commitment relation.

The printed figures are native Soroban host-model budget deltas, not Stellar fee estimates, submitted transaction resource declarations or live Testnet CPU consumption. Proof generation, Wasm size, live network limits, network fees and stateful settlement composition are separate measurements. Testnet settlement remains disabled.
