---
title: Conventions
group: Conventions
order: 20
summary: Errors, rate limits, idempotency, pagination and versioning.
---
## Error envelope

```json
{ "error": { "code": "BAD_REQUEST", "message": "validation failed", "details": [{ "path": "snapshot.parties", "message": "Required" }] } }
```

All codes with HTTP status are on [Error codes](/developers/errors).

## Rate limits

Per client IP in fixed one-minute windows, counted in D1.

| Endpoint | Limit / min |
|---|---|
| `POST /v1/session/challenge` | 30 |
| `POST /v1/session/verify` | 20 |
| `POST /v1/solve` | 60 |
| `POST /v1/verify` | 60 |
| `POST /v1/frontier` | 20 |
| `GET /v1/events` | 120 |

Exceeding a limit returns `429 RATE_LIMITED` with `details.retry_after_s`. Other endpoints have no per-IP counter; Worker CPU/body limits still apply.

## Idempotency

Mutations that create state require `Idempotency-Key` (8–128 chars, `[A-Za-z0-9._:-]`). Deterministic outcomes are stored and replayed on retry; a transient failure releases the key. Reusing a key with a different request returns `422 IDEMPOTENCY_MISMATCH`; a still-running request returns `409 IDEMPOTENCY_IN_FLIGHT`. Read-only endpoints and `solve`/`verify`/`frontier` need no key.

## Amounts

All amounts are decimal **strings** of integers in the token's smallest unit (7 decimals). Never use floating point. The solver rejects totals above 2^100.

## Versioning

The API is `v1`. Breaking changes would ship under `/v2`. The contract is `clearing` v2; the proof bundle schema is `clearing-proof-bundle/2`.
