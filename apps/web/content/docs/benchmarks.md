---
title: Benchmarks
group: Evidence
order: 60
summary: Methodology and honest results.
---
Benchmarks use **synthetic** instance families with fixed seeds (`scripts/benchmark.ts`, results in `benchmarks/RESULTS.md`, `results.json`, `results.csv`). Comparators: greedy, sequential strategies, cap-only, and exact full/cap-only/unweighted multilateral solvers.

Headline: held to the same per-party spend caps, reserves and receipt floors, plain multilateral netting (`multilateral_net`) reaches a strictly lower priority-weighted discharge than Clearing on 307 of 718 synthetic instances, ties on 411, and is never higher (Clearing maximizes that objective, so it cannot lose by construction; the question is how often it wins). Bilateral netting gives the same 307/411 split.

Key finding, preserved deliberately: when the outcome is equal, the exact comparators tie with Clearing's cash. Clearing is strictly better than `exact_unweighted` on about 291 of 718 instances (priority-aware), and it is the only strategy that also enforces min-receipt policies and produces a verifiable certificate.

> **Limitation:** Results are synthetic. They are not customer data and do not predict real-world savings.
