# Private round: interface

Version 1, 23 December 2026. Only the lead may change this file. Code that disagrees with it is wrong.

**Rule: money moves only with a valid proof and every signature, exactly as proven, once.**

## Scope

| Must ship | Extras (after GO only) | Never |
| --- | --- | --- |
| Three parties, three debts A→B, B→C, C→A, weight 1, whole units, amounts 0 < x ≤ 1,000,000 | Testnet USDC round | Mainnet or real money |
| Commitments, encrypted openings, browser proof, on-chain settlement | Multi-device polish | Caller-supplied transfer list or amount |
| Judge path (throwaway keys) and wallet path (three wallets) | Merge into Clearing | "Fully private" or "operator-private" claims |
| Attack tests, evidence, one reproduce command | | Silent fallback to Standard; public invoices turned private |

## Who sees what

- Hidden from the public: each debt, each cleared and remaining amount, limits, and the three totals.
- Public: who takes part, who owes whom, the final payments, and timing. In a triangle the payments equal the differences between cleared amounts, so those differences are public too.
- The coordinator's browser makes the proof and sees every amount. Each debt is also known to its debtor and creditor.
- Encrypted openings are stored on a public ledger. Whoever later obtains a recipient's key can read them.

## Contracts

`confidential-round` (inventory). Party `i` owes party `(i+1) mod 3` in slot `i`.

| Call | Signer | Effect |
| --- | --- | --- |
| `open_round(coordinator, coordinator_key, round_id, token, participants[3], expires_ledger)` | coordinator | New round, fixed parties, token and expiry |
| `join_round(round_id, party, encryption_key)` | party | Consent and X25519 public key |
| `propose_debt(round_id, slot, commitment, to_creditor, to_coordinator)` | debtor | Commitment plus two encrypted openings; allowed again after rejection |
| `accept_debt(round_id, slot, commitment)` / `reject_debt(round_id, slot)` | creditor | Accept that exact commitment, or refuse it |
| `set_policy(round_id, party, commitment, to_coordinator)` | party | Limits commitment; replacing it invalidates older proofs |

`confidential-proof-gate`: `domain_tag(round_id)`, `settle_private(round_id, proof, public_inputs)`, `get_settlement(round_id)`.

`groth16-verifier`: `require_valid(proof, public_inputs)`, with the verification key compiled in.

`settle_private` is one atomic transaction: round unsettled and unexpired → inputs equal the on-chain domain, record ids and commitments → `require_auth` from all three → proof valid → transfers derived from the proven nets → residual commitments stored and round marked used. Any failure reverts everything.

## Public inputs (exactly 16, in this order)

| Index | Value |
| --- | --- |
| 0 | domain tag |
| 1–3 | record ids, slots 0–2 |
| 4–6 | debt commitments, slots 0–2 |
| 7–9 | policy commitments, parties 0–2 |
| 10–12 | residual commitments, slots 0–2 |
| 13–15 | net positions, parties 0–2, encoded as `net + 1,048,576`; positive pays, negative receives |

- `H(x)` = SHA-256 with the top three bits cleared, read as a big-endian BN254 scalar.
- Domain = `H("CC-PRIVATE-ROUND-DOMAIN-V1" ‖ network id ‖ gate ‖ verifier ‖ inventory ‖ token ‖ round id ‖ expiry u32 ‖ A ‖ B ‖ C)`; addresses are XDR `ScVal`s.
- Record id = `H("CC-PRIVATE-ROUND-RECORD-V1" ‖ network id ‖ inventory ‖ round id ‖ slot u32 ‖ version u32 ‖ debtor ‖ creditor)`. Derived by the contract, never supplied.
- Debt = `Poseidon(1, domain, record id, slot, amount, salt)`. Residual = `Poseidon(2, domain, record id, slot, amount, salt')`, with `salt' ≠ salt`. Policy = `Poseidon(3, domain, party, balance, reserve, spend cap, minimum receipt, salt)`. Salts are uniform field elements from the system random source.

## What the proof says

Openings match; `0 ≤ cleared ≤ owed`; flows balance; a party pays at most `min(cap, balance − reserve)`; a party with a minimum above zero receives at least that much net and pays nothing; the plan clears the most possible, then moves the least cash; `residual = owed − cleared`. Balances are self-declared: reserves are not checked against live balances, and too little cash makes the transfer revert.

## Transfer rule

Walk payers in party order and receivers in party order, moving `min(left to pay, left to receive)` each time, times `10^decimals`. Three parties always give one payer or one receiver, so the result is unique.

## Errors

| Inventory | Gate | Verifier |
| --- | --- | --- |
| 1 RoundExists, 2 RoundMissing, 3 BadParticipants, 4 BadExpiry, 5 RoundExpired, 6 NotParticipant, 7 AlreadyJoined, 8 NotAllJoined, 9 BadSlot, 10 DebtNotOpen, 11 DebtMissing, 12 CommitmentMismatch, 13 BadCommitment, 14 BadEnvelope | 1 RoundUnavailable, 2 AlreadySettled, 3 RoundExpired, 4 NotReady, 5 BadPublicInputs, 6 WrongDomain, 7 RecordMismatch, 8 CommitmentMismatch, 9 InvalidProof, 10 BadNets, 11 BadToken | 1 PublicInputCount, 2 InvalidProof, 3 NonCanonicalScalar, 4 NonCanonicalPoint |

A missing signature fails in the host's authorization check. Low funds fail in the token contract.
