---
title: Obligation lifecycle
group: Concepts
order: 12
summary: Registered, accepted, disputed, resolved, cancelled, discharged.
---
Every obligation is a Soroban contract record with a state machine.

```diagram
 register ──► Proposed ──accept──► Accepted ──settle (partial or full)──► Settled
                │  │                  │   ▲
                │  └──reject──► Rejected  └─ dispute ──► Disputed ──resolve_dispute (both parties)──┘
                └──cancel──► Cancelled   (also from Accepted/Disputed, both parties)
 pay_direct: the debtor pays the creditor directly, outside any batch
```

States (contract enum `State`): `Proposed`, `Accepted`, `Disputed`, `Rejected`, `Cancelled`, `Settled`. Each mutating call takes an `expected_version`, so a stale view is rejected rather than applied.

| Call | Who | Effect |
|---|---|---|
| `register(creditor, debtor, ref_hash, amount, due, partial_allowed, priority, doc_commitment)` | Creditor, or a delegate with scope `register` | Creates a `Proposed` obligation |
| `accept` | Debtor, or a delegate with scope `accept` | Moves to `Accepted`; only accepted obligations are eligible for clearing |
| `reject` | Debtor | Terminal `Rejected` |
| `dispute` | A party, or a delegate with scope `dispute` | Freezes the obligation; it cannot be cleared |
| `resolve_dispute` | **Both** parties | Unfreezes |
| `cancel` | `Proposed`: creditor alone. `Accepted`/`Disputed`: both parties | Records the cancelled residual; not a payment |
| `pay_direct(id, expected_version, amount)` | Debtor | Direct payment independent of any batch policy |

Amounts are 128-bit integers in the token's smallest unit (7 decimals for Stellar assets). `ref_hash` and `doc_commitment` are 32-byte commitments (for example an invoice-file SHA-256); the contract stores them but never interprets them. `due` is a unix timestamp.

> **Limitation:** In the browser, registration, acceptance and dispute are implemented. **Bilateral dispute resolution and mutual cancellation need two signatures on one transaction and are not available in the browser**; use the SDK/contract directly.

The browser CSV importer accepts `ref,debtor,creditor,amount` with optional `weight`, `partial`, and `due` columns. Amounts are integer token base units. `due` is a strict `YYYY-MM-DD` UTC date; it is stored as the obligation's due timestamp and contributes to deadline-aware priority in a later settlement snapshot. The importer preserves quoted references and validates the full file before asking the creditor's wallet to register rows. Registration is one transaction per row and can resume after interruption.
