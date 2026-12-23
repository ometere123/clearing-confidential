# Rejected BLS Poseidon2 parameter import

These proof fixtures were generated from an erroneous JSON import of the pinned HorizenLabs Poseidon2 BLS12-381 constants. The extraction converted 256-bit hexadecimal integers through JavaScript IEEE-754 `Number`, rounding their low bits. The local implementation and its initial self-generated vector agreed with each other, but the independent upstream known-answer test for the `[0, 1, 2]` permutation did not match.

These artifacts are retained to document the failed experiment. They do not use the exact pinned upstream parameters and must not be described as a BLS-field Poseidon2 implementation or used in verifier deployments. The parameter file and test harness were corrected to preserve the constants as exact decimal strings and now match the upstream test vector. A fresh proof fixture will be generated separately under `fixtures/poseidon2/`.
