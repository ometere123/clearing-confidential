# MP-SPDZ confidential clearing micro-experiments

These are measured MPC experiments on small clearing-related relations. `cc_constraint.mpc` checks a 3-party directed cycle, bounded amounts, one aggregate cap and each participant's private net-debit cap; it reveals one feasibility bit. `cc_weighted_optimizer.mpc` evaluates four subsets of two all-or-nothing obligations using the inherited Clearing weighted-discharge, total-discharge, cash-movement objective on a bounded fixture, while each party privately inputs its balance/reserve/debit-cap/receipt-floor policy. It reveals feasibility and the two selected-obligation bits, not obligation amount values. Both programs are research-only. Neither proves accepted-set completeness, produces a public zero-knowledge proof, authorizes wallets, or settles funds on Stellar.

## Reproduction

The recorded run used the official MP-SPDZ v0.4.4 release distribution from GitHub. Archive SHA-256: `73d6473526101b4433999fc4f7521fdfdc53ddf018e5f64480518d6293f62760`; release commit: `113c4e47dd94bca9ecab029d2f0abe649bea5c52`. MP-SPDZ is not vendored. Follow that release's build/runtime documentation and review its licenses and security notes before use. The v0.4.4 root license is BSD-3-Clause; subcomponents carry their own notices. This experiment has no production security review.

Copy/unpack the official release outside the product checkout, run `Scripts/tldr.sh`, and for MASCOT run `Scripts/setup-ssl.sh 3`. Those commands were used in the recorded environment:

```sh
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --scenario valid --runs 5
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --scenario invalid-cap --runs 3
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol mascot --scenario valid --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol mascot --scenario invalid-cap --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program weighted-optimizer --scenario valid --runs 5
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program weighted-optimizer --scenario infeasible-floor --runs 3
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol mascot --program weighted-optimizer --scenario valid --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol mascot --program weighted-optimizer --scenario infeasible-floor --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario valid --runs 5
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario spend-cap-limits --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario boundary-min --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario boundary-max --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario mismatched-high-invoice --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario unaccepted-low-invoice --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario invalid-accept-bit --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario out-of-range-invoice --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario out-of-range-policy --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario unsupported-reserve --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program partial-star --scenario unsupported-receipt-floor --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol mascot --program partial-star --scenario valid --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-cycle --scenario all-accepted --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-cycle --scenario parallel-tie --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-cycle --scenario inconsistent-acceptance --runs 1
python3 experiments/mp-spdz/benchmark.py \
  --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-cycle --scenario infeasible-floors --runs 1
python3 experiments/mp-spdz/test_bounded_cycle.py
python3 experiments/mp-spdz/test_partial_star.py
```

The harness copies the selected program into the external distribution's `Programs/Source` and writes test values into that distribution's `Player-Data`. Do not use real financial inputs. `fixtures.json` and `weighted-fixtures.json` list deterministic inputs. The weighted optimizer fixture matches [`../../examples/canonical-weighted-counterexample.json`](../../examples/canonical-weighted-counterexample.json), also tested through the inherited canonical optimizer and independent verifier. The negative amount fixture was run once with Rep3 and rejected (`clearing_feasible=0`); it is available as `--scenario negative`.

## Recorded result

The hardware, command configurations, compiler counts, per-run measurements, traffic and memory readings are in [`RESULTS-2026-12-20.json`](RESULTS-2026-12-20.json). Three local processes communicated over localhost on Debian 13.7, x86_64, AMD EPYC 9V74, 5 visible CPUs / 4-CPU quota, 16 GiB cgroup memory. Rep3 used a 64-bit ring with malicious security and honest-majority assumptions; MASCOT used a 128-bit prime field, 192-bit representation, statistical security parameter 40, and malicious dishonest-majority security. Both use three parties. These are different protocol/domain configurations, so their numbers are not a security-normalized head-to-head result.

The feasibility predicate ran under both protocols. Rep3 valid protocol times across five runs were 20.4–28.5 ms, median 27.3 ms; all five returned 1. Three invalid-cap runs returned 0 in 18.8–23.8 ms. Runtime reported 0.566 MB global traffic and about 54 rounds. MASCOT returned 1 for the valid fixture and 0 for a bad cap; those single runs reported 6.08 s and 5.63 s protocol time, about 1,975 MB global traffic and about 539 rounds. These MASCOT costs are dominated by the measured offline/preprocessing-inclusive execution for this tiny circuit.

