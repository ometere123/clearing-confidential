# Mathematical specification (research draft)

This document states a broader candidate clearing model and an implemented bounded reference subset. Money is integer base units for one asset and one settlement epoch. Never use floating point for amounts. A separate proof experiment constrains a synthetic amount and cap; it does not implement or validate the reference solver or clearing model.

## Inputs and state

Let `V` be a finite set of participants and `E` a finite set of accepted, live obligations. Each edge `e=(u,v)` has amount `a_e ∈ Z_{>0}`, remaining liability `r_e`, asset identifier, unique ID/version, signed acceptance/consent, partial flag `q_e`, optional all-or-nothing rule, priority `w_e`, due date, expiry and authorization state. Cross-asset netting is excluded unless a separately specified FX/settlement model supplies conversion, conservation and risk assumptions.

For round `t`, choose discharge `x_e ∈ Z`, residual `r'_e = r_e - x_e`, and net settlement position `p_i = Σ_{e out of i} x_e - Σ_{e into i} x_e`. The sign convention is positive net payer. Per participant, bind a versioned policy: spend cap `C_i`, protected reserve `R_i`, available balance `B_i`, receipt floor `F_i`, period budget remaining `Q_i`, and whether a zero receipt is allowed. Additional policy constraints must be explicit inputs, never hidden implementation defaults.

## Feasibility constraints

For each edge: `0 ≤ x_e ≤ r_e`; if partial discharge is forbidden, `x_e ∈ {0,r_e}`; only accepted, authorized, unexpired obligations of the specified asset/network may be selected. For each participant: `Σ_i p_i = 0` exactly; payer debit `max(p_i,0) ≤ C_i`; `B_i - p_i ≥ R_i`; `max(p_i,0) ≤ Q_i` when a period budget is active; receipt floor is satisfied according to the explicit policy predicate (for example, if participating in a batch, positive incoming receipts must be ≥ `F_i`, with zero participation semantics stated). Never silently switch among these receipt-floor meanings.

Residual conservation is edgewise `r_e = x_e + r'_e`, with `r'_e ≥ 0`; clearing changes liability by consented discharge and does not create value. Any token transfers are a separate settlement relation that must bind exact signed net positions and fee treatment. Fees cannot be silently netted against obligation discharge.

## Implemented bounded reference subset

`packages/clearing-math` implements a deliberately narrow single-asset, single-network discrete model for a frozen caller-supplied round snapshot. Each obligation has integer `remaining`, integer `step` dividing that remainder, integer priority, and required `accepted=true`, `authorized=true`, and `live=true` flags. A full indivisible obligation is represented by `step=remaining`; a partially dischargeable obligation is represented by its agreed unit `step`. These flags are data assertions only: this package does not verify signatures, ledger balances, participant consent, obligation completeness, or freshness.

The implemented variables are `x_e ∈ {0, step_e, 2 step_e, …, r_e}`. With participant net debit `p_i = grossOutgoing_i - grossIncoming_i`, the checked policy is:

- `Σ_e x_e ≤ periodDischargeBudget` for the batch.
- `max(p_i,0) ≤ spendCap_i` and `max(p_i,0) ≤ periodBudgetRemaining_i`.
- `balance_i - p_i ≥ protectedReserve_i` after the hypothetical net settlement.
- If `grossIncoming_i=0`, `allowZeroReceipt_i` must be true. If incoming is positive, it must be at least `minimumReceipt_i`.
- `Σ_i p_i = 0` exactly. Amounts are canonical unsigned decimal strings parsed as arbitrary-precision integers; no floating point or fixed-width arithmetic is used.

The objective is lexicographic: maximize total discharge at each distinct priority tier, highest first; then maximize total discharge; then maximize the discharge vector in ascending obligation-ID order. The tie-break is deterministic. The implementation enumerates the complete discrete Cartesian product and supports at most 1,000,000 candidate assignments by default. Above that limit, it throws an explicit unsupported-size error. It never returns `OPTIMAL` or `INFEASIBLE` unless all assignments were evaluated.

`verifyClearingRoundCertificate` performs a separate full enumeration with its own feasibility and objective traversal and checks every output, count, digest, and status against the solver result. This is an exact bounded certificate checker, not a succinct cryptographic proof; it shares the input normalizer and is in the same unaudited package. The feasible synthetic fixture contains 210 possible assignments; the solver checked all 210, found 44 feasible, and the separate traversal reproduced the lexicographic optimum (`O-1=60`, `O-2=50`, `O-3=0`). A second fixture requiring a 70-unit receipt where at most 60 can be received is certified `INFEASIBLE` after all 210 assignments are checked. Inputs and outputs are in `examples/clearing-round*.json`; run `npm run clear:reference` for the feasible fixture or pass another fixture path to `scripts/clear-round.mjs`.

This subset does not prove that flags or balances are true, bind an accepted-set root, implement private computation, model fees, perform transfers, or establish participant authorization. It does not scale as a general optimizer. The exact supported scope is an engineering reference for small integer cases only.

The bounded reference uses the lexicographic priority objective defined above. Any product policy must still version and obtain consent for priority ordering. If only feasibility is certified, label it feasibility, not optimality.

## Optimality and infeasibility claims

For a continuous min-cost-flow/network-circulation formulation, a primal feasible flow plus valid dual potentials/reduced-cost conditions may certify optimality for that linear problem. Integer rounding, indivisibility, disjunctive receipt floors, spend caps with nonlinear semantics, lexicographic priorities and period/state coupling can change the problem class. A continuous LP dual does not certify integer optimality. For a bounded enumerated discrete domain, a certificate must cover every branch, prove each branch optimum or infeasibility, and prove objective comparison is complete. An infeasibility certificate must be checked against the exact accepted snapshot and all constraints.

