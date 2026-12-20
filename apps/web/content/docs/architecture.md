---
title: Protocol architecture
group: Platform
order: 51
summary: Components and trust boundaries.
---
```diagram
 Browser / SDK ──► CCC Vercel (Next.js) ── /v1/* ──► CCC Worker (Hono) ──► CCC D1
      │                                                     │
      └──── wallet signatures                               └──── Stellar Testnet RPC

 Experimental inventory / proof-gate Soroban contracts are separately addressed in the
 deployment manifest. No clearing settlement contract or asset is configured in this Worker.
```

| Trust boundary | Rule |
|---|---|
| Browser ↔ Vercel | The independent CCC project is SSO protected. Production `/v1/*` rewrites target the CCC Worker through `CLEARING_CONFIDENTIAL_API_ORIGIN`. |
| Worker | Deployed as `clearing-confidential-api` and pinned to Stellar Testnet. Contract and asset IDs are empty; `execute` and the live demo are disabled. |
| D1 | Independent `clearing-confidential` database, migrations through `0009`. It is a workflow store, not settlement truth. |
| Wallet | The inherited API can verify wallet ownership; it never receives wallet secret keys. The confidential proof harness is not integrated here. |
| Scheduler | No Cron Trigger is attached: Cloudflare reported all five free account slots in use. There is no automatic index/reconcile loop. |
| Privacy | Do not submit sensitive commercial obligations to this inherited API. The deployed Worker is not an operator-private clearing service. |
