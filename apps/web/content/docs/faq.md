---
title: FAQ
group: Help
order: 72
summary: Short answers.
---
**Is this on mainnet?** No. Testnet only.

**Does the contract guarantee the plan is optimal?** No. It guarantees feasibility, authorization and atomicity. Optimality is checked off-chain via the certificate.

**Who holds my funds?** Nobody. Settlement moves tokens directly between participants' accounts under their own authorization.

**Do I need an API key?** No. There are none; sessions use wallet-signed challenges.

**Can the relayer move my money?** No. It only pays transaction fees.

**Is the data private?** Not in Standard mode: obligations are on a public ledger. A [private round](/docs/private-rounds) hides the amounts from the public, but not from its coordinator.
