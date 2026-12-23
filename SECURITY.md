# Security

**Not audited. Stellar Testnet only. Never use real money.**

## Reporting

Open a private advisory on the GitHub repository (Security → Report a vulnerability). Please don't open a public issue. There is no bug bounty.

## Private rounds: what can go wrong

The tests behind each protection are in the threat table in [EVIDENCE.md](EVIDENCE.md).

- **Demo keys.** The last setup step had one contributor. Whoever ran it could have kept the secret and could then forge proofs. A real deployment needs a ceremony with several independent contributors. A forged proof would still need all three signatures.
- **The coordinator sees everything.** Its browser makes the proof. It could also leak amounts or stop the round.
- **The payments leak differences.** In a triangle they equal the differences between cleared amounts. If someone already knows one amount, they learn more.
- **Small guesses are blocked by the salt, not by the commitment.** Losing or leaking a salt exposes its amount.
- **Encrypted amounts stay on a public ledger.** Anyone who later gets a recipient's encryption key can read what was sent to it.
- **Browser storage.** Keys, amounts and salts are kept in the browser of each party. Anyone with access to that browser profile can read them. If the storage is cleared before the record is downloaded, the private record is lost.
- **Balances are self-declared.** The proof does not check a reserve against the live balance. If there is too little cash, the whole transaction reverts.
- **Any party can stall a round** by not signing. No money moves, and the round expires.
- **Limits are honoured, not judged.** A party can declare false limits about itself. It cannot change another party's debt or limits.
- **Test token.** Anyone can mint `CLRTEST`. It has no value.

## Standard mode, inherited from Clearing

This code is kept for the later merge and is not deployed from here.

- The optimizer is untrusted: an independent TypeScript verifier checks its certificate, and the contract checks that the plan is feasible.
- Each participant signs the exact plan. Plans are tied to versions and expire.
- Exact optimality is guaranteed only for up to 8 indivisible debts. Larger inputs are labelled `FEASIBLE_ONLY` or `UNKNOWN`.
- Sessions use a wallet signature, a one-time nonce, an HttpOnly cookie and a CSRF header.
- The issuer of a settlement token can freeze it or claw it back.
