# Clearing Confidential

Independent research and engineering for privacy-preserving, policy-constrained financial clearing on Stellar. A narrow synthetic Groth16 amount-bound proof now verifies on Stellar Testnet, but the repository is not yet a clearing product: it has no private computation, obligation protocol, settlement, audit, customer validation or production readiness.

The current proof artifact is deliberately narrow: a Groth16 statement that a hidden synthetic 64-bit amount opens a public Poseidon commitment and is below a public cap. It was verified by a separately deployed Testnet Soroban contract. This is not a proof of clearing feasibility or optimality, and the local single-operator setup is not production ceremony evidence. A separate local prototype demonstrates randomized SHA-256 obligation commitments and recipient-encrypted envelopes.

## Current state

- Research baseline, pinned read-only reference and current Testnet proof evidence: [STATUS.md](STATUS.md), [RESEARCH_REGISTER.md](RESEARCH_REGISTER.md), [EVIDENCE_INDEX.md](EVIDENCE_INDEX.md).
- The proof statement, setup caveat and deployment boundary are in [CRYPTOGRAPHIC_ARCHITECTURE.md](CRYPTOGRAPHIC_ARCHITECTURE.md) and [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md). Local and Testnet checks reject non-canonical scalar and point-coordinate encodings before BN254 host conversion.
- Privacy and mathematical boundaries: [PRIVACY_MODEL.md](PRIVACY_MODEL.md), [MATHEMATICAL_SPECIFICATION.md](MATHEMATICAL_SPECIFICATION.md), [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
- Local commitment/envelope prototype: [`packages/privacy-core`](packages/privacy-core).
- Bounded exact integer clearing reference solver and separate exhaustive checker: [`packages/clearing-math`](packages/clearing-math). The feasible three-participant fixture and recorded optimum are [`examples/clearing-round.json`](examples/clearing-round.json) and [`examples/clearing-round-result.json`](examples/clearing-round-result.json); a complete infeasibility case is [`examples/clearing-round-infeasible.json`](examples/clearing-round-infeasible.json). A 12-participant / 18-obligation workload is included as [`examples/clearing-round-12p18.json`](examples/clearing-round-12p18.json), with benchmark limits in [BENCHMARKS.md](BENCHMARKS.md). Run `npm run clear:reference`; the supported search cap and mathematical semantics are in [MATHEMATICAL_SPECIFICATION.md](MATHEMATICAL_SPECIFICATION.md).
- Groth16 experiment: [`experiments/groth16`](experiments/groth16), [`contracts/groth16-verifier`](contracts/groth16-verifier), and the machine-readable [canonical-guard Testnet manifest](deployments/testnet-groth16-verifier-canonical.json). The earlier build is retained in [its original manifest](deployments/testnet-groth16-verifier.json).
- Run its tests with Node.js 22+: `node --test packages/privacy-core/test/*.test.mjs`.
- Rebuild the Soroban verifier using Stellar CLI 30.0.1 and the pinned SDK. The verifier key must be supplied via `VERIFIER_VK_JSON=experiments/groth16/fixtures/verification-key.json`; build output should be checked against the manifest WASM hash before redeployment.
- Static research UI: https://clearing-confidential-web.vercel.app. The source is [`apps/web`](apps/web/README.md); the deployment is linked to the independent `work` branch.
- Testnet wallet generation is separate, opt-in, and writes seeds outside Git; see [`scripts/create-testnet-wallets.mjs`](scripts/create-testnet-wallets.mjs) and [DEPLOYMENT_MANIFEST.md](DEPLOYMENT_MANIFEST.md).
- Five independent Stellar Testnet wallets have been generated and Friendbot-funded; see [`deployments/testnet-wallets.json`](deployments/testnet-wallets.json). Their seeds are outside Git in owner-only files. Two stateless verifier revisions are deployed, the static site is live on Vercel, and the current guarded-contract run is recorded with captions and receipt hashes. No Cloudflare resource or settlement has been created.

The prototype is not a settlement engine or proof system. It is not suitable for real financial data. No private key is persisted by the prototype.

## Independence

This repository and its infrastructure are independent of `ometere123/clearing`. The source reference is cloned read-only at `/workspace/reference-clearing`, outside this repository. Its inspected `main` commit is `8ff1677d646ed8ea9c50d972dad96e762082a228`; `work` is `9531c61e8f010356fba4b68ffc8b4f766e7f6847`. No source code, credentials, deployment configuration, wallet material, database, contract, or data has been copied into this product. Reference inspection notes are in [INTEGRATION_READINESS.md](INTEGRATION_READINESS.md).

## Working principles

1. No claim of anonymity, private computation, or optimality without a statement, threat model, implementation, and reproducible evidence.
2. Feasibility, optimality, confidentiality, and public cash settlement are distinct properties.
3. Testnet only. No real funds, paid infrastructure, external outreach, publication, or funding submission without the relevant owner approval.
4. Preserve failures and unresolved work in the acceptance matrix; never convert an unavailable result into a pass.

## License

The repository's original application and contract source use MIT; see [LICENSE](LICENSE). The Circom experiment uses circomlib templates and is separately licensed GPL-3.0-or-later with notices in [`experiments/groth16/THIRD_PARTY_NOTICES.md`](experiments/groth16/THIRD_PARTY_NOTICES.md). No source implementation from the original Clearing project is included.
