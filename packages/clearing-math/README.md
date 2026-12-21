# Clearing math reference

This package contains an exact bounded enumerator for small, single-asset synthetic rounds and a separate exhaustive checker. It is intended for mathematical experiments and fixture generation.

```sh
npm test
npm run clear:reference
node scripts/clear-round.mjs path/to/round.json
```

Amounts, priorities, and policy limits must be canonical decimal strings. Each obligation's `step` defines its discrete discharge choices; set it equal to `remaining` for all-or-nothing discharge. The default exhaustive limit is 1,000,000 candidate vectors. Exceeding it throws instead of returning a feasibility or optimality status.

The output digest binds the normalized input. The checker re-enumerates the full vector space with separate feasibility and objective logic. It shares schema normalization with the solver and is in the same unaudited codebase. It is not a succinct proof and does not authenticate the supplied acceptance, authorization, liveness, balance, or period-budget fields. No output is suitable for real obligations or asset settlement.

The canonical adapter has a deterministic 64-case generated differential test against this bounded reference for one-edge workloads where the objective and policy semantics coincide. That covers a narrow arithmetic/policy slice; it is not multi-edge optimizer parity or independent cryptographic verification.

The `./confidential` export adds a trusted-opening bridge. It checks the sealed participant policy root and inventory roots, verifies each supplied policy and accepted-obligation commitment opening, requires exact coverage of accepted records, verifies that each accepted record's supplied authenticated envelope has a valid debtor signature for the round context and hashes to the sealed ciphertext digest, constructs the inherited Clearing `Snapshot`, then calls the canonical optimizer and independent certificate verifier. `verifySignedAcceptedInventoryAgainstSealedRound` separately recomputes a supplied round's roots, derives the signed participant roster from Stellar addresses, binds the debtor and creditor acceptance signatures to the corresponding record endpoints, and checks that bilateral acceptances match exactly the accepted record commitment digests while rejected records remain in the declared inventory root. It currently supports one obligation version and one policy version per round. Its result depends on an authenticated caller-supplied ledger snapshot and key-to-institution mapping. The canonical result remains tagged `privacy_mode: "trusted-openings"`: the caller supplies and sees every plaintext opening. The ciphertext check does not prove that the separately supplied plaintext opening is the content encrypted in that envelope; the commitment and envelope are not yet jointly linked by a proof or participant signature. It is not MPC, operator-private computation, a zero-knowledge proof, or a settlement authorization.

`buildCanonicalClearingStatement` creates a deterministic V2 statement from that locally verified result. It includes round context, sealed roots/counts, the local verification status, and only the deterministic transfer plan needed for ordinary public Stellar settlement. It omits per-obligation identifiers, discharge amounts, residual liabilities, policy values, the private snapshot hash, and certificate hash. Transfer addresses and amounts remain public and can support inference; this is not confidential payment settlement. `verifyCanonicalClearingStatement` recomputes the public statement from trusted openings. It deliberately says `NOT_PROVEN` and `NOT_SUBMITTED`; it cannot substitute for public proof verification or atomic settlement.
