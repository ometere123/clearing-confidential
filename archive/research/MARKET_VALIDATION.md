# Market validation

## Evidence available

- Repository materials describe supplier/distributor/buyer networks as a hypothesized initial segment (`docs/market/SUPPLIER_NETWORK_SCENARIOS.md`).
- There are no customer interviews, signed pilot commitments, customers, revenue, external beta results, or verified production users recorded in the acceptance matrix. This remains a hypothesis.
- Benchmarks use seeded synthetic graphs. They establish reproducibility of selected mathematical comparisons, not willingness to pay or market size.

## Narrow hypotheses to test

1. A platform/cooperative managing repeated invoices among the same members sees enough reciprocal obligations within a settlement window to justify integration.
2. Its treasury or operations lead can identify a measurable cost: cash reserved, settlement delay, failed/late payments, or reconciliation effort.
3. The operator can provide a legally authorized snapshot and obtain consent from every participant without disclosing unnecessary invoice detail.
4. A pilot can reconcile each on-chain discharge back to ERP/accounting records without changing invoice origin or replacing existing payment rails.

## Named public research leads (not qualified prospects)

These are organizations with a publicly visible workflow adjacent to Clearing. They have not been contacted, have not expressed interest, and are not customers or partners. A public product page is a reason to ask a focused question, not proof that the organization's obligations are suitable.

