---
title: Optimization mathematics
group: Optimization
order: 20
summary: Lexicographic min-cost circulation, indivisible edges, exactness.
---
## Model

Let G = (V, E) with capacity a(e) on each obligation. Choose integer flows f(e) ∈ [0, a(e)] forming a circulation augmented with net-cash edges from net debtors to net creditors.

```math
maximize  W = Σ_e w(e)·f(e)                     (weighted discharge)
then      D = Σ_e f(e)                          (total discharge)
then minimize  cash = Σ_i max(0, out_i − in_i)
subject to   0 ≤ f(e) ≤ a(e)
             net_out_i ≤ max_debit_i
             in_i = 0  or  in_i ≥ min_receipt_i
```

The objective is **lexicographic**: weighted discharge first, then total discharge, then least cash. All arithmetic is exact integer; there is no floating point.

## Deadline-aware weights (`deadline-v1`)

Weights prioritize urgent obligations: overdue ×4, due within 7 days ×3, within 30 days ×2, otherwise ×1, capped at 1,000,000. The reference day is the start of the UTC day. Weights are part of the snapshot hash; due dates themselves are not.

## Algorithm

Min-cost circulation by successive shortest paths with exact integer potentials; indivisible edges are enumerated (≤ 8) and each branch is solved exactly. Inputs are bounded: amounts < 2^120, totals ≤ 2^100.

## Complexity and limits

The API accepts snapshots of ≤ 64 parties and ≤ 256 edges. These are practical limits for the Worker, not asymptotic ones.

## Exactness vs heuristics

Baselines in `packages/baselines` include greedy and sequential strategies plus **exact** comparators (`exact_full_multilateral`, `exact_cap_only`, `exact_unweighted`). On equal outcomes, exact comparators tie with Clearing's cash, Clearing's advantage is that it additionally handles policies and priorities and certifies the result. See [Benchmarks](/docs/benchmarks).
