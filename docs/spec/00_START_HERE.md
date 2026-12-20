# Historical handoff — Stellar Full Orbit (superseded)
Version 1.0 | Planning baseline: 13 December 2026 | Target: Stellar Testnet only

> **Historical snapshot, not the active product roadmap.** This `docs/spec/` package preserves planning and research prepared for a prior Stellar Full Orbit effort. Its separate-identity/standalone assumptions, event dates, submission checklist, infrastructure plan, and completion marks are not current product evidence. The attached PRD transcript remains [`docs/source/Clearing_Confidential_PRD.txt`](../source/Clearing_Confidential_PRD.txt); the latest alignment instruction makes the inherited Clearing application the foundation. Current execution state is in [`ROADMAP.md`](../../ROADMAP.md), [`STATUS.md`](../../STATUS.md), and [`ACCEPTANCE_MATRIX.md`](../../ACCEPTANCE_MATRIX.md). No hackathon or funding submission is authorized by this historical material.

**Settle more. Keep your business running.**

This is a new Stellar-native specification, not a port of the Cardano implementation. It supersedes all earlier Aiken/eUTxO requirements. The documents are planning artifacts, not implemented code, proof of eligibility, or evidence of a deployed protocol. Keep required originality and timeline disclosures; check the official rules before starting scored implementation. The official rules list the opening date as December 14 and closing date as December 29, 2026; the live DoraHacks countdown sets the exact closing time. The accessible rules/details text does not expose a reliable exact time. Recheck the countdown in the submission session and do not rely on the earlier repository's 20:00 UTC estimate. Do not start scored implementation early or backdate anything. If the organizers clarify otherwise, follow their written guidance.

## Read order
- 01_PRODUCT_AND_COMPETITORS.md — commercial wedge and six head-to-head comparisons.
- 02_OPTIMIZER_AND_CERTIFICATES.md — precise mathematical mechanism and examples.
- 03_SOROBAN_PROTOCOL.md — authoritative state transitions, authorization and invariants.
- 04_ARCHITECTURE_API_SDK.md — web-first system and interfaces.
- 05_UI_DESIGN.md — design system and full routes.
- 06_SECURITY_TEST_MATRIX.md — testable attack cases and acceptance gates.
- 07_DEPLOYMENT_AND_ENV.md — tooling, wallets, infrastructure and secret handling.
- 08_BENCHMARKS_AND_EVIDENCE.md — baselines, datasets, proof receipts and demo.
- 09_MARKET_AND_SUBMISSION.md — customer evidence, pitch and rules.
- 10_EXECUTION_PLAN.md — dependency ordered implementation and completion gates.
- 12_SOURCES_AND_ADRS.md — public sources, tradeoffs and unresolved issues.
- 13_CLOUDFLARE_D1_AMENDMENT.md — AUTHORITATIVE backend/database amendment (Cloudflare Workers + Hono + D1 replaces Supabase/PostgreSQL). Wins over any conflicting statement elsewhere.
- fixtures/reference_cases.json — exact arithmetic reference vectors, not live results.
- env.example — proposed configuration contract, no secrets.

## Non-negotiable definition of done
A fresh original public repository; one integrated web-first product; actual Soroban Rust WASM deployed to Testnet; a real multi-party approval and settlement flow using a verified test asset; a deterministic exact constrained optimizer with a separately implemented certificate checker; negative and differential tests; network measurements; independently checkable receipts; accessible judge lab; working SDK/API/CLI on Cloudflare Workers + D1 (Soroban remains the sole financial authority); clean CI; original UI implementation; documented trust boundaries and legal limits. No fabricated transaction, metric, user, audit, award, implementation, or submission.

Comparisons are made only against fair, reproducible baselines (gross prefunding, bilateral netting, plain multilateral netting and the other strategies in the benchmark), held to the same limits. The underlying mathematics (multilateral set-off, min-cost circulation) is established; never claim it was invented here. We aim for first place and at least top ten, never claim that any rank is guaranteed. A polished narrow feature with verifiable evidence is worth more than disconnected breadth; implement the specified full scope coherently and make every optional claim conditional on actual evidence. Do not use time as a rationale for dropping acceptance gates. Work quickly, parallelize independent work safely, and continue to the next feasible gate when blocked by an external dependency. Respect the actual competition rules and deadline.

The user wants everything on main, author PAPITO where the existing authenticated Git identity allows it, no invented co-authors, no force pushes, no history rewriting. Never overwrite unrelated changes. Obtain explicit authorization for publishing/submitting or any real-cost operation not already authorized. Testnet only; never request a personal or mainnet key. Use original code and attribution.
