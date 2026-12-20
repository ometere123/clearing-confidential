---
title: Business use cases
group: Getting started
order: 3
summary: Where multilateral netting reduces cash, and where it does not.
---
Multilateral clearing helps wherever obligations form cycles or chains among a set of parties who all trust the same rules.

| Scenario | Why netting helps | Constraint to model |
|---|---|---|
| Supplier networks with mutual invoices | Cross-invoicing among suppliers, manufacturers and distributors forms cycles | Payment deadlines; minimum acceptable receipts |
| Intra-group treasury | Subsidiaries owe one another; central treasury wants minimum external cash | Per-entity outbound cash caps |
| Marketplace payouts | Platform, merchants and logistics providers owe each other | Cumulative per-period budgets |
| Trade-finance consortia | Several firms settle periodic positions | Dispute handling before settlement |

## When it does not help

A graph with no cycles still benefits from reduced settlement count only when intermediate nodes can be paid net; in a pure chain A→B→C with equal amounts, B nets to zero. A star where one party owes everyone has nothing to clear, every payment is genuine cash.

> **Limitation:** Clearing has no customers or commercial pilots. The scenarios above are modeling illustrations; the project makes no claim of production adoption. See [Benchmarks](/docs/benchmarks) for measured results on synthetic data.