The weighted optimizer experiment used the same fixture as the canonical math divergence test: one party owes amounts 1 (weight 2) and 100 (weight 1), with a 100 spend cap. The joint subset violates the cap. The inherited exact optimizer selects only the 100-unit lower-weight obligation, and the MPC program selected bits `[0,1]` in all five valid runs. With a private 101 receipt floor imposed on the creditor, no subset is feasible; the MPC program returned no selected obligations in all three runs. Rep3 protocol times were 88.679–158.321 ms (median 95.424 ms) for the valid optimization and 66.924–85.388 ms for the infeasible-floor case. The valid Rep3 run reported 4.22349 MB global traffic, about 147 rounds, and sampled process-group RSS 71–82 MB. MASCOT ran the same optimizer statement once per case: valid 32.6951 s and infeasible-floor 31.8785 s, each with 15,200 MB global traffic, approximately 2,921/2,933 rounds and 1.36 GB sampled process-group RSS. MASCOT returned the same `[0,1]` and `[0,0]` outputs. These are one-run observations, not stable latency estimates. The exact money outputs were not opened; feasibility and selection bits were opened. The selected-edge bits still leak which fixed obligations were discharged.

The `partial-star` candidate in `cc_partial_star.mpc` evaluates the exact same narrow 2:1 partial-discharge rule as the UltraHonk `partial-star-v1` relation. Debtor and creditor independently enter each invoice amount and MPC checks equality; each participant supplies a bounded local policy and both creditors supply acceptance bits. The program opens feasibility, both per-obligation discharge values, objective totals and net positions. For the valid synthetic fixture it returns high/low discharges `170/29`, weighted objective `369`, total/cash `199`, and net positions `[199,-170,-29]`. The mismatched-opening and unaccepted-obligation fixtures both return infeasible and zero outputs. The fixture oracle in the harness is also covered by `test_partial_star.py` and hosted CI.

The newer `cc_bounded_cycle.mpc` is a separate, broader laboratory relation for three parties and three directed, partial obligations in a cycle. Each debtor and creditor enters the same edge amount independently, each endpoint supplies an acceptance bit, and each party supplies its own balance, reserve, spend cap and net receipt floor. It exhaustively evaluates all `0..amount` discharge triples for amounts in `[1,4]`, then applies the canonical `(maximize W, maximize D, minimize cash)` ordering using fixed weights `[2,1,3]`. Both endpoints must agree on each edge's acceptance state; rejected edges stay in the declared fixture but are constrained to zero discharge. The local Rep3 harness checked the all-accepted baseline and rejected mismatched openings, inconsistent acceptance, infeasible receipt floors and an out-of-range amount. It also ran three accepted-subset cases against an independent Python enumeration oracle. MP-SPDZ owner-scoped outputs matched nets `[-2,0,2]`, `[2,-4,2]` and `[0,0,0]` for the one-edge, two-edge and empty sets. The oracle independently reports objective tuples `(W,D,cash)=(6,2,2)`, `(14,6,4)` and `(0,0,0)` respectively; objective aggregates are not opened by the MPC run. Runs were repeated three, three and two times respectively. Each party receives only its own feasibility bit and net position through MP-SPDZ's `reveal_to(owner)`; the harness reads all party logs on one host to compare them, so the operator can still inspect every output. Per-edge discharges and objective aggregates are not opened. All subset runs communicated 91.5191 MB and used about 2,901 rounds; single-process-group RSS was 162.74–162.91 MB. Exact runs, provenance and limitations are in [`RESULTS-2026-12-21-bounded-cycle.json`](RESULTS-2026-12-21-bounded-cycle.json).

This candidate still has same-host parties under one administrator, a fixed three-edge cycle, tiny amount range and fixed weights. It checks endpoint amount and acceptance agreement but has no participant signatures, authenticated inventory roots, ciphertext equality, broader network topology, indivisible branches, deadline-derived weights, cumulative budgets, public zero-knowledge proof, on-chain verification or settlement. Rejected-edge handling is a locally measured bounded experiment; it is not yet bound to the Soroban accepted inventory. Each participant learns its net position and feasibility; combined outputs may enable inference, and the local harness/operator can read every per-party log. It is a measured private-computation experiment, not operator-private clearing or the selected architecture.

## Four-record cycle and parallel-obligation tie experiment

`cc_four_record_cycle.mpc` extends the same lab execution to four directed records over three participants: `0→1`, `1→2`, `2→0`, and a second `0→1` obligation. Each endpoint inputs its own amount and acceptance bit, and each participant inputs its own balance, reserve, spend cap and receipt floor. The program compares all 625 four-record discharge vectors in the bounded `[0,4]` domain using weights `[2,1,3,2]`, then routes only feasibility and each participant's net position to that owner. The checked scenarios include the full inventory, an equal-objective parallel-edge tie, a declared but fully rejected inventory, mismatched endpoint openings, inconsistent endpoint acceptance, infeasible receipt floors and an out-of-range amount.

