# Groth16 / BLS12-381 bounded clearing experiment

This curve candidate compiles the existing weighted two-obligation clearing circuit unchanged with Circom's `--prime bls12381`, then proves and verifies the same 3-party/2-obligation relation with snarkjs. It keeps the financial constraints, values, fixed weights and public-input order identical to the BN254 fixture. The `circomlib` Poseidon constants were originally parameterized for BN254 and are reduced in the BLS12-381 scalar field here; that commitment variant is experimental and is not a recommended production hash parameter set. The experiment compares the Groth16 curve/backend path, not a deployable confidential protocol.

The local Powers-of-Tau and zkey ceremonies each have one contributor. All witness, setup and entropy data are transient and excluded from the repository. Only synthetic public proof/key fixtures and measurements are recorded. Never use this single-contributor setup for financial assets.

To reproduce with the pinned Groth16 tools described in [`../groth16/toolchain.json`](../groth16/toolchain.json):

```sh
CC_GROTH16_TOOLS=/path/to/isolated/groth16-tools \
  node experiments/groth16-bls381/build-and-prove.mjs
```

The host verifier support is documented in Stellar [CAP-0059](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0059.md). BLS12-381 pairing support predates the BN254 extensions: CAP-0059 requires Protocol 22, while CAP-0080's BN254 MSM/scalar arithmetic and curve membership extensions require Protocol 26. Protocol 30 supports both.

## Soroban verifier and Testnet evidence

`contracts/groth16-bls381-verifier` embeds the fixed BLS verification key and uses the Soroban SDK 30.1.0 BLS G1/G2 and pairing host functions. Five focused host tests plus one cost probe pass. The valid proof was accepted on CCC Stellar Testnet Protocol 30; replacing proof C with another well-formed subgroup point and decrementing the final public selection input both failed closed. This is a stateless verifier test, not a clearing state transition or settlement.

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

The five Soroban host tests reject wrong statements, invalid points, noncanonical inputs and wrong arity. The exact deployed contract, transactions, resource budgets and fees are recorded in [`deployments/testnet-groth16-bls381-verifier.json`](../../deployments/testnet-groth16-bls381-verifier.json). Reproduction of the prover and host tests is separate from the Testnet deployment script, [`scripts/testnet-groth16-bls381-verifier.mjs`](../../scripts/testnet-groth16-bls381-verifier.mjs).

The comparable BN254 host probe reports 32,171,360 CPU instructions and 202,732 memory bytes for this same weighted-subset statement. The weighted BN254 verifier used 34,009,346 Testnet instructions, versus 63,393,425 for BLS12-381. These are one-run results, and the live resource figures are network simulation estimates, not a controlled fee benchmark. BLS12-381's stronger commonly cited pairing security target is relevant but not a system security guarantee; circuit soundness, setup, implementation, key governance, and the operator seeing the witness remain separate concerns.

The benchmark intentionally does **not** recommend the experimental Poseidon parameterization: Circomlib's BN254 constants are reduced into BLS12-381 Fr to preserve the constraint structure. This needs independently reviewed parameter generation before any product use. The Groth16 setup also has one contributor and is not production trusted-setup evidence.

See [`fixtures/experiment-results.json`](fixtures/experiment-results.json) for exact pins, setup warnings, proof sizes, timing, memory scope and hashes.
