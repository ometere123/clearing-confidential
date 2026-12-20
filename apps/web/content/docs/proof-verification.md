---
title: Independent proof verification
group: Verification
order: 40
summary: Proof bundles, statuses, and what each proves.
---
A **proof bundle** (`clearing-proof-bundle/2`) packages the snapshot, solver result, certificate, plan, transaction hash, receipt and events.

| Status | Meaning |
|---|---|
| `MATHEMATICALLY_VERIFIED` | Bundle is internally consistent and the certificate checks; no chain evidence was verified |
| `EXECUTION_VERIFIED` | The above, plus the transaction, receipt and events were verified against Stellar evidence |
| `UNVERIFIED` | A check failed |
| `EVIDENCE_UNAVAILABLE` | Chain evidence could not be retrieved (for example, outside RPC retention) |

> **Warning:** An internally consistent bundle does **not** independently establish that anything executed on a blockchain. Only `EXECUTION_VERIFIED` does.

CLI: `verify-bundle <file>` exits 0 for `EXECUTION_VERIFIED`, 3 for `MATHEMATICALLY_VERIFIED`, and 1 otherwise. The downloadable reference files are a synthetic snapshot and optimizer result; they are not transaction proof bundles. No CCC settlement bundle is published.

## Trusted contract identity

A bundle names its own contract, token and code hash, so those fields alone prove nothing about *which* contract ran. The strongest status, `EXECUTION_VERIFIED`, requires a trust anchor established outside the bundle and a matching on-chain code hash. Clearing Confidential's `KNOWN_DEPLOYMENTS` list is intentionally empty because no CCC settlement contract is deployed. The default verifier therefore cannot label any bundle as a CCC execution. To verify a separately controlled deployment, pass its independently reviewed anchor to `confirmExecutionOnline`.
