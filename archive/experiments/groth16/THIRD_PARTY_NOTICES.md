# Third-party notices

This experiment imports the `Poseidon`, `Num2Bits` and `LessEqThan` Circom templates from **circomlib 2.0.5**, upstream commit `cff5ab6288b55ef23602221694a6a38a0239dcc0`, repository <https://github.com/iden3/circomlib>. Its source headers grant GPL-3.0-or-later. The circuit directory is separately marked GPL-3.0-or-later and includes the GPLv3 text in [`COPYING`](COPYING). The library source is installed outside the repository for builds and is not copied into this checkout.

Build tools used in the experiment are also separately licensed GPL-3.0 packages: `circom2` npm wrapper 0.2.23 (compiler 2.2.3) from <https://github.com/antimatter15/circom>, and `snarkjs` 0.8.1 from <https://github.com/iden3/snarkjs>. These tools are installed outside this repository and are not distributed by this product. Package versions, upstream commits and npm integrity values are listed in [`toolchain.json`](toolchain.json).

The Soroban verifier in `contracts/groth16-verifier` is newly authored and licensed under the repository MIT license. It does not copy source from the Nethermind Stellar Private Payments reference. That project informed the review of Soroban BN254/Groth16 serialization; its exact source pin and limitations are recorded in `RESEARCH_REGISTER.md`.
