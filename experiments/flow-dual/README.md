# Tiny circulation and dual certificate check

This is a bounded research experiment for the restricted continuous partial-discharge model in [`MATHEMATICAL_SPECIFICATION.md`](../../MATHEMATICAL_SPECIFICATION.md). It is not the production optimizer, a proof circuit, or a confidential clearing implementation.

Run it with:

```sh
node experiments/flow-dual/self-check.mjs
```

The script uses three synthetic participants, three obligation arcs, integer capacities, and one root node. It enumerates all 18 direct obligation assignments under participant net-debit caps and all 864 assignments over the obligation and root arcs. Both formulations reach weighted discharge 7 with obligation discharges `[1, 2, 0]`. It constructs shortest-path potentials on the optimal residual graph and checks nonnegative reduced cost on every residual arc. Zero flow is rejected because a negative-cost residual cycle remains.

The script writes the deterministic machine-readable result to [`result.json`](result.json). The check is limited to one tiny case and does not establish a general optimizer or a ZK optimality proof.

## Exact min-cost primal/dual certificate experiment

`netting-certificate.mjs` models a restricted divisible-obligation flow problem as a min-cost circulation. It encodes the lexicographic objective using exact integer cost bounds: maximize weighted discharge, then total discharge, then minimize participant net-debit cash. Participant spend caps and protected reserves bound debit arcs; receipt floors are lower bounds on credit arcs; an optional round budget is a shared capacity arc. If a participant has a positive receipt floor, its debit capacity is zero, because the canonical predicate requires that participant's net position to be a receiver. This prevents the same participant from using a root-to-participant debit and participant-to-root receipt to manufacture an artificial net receipt. With zero receipt floor, the positive debit cost and residual optimality check exclude simultaneous debit and receipt at an optimum. Cycle cancellation returns a feasible integer primal flow, while Bellman-Ford potentials certify that every residual arc has nonnegative reduced cost. The verifier checks capacities, conservation and every residual reduced cost using `BigInt` arithmetic.

Run `node experiments/flow-dual/test-netting-certificate.mjs`. With seed `0x5c1ea2`, the script compares three fixed cases and 80 generated cases against direct exhaustive search. The recorded run had 65 feasible and 18 infeasible cases; one fixed regression specifically rejects a receipt floor that was previously met by artificial paired cash arcs. The largest small oracle space had 216 candidates and its largest certificate had 21 flow-plus-potential entries. It also runs three timing samples on fixed sparse topologies from 3 through 100 participants. The inherited Clearing optimizer and certificate verifier are exercised on a divisible three-party cycle and 48 deterministic generated divisible networks in `packages/clearing-math/test/canonical.test.ts`; the latter compare feasibility and all three objective values. The deterministic summary includes source hash and host details in [`results-certificate.json`](results-certificate.json).

For the latest recorded host run (Node v24.22.3, AMD EPYC 9V74, five visible logical CPUs), the 100-participant/200-obligation case had 501 flow-plus-potential entries and a 146.280 ms median over three runs (127.645–148.629 ms). An earlier committed run measured 44.377 ms median on the same reported host profile. That spread is material; the latest timings do not support a stable throughput claim. This measures only this host-side optimizer plus verifier; it excludes proof generation, cryptographic hashing, network or chain costs. Three samples are too few for a stable latency distribution, and this synthetic sparse topology is not an institutional workload benchmark.

This is a mathematical representation experiment, not a product proof relation. It omits indivisible obligations, deadline-derived weights, the inherited optimizer's global tie behavior, accepted-set/authentication rules, and other canonical state. The certificate is currently host-side only: no MPC composition, ZK circuit, Soroban verification, authenticated inventory, operator privacy or settlement has been established. Potential-vector and flow constraints are linear in graph size, but the specific negative-cycle-canceling prover is not a claimed scalable production algorithm. Direct enumeration is used only as the small-instance oracle.
