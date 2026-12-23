# Bounded netting-dual Groth16 experiments

This folder contains fixed three- and four-obligation research circuits. The profile names, dependency pins, source/R1CS hashes, witness vectors and arithmetic bounds are in `toolchain.json`. These are experiments, not a complete confidential clearing protocol.

## Reproduce a proof

Install the pinned dependencies from the repository root, then choose a fresh fixture directory. The runner refuses to overwrite any existing fixture and resolves a relative output directory under this folder:

```sh
npm ci --prefix experiments/groth16 --ignore-scripts
CC_NETTING_DUAL_FIXTURE_DIR=fixtures-local-three-1 npm --prefix experiments/groth16 run netting-dual:prove
CC_NETTING_DUAL_FIXTURE_DIR=fixtures-local-four-1 npm --prefix experiments/groth16 run netting-dual:prove-four
CC_NETTING_DUAL_FIXTURE_DIR=fixtures-local-four-wide-1 npm --prefix experiments/groth16 run netting-dual:prove-four-wide
CC_NETTING_DUAL_FIXTURE_DIR=fixtures-local-four-bounded-1 npm --prefix experiments/groth16 run netting-dual:prove-four-bounded
```

The runner fails closed when source hash, R1CS hash, constraint/wire counts, or statement arity differs from the profile pins. It performs valid-proof verification and rejects an altered public output, invalid primal/dual witnesses, an out-of-range amount/policy, and an out-of-range potential. Private witness and disposable setup files are created with owner-only permissions in a temporary directory and removed at exit. Groth16 proof and VK hashes vary because the local setup is randomized; reproducibility means the source/R1CS/profile/public-statement pins and verifier result match.

To verify a generated proof in the Soroban host model:

```sh
VERIFIER_RESOURCE_BENCH=netting-dual \
VERIFIER_VK_JSON="$PWD/experiments/groth16/netting-dual/fixtures-local-four-1/verification-key.json" \
VERIFIER_PROOF_FIXTURE_DIR="$PWD/experiments/groth16/netting-dual/fixtures-local-four-1" \
cargo test --manifest-path contracts/Cargo.toml -p clearing-confidential-groth16-verifier --locked -- --nocapture
```

The local powers-of-tau and circuit setup use one contributor and are not security-qualified. Do not use them for real value or to authorize settlement. A proof confirms only the exact fixed relation named in its result manifest. It does not authenticate a live accepted inventory, participant identity or signatures, ciphertext openings, current ledger state, operator-private computation, or transfer authorization.

The `four-cycle-bounded-potential-v2` profile explicitly checks every normalized potential is at most 9,516. Its generated witness accepts a valid potential at the exact boundary and rejects the same translated witness at 9,517. It has 4,235 constraints / 4,046 wires, compared with 4,159 / 3,978 for the narrower V1 candidate and 4,227 / 4,046 for the wide baseline. All profiles have six public inputs, so these three have equal verifier arity. This is an arithmetic-bound candidate; its extra constraints do not improve the measured Soroban verification cost and it has no live inventory binding.
