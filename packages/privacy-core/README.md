# privacy-core

The shared rules of a three-party private round. It runs in browsers and in Node, with no Node-only APIs.

- **Commitments:** Poseidon over BN254, with fresh random field-size salts.
- **Encryption:** X25519, HKDF-SHA256 and AES-256-GCM. Every message has a fixed size and is bound to its round, sender and recipient.
- **Clearing rule:** the largest total that can clear within every limit. In a circle of three the answer is unique.
- **Statement:** the 16 public inputs and the private witness for `circuits/private_round.circom`.
- **Transfers:** derived from the proven positions, by the same rule as the contract.

`fixtures/round-240.json` is the one demo round. The optimizer, circuit, contract, headless run and page all use it.

The functions do not check who sent something. That comes from signatures on Stellar.

```bash
pnpm test:privacy-core
```
