# Deployment manifest

## Intended isolation boundary

Owner/repository target: `ometere123/clearing-confidential`. Allowed network for any future write operation: Stellar Testnet only. Mainnet operations must be blocked in scripts and infrastructure policy. The original `ometere123/clearing` repository, deployments, wallets, provider resources and data are read-only and prohibited as dependencies.

## Current resource inventory

| Resource | Independent identifier | State |
|---|---|---|
| GitHub repository | `ometere123/clearing-confidential` remote URL observed in checkout | Checkout exists, no commit at task start; write permission not verified |
| Stellar deployer/relayer/participant keys | Five public addresses and Friendbot tx hashes in [`deployments/testnet-wallets.json`](deployments/testnet-wallets.json) | Generated for this product only, all unique; each account verified via Testnet Horizon at 10,000 XLM. Seeds stored outside Git at `/workspace/.cc-wallet-secrets-20261219` (directory 0700, files 0600). |
| Stellar network | Passphrase `Test SDF Network ; September 2015`; protocol 30 observed 2026-12-19 | `getNetwork` on `https://soroban-testnet.stellar.org`; read-only check |
| Earlier Soroban Groth16 verifier | `CDLXUFDBFQBI4NI2XK3J2FMZTCS6BUWOHKAKTJNWQ7AQ4KEXPQGR4WJI` | Superseded research revision on Testnet Protocol 30; WASM hash `8af616417a1acc5d3af514f57d13133757b22aef36b00746a01a9ffa90b44eb4`, 12,251 bytes. Preserved in [`deployments/testnet-groth16-verifier.json`](deployments/testnet-groth16-verifier.json). No state or assets. |
| Canonical-guard Soroban verifier | `CDLXSLGYSOBAC6WHWBHG6DEUQDBFU44VSUJE7GELSUHD4L3K23SWSVVA` | Current research verifier on Stellar Testnet Protocol 30. WASM SHA-256 `6f8c5754eee4fd6972eac1dd999eddce6f7836e2dc0a26a2dd47677cfcec2c06`; 18,438 bytes. Upload tx `4e835a4ba4315ef76fdb8a66e5b9a63e7f96094eb463337ccd0e4598900ad571`, deploy tx `7939d6478f6fc268d74686642e306f58eb09f5b3c7051ac1d4852709057abe85`. Exact manifest: [`deployments/testnet-groth16-verifier-canonical.json`](deployments/testnet-groth16-verifier-canonical.json). Stateless; it does not register obligations or settle assets. |
| Groth16 verification key | `experiments/groth16/fixtures/verification-key.json` SHA-256 `025fe33ff206d9ed0d0cbb37ec8765ab1be138b73fc7cee04e1b46f97b0c7e89` | Public key material embedded in WASM at build time. Generated from a local single-operator test setup; not approved for production soundness. |
| Canonical-guard Testnet verification transactions | Valid `ff492ee0de8beb57407a13bb8b61517ccd775c5456d7475d862be759946fb7ca`; failed cap `c2a1de0e8927c8b84d8bc4291b888e6514a56e6019722aeabed98a0e9989ac51`; failed proof `aa9b6daea879294d82dd2a3dfe5775343ab384b9c096de5b66a79e68824d54f7`; failed scalar `dfb683b29f755214f591ae1a703f3fd8a12d6c197469c7defa1cc320e7a169ee`; failed point coordinate `5ff31416c2811d480394f03af693068269ea747a15a5ef4eee1ce905511539ce` | Four invalid `require_valid` calls failed on chain; no financial contract state exists to change. Full ledger, fee and resource budget records are in the canonical verifier manifest. |
| Test assets | None | Not created |
| Cloudflare Worker/D1/DO/Queues/R2/KV | None for Clearing Confidential | The connected account was inspected read-only. Clearing-named Worker/D1/DO resources are present for other work and were not touched or reused. A subscription/billing read requires additional connector scope; no resource has been created. |
| Vercel/Render project/domains | None for Clearing Confidential | A connected Vercel personal team is available. Its existing `clearing-web` project was not touched; no new project/domain/deployment is created yet. |
| GitHub Actions secrets/OIDC | None | No workflow identity configured |
| Proof generation service | None | No remote witness/prover service |
| Monitoring/logging | None | None |

## Guardrails before creation

Every generated resource must use a new unique name tagged `clearing-confidential`; record immutable IDs. Compare against a denylist of all Clearing IDs and hosts before deploy. Store private keys only in restricted secret storage; publish public keys only. Pin Testnet passphrase and reject any mainnet write target in code. Never copy `.env`, credentials, wallets, contract IDs, databases, or deployment settings from reference. Use dry-run and free quotas only; do not enable paid products, custom domains, quota upgrades or billing.

Only the five official-faucet Testnet wallets and the stateless verifier contract described above were created. No test asset, paid resource, or cloud resource was created. The local environment has no provider identity or cloud secrets. This manifest records absence rather than inventing IDs.
