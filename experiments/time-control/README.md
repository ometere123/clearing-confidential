# drand tlock research experiment

This experiment checks time-gated disclosure using the `tlock-js` 0.9.0 implementation and the public drand Quicknet beacon. It encrypts a hard-coded synthetic sentence, checks that decryption is rejected before its target round, and checks that anybody can decrypt after the round. It contains no obligation or financial data and makes no Stellar transaction.

## Reproduction

```sh
npm ci --prefix experiments/time-control
npm run --prefix experiments/time-control experiment
```

The testnet drand endpoint in the package returned HTTP 403 in this environment, so the reproducible experiment uses the public Quicknet beacon. This is a drand service dependency, not a Stellar network operation. The program uses the configured drand chain client and its public BLS beacon; proxy environments route HTTP through `curl`.

## Recorded run

On 2026-12-20, two synthetic Quicknet trials used rounds `34985790` and `34985831` (estimated release times 09:58:54 and 10:00:57 UTC). Encryption took 447 ms and 382 ms; pre-round rejection took 2 ms and 1 ms; post-round decryption took 259 ms and 533 ms. Both 670-byte armored ciphertexts recovered the exact synthetic plaintext. Its SHA-256 was `d9189e996665475f4a1e9dfbc7343c500b9787051c37ea8e22da9a9a7241627b`. These are two interoperability observations, not a benchmark distribution or a security evaluation of the beacon.

## Protocol implications

The drand tlock paper defines ciphertexts as publicly decryptable once a future BLS round key is released. That is useful for a sealed submission window, but it irreversibly discloses the payload after the chosen round. It therefore cannot protect invoices or policies for their full lifecycle, prevent later public disclosure, perform private optimization, or create an auditor-only disclosure policy. It also does not authenticate a participant's obligation, prove inventory completeness, prove optimization, authorize settlement, or hide ledger transfers.

The package's decrypter checks time from the configured network's round schedule. Its source notes that the ciphertext chain hash should be checked; this experiment does not promote this package as a contract-level binding mechanism. A product protocol would need explicit chain identity and round binding plus independent verification. Delays in beacon liveness also delay release; compromise or early release by a threshold of beacon operators defeats the intended holdback. The public beacon signature is verifiable but is not a zero-knowledge clearing proof or threshold decryption mechanism.

## Threshold encryption comparison

Ferveo (ePrint 2022/898) combines a publicly verifiable DKG/PVSS setup with BLS12-381 threshold public-key encryption. It aligns share thresholds with Tendermint BFT validators, who publish decryption shares after transaction finality. Its security and performance depend on that consensus set, so it cannot be inserted as a normal Soroban application without changing validator participation and protocol behavior. More importantly for this product, inclusion causes disclosure: it protects pre-finality mempool contents rather than keeping accepted invoices confidential after settlement. Its public repo README says the implementation is under development and unaudited.

The 2024 batched-threshold encryption paper (ePrint 2024/669) studies the efficiency and privacy of batch decryption and identifies that epoch-wide key release can expose transactions left pending outside a selected block. That issue matters for clearing rounds: every ciphertext disclosed by a threshold must be tied to the exact accepted batch, and omitted obligations must remain confidential. Even its improved batch construction still targets mempool privacy, where included transactions are disclosed. It does not deliver long-term confidentiality of financial obligations.

Threshold BLS signatures, VSS/PVSS and DKG have separate roles. BLS threshold signatures produce a shared, publicly verifiable signature; VSS/PVSS checks that distributed shares are consistent; DKG avoids one dealer knowing the final secret. These properties can improve key custody or round authorization, but none hides a witness from the MPC parties, proves the clearing optimization, enforces an auditor's purpose, or controls public outputs after a decryption threshold cooperates. A threshold auditor key would need a specific governance model (member selection, k-of-n compromise, dropout, key refresh, audit scope, revocation, retention and recovery). It has not been implemented or selected.

Conclusion for architecture selection: tlock may be considered only as an optional, separately labeled submission-window feature with unavoidable public post-round disclosure. It is excluded from lifecycle confidentiality for commercial obligations. Do not use it for private computation or selective auditor disclosure.

Primary sources: Gailly, Melissaris, Romailler, “tlock: practical timelock encryption from threshold BLS,” ePrint 2023/189; Bebel and Ojha, “Ferveo: Threshold Decryption for Mempool Privacy in BFT networks,” ePrint 2022/898; Choudhuri et al., “Mempool Privacy via Batched Threshold Encryption: Attacks and Defenses,” ePrint 2024/669; drand project docs; and tlock-js 0.9.0. tlock PDF SHA-256: `d55b2f0f36c63dc487bcacf94399c07938e9417543c56c852a6dca2e33711221`; Ferveo PDF: `0b94640037beb0bbdc91834fbd21dbc49b1a2932f2f8bbdf0da343856f6d5d4e`; batched threshold PDF: `7048f24529aed20622fe9f8f34173d940a6e8c574b20897c4d06ddc5176eb04f`; npm package tarball SHA-256 `3fea4d3b10944b3c1c48d3c652803a85b206095b66ee7817b1c90ffa5ec78057`.
