---
title: Protocol architecture
group: Platform
order: 51
summary: Components and trust boundaries.
---
```diagram
 Browser / SDK ──► Vercel (Next.js) ──/v1/*──► Cloudflare Worker (Hono) ──► D1
      │                                              │  ▲
      │ wallet signatures                            │  └─ cron indexer ◄─ Stellar RPC
      ▼                                              ▼
   Varial etc. ──────────────► Soroban contract `clearing` ◄─ relayer (fee payer only)
```

| Trust boundary | Rule |
|---|---|
| Wallet ↔ app | The app builds transactions; the wallet signs. Server never sees keys |
| Relayer | Pays fees only; cannot authorize on behalf of any participant |
| D1 | Mirror and workflow store, never source of truth for settlement |
| Verifier | Independent TypeScript code; shares nothing with the Rust solver |