### Candidate circulation reduction for a narrow continuous subproblem (not implemented)

Fix one accepted, live, single-asset obligation set. Permit every obligation to be partially discharged, omit receipt floors, all-or-nothing rules and aggregate round budgets, and constrain only each participant's net debit. For an obligation from debtor `u` to creditor `v`, create an arc `u → v` with capacity `r_e` and cost `-w_e`. Add a root node `z`; for each participant `i`, add `z → i` with capacity `d_i = min(spendCap_i, balance_i - reserve_i, periodBudgetRemaining_i)` and `i → z` with capacity `h_i = Σ_{e into i} r_e`. Give root arcs zero cost. All capacities must be nonnegative integers; if `d_i < 0`, the policy is invalid and must be rejected.

At each participant, circulation conservation implies `p_i = t_i^+ - t_i^-`, where `t_i^+` is flow on `z → i` and `t_i^-` is flow on `i → z`. An obligation assignment with net debit `p_i` can be represented by `t_i^+ = max(p_i,0)` and `t_i^- = max(-p_i,0)`. The root conservation equation follows from `Σ_i p_i = 0`. Conversely, any circulation satisfies the same net debit relation; opposing root flows can be canceled without changing obligation flows. Maximizing weighted discharge is therefore equivalent to minimizing circulation cost for this restricted model. This reduction preserves the network incidence matrix and integer capacities, so the linear network-flow relaxation has an integral optimum. It does not cover the broader reference model by itself.

For a candidate circulation `f`, form its residual graph. Each forward residual arc `u → v` has residual capacity `capacity_e - f_e` and cost `c_e`; each reverse residual arc `v → u` has residual capacity `f_e` and cost `-c_e`. A certificate of node potentials `π` can be checked by requiring nonnegative reduced cost `c_a + π_tail(a) - π_head(a) ≥ 0` for every residual arc with positive capacity, alongside exact conservation and capacity checks. This rules out negative-cost residual cycles and certifies an optimum for this fixed linear circulation problem (see the standard residual optimality conditions in Ahuja, Magnanti and Orlin, *Network Flows*, 1993). `experiments/flow-dual/self-check.mjs` now exhaustively checks the root-arc reduction and residual-potential verifier on one tiny example against direct enumeration. It does not compare against the inherited optimizer, test general inputs, or establish a ZK implementation.

Receipt floors with a zero-receipt option introduce a disjunction: a participant receives either zero or at least the configured floor. A global `Σ_e x_e` round budget and a lexicographic objective also need an explicit encoding whose constraint matrix, exact arithmetic range and objective dominance are proved. Indivisible obligations add binary choices; proving global optimality would require covering every branch (or a separately verified branch-and-bound proof), and the branch count grows exponentially. A dual witness for one continuous branch does not establish an optimum over all branches. No infeasibility certificate for these expanded constraints is established here.

Even if a ZK circuit verified the restricted primal/dual statement, the zero-knowledge property would hide its witness from a verifier only. A centralized prover would still see raw obligations and policies. A Merkle root or participant signatures do not prove that all real-world obligations were declared. Confidential computation, accepted-set completeness, identity authorization and public settlement-output leakage require separate mechanisms and evidence. This candidate is a research direction, not a selected architecture or a privacy claim.

## Implemented off-chain acceptance integrity primitive (research only)

`packages/privacy-core` signs a salted commitment digest using each party's Ed25519 key. The signed body includes network passphrase, contract ID, asset ID, 32-byte round ID, round epoch, obligation version, policy version, and last valid ledger. A matching debtor and creditor signature verifies only that the two key holders signed the same public statement. It does not authenticate that a key represents a legal participant or that the private opening is a genuine enforceable obligation.

Each participant can also sign a sorted set of commitment digests. A SHA-256 Merkle root commits to that set, and the off-chain checker compares the signed lists against the supplied bilateral acceptance pairs. It rejects a missing pair relative to a signed inventory, a duplicate commitment, a stale expiry, or mixed round bindings. Completeness is relative to each participant's declaration: no cryptographic mechanism can infer an unreported obligation from an absent private source. The verifier currently receives the full digest lists and parties, and the signatures are not wired into the optimizer, service, Soroban state, or settlement. This layer establishes no feasibility or optimality result.

## Proof statement candidates (unselected)

Public inputs must eventually bind network passphrase/domain, contract, asset, verifier/program version, batch/nullifier, accepted-set root and completeness rule, policy root/versions, expiry, balance/escrow evidence, exact authorized outputs and disclosed totals. Private witness includes obligation openings, consent/authentication evidence, policy details, discharge/residuals, net positions and any optimality certificate. A proof of an isolated arithmetic relation is insufficient if accepted-set completeness or authorization is not bound.

## Implemented proof relation (narrow experiment only)

For one synthetic witness, `amount` and `cap` are each constrained to 64 bits, `amount ≤ cap`, and the public `commitment` equals BN254 Poseidon(`amount`, `blinding`). The two public signals are commitment and cap; amount and blinding are private witness values. This proves no participant identity, obligation authenticity, accepted-set membership/completeness, participant policy, net-position conservation, settlement feasibility, optimality, balance state or token transfer. The verifier is stateless. The local setup is not independently reviewed.

## Required formal work

Define receipt-floor semantics, zero participation, priority ordering, indivisibility, duplicate/dedup rules, cancellation/dispute, stale state, partial settlement and fee policy. Prove integer range/no-wrap bounds; completeness and soundness of circuit constraints; exact treatment of all branches; state-transition conservation; and public-output binding. Until these are specified and independently verified, no optimality or private-clearing claim is supported.
