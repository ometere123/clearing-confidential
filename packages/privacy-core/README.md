# privacy-core (research prototype)

This package offers local research primitives:

- a SHA-256 digest over a domain-separated canonical JSON value and a fresh 32-byte random salt;
- an ephemeral X25519 + HKDF-SHA-256 + AES-256-GCM envelope for one recipient public key, with the caller's context authenticated as associated data.
- Ed25519 signatures by debtor and creditor over the same obligation commitment and exact network, contract, asset, round, epoch, policy version, obligation version, and expiry binding;
- a participant-signed, sorted commitment inventory and domain-separated SHA-256 Merkle root, plus an off-chain verifier that checks the supplied bilateral acceptances cover exactly each participant's signed inventory.

No network or disk writes occur. Keys are caller-managed and should be held in memory or an appropriate secret manager. The salt is sensitive opening data: keep it private until intentional disclosure. If salt is revealed, low-entropy payload guesses can be checked against the digest. An encrypted envelope does not authenticate who created it; any sender can encrypt to the recipient.

The acceptance signatures establish that the holders of the listed Ed25519 keys signed the same commitment and round statement. An inventory signature establishes what that participant declared as its complete accepted-obligation set. The verifier catches omissions from the signed inventory and duplicates in the supplied round bundle; it cannot establish that a participant disclosed every real-world obligation, that an asset or identity is legitimate, or that the signed set was legally complete. A party that omits a liability before signing its inventory is not detected. The inventory discloses each participant's count and salted commitment digests, and signatures disclose participant public keys and counterparties. This protocol is not wired into a service, Soroban contract, confidential optimizer, policy authorization, balance proof, or settlement flow.

This remains an unaudited research implementation, not a ZK proof, private optimizer, MPC protocol, production key-management product, or settlement system. Do not use real financial data. Do not use these primitives as proof that a clearing result is feasible or optimal. Signature and encryption tests are engineering evidence only; they are not an independent security review.

Run tests with `node --test packages/privacy-core/test/*.test.mjs` from the repository root.

The static browser lab imports the same canonical format/preimage helper so its commitment bytes match the Node implementation; it does not load a crypto library or send form values to an API.
