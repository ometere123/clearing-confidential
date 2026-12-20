---
title: Settlement lifecycle
group: Settlement
order: 30
summary: Snapshot → proposal → approvals → execute → receipt.
---
```diagram
 snapshot ─► solve ─► proposal ─► authorization preimages ─► approvals (SEP-53 / wallet auth)
                                                      │
                          execute (relayer submits)   ▼
                        Soroban settle(plan, auths) ─► BatchReceipt + events ─► indexer ─► D1
```

1. **Snapshot**: the organization freezes accepted obligations (≤ 64 parties, ≤ 256 edges) and hashes them.
2. **Proposal**: the optimizer result and certificate are attached; the plan id and transfers hash are derived deterministically (`plan_id`, `derive_transfers_hash`).
3. **Authorization**: each affected participant authorizes the exact plan through Soroban auth entries signed on their own device.
4. **Execute**: the relayer (a disposable fee payer with no participant authority) submits `settle`. Execution is a state-changing call and requires explicit confirmation.
5. **Receipt**: the contract stores a `BatchReceipt` and emits `batch_settled`, `discharged`, and `net_payment` events.

Plans expire at the latest ledger + 720 (about one hour). A stale plan is rejected (`SNAPSHOT_STALE`) before signing.

**Soroban is authoritative.** D1 mirrors chain events; it never declares settlement confirmed on its own.

> **Inherited benchmark note:** The upstream Clearing source documents a 12-party Testnet ring at about 32.1M instructions and source-level contract bounds of 256 clearings and 128 participants. This is an upstream Standard-mode measurement, not a Clearing Confidential deployment benchmark. CCC has no deployed multilateral settlement contract; these numbers do not establish confidential settlement capacity.
