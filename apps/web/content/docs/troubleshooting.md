---
title: Troubleshooting
group: Help
order: 70
summary: Common errors and fixes.
---
| Symptom | Cause | Fix |
|---|---|---|
| `401 UNAUTHENTICATED` | No session cookie | Sign in with a wallet (see [Authentication](/developers/authentication)) |
| `403 FORBIDDEN` | Missing or invalid `x-csrf-token`, or role too low | Send the token returned by `/v1/session/verify` |
| `400` on mutation | Missing/invalid `Idempotency-Key` | 8–128 chars `[A-Za-z0-9._:-]` |
| `429 RATE_LIMITED` | Per-IP window exceeded; see `details.retry_after_s` | Retry after the window; see [Conventions](/developers/conventions) |
| `SNAPSHOT_STALE` | Plan older than ~720 ledgers | Re-create the proposal |
| `FEASIBLE_ONLY` | More than 8 indivisible edges | Reduce min-receipt parties or accept non-certified plan |
| Evidence unavailable | Outside RPC retention (~7 days) | Use archived bundle |
