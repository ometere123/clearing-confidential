---
title: Wallet support
group: Platform
order: 52
summary: What wallets sign, and what has been tested.
---
Three separate Varial (formerly Freighter) 5.55.0 extensions have settled a [private round](/docs/private-rounds) on Testnet. No other wallet has been tested with private rounds. A private round can also run without a wallet, using throwaway Testnet keys.

## Signing operations

The inherited Standard-mode application uses three distinct signing operations:

| Operation | Intended use |
|---|---|
| Sign a message (SEP-53) | Sign in; proves control of an address and does not authorize a payment |
| Sign a transaction | Register, accept, dispute or update an obligation or policy |
| Sign a Soroban authorization entry | Approve a specific settlement or recovery call for one participant |

The wallet must show the participant which action is being authorized. The browser application cannot control wallet display or signing behavior. In a private round, the page first checks that the request covers only this settlement and its exact payments.

## Inherited wallet research

The baseline documentation evaluates Varial (formerly Freighter), Albedo, xBull and LOBSTR. The evaluation is based on wallet documentation and upstream test notes. Its original Testnet evidence is not included in the Clearing Confidential evidence index, and the compatibility results have not been repeated as CCC acceptance tests.

The Stellar Development Foundation announced the Freighter to Varial rename in its [wallet announcement](https://stellar.org/blog/foundation-news/freighter-is-now-varial), and current provider documentation is at [docs.varialwallet.com](https://docs.varialwallet.com/). The inherited source uses the Stellar wallet API. A connected wallet alone does not prove participant authorization, private information handling or settlement correctness.

## Network safety

The inherited Standard-mode configuration is intended for Stellar Testnet. Private rounds are bound to Testnet, one contract, one token and one round. A failed private round never falls back to a public settlement.
