---
title: Log in and list obligations
group: Cookbook
order: 53
summary: Wallet-signed session then read.
---
```bash
TESTNET_SECRET=S... node wallet-login.mjs
```
Then call `GET /v1/orgs/:org/obligations` with the cookie jar. Use a throwaway Testnet key only.
