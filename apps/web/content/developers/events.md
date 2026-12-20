---
title: Events
group: Optimizer and proofs
order: 32
summary: Contract events and the indexed events API.
---
The contract emits 11 events: `registered`, `state_changed`, `cancelled`, `direct_payment`, `policy_set`, `policy_revoked`, `discharged`, `net_payment`, `batch_settled`, `delegate_granted`, `delegate_revoked`. Field-level definitions are generated on [Contract reference](/developers/contract).

`GET /v1/events` returns indexed events from D1 (120 requests/min per IP). Soroban is authoritative; a missing indexed event does not mean the chain event did not occur. RPC retains roughly 7 days.
