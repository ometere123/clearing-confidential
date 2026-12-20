# Security and testing — acceptance matrix

Threat model: untrusted solver, malicious participant, relayer, indexer, compromised UI/server, stale ledger, replay, arbitrary token, wallet signing mismatch, denial of service, issuer controls, compromised delegated key. User-owned keys never held by application; no guarantee beyond fixed-token contract and wallet trust. Do not claim audit. Security docs must list residual risks, version pin, disclosure contact, mainnet disabled.

## Required invariant cases
| ID | Test | Expected |
|---|---|---|
| I01 | register without creditor auth | reject, no state |
| I02 | duplicate external reference, duplicate ID | reject, unchanged |
| I03 | zero/negative/overflow amount, self obligation | reject |
| I04 | wrong debtor accepts/rejects | reject |
| I05 | accepted or disputed cancellation lacks consent | reject |
| I06 | settle unaccepted/disputed/cancelled/closed | reject |
| I07 | stale obligation version or policy version | reject |
| I08 | duplicate obligation in batch | reject |
| I09 | x > remaining, negative x, indivisible partial | reject |
| I10 | wrong token, network or contract context | reject before signature/contract |
| I11 | incorrect declared net, fake transfer route | reject |
| I12 | missing zero-net participant or signature | reject |
| I13 | tampered auth tree, wrong root, extra transfer/approve | UI refuses; unauthorized execution fails |
| I14 | net spend cap exceeded | reject |
| I15 | live balance below approved reserve after debit | reject |
| I16 | minimum required net receipt missed | reject |
| I17 | stale or revoked policy / expired plan or auth | reject |
| I18 | duplicate batch / old auth replay | reject |
| I19 | payer insufficient funds, trustline/issuer restriction | atomic failure |
| I20 | fail mid-batch after first transfer | entire state + token balances unchanged |
| I21 | legitimate partial settlement then second batch | residual conserved, versions increment |
| I22 | zero-cash cycle | no transfer, all signatures, exact discharge |
| I23 | non-circular path | exact net payment, correct residuals |
| I24 | negative starting reserve with receipt restores floor | correct allow/reject based on final balance |
| I25 | shuffled input / duplicate participant / malformed lengths | canonical or reject per API |
| I26 | max ledger resource bounds, oversized batch | graceful split/reject, no partial state |
| I27 | archived obligation/policy/tombstone/receipt | restore; never resurrect paid invoice or default allow |
| I28 | unauthorized admin/relayer tries to move user funds | reject |
| I29 | accountant tries settle/change limits/transfer; revoke | reject |
| I30 | token supply conservation and per-party net worth | exact invariant on all accepted transitions |
| I31 | concurrent proposal spends same obligation | one succeeds; stale other rejects |
| I32 | confirm timeout, duplicate submission/retry | no double discharge; UNKNOWN reconciled |
| I33 | indexer duplicates, reorders, misses events | idempotent, detect gap, reconcile |
| I34 | corrupted receipt/tx hash/metadata/token/event | verifier rejects |
| I35 | corrupted optimality certificate/potential/objective/snapshot | independent checker rejects |
| I36 | infeasible constraints or unsupported optimization | no fake optimum, no auto relaxation |
| I37 | session challenge replay, CSRF, cross-org access | reject |
| I38 | demo isolation / faucet abuse / secret leakage | bounded, no production keys, rate limits |
| I39 | direct pay and clear interleave | exact residual, stale batch invalidated |
| I40 | policy updated between approvals and execution | no old plan settlement |
| I41-I52 | D1 tenant isolation, money round-trip, optimistic batches, idempotency, forged-evidence rejection, indexer gaps, cron leases, DO single-flight, wipe-and-reconcile, bulk limits | see 13_CLOUDFLARE_D1_AMENDMENT.md section 10 |

## Layers
Rust unit tests with actual SAC or compatible local token, positive and adversarial state transition tests. Mock auth only for logic tests clearly labeled; negative tests use explicit allowed auth and actual signer integration. Golden fixture parity across Rust optimizer, independent TS checker, reference enumeration, contract. Property tests seeded with reproducible PRNG: 1,000+ small random networks where brute force practical, larger random/adversarial networks, permutations, i128 bounds and malformed input. Count seeds and failures honestly. Differential state snapshots and event comparisons. Validate certificates by mutation testing every field. Feasibility and optimality separate. Test infeasibility min-cut and bounded all-or-nothing branch coverage.

Local Quickstart: compile WASM, install and deploy, create 3+ distinct wallets, actual auth entries, SAC transfer, verify balances and ledger receipts, failure without partial effects. Testnet: repeat complete workflow with fresh accounts, proof of actual independent participant signatures, valid and invalid simulations distinguished from confirmed failures; avoid needless fees/abuse. Resource measurement: transaction size, instructions, read/write entries/bytes, events, fees, latency and max batch. Query current network limits rather than hardcode competitor-era limits. Set conservative caps validated by tests; partition into independently authorized batches, never call cross-batch atomic. Test archived entry restoration and reset runbook; no fake permanent retention. Playwright browser E2E with no-wallet demo and actual test signer harness distinct from production wallet, plus real wallet compatibility manually or automated where allowed.

## CI
Format (cargo fmt, prettier), lint (clippy, eslint incl. D1 boundary rules), typecheck, D1 migration apply (empty and upgrade) with schema checksum, workerd tests via @cloudflare/vitest-pool-workers, EXPLAIN QUERY PLAN index checks, tenant isolation, no-legacy-db guard, unit, property/differential, certificate and receipt tests, WASM build, bindings generation drift, web build, localnet integration, browser tests, dependency/secret scanning, artifact checksums. Live testnet job manual or scheduled with disposable secrets and explicit logs; no secrets in PR from forks. Do not count skipped tests as passing. Record tool versions, commit SHA, exact commands, raw output and status. CI must pass on final submitted commit. Keep failing tests visible and fix before declaring completion. No fabricated badge or removed failing assertions.
