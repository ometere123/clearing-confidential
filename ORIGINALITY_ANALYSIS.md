# Originality analysis

## Current claim boundary

No global novelty or priority claim is made. Multilateral netting, minimum-cost flow, private netting, blockchain settlement, privacy-preserving MPC and zero-knowledge proofs all have prior art. The full 2020 IBM/Cao paper and 2024 Bottazzi et al. trade-credit MPC paper are directly relevant. IBM/Cao already combines participant-local clearing, committed hidden amounts/balances, range proofs and an on-chain maximality check that establishes global optimality under a strict priority-prefix model.

The full Bottazzi et al. paper was read. It already specifies MPC trade-credit set-off with graph relabelling/perturbation and network simplex. Its paper prototype is explicitly not the MPC implementation, exposes the perturbed topology, and uses a public pivot count that can return a feasible but suboptimal result. The accompanying `mtcsPy` source is cleartext experiment code, has no declared license in the inspected commit, and was not reused. This narrows where future work could differ but does not establish originality. IBM/Cao is no longer an access gap: it exposes the public payment graph/selected edges and has a theorem for a narrower queue-prefix model, while not providing MPC against the operator.

The full Bulletproofs paper was read. It provides no-setup committed-value range proofs and general arithmetic-circuit arguments; its specialized distributed prover is for independent range proofs and assumes honest-but-curious MPC participants. The paper explicitly leaves efficient MPC for more complicated circuits open. A committed range proof does not establish private clearing or participant-authorized settlement, so the result does not support broad originality claims.

The current Rift SCF listing describes corridor-level netting with residual USDC on Stellar, and its company site advertises a netting engine and African payment/wallet services. Those are direct adjacent claims. Source snapshots of its two inspected public repositories (`rift-web@3d5ad962` and `rift-landing@3a37791`, both without GitHub license metadata) did not evidence an optimizer or settlement implementation; source search in the app found no netting/obligation strings, while landing matches were in receivable, financing and marketing copy. The landing source says $10M+ across corridors, whereas SCF copy says $600K+ on Base, with no comparable definitions or independent verification. No public netting implementation was linked, but that does not show no private or unlinked implementation exists. This leaves technical overlap and performance unresolved and rules out positioning ordinary corridor netting or USDC residual settlement as a unique feature.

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