The local Rep3 runs matched the independent exact Python oracle for all seven fixtures. The full-inventory case produced `(W,D,cash)=(19,10,3)` and owner net positions `[3,-2,-1]`; the parallel tie produced `(2,1,1)` and `[1,-1,0]`. The malformed/infeasible cases fail closed with zero outputs. The canonical TypeScript test separately verifies the full-inventory result with Clearing's inherited optimizer and certificate verifier. Single-run protocol times were 7.113–8.486 s, per-run global traffic was 469.13 MB, and sampled process-group RSS was 563.44–563.62 MB. Exact per-scenario measurements and source/harness hashes are in [`RESULTS-2026-12-21-four-record-cycle.json`](RESULTS-2026-12-21-four-record-cycle.json).

This provides a larger reproducible private-computation experiment, not operator-private infrastructure. All three processes and input files remain under one administrator, and the harness reads each participant log. No independent accepted-inventory root, authenticated participant signature, ciphertext/opening consistency, ZK proof, on-chain verifier, settlement, financial receipt or recovery protocol is present. The tie case yields the same participant net positions whichever of the parallel records is selected, so this MPC output cannot identify which tied invoice the canonical optimizer selects.

Controlled invalid Rep3 cases used 91 approximate rounds and 0.828 MB total party traffic. Mismatched bilateral amounts, a missing/non-Boolean acceptance bit, out-of-range invoice/policy data, and nonzero reserves or receipt floors all returned infeasible and zero outputs. Additional valid Rep3 probes confirmed a 150-unit spend cap (`150/0` discharge) and the lower/upper amount boundaries (`100/0`, `199/0`). The exact valid and cap-limited fixtures were also checked independently against Clearing's inherited optimizer and certificate verifier. Five repeated valid Rep3 runs and single-run adversarial/cap/boundary probes are in `RESULTS-2026-12-21-partial-star.json`. One valid MASCOT run returned the same outputs in 12.249 s and about 2,923 MB global communication with 1.49 GiB sampled process-group RSS. These timings include the MP-SPDZ protocol's offline/preprocessing and online phases. They are observations of this one fixed circuit and machine, not a general scaling result or security-normalized comparison.

Compiler/runtime details, exact values and source/harness hashes are in [`RESULTS-2026-12-20.json`](RESULTS-2026-12-20.json). MP-SPDZ reported protocol time includes preprocessing/offline and online phases. The compiler estimates offline/online communication but the experiment did not separate their timings. Building `mascot-offline.x` was blocked by missing `clang++` and libsodium development headers; the insecure `Fake-Offline` path was deliberately not used. Sampled RSS is read every 50 ms and can miss spikes or double-count shared pages. Wall time includes compilation and startup.

## Collaborative primal/dual certificate check

`cc_four_record_dual_certificate.mpc` verifies a supplied secret-shared primal flow and normalized node-potential vector for the same fixed three-party/four-record network as the Groth16 proof candidate. Each debtor/creditor enters its own amount, acceptance bit and proposed discharge; each participant enters its policy and potential; party 0 enters the circulation-root potential. The program checks endpoint agreement, amount/acceptance bounds, conservation through net-derived debit/credit flows, policy floors/caps/reserves, and both forward and reverse reduced costs for the residual arcs. It opens only one certificate-valid bit and each participant's own net position.

Reproduce against an MP-SPDZ v0.4.4 installation with:

```sh
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario valid --runs 5
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario canonical-record-id-tie --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario invalid-canonical-record-id-tie --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario invalid-dual --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario invalid-primal --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario invalid-net-floor --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-certificate --scenario invalid-opening --runs 1
python3 experiments/mp-spdz/test_dual_certificate.py
```

V2 encodes the bounded objective tuple (weighted discharge, total discharge, negative cash movement, descending record-ID discharge) with scales 648,125 / 38,125 / 625 and a base-5 tie score bounded by 624. Five valid protocol samples used 79.895–115.409 ms (median 101.431 ms), 4.05823 MB global traffic, about 158 rounds, and 62.65–74.52 MB sampled process-group RSS. Positive net-receipt floors and the canonical greater-ID parallel-edge tie passed. The equal-objective lower-ID alternative, malformed openings, wrong primal flow, wrong potentials, and net-payer receipt-floor violation all returned infeasible with owner nets zeroed. The bounded relation has ten arcs (four obligation, three debit, three receipt) and checks a linear number of residual inequalities. This is a certificate verifier, not a private optimizer or a public ZK proof: obtaining and secret-sharing a correct primal/dual witness is not solved by this program.

