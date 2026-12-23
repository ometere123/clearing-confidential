---
title: Private rounds
group: Settlement
order: 49
summary: How three parties settle a circle of debts without publishing the amounts.
---
A owes B, B owes C and C owes A. A private round clears as much of that circle as the parties' limits allow. One transaction then pays only the difference. Stellar Testnet only.

> **The rule:** Money moves only with a valid proof and every signature, exactly as proven, once.

## The steps

1. **Create.** One browser opens the round and becomes the coordinator. Each party joins.
2. **Enter debts.** Each debtor commits to its amount and encrypts it for the creditor and the coordinator.
3. **Accept.** Each creditor decrypts the amount, checks it against the chain, and accepts or rejects it.
4. **Set limits.** Each party commits to its declared balance, reserve, spending cap and minimum receipt.
5. **Prove.** The coordinator's browser finds the largest amount that can clear and proves it.
6. **Approve.** Each party's browser checks the settlement, then the party signs it.
7. **Settle.** One transaction checks the proof and the signatures, moves the payments and closes the round.

## What the public can see

| Hidden | Public |
|---|---|
| Each debt, cleared amount and remaining amount | Who takes part and who owes whom |
| Each party's limits | The final payments |
| The totals | Commitments and encrypted messages |

In a circle of three, the payments show the differences between the cleared amounts.

> **Limitation:** The coordinator's browser sees every amount. Choose a coordinator all three parties trust with them.

## What it does not check

- **Balances are self-declared.** The proof uses the balance a party states. If a payer holds too little, the whole settlement reverts and nothing moves.
- **The proving key is for demos.** One person made it. A dishonest maker could forge proofs, though never move money without all three signatures.
- **Debts are taken as given.** The contract knows that both sides agreed on a debt. It cannot know that the debt is real.

## Keep your record

After settling, each party can download its remaining amount and salt. The chain stores only commitments to them. If you lose the file, nobody can restore it.

[Open a private round](/private)
