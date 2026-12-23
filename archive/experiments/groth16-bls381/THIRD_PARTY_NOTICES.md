# Third-party notices

## Poseidon2 BLS12-381 parameters

The width-3 BLS12-381 scalar-field parameter values in `parameters/poseidon2-bls381-width3.json` were extracted from `plain_implementations/src/poseidon2/poseidon2_instance_bls12.rs` in [HorizenLabs/poseidon2](https://github.com/HorizenLabs/poseidon2) at commit `055bde3f4782731ba5f5ce5888a440a94327eaf3`, Git blob `67ccd0a96278a6c64677fd77f4c0fbe76bb7ca82`. The upstream repository offers the source under MIT and Apache-2.0 licenses. This repository's implementation is independently written and uses only the selected width-3 field parameters; it does not copy the upstream Rust implementation.

The design reference is Poseidon2, ePrint 2023/323: <https://eprint.iacr.org/2023/323>. Parameter provenance and a source pin do not establish security or substitute for cryptographic review.
