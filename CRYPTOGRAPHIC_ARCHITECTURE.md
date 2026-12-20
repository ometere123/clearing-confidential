# Cryptographic architecture and selection gate

## Current status

No production proof-system architecture has been selected. A Groth16 experiment is built and deployed only to test whether a genuine BN254 proof can be checked by Soroban. It is not a clearing protocol and does not establish which architecture should be used.

The circuit constrains a synthetic private 64-bit amount and blinding value, requires the amount not exceed a public 64-bit cap, and exposes a public Poseidon commitment and cap. It has 716 constraints/wires. The Groth16 proof is 256 bytes; two public inputs total 64 bytes. A local one-operator setup produced the research verification key. This setup has no independently reviewed multiparty ceremony or production soundness/key-provenance claim. The exact tool pins and licenses are recorded in `experiments/groth16/toolchain.json` and `THIRD_PARTY_NOTICES.md`.

The Soroban contract embeds a fixed verification key and runs the BN254 pairing equation through SDK 30.1.0 host functions. A real valid proof returned true on Testnet Protocol 30; changing the public cap and replacing proof point C with another valid G1 point each made the fail-closed call fail on-chain. The verifier has no storage, obligation registration, authorization, state transition or settlement. The public cap, commitment, proof bytes, caller, contract and timing remain visible. The proof operator knew the witness. No external review has been conducted.

## Candidate comparison

| Candidate | Potential role | Current evidence / Stellar status | Main caveats and next experiment |
|---|---|---|---|
| Groth16 | Compact general arithmetic-circuit proof | Narrow amount/cap proof compiled and verified locally and on Stellar Testnet. One proof run: 0.668 s; 256 proof bytes. Latest simulation transaction budget: about 29.1M instructions. Canonical scalar and point-coordinate guards were exercised locally and on chain. | Per-circuit setup; local single-operator toxic-waste risk; no independent ceremony. Audit circuit, remaining malformed/subgroup handling and key provenance; test full clearing statement before any selection. |
| PLONK/PLONKish | General circuits, possibly reusable setup | No compatible genuine Soroban verifier benchmark. | Identify curve and polynomial commitment, setup model, verifier implementation, privacy properties, and run equivalent statement. |
| UltraHonk / Noir | Circuit language/proof stack | OpenZeppelin docs/source inspected; its documented Soroban verifier uses non-ZK UltraHonk. No full-ZK Soroban experiment. | Separate language from proof system and verifier variant; establish witness hiding, pin and test actual verifier. |
| Bulletproofs | Range proofs and selected relations | No on-chain Soroban experiment. | A range proof is not a general optimality certificate; measure size and verifier cost with vetted commitments/generators. |
| Halo2 | Circuit proving/recursive composition | No compatible verifier experiment. | Choose PCS, document setup, validate transcript and public inputs, measure contract cost. |
| STARK / zkVM (SP1, RISC Zero) | General computation proof | No direct Soroban verifier or wrapping path measured. | Count wrapper proof system honestly; large verifier cost/bytes may dominate. Measure end-to-end path. |
| MPC (e.g. MP-SPDZ) | Joint private optimization | Paper research only; no network or prototype. | State corruption and collusion threshold, malicious security, leakage, dropout and communication. MPC does not automatically yield public ZK. |
| FHE | Outsourced encrypted computation | No experiment; comparisons and optimization likely demanding. | Quantify exactness, noise/bootstrapping, branching and cost. It does not prove output correctness to the chain by itself. |
| TEE | Confidential outsourced computation | No experiment. | Requires vendor, attestation, freshness, rollback and side-channel assumptions; not a proof substitute. |
| Hybrid | MPC plus ZK output proof, for example | Research only. | Analyze composition, witness access, setup, abort and duplicated cost. |

## Recorded Testnet experiment

The current canonical-guard research contract is `CDLXSLGYSOBAC6WHWBHG6DEUQDBFU44VSUJE7GELSUHD4L3K23SWSVVA`. Valid proof tx `ff492ee0de8beb57407a13bb8b61517ccd775c5456d7475d862be759946fb7ca` succeeded. Wrong-cap tx `c2a1de0e8927c8b84d8bc4291b888e6514a56e6019722aeabed98a0e9989ac51`, altered valid-curve proof tx `aa9b6daea879294d82dd2a3dfe5775343ab384b9c096de5b66a79e68824d54f7`, non-canonical scalar tx `dfb683b29f755214f591ae1a703f3fd8a12d6c197469c7defa1cc320e7a169ee`, and non-canonical point tx `5ff31416c2811d480394f03af693068269ea747a15a5ef4eee1ce905511539ce` all failed. The valid call was 212 ms to simulate, 3.091 s end to end, with 11,118 stroops charged. The 29,122,492 instruction figure is a simulation budget, not measured instruction consumption. Full values and deployment provenance are in `deployments/testnet-groth16-verifier-canonical.json`.

This experiment provides empirical evidence for this narrow verifier/circuit pair on that Testnet state. It tests non-canonical scalar and coordinate rejection but not all malformed points, subgroup edge cases, key governance, a proof for actual clearing, or future protocol versions.

## Selection gate still open

Use equivalent fixed statement and fixtures across credible candidates: 3 parties/3 obligations; valid/invalid input, public-input mismatch, false feasibility/optimum, malformed encoding, setup and clean-run reproduction. Report proof bytes, setup and proving time, peak RSS, verifier CPU/instructions/fees, contract resource budget, transaction size, network/protocol, exact toolchain and failure. Do not compare different statements. Score only measured fields against PRD weights: privacy 30, correctness/soundness 25, chain cost 20, scalability 10, maturity/auditability 10, developer experience 5. No weighted score or architecture selection is claimed now.

## Soroban and ecosystem notes

CAP-0080 specifies relevant BN254/BLS12-381 host functions from Protocol 26; it is not a turnkey proof verifier. Testnet Protocol 30 and BN254 host operations are now exercised. OpenZeppelin's current confidential-token documentation describes a non-ZK UltraHonk verifier; a sound verifier alone does not establish witness privacy. Stellar Private Payments is an adjacent Groth16 privacy pool with separate cash semantics, license and unaudited WIP status; its code was inspected but not reused.
