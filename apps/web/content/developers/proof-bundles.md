---
title: Proof bundles
group: Optimizer and proofs
order: 31
summary: Schema, statuses and verification.
---
Schema `clearing-proof-bundle/2`. When a CCC API and settlement deployment are configured, a bundle can be fetched from `GET /v1/orgs/:org/proposals/:id/bundle`. No CCC settlement bundle is currently published. The downloadable reference snapshot and result are synthetic optimizer inputs, not bundles.

| Status | Exit code | Meaning |
|---|---|---|
| `EXECUTION_VERIFIED` | 0 | Math checks plus Stellar transaction/receipt/events verified |
| `MATHEMATICALLY_VERIFIED` | 3 | Internally consistent only |
| `UNVERIFIED` | 1 | A check failed |
| `EVIDENCE_UNAVAILABLE` | 1 | Chain evidence unavailable |

```bash
clearing-confidential verify-bundle path/to/your-proof-bundle.json
```

> **Warning:** `MATHEMATICALLY_VERIFIED` does not establish that anything executed on-chain.
