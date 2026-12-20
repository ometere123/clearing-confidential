# Tiny circulation and dual certificate check

This is a bounded research experiment for the restricted continuous partial-discharge model in [`MATHEMATICAL_SPECIFICATION.md`](../../MATHEMATICAL_SPECIFICATION.md). It is not the production optimizer, a proof circuit, or a confidential clearing implementation.

Run it with:

```sh
node experiments/flow-dual/self-check.mjs
```

The script uses three synthetic participants, three obligation arcs, integer capacities, and one root node. It enumerates all 18 direct obligation assignments under participant net-debit caps and all 864 assignments over the obligation and root arcs. Both formulations reach weighted discharge 7 with obligation discharges `[1, 2, 0]`. It constructs shortest-path potentials on the optimal residual graph and checks nonnegative reduced cost on every residual arc. Zero flow is rejected because a negative-cost residual cycle remains.

The script writes the deterministic machine-readable result to [`result.json`](result.json). The check is limited to one tiny case with partial obligations and per-participant net-debit caps. It does not exercise receipt floors, aggregate round budgets, indivisible obligations, accepted-set completeness, identity, policy authorization, private computation, no-wrap circuit bounds, the inherited optimizer, Stellar, or settlement. Exhaustive enumeration of this example does not establish a general optimizer or a ZK optimality proof.
