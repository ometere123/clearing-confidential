# @clearing-confidential/cli

clearing command-line tool: solve, verify certificates and proof bundles, inspect XDR, import CSV (Stellar Testnet research release).

> **Experimental, Stellar Testnet only.** Not audited. Published under the `testnet` dist-tag.

Docs: http://localhost:3000/developers

`inspect-confidential-round <contract-id> <round-id> <source-account>` reads the inventory state and root preview from Stellar Testnet. It does not need account secrets and does not submit a transaction. The command reports public participant, commitment and root metadata only; it does not run a clearing proof or settle assets.
