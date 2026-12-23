---
title: Stellar integration
group: Platform
order: 50
summary: How the contracts use Soroban.
---
The inherited Clearing application uses Soroban and Stellar Asset Contracts (SACs). This repository has not deployed a Standard-mode settlement contract.

[Private rounds](/docs/private-rounds) use three contracts on Testnet: one keeps the round, one settles it, and one verifies the Groth16 proof with Stellar's BN254 host functions. Payments, addresses and timing stay public.

Local API development uses the Stellar Testnet RPC and local D1/ Durable Objects. Hosted contract, asset, and API identifiers remain unset until independent resources are provisioned.
