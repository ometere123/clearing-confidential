# Weighted subset proof experiment

This experiment uses a synthetic three-party graph with two indivisible obligations, fixed weights 2 and 1, and values bounded by 200. It proves a committed witness satisfies the encoded policy constraints and that the public selected bits identify a feasible subset with the canonical weighted/total/cash-movement optimum. It does not prove accepted-obligation completeness, identity, current authorization, general-network optimality, operator privacy, or settlement.

## Reproduce the local proof

Install the pinned Circom/snarkjs tools outside this repository as recorded in `toolchain.json`, then run:

```sh
CC_GROTH16_TOOLS=/path/to/isolated/tools CC_GROTH16_REPLACE_FIXTURES=1 \
  node experiments/groth16/scripts/build-weighted-subset-proof.mjs
```

The script refuses to overwrite the checked-in public fixtures unless `CC_GROTH16_REPLACE_FIXTURES=1` is explicitly set. Witness and setup intermediates are created with owner-only permissions under a temporary directory and removed on normal completion or handled failure. The generated proof, public statement, verification key, hashes and one-run measurements contain no witness values.

Check either proof fixture without network access:

```sh
node scripts/testnet-groth16-verifier.mjs --check-fixture
CC_VERIFIER_FIXTURE_DIR=experiments/groth16/weighted-subset/fixtures \
  node scripts/testnet-groth16-verifier.mjs --check-fixture
```

## Soroban/Testnet research verification

The CI job builds and uploads a WASM artifact named `weighted-groth16-verifier-wasm` using the weighted fixture's verification key. Download it from a successful CCC CI run to a restricted temporary directory. With the independent CCC Testnet wallet manifest and its owner-only deployer seed available outside Git, use a new manifest path:

```sh
export CC_VERIFIER_MANIFEST=deployments/testnet-groth16-weighted-subset.json
export CC_VERIFIER_FIXTURE_DIR=experiments/groth16/weighted-subset/fixtures
export CC_VERIFIER_WASM=/tmp/cc-weighted-wasm/clearing_confidential_groth16_verifier.wasm

node scripts/testnet-groth16-verifier.mjs --deploy
node scripts/testnet-groth16-verifier.mjs --verify-valid
node scripts/testnet-groth16-verifier.mjs --verify-invalid
node scripts/testnet-groth16-verifier.mjs --verify-invalid-proof
node scripts/testnet-groth16-verifier.mjs --verify-noncanonical-scalar
node scripts/testnet-groth16-verifier.mjs --verify-noncanonical-point
```

The script pins Soroban RPC to Stellar Testnet, checks the independent repository and wallet manifest, binds the verification-key hash and fixture directory into the deployment manifest, and refuses an existing manifest. The negative calls use the stateless `require_valid` entry point and should fail without changing financial state. A successful proof call is evidence of on-chain verification only; the contract does not register obligations, authorize participants, manage residual liabilities, or settle assets. Record the actual transaction outcomes and resource measurements in the deployment manifest and evidence index before claiming Testnet success.
