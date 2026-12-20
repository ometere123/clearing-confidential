# Originality analysis

## Current claim boundary

No global novelty or priority claim is made. Multilateral netting, minimum-cost flow, private netting, blockchain settlement, privacy-preserving MPC and zero-knowledge proofs all have prior art. The 2020 IBM/Cao paper and 2024 Bottazzi et al. trade-credit MPC paper are directly relevant, so an independent claim chart is a prerequisite to any narrower originality statement.

## Claim chart (initial)

| Proposed element | Known adjacent work | Current assessment |
|---|---|---|
| Net obligations to reduce cash settlement | Established netting, payment systems, Clearing reference and Rift listing | Not novel |
| Exact integer policy-constrained optimization | Reference Clearing implements exact certified optimization for a defined model | Not novel as a broad claim; any variation needs formal comparison |
| Privacy-preserving obligation computation | IBM/Cao 2020; Bottazzi et al. 2024; broader MPC/ZK literature | Not novel as a broad claim |
| Deadline-bound sealed proposals and atomic escrow auctions on Stellar | Sub Rosa source at `705e282c9246cd6547fdc413ccee35420899c220` documents Drand time-lock encryption, Soroban lifecycle and escrow/receipt modes | Existing adjacent implementation; do not duplicate or call sealed proposals novel. Its post-deadline reveal is different from persistent confidential computation. |
| Confidential Stellar token balances/transfers with ZK proofs | SPP Groth16 privacy pool; OpenZeppelin confidential token source (whose current documented verifier is non-ZK) | Private cash and confidential token primitives already have implementations. Broad private-payment novelty claims are excluded; obligation-graph privacy/clearing optimality is a different statement and remains uncharted. |
| Commitment-bound accepted obligation set plus proof-bound authorized transition on Soroban | Similar ideas common across ZK applications; specific exact combination not yet charted | Unverified hypothesis; no novelty claim |
| Private liquidity policies with independently verified exact optimality and selective institutional disclosure | Overlap with private netting, confidential asset and audit systems is not yet mapped | Research question, not current differentiation claim |

## Required next work

Inspect source repositories, papers and deployed examples; record exact version/date/license and reproducible feature evidence for Sub Rosa, Rift, OpenZeppelin Stellar, SPP, IBM/Cao, MPC set-off, zkVM/shielded settlement and commercial invoice/netting systems. Compare threat assumptions, visible fields, accepted-set completeness, objective, proof relation, settlement finality, audit disclosure and failure recovery. Do not treat inaccessible code or documentation as evidence that a feature is absent.
