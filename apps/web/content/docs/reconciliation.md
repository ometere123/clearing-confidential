---
title: Financial reconciliation
group: Settlement
order: 32
summary: How D1, the contract and events are cross-checked.
---
The Worker runs a per-minute cron indexer that reads contract events from Stellar RPC and writes them to D1. `/v1/health` reports the indexer's lag, the number of reconciliation **discrepancies** (D1 state disagreeing with chain events), and the last migration. In production the check reported lag 2 and 0 discrepancies.

Reconciliation rules:

- A proposal is `EXECUTED` in D1 only after a matching `batch_settled` event with the same plan id is indexed.
- Receipts are fetched from the contract (`get_receipt`) and compared with D1.
- RPC retains events for roughly 7 days; older evidence needs an archive. Archival/restore is an open item.