| Lead | Public evidence and potential role | Who would buy / why it might fit | Disqualifying unknowns and first proof to request |
|---|---|---|---|
| **Rift** — East African payments / wallet infrastructure | The SCF #46 profile describes corridor-level netting with residual USDC; its live site advertises local payouts, wallets and APIs across six countries. See [SCF profile](https://communityfund.stellar.org/project/rift-ylp) and [Rift](https://riftfi.com/). Best role is a possible residual payout/on-off-ramp integration, or a buyer if its business customers have eligible cross-company payables. | Product/settlement lead or treasury operations would sponsor a discovery call. A payment platform with a repeated network could pay for workflow/reconciliation integration if verified cash or operations savings exceed implementation and compliance costs. | No public source code or independently verified netting volumes were found; the live site does not document the SCF corridor netting engine. Ask whether a specific customer network has repeated reciprocal invoices, how it settles today, what fraction can legally be offset, and whether the existing payout API can settle only the residual. No obligation-level data until permission and legal review. |
| **Untangled Finance** — tokenized private-credit / vault operations | The SCF profile describes asset management, private-credit pools and a risk oracle; the public [`soroban-vault-contract`](https://github.com/untangledfinance/soroban-vault-contract) inspected here implements an offer/deposit/redemption/epoch flow. Best role is an exploratory source-system or repayment-workflow discussion, not a presumed netting customer. | A pool/product operator could sponsor an integration if several independently accepted obligations among participating borrowers and service providers recur in a common window. | A single fund/borrower repayment stream is not a network of reciprocal obligations. First request a documented anonymized graph and confirmation from counsel that the relevant debts can be discharged by consented set-off; otherwise this is a poor fit. |
| **The Signal** — ecosystem discovery / business services | The SCF #42 project profile describes a marketplace for Web3 services; the current [public site](https://thesignal.directory/) emphasizes provider deals and campaigns. This may be a discovery channel for platform operators, not a direct product fit. | Partnerships/community lead only if it can introduce a concrete B2B platform with closed participant membership and repeated invoice flows. | Its public site/profile does not establish a clearing network or publish implementation code. Do not describe it as a prospect with demand; first qualify an actual network operator and buyer. |

### Tailored first-contact draft (owner to send if desired)

**For Rift:** “I read Rift’s SCF profile describing corridor settlement and its current payout/API offering. We are testing an open Soroban service that proposes consent-based discharge of accepted obligations and leaves the residual for an existing payout rail. We have not validated fit with Rift. Would a 25-minute technical conversation be useful to learn whether any customer network has repeated, legally offsettable B2B obligations? We would start with aggregate counts and workflow, not invoices or customer identifiers.”

**For Untangled:** “I reviewed the public vault contract and the SCF description of Untangled’s private-credit stack. Clearing handles multi-party accepted obligations, so it would only fit if a specific workflow has recurring obligations among several counterparties; it is not a substitute for pool servicing or loan accounting. Is there a non-confidential workflow example worth testing on Testnet, with no claim of legal discharge?”

No message has been sent. Use the question set below for either call. Keep a dated record of both positive and negative answers, and request no personal or invoice data before approvals and legal review.

### Interview questions

1. Walk through the last two settlement windows, from invoice acceptance to payment and reconciliation. Which systems and teams touched each step?
2. Which legal entities owed one another, in how many directions, and how many obligations were still open at each window? Do not share names or files yet.
3. How much cash had to be available to complete the same obligations, and what failed or was delayed? What evidence measures that today?
4. Are obligations transferable, contingent, disputed, or already pledged? Which contract/insolvency/tax rules constrain netting?
5. Who can approve netting for each participant? Can approvals bind a single specific settlement plan and expire safely?
6. Which accounting package or payment API is authoritative, and what identifiers/report format must reconcile back to it?
7. Which data can be shared with a coordinator, with counterparties, and publicly on chain? What must stay private?
8. What would make a Testnet pilot a failure? What measurable result and procurement/security gate would justify a paid pilot?

### Proposed pilot entry gates

- A named operator and at least three independently consenting member entities; all remain on existing accounting/payment systems.
- Aggregate-only workflow review first; then legal/privacy approval and a synthetic or permissioned sample with hashed invoice references.
- Compare incumbent settlement and Clearing on the identical accepted obligation set, same final discharged obligations, same liquidity policies and explicit fees; publish failures and non-cleared debt as well as successful cases.
- Testnet only, disposable accounts and assets, no real invoices, no legal discharge claim. A Testnet run demonstrates software behavior only.
- Reconcile every settled invoice delta and cash transfer to an operator-approved export; pilot exit requires an export accepted by the operator's accountant.
- No pilot is in progress. No organization has agreed to these gates.

### Qualified legal, compliance and accounting review before real use

This is an issue list for counsel, compliance professionals and the customer's accountant; it is not legal, regulatory or accounting advice. A Soroban transfer or protocol receipt does not by itself prove that an off-chain invoice is legally discharged.

- Does the governing contract and jurisdiction permit set-off of these obligations, and what consent, notice, novation, counterparty or creditor approvals are required?
- What happens on insolvency, default, dispute, reversal, credit note, fraud claim or security-interest conflict? Which obligation versions remain enforceable?
- Which party is providing a payment, money transmission, custody, exchange or settlement service, if any? What licensing, AML/CFT, sanctions-screening, stablecoin-issuer and anchor requirements apply to the actual flow?
- Are the on-chain participants the correct legal entities and authorized signers? How are corporate mandates, delegation, role changes and signing revocation evidenced?
- Which invoice amount, counterparty, wallet, policy or relationship data becomes public or inferable from the public ledger? What privacy/data-protection basis, retention rule, access controls and data-minimization approach apply?
- How should the accounting records reflect extinguished receivables/payables, gross versus net presentation, FX revaluation, payment fees, invoice tax/VAT, partial discharge and any remaining balance?
- Which audit trail, statement format, transaction IDs and proof fields does the accountant need to import, and who accepts that reconciliation?

Until these questions are answered for a real pilot, use synthetic obligations and Testnet tokens only, and describe settlement as an on-chain payment workflow rather than legal discharge.

## Discovery status and plan (no outreach performed)

Prioritize a Rift technical fit conversation and a separate platform/operator lead introduced through The Signal only if the owner finds a concrete network, then interview treasury/accounting staff at multiple network members. The Untangled conversation is secondary because its public vault contract does not establish mutual invoice obligations. Use the existing interview guide in `docs/beta/` plus the targeted questions above. Ask about actual recent settlement windows, obligation overlap, payment rails, cash constraints, rejected/late invoices, fees, reconciliation steps, approval authority, privacy rules, and procurement/security requirements. Request anonymized aggregate data only after permission and legal review.

Pass criteria should be set before interviews: repeated linked obligations in a representative sample; demonstrated baseline cost; willing network operator and member consent; feasible integration path; credible reconciliation and legal/accounting treatment; and willingness to test. Record negative findings and avoid extrapolated TAM claims.

## Commercial hypothesis

Possible neutral business models to test are a hosted workflow/reconciliation subscription, platform integration/support fees, or optional managed operations. Protocol execution and verification should remain open and vendor-neutral. No pricing, revenue, demand, or customer commitment is validated.
