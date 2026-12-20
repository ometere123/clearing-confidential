# Mathematical validation

## Implemented and reproducible

- Rust optimizer uses integer min-cost circulation and emits result/certificate data; a separately implemented TypeScript verifier checks the certificate.
- Feasibility includes the snapshot's participant policies; contract enforcement independently rechecks limits before atomic settlement.
- The deterministic seeded benchmark in `benchmarks/` covers 800 synthetic instances (718 optimal and 82 infeasible), with five network sizes up to 50 parties. All baseline outcomes are checked against the same real constraints; source script and raw CSV/JSON are committed.
- For the objective Clearing maximizes, it cannot be strictly beaten by a valid plan from the same exact feasible set. Therefore the benchmark's “strictly better” count is informative about differences from chosen heuristic/relaxed baselines, not independent evidence that Clearing beats an equally capable exact optimizer.
- The cash comparison is only meaningful at equal discharge outcome; the report explicitly provides this subset. Pooled transfer totals mix outcomes and must not be described as equivalent capital savings.
- A 3,000-seed differential run against a brute-force oracle and randomized feasibility checks are documented in repository tests/records. Re-run before final claims.

## Public Stellar Mainnet payment sample (reproduced)

`benchmarks/mainnet-day-comparison.json` records an independent run of Clearing's committed exact WASM optimizer and TypeScript certificate verifier on SetOff's public CSV of successful Circle USDC payments on Stellar Mainnet for 2026-10-21. The pinned CSV has SHA-256 `a1655335987d09fc4ded564234cbd19458dceb5f4fa5a152e9a749dc6fae293d`; obtain it from the commit URL in the JSON and run `node_modules/.bin/tsx scripts/mainnet-day-comparison.ts /path/to/mainnet-2026-10-21.csv`. The script fails closed on a different dataset hash.

On the 336 rows and 10 labeled institutions, the script reproduces exact integer totals: gross 55,532,924.2431752 USDC, bilateral 53,505,367.0831752 USDC, and multilateral 53,355,736.7304012 USDC. Clearing independently verifies its full-discharge result and computes 9 payment legs (at most participants − 1), matching the published SetOff result. This adds a public ledger-flow observation to the prior synthetic evidence; it is not a performance win over SetOff's same net-position arithmetic.

Critical limitations: these are observed payments, not invoices or a network of simultaneous enforceable debts; the sample groups accounts by a public directory's organization labels and SetOff notes account-history and directory coverage gaps. The analysis assumes all payments can be batch-netted, all participants consent, obligations are accepted/divisible, and each has ample liquidity policy headroom. It does not observe balances, maturity, transaction fees, settlement costs, legal discharge, participant onboarding, or willingness to use a netting arrangement. It provides no measured initial-liquidity reduction or customer evidence. See the source repo's `docs/mainnet-day.md` for its construction and caveats.

## Published central-bank payment-system study (literature benchmark)

Byck and Heijmans, [“How much liquidity would a liquidity-saving mechanism save if a liquidity-saving mechanism could save liquidity?”](https://doi.org/10.21314/jfmi.2019.120), use 2018 Canada's Large Value Transfer System records (252 operating days, over 9.5 million payments, about CA$45.6 trillion) in a counterfactual simulator. They compare FIFO RTGS with bilateral offsetting, FIFO bypass, multilateral offsetting and combined mechanisms, and model time-critical T1 separately from less time-critical T2 payments. The paper reports that the combined mechanisms shift the liquidity-versus-delay and unsettled-payment trade-offs; in its low-liquidity, two-stream scenario, average delay falls from more than five hours to under three hours (45%), while more than 80% of payments queued under the lowest-liquidity no-LSM setting falls to under 50%. Those are study-specific simulated outcomes, not Clearing results. The authors conclude LSM effects rise as available liquidity falls and discuss payment-priority tools as useful for delay-sensitive flows.

This study supports two practical design choices: preserve due-date information through invoice import, and compare liquidity against both discharge and delay rather than optimizing gross volume alone. The CSV import now accepts a strict `due` field (`YYYY-MM-DD`, UTC), carries it into the on-chain obligation, and shows it in the pre-registration review. Clearing's existing `deadline-v1` weighting can then prioritize an obligation when constructing a later snapshot. This does not implement continuous intraday sequencing or a delay simulator.

The DNB working paper is publicly downloadable as a [DNB-hosted PDF](https://www.dnb.nl/media/m5xdz2nx/working-paper-no-682_tcm47.pdf); the journal article is indexed at the DOI above. We did not locate the row-level LVTS transaction extract or a reusable author simulation package, so we cannot independently reproduce the reported results. The paper also makes behavioral and liquidity-allocation assumptions and cautions that its results provide insight into potential trade-offs. It is academic context only, not a dataset or comparison in Clearing's benchmark suite.

## Limits and next experiment

No public real transaction dataset with validated invoice-level obligation edges, maturity, reversals, disputes and policy constraints has been established in this repository. The Canadian LVTS study contains a credible real payment-system dataset in the authors' analysis but its transaction rows and simulator were not located for independent reuse; it is not invoice data. Academic payment/credit networks may omit the legal/operational information needed to reconstruct invoices. No empirical real-world liquidity-saving claim is supported.

Before using any external dataset: confirm license/terms, provenance, privacy, sampling and units; publish a frozen dataset reference/hash or transformation code; define baseline methods and equivalent outcomes; model maturities and shocks; include failed/no-solution cases; publish runtime, resource and transfer-cost results; and report where baselines outperform. Do not claim a measured reduction in required capital from gross transfer differences alone.

## Current hard boundary

The solver's exact optimality claim is bounded for indivisible obligations (up to 8 per snapshot); outside the guaranteed range, status is non-optimal/unknown and those results are not executable. Soroban atomic batch sizes are empirical, not unbounded. See `docs/EVIDENCE.md` and `docs/ACCEPTANCE_MATRIX.md`.
