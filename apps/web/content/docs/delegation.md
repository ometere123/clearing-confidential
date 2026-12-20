---
title: Delegated authorization and smart accounts
group: Settlement
order: 31
summary: Scoped delegates in the contract; what the smart-account reference does and does not do.
---
## Delegation (implemented in the contract and browser)

`grant_delegate(owner, delegate, scope, expires_ledger)` lets an owner authorize another address to act for **register (1), accept (2) and dispute (4)** only. `*_as` entry points (`register_as`, `accept_as`, `dispute_as`) take the delegate. `revoke_delegate` and `get_delegation` complete the interface.

**Settle, `pay_direct`, policy changes and cancel are owner-only** and can never be delegated. The browser exposes delegate actions under `/app/obligations`.

## Smart account

`contracts/smart-account` is a **minimal single-signer reference** for custom-account authorization. It demonstrates `__check_auth` with a policy hook. It is **not** a production multi-signer financial firewall, and Clearing makes no such claim.

> **Limitation:** Multi-party spending limits, recovery and signer rotation are not implemented in the smart account.
