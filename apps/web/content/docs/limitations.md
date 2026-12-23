---
title: Known limitations
group: Help
order: 71
summary: Everything that is not done, not tested, or not claimed.
---
> **Limitation:** This page is deliberately blunt. If a statement elsewhere conflicts with it, this page wins.

| Area | Limitation |
|---|---|
| Network | Stellar **Testnet only**; no mainnet, no real funds |
| Audit | No independent security audit |
| Optimality | Verified off-chain only; not enforced by the contract |
| Privacy, Standard mode | Obligation graph and amounts are public on-chain |
| Privacy, private rounds | The coordinator sees every amount; participants, who owes whom, and payments are public; payments reveal differences between cleared amounts |
| Private round size | Exactly three parties and three debts in a circle, whole units up to 1,000,000 |
| Proving key | Made by one person; demo only |
| Reserves in private rounds | Declared by each party, not checked against live balances |
| Browser storage | Private round keys and amounts are kept unencrypted in the browser |
| Smart account | Minimal single-signer reference; not a production financial firewall |
| Browser | Bilateral dispute resolution and mutual cancellation unavailable in browser (need two signatures on one transaction) |
| Wallet prepare endpoints | `POST /v1/obligations/prepare`, `/v1/obligations/:id/actions/prepare`, `/v1/policies/prepare` return `NOT_IMPLEMENTED`; build transactions locally with the SDK |
| Access control | Network access redesign (app members vs financial entities) is open |
| Commitments | Snapshot hash does not yet include due dates / reference day (versioned commitment pending) |
| Capacity | Executed up to 12 participants; larger sizes not measured |
| Retention | Stellar RPC retains ~7 days; archival not implemented |
| Adoption | No customers, interviews or pilots |
| Benchmarks | Synthetic data only |
