# Clearing math reference

This package contains an exact bounded enumerator for small, single-asset synthetic rounds and a separate exhaustive checker. It is intended for mathematical experiments and fixture generation.

```sh
npm test
npm run clear:reference
node scripts/clear-round.mjs path/to/round.json
```

Amounts, priorities, and policy limits must be canonical decimal strings. Each obligation's `step` defines its discrete discharge choices; set it equal to `remaining` for all-or-nothing discharge. The default exhaustive limit is 1,000,000 candidate vectors. Exceeding it throws instead of returning a feasibility or optimality status.

The output digest binds the normalized input. The checker re-enumerates the full vector space with separate feasibility and objective logic. It shares schema normalization with the solver and is in the same unaudited codebase. It is not a succinct proof and does not authenticate the supplied acceptance, authorization, liveness, balance, or period-budget fields. No output is suitable for real obligations or asset settlement.