On the same MP-SPDZ Rep3 setup, the existing exhaustive four-record solver searched 625 candidates and one all-accepted sample took 7.399 s, 469.13 MB and about 14,263 rounds. Those values are not a direct performance comparison: the new program checks a supplied candidate/certificate while the old program computes an optimum. The cost gap motivates testing a distributed optimizer that outputs secret-shared primal/dual witnesses, but does not show end-to-end speedup. The tie encoding uses fixture edge positions as descending record-ID ranks; arbitrary IDs, dynamic inventories and global tie semantics still need an authenticated proof relation.

All processes ran on one host and under one administrator. This is not independent administration or operator privacy. The program is experimental and the exact source/harness hashes and runs are in [`RESULTS-2026-12-22-dual-certificate.json`](RESULTS-2026-12-22-dual-certificate.json).

## Secret-shared optimizer plus dual-certificate construction

`cc_four_record_dual_optimizer.mpc` closes one gap in the preceding experiment: the earlier certificate checker expected a candidate primal flow and potentials as participant inputs. This version performs the bounded 625-candidate canonical search inside Rep3, derives normalized residual potentials in MPC using three Bellman-Ford passes, then checks all ten forward/reverse residual inequalities before revealing only each participant's own net position and one feasibility bit. A party does not receive the complete opening, policy, primal or dual witness as an intermediate result.

Reproduce its three repeated all-accepted samples, parallel-edge canonical tie, and infeasible-floor case with:

```sh
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-optimizer --scenario all-accepted --runs 3
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-optimizer --scenario parallel-tie --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-optimizer --scenario infeasible-floors --runs 1
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-dual-optimizer --scenario mismatched-opening --runs 1
python3 experiments/mp-spdz/test_dual_optimizer.py
```

For a same-host, same-fixture reference, run the existing exhaustive optimizer three times:

```sh
python3 experiments/mp-spdz/benchmark.py --mp-spdz /path/to/mp-spdz-0.4.4 --protocol rep3 --program four-record-cycle --scenario all-accepted --runs 3
```

The integrated candidate median was 7.597 s vs 7.888 s for the baseline; observed aggregate traffic was 400.321 vs 469.13 MB and approximate rounds were 8,867 vs 14,263. The candidate also changed the objective comparison to an exact bounded scalar that includes its fixed-position tie rank, so this is not an isolated measurement of certificate overhead. It shows that jointly constructing/checking the witness can be integrated without reconstructing it between an optimizer and a verifier, but does not establish a general speedup. Exact observations and code hashes are in [`RESULTS-2026-12-22-dual-optimizer.json`](RESULTS-2026-12-22-dual-optimizer.json).

The fixed three-party/four-record shape and all MP-SPDZ processes, inputs and logs remain under one administrator. Rep3 here has an honest-majority protocol assumption, but same-host process separation is not independent administrative trust. There is still no participant-origin accepted-inventory root, ciphertext/opening proof, public ZK proof, independent node deployment, Soroban verification, wallet authorization, settlement or receipt. The certificate result therefore advances confidential computation research, not the complete confidential clearing protocol or architecture selection.

## Security and architecture limits

Each process reads its party's input file, but the files, MPC processes, and operator are all on one host in these experiments. Consequently, the benchmark does not establish the intended threat model in which organizations control separate endpoints and a central operator cannot inspect every witness. No key custody, participant identity, authenticated obligation inventory, commitment binding, dropout recovery, auditor disclosure or distributed proof generation is implemented. The feasibility program opens one bit; the weighted optimizer opens feasibility and selected-edge bits, which themselves are information.

The weighted program is limited to two fixed all-or-nothing obligations, three parties, private balances/reserves/caps/floors in the fixture domain and public weights 2 and 1. Inputs are bounded at 200 in the program. The selected case matches the canonical optimizer, but this is not broad parity. The partial-star relation is limited to two fixed divisible obligations and the 100..199 domain with zero reserves/floors; its exact optimum depends on one payer/two recipients and 2:1 weights. The three-record cycle handles weights 2/1/3; the four-record cycle adds one parallel edge at fixed weights 2/1/3/2. Both use tiny amount/policy domains and exhaustive searches. All these candidates lack signatures, authenticated commitments, complete inventory roots, ciphertext equality, deadline weights, cumulative budgets, general network topology, public zero-knowledge proofs, on-chain verification and settlement. None has participant-dropout recovery.

MP-SPDZ supplies MPC protocol implementations; it does not supply Clearing's general optimizer, canonical certificate verifier, authenticated accepted-set protocol, ZK proof of clearing, or Soroban settlement. The experiments show that one bounded feasibility predicate and one two-obligation subset search can execute in this framework. They do not demonstrate an independent participant/operator trust boundary, and they are not sufficient to select MPC or a hybrid as the product architecture. The input bounds keep the recorded fixture's ring intermediates well below 2^63; product arithmetic needs proved bounds across the entire objective, certificate and state transition.
