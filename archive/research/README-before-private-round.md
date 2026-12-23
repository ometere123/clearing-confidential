# Clearing Confidential

Clearing Confidential develops optional confidential clearing capabilities on the Clearing application foundation. This repository has its own history, package namespace, Testnet identities, contracts, deployment configuration, and evidence. It inherits Clearing's public source code, but does not use its deployment wallets, contracts, databases, relayers, credentials, or hosting resources. The original Clearing repository and its infrastructure are not modified.

The application uses Clearing's actual Next.js frontend, design system, API, optimizer, certificate verifier, SDK, CLI, and documentation structure. Confidential capabilities remain experimental and are surfaced with their current limits.

**Stellar Testnet only · no real funds · no independent security audit.**

## Current state

- The inherited application and its offline mathematical demonstrations are present in this repository.
- The confidential research prototype contains salted obligation commitments, recipient encryption experiments, a bounded exact reference solver, and an on-chain Groth16 verifier experiment.
- The Groth16 experiment proves a bounded amount statement. It does not prove a complete confidential clearing round, hide the prover's witness from the prover, or settle assets.
- No confidential multilateral settlement contract or independent hosted API has been deployed. Production API routes are disabled unless an explicitly configured independent Worker is supplied. Local development uses a local Worker and D1.
- The app's primary layout and visual system come from Clearing. The confidential lab retains the earlier commitment demonstration under the Lab route.

See [the acceptance matrix](ACCEPTANCE_MATRIX.md), [privacy model](PRIVACY_MODEL.md), [mathematical specification](MATHEMATICAL_SPECIFICATION.md), [cryptographic architecture](CRYPTOGRAPHIC_ARCHITECTURE.md), [security readiness](SECURITY_READINESS.md), and [known limitations](KNOWN_LIMITATIONS.md) for evidence and open requirements.

## Upstream baseline

The application foundation was imported from the consolidated `main` branch of [ometere123/clearing](https://github.com/ometere123/clearing) at commit `a32bd52984b5949a0da6693bab698ec1acde8084`. Both repository histories are retained in this repository. The original repository remains read-only for this effort.

The repeatable fetch, merge, configuration isolation, and change inventory are documented in [UPSTREAM_ALIGNMENT.md](UPSTREAM_ALIGNMENT.md).

## Run locally

Requirements: Node 22 or newer, pnpm 10, and Rust 1.100.1 for native and contract builds.

```bash
pnpm install
pnpm --filter @clearing-confidential/web dev
```

The frontend is available at `http://localhost:3000`. For the API, in another terminal:

```bash
pnpm --filter @clearing-confidential/api db:migrate:local
pnpm --filter @clearing-confidential/api dev
```

Wrangler uses local D1 and Durable Objects. Its committed database identifiers are local placeholders; the deployment command is disabled until independent infrastructure and free-tier eligibility are confirmed. The app never falls back to the original Clearing API.

Useful checks:

```bash
pnpm test:privacy-core
pnpm test:clearing-math
pnpm -r --if-present typecheck
pnpm -r --if-present test
pnpm --filter @clearing-confidential/web build
```

## Research and evidence

- [Research register](RESEARCH_REGISTER.md) and [competitive analysis](COMPETITIVE_ANALYSIS.md)
- [Threat model](THREAT_MODEL.md) and [privacy model](PRIVACY_MODEL.md)
- [Benchmarks](BENCHMARKS.md) and [evidence index](EVIDENCE_INDEX.md)
- [Deployment manifest](DEPLOYMENT_MANIFEST.md) and [integration readiness](INTEGRATION_READINESS.md)
- [Execution log](EXECUTION_LOG.md) and [handover](HANDOVER.md)

Existing video recordings and their sanitized versions are indexed under [`evidence/video/`](evidence/video/). They show the earlier verifier experiment only, not a completed confidential clearing or settlement workflow.
