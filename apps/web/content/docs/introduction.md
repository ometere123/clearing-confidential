---
title: Introduction
group: Getting started
order: 1
summary: What this project does, what it proves, and what it deliberately does not claim.
---
Clearing Confidential is the **Clearing** application plus one new thing: a private round. Three parties can settle a circle of debts on Stellar Testnet without publishing the amounts. See [Private rounds](/docs/private-rounds), or [try one](/private).

> **Status:** Private rounds settle on Stellar Testnet. The inherited Standard mode is present, but this repository has no settlement contract of its own for it, so its hosted API cannot execute settlements. Standard mode is public.

## The optimizer in one synthetic example

Alice owes Bob 100, Bob owes Carol 80, and Carol owes Alice 60. In a synthetic reference input, Alice can spend at most 20, while Bob and Carol require at least 10 in receipts. The inherited optimizer returns a certificate for a plan that discharges **210** of 240 with **20** cash moved and **30** outstanding. The result is mathematical sample data; it is not a transaction, a confidential computation or evidence of settlement.

## What you get

| Component | What it does | Status |
|---|---|---|
| Rust optimizer | Inherited exact integer optimizer and certificate generation | Source and local tests present |
| TypeScript verifier | Inherited independent certificate checker | Source and local tests present |
| Private round contracts | Three-party round, settlement gate and proof verifier | Deployed on Testnet |
| Standard contracts | Inherited Clearing contract source | Source and tests present; not deployed from this repository |
| Worker + D1 API | Inherited API for Standard mode | Private rounds do not use it |
| Web app and documentation | Inherited Clearing interface plus the private round page | Source present |
| CLI and SDK | Inherited typed API, optimizer and chain tools | Source and local tests present |
| Private round circuit | Groth16 proof that the plan is the largest one within the limits | Demo-only proving key |

## What Clearing does not claim

- Private rounds hide amounts from the public, not from the coordinator, whose browser makes the proof.
- Payments, addresses and timing are public on Stellar.
- Reserves are checked against declared balances, not live ones.
- No independent audit has been performed. See [Security model](/docs/security-model) and [Known limitations](/docs/limitations).

## Where to go next

- [Quickstart](/docs/quickstart), run a solve and verify the certificate in minutes.
- [Clearing fundamentals](/docs/fundamentals), the finance behind netting.
- [Developer portal](/developers), endpoints, SDK, CLI, contract and a live playground.
