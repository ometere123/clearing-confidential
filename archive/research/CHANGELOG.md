# Changelog

## Unreleased
- Never execute `FEASIBLE_ONLY` results; a zero-discharge optimum builds no settlement batch (API reports `zero_discharge`).
- Frontend joins solver results by obligation id / participant address (the solver returns canonical order); results are bound to the snapshot they were computed for and cleared on any input change; UNKNOWN / FEASIBLE_ONLY / zero-discharge are labelled distinctly.
- Bootstrap idempotency keys are scoped to the authenticated actor; last-owner demotion/removal is refused; `DELETE /v1/orgs/:org/members/:address`.
- Baselines rewritten around actual payment sequences (gross prefund, sequential with several orders, complete bilateral, multilateral net, zero-cash cycles) with cash, payment count and starting-cash metrics; benchmarks regenerated; equal-outcome cash comparison added.
- Browser QA gate exits non-zero on any problem.
- Docs: secondary objective is total amount discharged (not invoice count).

## 0.1.0 research foundation
- Inherited the Clearing application and shared packages as a source foundation. This entry does not claim a Clearing Confidential Testnet settlement or deployment.
