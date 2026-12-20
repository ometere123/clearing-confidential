# Clearing math reference

This package contains an exact bounded enumerator for small, single-asset synthetic rounds and a separate exhaustive checker. It is intended for mathematical experiments and fixture generation.

```sh
npm test
npm run clear:reference
node scripts/clear-round.mjs path/to/round.json
```

Amounts, priorities, and policy limits must be canonical decimal strings. Each obligation's `step` defines its discrete discharge choices; set it equal to `remaining` for all-or-nothing discharge. The default exhaustive limit is 1,000,000 candidate vectors. Exceeding it throws instead of returning a feasibility or optimality status.

The output digest binds the normalized input. The checker re-enumerates the full vector space with separate feasibility and objective logic. It shares schema normalization with the solver and is in the same unaudited codebase. It is not a succinct proof and does not authenticate the supplied acceptance, authorization, liveness, balance, or period-budget fields. No output is suitable for real obligations or asset settlement.

The `./confidential` export adds a trusted-opening bridge. It checks the sealed participant policy root and inventory roots, verifies each supplied policy and accepted-obligation commitment opening, requires exact coverage of accepted records, constructs the inherited Clearing `Snapshot`, then calls the canonical optimizer and independent certificate verifier. Its result is tagged `privacy_mode: "trusted-openings"`: the caller supplies and sees every plaintext opening. It is not MPC, operator-private computation, a zero-knowledge proof, or a settlement authorization.

`buildCanonicalClearingStatement` then creates a deterministic, versioned statement from that independently verified result. It includes the exact round context, sealed roots and counts, discharge/residual vectors, net positions, transfer plan and result hashes. `verifyCanonicalClearingStatement` checks the hash and recomputes the statement from the trusted openings. The statement deliberately says `NOT_PROVEN` and `NOT_SUBMITTED`; it publishes outputs and cannot substitute for public proof verification or atomic settlement.
