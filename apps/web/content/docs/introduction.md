---
title: Introduction
group: Getting started
order: 1
summary: The inherited application foundation and the current Clearing Confidential research scope.
---
Clearing Confidential inherits the **Clearing** application, optimizer, verifier, SDK, CLI and Soroban source as its shared foundation. Its research harness registers encrypted synthetic obligations and accepted commitments on Stellar Testnet, reconstructs a sealed inventory, and can run the inherited optimizer and independent verifier using temporary local openings. That computation is trusted: one process sees the full commercial witness. The system does not yet provide operator-private computation, a proof that binds every accepted commitment to the canonical result, or asset settlement.

> **Network and settlement status:** The inherited API is deployed to an independent CCC Worker and D1 on Cloudflare; it is pinned to Stellar Testnet but has no clearing settlement contract or asset configured. Existing optimizer examples are synthetic. The inherited Standard-mode Testnet lab can submit public transactions using disposable test accounts; those transactions do not use confidential computation and are not evidence of Clearing Confidential settlement.

## The optimizer in one synthetic example

Alice owes Bob 100, Bob owes Carol 80, and Carol owes Alice 60. In a synthetic reference input, Alice can spend at most 20, while Bob and Carol require at least 10 in receipts. The inherited optimizer returns a certificate for a plan that discharges **210** of 240 with **20** cash moved and **30** outstanding. The result is mathematical sample data; it is not a transaction, a confidential computation or evidence of settlement.

## What you get

| Component | What it does | Status |
|---|---|---|
| Rust optimizer | Inherited exact integer optimizer and certificate generation | Source and local tests present |
| TypeScript verifier | Inherited independent certificate checker | Source and local tests present |
| Soroban contracts | Inherited Standard Clearing contract source; CCC contract deployment is not configured | Source present; Testnet deployment pending |
| Worker + D1 API | Inherited API source with independent CCC configuration | Worker and D1 are deployed; no settlement contract or asset configured; periodic cron is unavailable under the account's five-slot free limit |
| Web app and documentation | Inherited Clearing interface with CCC mode selector and experimental routes | Separate Vercel project is linked to CCC; production API origin is configured; the next `[deploy]` push will build the updated app |
| CLI and SDK | Inherited typed API, optimizer and chain tools | Source and local tests present |
| Confidential protocol | Testnet inventory plus local trusted-opening adapter | Experimental; no operator-private clearing proof or asset settlement |

## What Clearing does not claim

- Obligation commitments and encrypted synthetic envelopes are registered and accepted in an experimental Testnet inventory. The participant-declared inventory does not prove enterprise-wide completeness, and the local optimizer run does not hide inputs from its operator. No accepted-set-complete zero-knowledge proof, confidential settlement or selective disclosure workflow is implemented.
- The existing commitment demo is a browser-side commitment format experiment. It does not encrypt the obligation workflow or prove a clearing result.
- Public Stellar transfer amounts, addresses and timing are visible. No settlement privacy claim is made.
- Standard-mode optimizer and contract code are inherited, and their existing tests do not establish CCC confidential-protocol security.
- No independent cryptographic or financial-security audit has been performed. See [Security model](/docs/security-model) and [Known limitations](/docs/limitations).

## Where to go next

- [Quickstart](/docs/quickstart), run a solve and verify the certificate in minutes.
- [Clearing fundamentals](/docs/fundamentals), the finance behind netting.
- [Developer portal](/developers), endpoints, SDK, CLI, contract and a live playground.
