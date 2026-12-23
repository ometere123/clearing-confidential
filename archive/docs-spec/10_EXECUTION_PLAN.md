# Implementation ownership and acceptance gates

Work in dependency order, parallelize independent tasks safely, no artificial time-box or reduced scope due to time. Competition dates remain real constraints. Stop only genuine external blocker for that gate, continue other work. Keep a machine-readable `STATUS.md`/JSON matrix with implemented, tested, deployed, verified, blocked, not started. A planned feature is not implemented; simulated is not confirmed.

| Gate | Deliverable | Exit evidence |
|---|---|---|
| G0 | Official rules/eligibility, fresh repo, original plan, version pins, permissions | documented start and tool checks, no previous code imported |
| G1 | schema/canonical encoding and golden arithmetic | cross-language fixture parity, exact units, invariants |
| G2 | deterministic optimizer and independent verifier | exact reference comparison, residual potentials, infeasibility cuts, branch proof, frontier |
| G3 | Soroban registry/policies/settle | WASM build, all state/auth/atomic tests, TTL plan |
| G4 | real local network integration | actual multi-party auth, SAC transfers, negative cases, generated bindings |
| G5 | app/Worker API/D1/SDK/CLI | full connected lifecycle via wrangler locally, real XDR review, D1 durable coordination, chain-authority invariant enforced, no secrets |
| G6 | UI design audit and responsive implementation | visual QA, Playwright, all routes meaningful, wallet-free lab |
| G7 | Testnet deploy and live flows | confirmed tx hashes, actual balance and residual deltas, resource limits, manifest |
| G8 | security hardening | all matrix tests, property/differential, secret scan, no false claims, threat model |
| G9 | public hosting (Vercel + Cloudflare Worker/D1) and production-like testnet checks | public app and Worker reachable, health, cron indexer running, actual wallet/sandbox proof, failures handled |
| G10 | benchmark and market validation | raw results, fair baselines |
| G11 | release and submission pack | clean main CI, README, source/pitch/video, final SHA, eligibility/authorization |

Complete integration and repeat full clean-clone reproduction after changes. Freeze submitted SHA only when final checks pass; if a bug is found fix and rerun. No fake placeholders, no untested code passed as functional, no feature bloat. Use actual network and tool versions, not assumptions. If optional smart account or sponsor path cannot be completed, label explicitly and keep working G-account flow; record unmet target, don't silently declare perfect. If no confirmed Circle USDC, disclose alternative test asset with issuer. If Cloudflare hosting/D1 is blocked, local wrangler reproducibility is partial completion, not full gate. No mainnet or paid external action without explicit authorization.
