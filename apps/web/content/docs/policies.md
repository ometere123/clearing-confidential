---
title: Liquidity policies and budgets
group: Concepts
order: 13
summary: Cash caps, minimum receipts, and cumulative budgets.
---
A **policy** is set by a participant (owner-only) and constrains what a settlement may do to them.

| Field | Meaning |
|---|---|
| `max_debit` | Maximum net amount the owner may pay out in one settlement |
| `min_balance` | Reserve: the owner's balance must not fall below this after settlement |
| `min_receipt` | If the owner receives anything it must be at least this amount |
| `valid_until_ledger` | The policy stops applying after this ledger |
| `period_budget`, `period_ledgers` (v2) | Cumulative net-payment budget per window of `period_ledgers` ledgers (`period_budget = 0` means none) |
| `version` | Incremented on each change; callers pass `expected_version` |

`set_policy_v2(owner, expected_version, max_debit, min_balance, min_receipt, valid_until_ledger, period_budget, period_ledgers)` adds the cumulative budget; `set_policy` is the form without it. `revoke_policy` removes it. The contract enforces every policy at settlement and the optimizer encodes them as constraints, so a plan the optimizer proposes is always acceptable to the contract.

## Min-receipt semantics

`min_receipt = m` means the participant's net inflow must be 0 or ≥ m. This is a disjunctive constraint, handled exactly by the optimizer for up to 8 such "indivisible" parties; beyond that the solver returns `FEASIBLE_ONLY` (a feasible plan without an optimality claim).

## Cumulative budgets

A budget limits total cash paid out across successive clearings within a period. `get_budget(owner)` returns `BudgetStatus { spent, remaining, window_start, window_end }`. Budgets are enforced on-chain at `settle`.
