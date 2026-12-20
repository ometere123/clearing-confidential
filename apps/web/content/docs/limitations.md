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
| Privacy | Obligation graph and amounts are public on-chain |
| Smart account | Minimal single-signer reference; not a production financial firewall |
| Browser | Bilateral dispute resolution and mutual cancellation unavailable in browser (need two signatures on one transaction) |
| Wallet prepare endpoints | `POST /v1/obligations/prepare`, `/v1/obligations/:id/actions/prepare`, `/v1/policies/prepare` return `NOT_IMPLEMENTED`; build transactions locally with the SDK |
| Access control | Network access redesign (app members vs financial entities) is open |
| Commitments | Snapshot hash does not yet include due dates / reference day (versioned commitment pending) |
| Capacity | Executed up to 12 participants; larger sizes not measured |
| Retention | Stellar RPC retains ~7 days; archival not implemented |
| Adoption | No customers, interviews or pilots |
| Benchmarks | Synthetic data only |
