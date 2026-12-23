# Evidence

Everything here ran on Stellar Testnet on 23 December 2026. "PROVEN" means a transaction or an automated test shows it. Nothing has been audited.

## Check it yourself

**In a browser:** open https://clearing-confidential-web.vercel.app/private, choose the demo path, and follow the seven steps. You need no wallet. Change the amounts if you like. The last screen shows what the public sees, read from the chain, beside what you know.

**From a fresh clone:** `pnpm install && pnpm reproduce`. It checks the keys, circuit and contracts, settles a new round on Testnet, and sends all ten attacks.

**Page tests:** `pnpm --filter @clearing-confidential/web build && scripts/test-private-page.sh`

## Claims

| Claim | Status | Evidence |
| --- | --- | --- |
| Three separate wallets settle one private round through the page | PROVEN | [`f128379b…`](https://stellar.expert/explorer/testnet/tx/f128379b60d996eb8f7c321e953f4ca7d37ee93b3e386cba1d6228125e8909c5), with three genuine Varial Wallet 5.55.0 extensions, 15 signatures |
| A judge can settle a round with no wallet | PROVEN | [`f179baff…`](https://stellar.expert/explorer/testnet/tx/f179baffe274a2d184ac2a31ea6a3cb98c20313355ed7c7e7a186d8564f0028f) at 390 px wide, [`50a7e5df…`](https://stellar.expert/explorer/testnet/tx/50a7e5dfb5437f984c9ab42dce5ba321f3dc84a4d47866a1015a284e7634a1c6) at 1280 px |
| The 240 example clears 210, pays B 10 and C 10, and leaves 30 | PROVEN | Optimizer, circuit, contract and page tests share `circuits/fixtures/rounds.json` |
| Different debts can give identical public payments | PROVEN | Debts 75, 500 and 45 gave the same payments: [`f6749f18…`](https://stellar.expert/explorer/testnet/tx/f6749f18a37627bb24afe16b06befe1a4ae7b5bf34f73b7aadf352f6113aaa50); also a circuit-core and a contract test |
| The plan clears the most possible, then moves the least cash | PROVEN | Compared with exhaustive search; 209 other plans for a small round all refused by the circuit |
| Money moves only with a valid proof and all three signatures, once | PROVEN | Threat table below |
| Payments come only from the proven numbers | PROVEN | `settle_private` takes a round, a proof and public inputs, and no amount or transfer list |
| Debts, cleared and remaining amounts, limits and totals are not published | PROVEN, within limits | The page test checks that no salt or key appears in any request, and that a stranger's screen shows no private amount. Secrecy itself rests on Poseidon, Groth16 and AES-GCM |
| Changing any one of the 16 public inputs breaks the proof | PROVEN | Verifier test `accepts_the_proof_and_refuses_a_change_to_any_public_input` |
| The deployed contracts match this source | PROVEN | The three contracts were fetched from Testnet; their SHA-256 equals a local build |
| Fully private, or private from the coordinator | NOT PROVEN, and not claimed | The coordinator sees every amount |
| Safe key setup | NOT PROVEN | One contributor. Demo only |
| Works with Freighter or other wallets | NOT PROVEN | Only the Varial extension was tested |
| Settles in USDC | NOT PROVEN | Rounds used the test token `CLRTEST` |
| Works on Mainnet, or with more than three parties | NOT PROVEN | Neither was built |
| Independent security review | NOT PROVEN | None has taken place |

## Threats

Each attack ran against the deployed contracts and in a contract test in `contracts/confidential-proof-gate/src/test.rs`. In every case all balances stayed the same. Some were forced onto the ledger as failed transactions. The rest were refused when simulated, so no transaction was sent.

| Attack | Contract test | Refused with | Testnet |
| --- | --- | --- | --- |
| Bad proof | `attack_bad_proof` | `INVALID_PROOF` | On the ledger: [`4c45e36c…`](https://stellar.expert/explorer/testnet/tx/4c45e36cf8247835cf938a7b6801836b44e8d8d8895b3e3d78bb84d1a177f609) |
| Changed payment | `attack_changed_payment` | `INVALID_PROOF` | On the ledger: [`dac89b97…`](https://stellar.expert/explorer/testnet/tx/dac89b9704d124936c64a66427fa6850dcd692fac131d0ac6c79e711df17dcb9) |
| Changed commitment | `attack_changed_commitment` | `COMMITMENT_MISMATCH` | On the ledger: [`28da218c…`](https://stellar.expert/explorer/testnet/tx/28da218c832fa85b27b6a8d7954fc13b9732ade1739636a4e1ee3ca42fe637e2) |
| Missing signature | `attack_missing_signature` | `MISSING_SIGNATURE` | On the ledger: [`3430952a…`](https://stellar.expert/explorer/testnet/tx/3430952aa9a75cc52271ad37f1f5f06078ee0a80ce67159136cbb6f4472bdad7) |
| Replay | `attack_replay` | `ALREADY_SETTLED` | On the ledger: [`5fc151b3…`](https://stellar.expert/explorer/testnet/tx/5fc151b34d880600b2b056f5a01ba4072edd45cf082cc2d20c60a38971a63ad2) |
| Expired round | `attack_expired_round` | `ROUND_EXPIRED` | On the ledger: [`68f6c8f1…`](https://stellar.expert/explorer/testnet/tx/68f6c8f134db64992d0d64653d81f39b39d2d6dcc6d73e4e3974a802fec38cd1) |
| Wrong contract | `attack_wrong_contract` | `WRONG_DOMAIN` | In simulation; never reached the ledger |
| Wrong network | `attack_wrong_network` | `MISSING_SIGNATURE` | On the ledger: [`f65a5a5a…`](https://stellar.expert/explorer/testnet/tx/f65a5a5a12a6742edd1970f2b9dea1b0352d50ec8094ab5fe813f50406b0e36f) |
| Reused record | `attack_reused_record` | `RECORD_MISMATCH` | In simulation; never reached the ledger |
| Low balance | `attack_low_balance` | `LOW_FUNDS` | In simulation; never reached the ledger |

| Other threat | Test |
| --- | --- |
| Another token or expiry than the one agreed | `attack_other_token_or_expiry` |
| Breaking a cap, reserve, minimum receipt or balance rule in the proof | Circuit test `each rule refuses its own violation` |
| A circuit input left unconstrained | Circuit test `no input wire is free`. It changes one input at a time, so it does not prove there is only one valid witness |
| Settling a round that is not finished or does not exist | `an_unfinished_or_unknown_round_does_not_settle` |
| The wrong party joining, proposing, accepting or setting limits | `only_the_right_party_can_act` |
| A changed encrypted amount, or one opened by the wrong person | Core test `an encrypted opening is fixed length…` |
| A replaced proving key in the page | Page test `private-round-errors.cjs`: the page refuses to prove |
| Points off the curve or numbers outside the field | Two verifier tests |
| Dishonest key setup | Untested. Known limit of demo keys |
| A coordinator that leaks amounts | Untested. Cannot be prevented by this design |
| A party that stalls a round by never signing | Untested as an attack. The round expires and no money moves |
| Malicious code in the browser or an extension | Untested |
| Contract storage archived after long inactivity | Untested |
| Flooding or spam against the contracts or the public network | Untested |

## Real and simulated

| Real | Simulated or simplified |
| --- | --- |
| The proof, made in the browser and checked by a contract using Stellar's BN254 functions | One person made the last step of the keys |
| Signatures: each party signs only its own approval | On the demo path one browser holds all three throwaway keys |
| Token transfers, all in one transaction | The token is `CLRTEST`, which anyone can mint |
| Three genuine wallet extensions in the main run | Repeat tests, including CI, use a stand-in that speaks the same wallet messages |
| Encryption between the parties | The example's numbers are printed in public |
| Fees are paid on Testnet | A throwaway account pays them, not the parties |
| | Company names, debts and balances are invented |

## Cost of settling

Measured in [`fb0e569a…`](https://stellar.expert/explorer/testnet/tx/fb0e569a2882a9cdc2ea3047a5262e7245aa8ab2a6c7406a764b18892bd6cb3a), ledger 6395737, against the Testnet limits read the same day.

| | Used | Limit |
| --- | --- | --- |
| CPU instructions | 38,008,908 | 400,000,000 |
| Memory | 3,460,700 bytes | 41,943,040 bytes |
| Transaction size | 6,796 bytes | 132,096 bytes |
| Ledger writes | 1,400 bytes | 132,096 bytes |
| Resource fee | 9.52 XLM (Testnet) | |

## State of the project before this work

Commit `14d3cca` was tested first, on 23 December. Its CI steps were run by hand: guards, Rust, contracts, UltraHonk, Groth16 netting and TypeScript all passed. One TypeScript step first failed because the test runner had put its temporary folder inside the repository; with the folder outside, it passed. The `actionlint`, `browser` and `localnet` jobs were not run by hand, but the hosted CI run for that commit had passed.

On 23 December `pnpm reproduce` also passed from a fresh clone, and the `browser` and `localnet` CI jobs passed when run by hand on the final code.

Hosted CI passed all nine jobs on commit `0c439f5`: [run 51258964303](https://github.com/ometere123/clearing-confidential/actions/runs/51258964303).

Raw results: `evidence/private-round/attacks.json`, `page.json` and `screens/`. Deployment: `deployments/private-round-testnet.json`. Circuit files and hashes: `circuits/artifacts/manifest.json`.
