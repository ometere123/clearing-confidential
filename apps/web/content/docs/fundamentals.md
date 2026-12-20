---
title: Clearing fundamentals
group: Concepts
order: 10
summary: Obligations, netting, discharge, cash and residuals.
---
## Obligations

An **obligation** is a directed claim: debtor *D* owes creditor *C* an amount *a* of an asset. Clearing treats a set of obligations as a weighted directed graph.

## Bilateral vs multilateral netting

Bilateral netting offsets claims between two parties. **Multilateral** netting offsets across the whole graph: any directed cycle can be reduced uniformly without changing any participant's net position.

```math
net(i) = Σ_j a(j→i) − Σ_j a(i→j)
```

Reducing every edge of a cycle by the same amount leaves net(i) unchanged for every party; that is *conservation*.

## Discharge, cash and residual

For a plan with flow f(e) ≤ a(e) on each obligation e:

```math
discharged D = Σ_e f(e)         (face value extinguished)
residual(e)  = a(e) − f(e)      (still owed)
cash         = Σ_i max(0, outflow_i − inflow_i) over the plan's net payments
```

Edges discharged along cycles require no cash. Whatever cannot be circulated is paid as net transfers from net debtors to net creditors; the contract settles those transfers atomically together with the discharge.

## Worked example

A→B 100, B→C 80, C→A 60. The 3-cycle carries 60 on every edge: D = 180, cash 0, residuals A→B 40, B→C 20, C→A 0. Without liquidity limits the optimizer would also discharge the remaining chain through net payments. Policies (next page) restrict that.
