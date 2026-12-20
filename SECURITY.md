# Security

**Status: research-stage application extension. Not audited. Stellar Testnet only.** The repository inherits Standard-mode contract and application code, but Clearing Confidential has no deployed multilateral settlement contract or hosted settlement API. Its confidential obligation and settlement protocol is not implemented. Do not use real funds.

## Reporting
Open a private security advisory on the GitHub repository (Security → Report a vulnerability). Please do not file public issues for undisclosed vulnerabilities. There is no bug bounty.

## What the system defends against, and how
| Threat | Mitigation | Where it is tested |
|---|---|---|
| Untrusted/buggy solver | Inherited Standard-mode code has an independent TypeScript certificate verifier and a contract feasibility check. This is not a proof of a confidential result. | `packages/verifier`, `packages/stellar`, optimizer and contract tests |
| Malicious participant / relayer / compromised UI | Inherited Standard-mode flows collect per-participant Soroban authorization for a plan. CCC's confidential participant and operator threat model is not yet implemented end to end. | `contracts/clearing`, `apps/api` tests |
| Replay / duplicate batches / stale state | Inherited contract code binds batches to obligation and policy versions and expires plans by ledger. No CCC settlement contract is deployed. | `contracts/clearing` tests |
| Database or indexer claiming settlement | Inherited API code requires chain evidence before recording a confirmed Standard-mode settlement. No hosted CCC D1 or relayer is configured. | `packages/db`, `apps/api` tests |
| Double submission / lost response | Write-ahead `execution_attempts` (tx hash stored before send), Durable Object single-flight lock, idempotency keys; unknown outcomes are resolved by hash. | `apps/api` tests |
| Session theft / CSRF / cross-tenant access | SEP-53 wallet sign-in, single-use nonce, HttpOnly cookie, CSRF header, Origin check, rate limits, every query scoped by `org_id` (primary keys lead with it); other orgs get 404, not 403. | `apps/api`, `packages/db` |
| Secrets at rest | Stored auth entries are AES-256-GCM encrypted with AAD `org|proposal|address`. The app never holds user keys. | `apps/api` |

## Known limits and residual risk (read these)
- **Not audited.** Test counts and open requirements are in `ACCEPTANCE_MATRIX.md`; passing tests are not a proof of absence of bugs.
- **Fixed-token trust:** the settlement token's issuer can freeze or claw back; Clearing cannot protect against that. A token trustline/issuer restriction causes an atomic failure, not partial settlement.
- **Wallet trust:** signing safety depends on the wallet showing what is being signed. Clearing shows a plain-language plan and verifies the call tree, but cannot control wallet UI.
- **Unmet matrix items:** I27 (archival/restore of expired ledger entries) is not demonstrated on a TTL-expiring network, and I29 is only partly covered (scoped delegation exists; the smart-account demo enforces a per-transfer limit only); see the status file.
- **Optimality limits:** exact optimization is guaranteed only for ≤ 8 indivisible obligations per snapshot; beyond that the result is labelled `FEASIBLE_ONLY` (feasible, no optimality claim) or `UNKNOWN`.
- **Atomicity scope:** a batch is atomic; separate batches are not. Large networks must be split and are never described as one atomic settlement.
- **No hosted settlement keys:** CCC deployment configuration contains no relayer secret or deployed settlement identity. A public Standard-mode browser lab can create disposable Testnet keys when a user runs it.
