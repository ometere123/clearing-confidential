---
title: Wallet support
group: Platform
order: 52
summary: Current wallet boundaries for inherited Standard mode and future confidential flows.
---
Clearing Confidential has not completed an end-to-end confidential settlement workflow. Wallet compatibility claims from the inherited Clearing baseline are not CCC acceptance evidence.

## Signing operations

The inherited Standard-mode application uses three distinct signing operations:

| Operation | Intended use |
|---|---|
| Sign a message (SEP-53) | Sign in; proves control of an address and does not authorize a payment |
| Sign a transaction | Register, accept, dispute or update an obligation or policy |
| Sign a Soroban authorization entry | Approve a specific settlement or recovery call for one participant |

The wallet must show the participant which action is being authorized. The browser application cannot control wallet display or signing behavior. No confidential settlement authorization is currently available.

## Inherited wallet research

The baseline documentation evaluates Varial (formerly Freighter), Albedo, xBull and LOBSTR. The evaluation is based on wallet documentation and upstream test notes. Its original Testnet evidence is not included in the Clearing Confidential evidence index, and the compatibility results have not been repeated as CCC acceptance tests.

The Stellar Development Foundation announced the Freighter to Varial rename in its [wallet announcement](https://stellar.org/blog/foundation-news/freighter-is-now-varial), and current provider documentation is at [docs.varialwallet.com](https://docs.varialwallet.com/). The inherited source uses the Stellar wallet API. A connected wallet alone does not prove participant authorization, private information handling or settlement correctness.

## Network safety

The inherited Standard-mode configuration is intended for Stellar Testnet. CCC has no configured multilateral settlement contract or asset. A future confidential wallet workflow must bind every authorization to the exact participants, network, asset, policy versions, round and output, and reject stale state without falling back to a public transaction.
