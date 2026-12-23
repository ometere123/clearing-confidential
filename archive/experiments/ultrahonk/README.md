# UltraHonk weighted-subset experiment

This is a second proof-system experiment for the same bounded financial relation used in the Groth16 and MP-SPDZ work: three indexed participants, two indivisible obligations, fixed weights 2 and 1, spend caps, reserves, net receipt floors, and the objective order weighted discharge, total discharge, then minimum positive net debit. It includes Poseidon2 commitment openings. The Groth16 circuit uses Circomlib Poseidon, so the commitment hash family differs even though the financial relation and candidate set match.

This is a synthetic research fixture. It does not use participant records, accepted real obligations, or a real asset. It does not prove accepted-set completeness, participant identity, current authorization, settlement outputs, or confidential cash movement. The two selected-edge bits are public. The prover receives the complete witness.

## Reproduce

Requirements: Node.js 24+, npm, Git, and network access to the npm registry, `github.com/noir-lang/poseidon`, and the Barretenberg CRS hosts. To use a persistent cache for public CRS bytes, set `CC_ULTRAHONK_CRS_DIR` to a local path. The benchmark uses the single-threaded bb.js WASM backend.

```sh
npm ci --prefix experiments/ultrahonk --ignore-scripts
npm --prefix experiments/ultrahonk run benchmark
```

The script verifies the Poseidon v0.3.0 Git tag resolves to commit `0880c371e88e583d39515fd3f877538657ac41eb`, compiles the Noir circuit with the pinned 1.0.0 WASM compiler, creates a randomized UltraHonk proof in full-ZK `evm` mode, and verifies five proofs. It also requires the circuit to reject a nonoptimal subset and an infeasible receipt-floor witness, then checks rejection of an altered public commitment. Public proof, public inputs, verification key, and measurements are written to `fixtures/`; the synthetic witness is not written as an artifact.

## Recorded run

The run in `fixtures/experiment-results.json` used Node 24.22.3 on the managed x86_64 workspace (AMD EPYC 9V74, 5 vCPUs, about 18.9 GiB RAM), with one bb.js WASM thread. Noir compiler: `1.0.0+275d3ab1a5c916c6ea73e8d6b943f685f574500c`; bb.js: 5.3.0; Poseidon package commit above.

| Measurement | Result | Scope |
|---|---:|---|
| ACIR gates / dyadic gates | 3,663 / 4,096 | Noir/UltraHonk counters; not directly comparable to Groth16 R1CS constraints |
| Public inputs | 5 | Domain tag, two commitments, selected bits |
| Proof / verification key | 7,232 / 1,888 bytes | UltraHonk / BN254 |
| Witness generation | 16.4 ms | One synthetic witness |
| Proof generation | 667.7 ms median; 794.2 ms p95 nearest-rank | Five runs; p95 equals the maximum at `n=5` |
| Verification | 114.6 ms median; 117.5 ms p95 nearest-rank | Five runs; includes recomputing the verification key in bb.js |
| Peak process RSS | 614,023,168 bytes | Includes Noir/Barretenberg WASM and verifier/prover work |
| Valid / invalid cases | 5 valid proofs; nonoptimal subset, infeasible floor, and altered public input rejected | The two witness failures occur before proof generation; the altered public input is rejected by verification |

The benchmark used warm cached CRS files. The exact public SRS source-file hashes and sizes are recorded in the result JSON. Hash pinning makes the bytes identifiable but does not establish who generated the CRS, whether the ceremony was sound, or whether every user should trust its provenance.

## Architecture implications

UltraHonk is a viable full-ZK off-chain candidate for this small relation. It has no per-circuit Groth16 setup ceremony, but this deployment uses a universal BN254 KZG CRS whose ceremony provenance remains a trust question. The measured proof is about 28 times the size of the 256-byte Groth16 proof, while the single-threaded off-chain proving times are in a similar range in these small, non-normalized runs. The Groth16 fixture has a one-run measurement; the UltraHonk run has five. Their verification code paths and commitment hash functions differ, so these figures do not establish a definitive performance winner.

The `evm` target is explicitly the ZK-enabled setting (`disableZk: false`) in bb.js 5.3.0; the `evm-no-zk` target is separate. The runtime log reports “Ultra Verifier (with ZK),” and the five valid proofs are distinct. This is not a Soroban verifier. It uses the EVM/Keccak transcript. No Soroban UltraHonk verifier was implemented or costed, and no proof was checked on Stellar. Both this experiment and the Groth16 baseline use BN254; this candidate does not improve the curve's classical security margin by itself.

The result keeps UltraHonk in the candidate set. It does not select it for production. A compatible Soroban verifier, complete round statement, authenticated inventory, participant authorization, operator-private proving, SRS provenance review, repeated larger-network benchmarks, and independent cryptographic review remain open.
