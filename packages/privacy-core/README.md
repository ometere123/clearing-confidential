# privacy-core (research prototype)

This package offers two local-only primitives:

- a SHA-256 digest over a domain-separated canonical JSON value and a fresh 32-byte random salt;
- an ephemeral X25519 + HKDF-SHA-256 + AES-256-GCM envelope for one recipient public key, with the caller's context authenticated as associated data.

No network or disk writes occur. Keys are caller-managed and should be held in memory or an appropriate secret manager. The salt is sensitive opening data: keep it private until intentional disclosure. If salt is revealed, low-entropy payload guesses can be checked against the digest. An encrypted envelope does not authenticate who created it; any sender can encrypt to the recipient.

This is not an audited cryptographic protocol, ZK proof, authenticated obligation, private optimizer, MPC, commitment scheme with a formal proof, settlement, or key-management product. Do not use real financial data. Do not use these primitives as proof that an obligation is valid or a clearing result is correct.

Run tests with `node --test packages/privacy-core/test/*.test.mjs` from the repository root.

The static browser lab imports the same canonical format/preimage helper so its commitment bytes match the Node implementation; it does not load a crypto library or send form values to an API.
