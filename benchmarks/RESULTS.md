# Benchmark results (generated — do not edit)

Commit `84d06e5aa8edaac22d37ca638d7ec1af0e7f7100` · 2026-12-14T10:53:15.152Z · node v22.23.5

**Scope.** SYNTHETIC seeded networks; solver runs natively (same Rust crate as the WASM build); times are single-machine wall clock including process spawn and JSON I/O. 800 instances = 5 sizes × 4 profiles × 40 seeds. These are synthetic networks, not real invoices, and prove nothing about market demand.

**Fairness.** Every baseline is checked by the independent feasibility checker against the *same* spend caps, reserves, receipt floors and indivisibility rules as Clearing; a baseline plan that breaks a constraint is repaired (lowest-priority discharges dropped) or reported as having no executable plan. Metric is priority-weighted discharge (W), the objective Clearing maximises, so Clearing cannot lose by construction; the question is *by how much*, and how often it is only a tie.

## Status distribution

| Status | Instances |
|---|---|
| OPTIMAL | 718 |
| INFEASIBLE | 82 |

## Clearing vs each baseline (instances with an optimal plan)

| Baseline | Instances | Clearing strictly better | Tie (no benefit) | Baseline better | Baseline had no executable plan | Pooled baseline W / Clearing W | Pooled cash transferred (baseline vs Clearing) | Pooled min. initial funding (baseline; Clearing = its cash) | Raw violations before trimming |
|---|---|---|---|---|---|---|---|---|---|
| gross_prefund | 718 | 517 | 201 | 0 | 77 | 0.5632 | 7169000 vs 4846585 | 7169000 | 201 |
| sequential_reuse | 718 | 271 | 447 | 0 | 62 | 0.8745 | 12132032 vs 4846585 | 5204223 | 204 |
| bilateral_netting | 718 | 307 | 411 | 0 | 76 | 0.7121 | 8433891 vs 4846585 | 8433891 | 4464 |
| multilateral_net | 718 | 307 | 411 | 0 | 76 | 0.7121 | 3936428 vs 4846585 | 3936428 | 4464 |
| zero_cash_cycles | 718 | 717 | 1 | 0 | 86 | 0.2403 | 3343 vs 4846585 | 3343 | 388 |
| cap_only_blind | 718 | 316 | 402 | 0 | 85 | 0.6671 | 3823344 vs 4846585 | 3823344 | 4464 |
| exact_full_multilateral | 718 | 316 | 402 | 0 | 85 | 0.6671 | 3823344 vs 4846585 | 3823344 | 4464 |
| exact_cap_only | 718 | 294 | 424 | 0 | 74 | 0.8835 | 4496766 vs 4846585 | 4496766 | 208 |
| exact_unweighted | 718 | 291 | 427 | 0 | 0 | 0.9684 | 4850243 vs 4846585 | 4850243 | 0 |

## Cash at equal outcome (the only fair cash comparison)

Pooled cash above mixes instances where strategies discharge different amounts: a strategy that discharges less naturally moves less cash. Restricting to instances where the baseline reaches exactly Clearing's W and D:

| Baseline | Equal-outcome instances | Clearing moves less cash | Equal cash | Clearing moves more cash |
|---|---|---|---|---|
| gross_prefund | 200 | 200 | 0 | 0 |
| sequential_reuse | 441 | 441 | 0 | 0 |
| bilateral_netting | 400 | 393 | 7 | 0 |
| multilateral_net | 400 | 0 | 400 | 0 |
| zero_cash_cycles | 0 | 0 | 0 | 0 |
| cap_only_blind | 400 | 0 | 400 | 0 |
| exact_full_multilateral | 400 | 0 | 400 | 0 |
| exact_cap_only | 423 | 0 | 423 | 0 |
| exact_unweighted | 427 | 0 | 427 | 0 |

## Solver and verifier time by size

| Parties | Instances | Optimal | Infeasible | Other | Solve median ms | Solve p95 ms | Verify median ms | All certificates verified |
|---|---|---|---|---|---|---|---|---|
| 3 | 160 | 147 | 13 | 0 | 3.41 | 4.27 | 0.5 | true |
| 5 | 160 | 148 | 12 | 0 | 3.75 | 5.02 | 0.66 | true |
| 10 | 160 | 149 | 11 | 0 | 4.78 | 8.64 | 1.79 | true |
| 20 | 160 | 144 | 16 | 0 | 10.23 | 47.22 | 7.73 | true |
| 50 | 160 | 130 | 30 | 0 | 129.05 | 234.7 | 180.31 | true |

Raw rows: `results.json`, `results.csv`. Reproduce: `cargo build --release -p clearing-optimizer && pnpm exec tsx scripts/benchmark.ts`.

## Chain execution cost (measured on Testnet, not simulated here)
On-chain fees and Soroban resources of real settlements are in `docs/EVIDENCE.md` (rings of 3, 6 and 12 parties, one transaction each). Those are measurements of Clearing's atomic settlement transaction only. Baselines are modelled strategies, not deployed programs, so no chain cost is claimed for them; a sequential strategy would pay a per-transaction base fee for each payment, which is not measured here.

## Not measured
Cash transferred is the sum of each strategy's actual payments; minimum initial funding is the peak cumulative net outflow per party along the executed sequence (prefunded: all outgoing payments). Lower gross volume is not claimed to mean lower working capital. The three `exact_*` rows are the SAME exact solver run on a relaxed copy of the snapshot (`exact_full_multilateral`: every participant limit removed; `exact_cap_only`: only spend caps, equal priorities; `exact_unweighted`: every limit, equal priorities), whose discharge is then held to the real limits like every other row; `exact_full_multilateral` can coincide with `cap_only_blind` after that repair because both end as the real-limit-feasible full-netting outcome. The sequential strategies persist every installment in chronological order and are replayed against the limits (a timeline that does not replay is non-executable). `exact_unweighted` isolates what priority-awareness alone adds. `cap_only_blind` is our own model of a netting engine that enforces cash caps but ignores priority and deadlines; it is not a reproduction of any named competitor, and no competitor software was executed.
