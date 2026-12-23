# Clearing Confidential

Three companies owe each other money in a circle. They settle what they can without showing the public how much anyone owed.

**Stellar Testnet only. Not audited. The proving keys are for demonstration.**

## The example

| | Owed | Cleared | Still open |
| --- | --- | --- | --- |
| A owes B | 100 | 90 | 10 |
| B owes C | 80 | 80 | 0 |
| C owes A | 60 | 40 | 20 |

240 is owed and 210 is cleared by A paying B 10 and C 10. 30 stays open. A pays at most 20; B and C each receive at least 10.

One rule: money moves only with a valid proof and every signature, exactly as proven, once.

## Try it

Open **https://clearing-confidential-web.vercel.app/private**, or run it yourself:

```bash
pnpm install
pnpm --filter @clearing-confidential/web dev   # then open http://localhost:3000/private
```

Choose the demo path. It creates throwaway Testnet keys, so you need no wallet. You can change the amounts. With three Stellar wallets, use the wallet path instead: each party opens the round link in its own browser.

To check everything from a fresh clone, including a real settlement and ten attacks on Testnet:

```bash
pnpm install && pnpm reproduce
```

It needs Node 22+, pnpm 10 and Rust 1.100.1. It needs no keys or accounts.

## Who sees what

- **Hidden from the public:** each debt, each cleared and remaining amount, every limit, and the totals 240, 210 and 30.
- **Public:** who takes part, who owes whom, the final payments, and when it happened.
- **The payments reveal something too.** In a triangle they equal the differences between the cleared amounts. In the example anyone can see that A→B cleared 20 more than C→A.
- **The coordinator sees every amount**, because the coordinator's browser makes the proof. Each debt is also known to the two parties in it.
- The numbers in the example are public because they are printed here.

## How it works

1. The coordinator opens a round for three named parties. Each party joins with its own signature and an encryption key.
2. Each debtor publishes a commitment to the debt and encrypts the amount for the creditor and the coordinator. The creditor accepts or rejects that exact commitment.
3. Each party commits to its limits.
4. The coordinator's browser finds the best plan and makes a Groth16 proof that the plan obeys every debt and limit.
5. All three parties sign. One transaction checks the round, the signatures and the proof, moves the money, and stores commitments to what stays open.

The contract works out the payments from the proven numbers. Nobody can pass it an amount or a transfer list.

## Where things are

| Path | What |
| --- | --- |
| `spec/INTERFACE.md` | The rule, public inputs, contract calls and errors |
| `circuits/` | The circuit, its keys and hashes, and the shared 240 example |
| `contracts/confidential-round`, `confidential-proof-gate`, `groth16-verifier`, `test-token` | The four contracts on Testnet |
| `packages/privacy-core` | Commitments, encryption and the clearing rule; runs in browsers |
| `apps/web/features/private-round` | The guided page at `/private` |
| `archive/` | Stopped research. No product code uses it |

## What came from Clearing, and what is new

**From [Clearing](https://github.com/ometere123/clearing)**, imported at commit `a32bd52` on 20 December 2026: the website and its design, the API and database, the Standard-mode optimizer, certificate verifier, SDK and CLI, and the `clearing` and `smart-account` contracts. Clearing itself began on 13 December, and part of it was written before 14 December 16:00 UTC.

**New since 14 December 2026, 16:00 UTC:** everything about private rounds: the circuit and its keys, the four private-round contracts, `packages/privacy-core`, the `/private` page, their tests and all Testnet evidence. The current three-party versions are from 23 December; earlier four-party contract and commitment experiments are from 20 to 22 December. `archive/` holds that research, and some older Clearing documents. Commits to Clearing after 14 December 16:00 are listed by `git log a32bd52 --since=2026-12-14T16:00:00Z`.

## Documents

[EVIDENCE.md](EVIDENCE.md) says what is proven and what is not. [SECURITY.md](SECURITY.md) lists the limits. [MERGE.md](MERGE.md) explains how to join this with Clearing. [spec/INTERFACE.md](spec/INTERFACE.md) is the contract between the parts. MIT licence; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
