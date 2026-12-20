---
title: Security model and invariants
group: Platform
order: 52
summary: What is enforced, where, and what is not.
---
## Contract invariants

- **Conservation:** every settle leaves each participant's net position as the plan states.
- **Atomicity:** all transfers and state changes happen or none do.
- **Plan binding:** the plan id commits to the transfers; authorization signatures bind to it.
- **Policies enforced on-chain:** caps, min-receipts and cumulative budgets.
- **Owner-only operations:** settle, pay_direct, policy and cancel cannot be delegated.

## Application controls

Wallet-signed sessions (httpOnly cookie, SameSite=Lax), CSRF tokens on mutations, idempotency keys, per-IP rate limits, role checks, and no secrets in logs or URLs.

## Not covered

> **Security:** No independent audit has been performed. Optimality is not verified on-chain. Public chain data is not confidential. Treat the system as Testnet research software.
