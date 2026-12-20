---
title: Stellar integration
group: Platform
order: 50
summary: Soroban integration and the current Testnet research boundary.
---
The inherited Clearing application uses Soroban and Stellar Asset Contracts (SACs). Clearing Confidential keeps those shared interfaces in its own repository, but it has not deployed an independent multilateral settlement contract or token. The existing Testnet Groth16 verifier is a separate stateless experiment and is not a settlement contract.

The in-app Confidential mode page lists the confidential amount-cap verifier experiment and its public Testnet records. It verifies only the documented proof statement. The product does not claim that public Stellar transfers conceal settlement amounts, counterparties, or timing.

Local API development uses the Stellar Testnet RPC and local D1/ Durable Objects. Hosted contract, asset, and API identifiers remain unset until independent resources are provisioned.
