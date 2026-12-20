# Roadmap and gates

Statuses and evidence are tracked in [`ACCEPTANCE_MATRIX.md`](ACCEPTANCE_MATRIX.md). The Testnet experiment is a research milestone, not the production architecture selection.

1. **Independent baseline — partial.** PRD traceability, pinned read-only Clearing reference, provenance and Testnet identity are recorded. Finish systematic research and complete GitHub CI/push verification.
2. **Research selection — open.** A Groth16/Soroban spike now verifies a narrow synthetic amount statement. Compare equivalent candidates, independently review setup and actual verifier budgets, and evaluate MPC for raw-input confidentiality before selecting a clearing architecture.
3. **Formal core — partial.** A documented small-discrete model, bounded exhaustive solver, separate exhaustive checker and synthetic fixtures exist. Still fix authenticated accepted-obligation semantics, full priority/receipt policy, fees, stale state, cancellation/dispute, parity with the reference optimizer and a verifier suitable for larger problems.
4. **Testnet proof verifier — partial.** Positive proof succeeds and a changed public cap fails on ledger. Next bind a versioned scope, exact policy and settlement statement; add accepted-set/authentication checks, fixed trusted key provenance and full negative vector suite.
5. **Settlement lifecycle — open.** Implement independent authorization, replay-safe nullifiers, policy/state freshness, atomic asset execution or documented recovery, and independently verifiable receipts. Testnet only.
6. **Product and developer experience — partial.** Static standalone site and local commitment demo exist. Add a real proof-generation workflow, backend boundary, SDK/CLI, operator runbooks and comprehensible privacy tiers.
7. **Scale and adversarial acceptance — open.** Reproducibly benchmark networks and proof statements across sizes and policy mixes. Test malformed encodings, arithmetic, replay, stale state, interruption and unchanged financial state.
8. **Independent review and future integration — open.** External security/cryptographic audit, legal assessment, customer discovery and approved pilots remain external gates. Keep a versioned adapter in this repository; do not merge into standard Clearing during this phase.
