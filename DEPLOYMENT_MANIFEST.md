# Deployment manifest

## Intended isolation boundary

Owner/repository target: `ometere123/clearing-confidential`. Allowed network for any future write operation: Stellar Testnet only. Mainnet operations must be blocked in scripts and infrastructure policy. The original `ometere123/clearing` repository, deployments, wallets, provider resources and data are read-only and prohibited as dependencies.

## Current resource inventory

| Resource | Independent identifier | State |
|---|---|---|
| GitHub repository | `ometere123/clearing-confidential`, branch `work` | Independent repository; two-parent upstream alignment is pushed. Run `50585809852` passed Rust, TypeScript/API, guard, contract and localnet jobs; browser job remained on local API startup for 20+ minutes. CI now detaches Wrangler with `nohup setsid`; the new push run is pending. |
| Stellar deployer/relayer/participant keys | Five public addresses and Friendbot tx hashes in [`deployments/testnet-wallets.json`](deployments/testnet-wallets.json) | Generated for this product only, all unique; each account verified via Testnet Horizon at 10,000 XLM. Seeds stored outside Git at `/workspace/.cc-wallet-secrets-20261219` (directory 0700, files 0600). |
| Stellar network | Passphrase `Test SDF Network ; September 2015`; protocol 30 observed 2026-12-19 | `getNetwork` on `https://soroban-testnet.stellar.org`; read-only check |
| Earlier Soroban Groth16 verifier | `CDLXUFDBFQBI4NI2XK3J2FMZTCS6BUWOHKAKTJNWQ7AQ4KEXPQGR4WJI` | Superseded research revision on Testnet Protocol 30; WASM hash `8af616417a1acc5d3af514f57d13133757b22aef36b00746a01a9ffa90b44eb4`, 12,251 bytes. Preserved in [`deployments/testnet-groth16-verifier.json`](deployments/testnet-groth16-verifier.json). No state or assets. |
| Canonical-guard Soroban verifier | `CDLXSLGYSOBAC6WHWBHG6DEUQDBFU44VSUJE7GELSUHD4L3K23SWSVVA` | Current research verifier on Stellar Testnet Protocol 30. WASM SHA-256 `6f8c5754eee4fd6972eac1dd999eddce6f7836e2dc0a26a2dd47677cfcec2c06`; 18,438 bytes. Upload tx `4e835a4ba4315ef76fdb8a66e5b9a63e7f96094eb463337ccd0e4598900ad571`, deploy tx `7939d6478f6fc268d74686642e306f58eb09f5b3c7051ac1d4852709057abe85`. Exact manifest: [`deployments/testnet-groth16-verifier-canonical.json`](deployments/testnet-groth16-verifier-canonical.json). Stateless; it does not register obligations or settle assets. |
| Groth16 verification key | `experiments/groth16/fixtures/verification-key.json` SHA-256 `025fe33ff206d9ed0d0cbb37ec8765ab1be138b73fc7cee04e1b46f97b0c7e89` | Public key material embedded in WASM at build time. Generated from a local single-operator test setup; not approved for production soundness. |
| Canonical-guard Testnet verification transactions | Latest valid `a72c5d67b429806418e88d096efa23841dafe0854d6c37a48b9e21c0a05aed4d`; failed cap `a3a721d37b4ba79e176ea43fae91a623ca1bdae650533c9083e59b988568761e`; failed proof `4c231561ae77d218ad498e4b98f55c74304e3d659d1f680581fb81d65d1f5241`; failed scalar `38f1ffde188175133434ce761183d6638537d550edccc900ad0b5614cb7747f2`; failed point coordinate `e5850b514bccfc58ac88d25be3beda9df21735dc34fc4a15a840da3506e0996e` | Four invalid `require_valid` calls failed on chain; no financial contract state exists to change. Full ledger, fee and resource budget records are in the canonical verifier manifest; first run receipts are preserved in `deployments/testnet-groth16-verifier-canonical-first-run.json`. |
| Test assets | None | Not created |
| Cloudflare Worker/D1/DO/Queues/R2/KV | None for Clearing Confidential | The connected account was inspected read-only. Clearing-named Worker/D1/DO resources are present for other work and were not touched or reused. A subscription/billing read requires additional connector scope; no resource has been created. |
| Vercel project/deployment | Project `clearing-confidential-web`, ID `prj_MqJgssD6mCPIKCX8Gpuvaw2XXrJQ`; ready deployment `dpl_7zLvRFDSbmUa9VddezEC6A542Ni3` | Linked to `ometere123/clearing-confidential`, root `apps/web`, production branch `work`. Vercel reports `READY` for CCC commit `3adc6d47f443d5718c79324a31403de1fe00ed9d` at `https://clearing-confidential-web.vercel.app`. The project framework preset is `nextjs`; SSO remains enabled (`all_except_custom_domains`). With temporary authenticated access, `/`, `/demo`, `/developers`, `/app/confidential`, and `/lab/confidential-commitment` returned HTTP 200 with expected titles. The temporary share link was revoked after verification. The previous deployment `dpl_2tFiFjCUqoZ1r6eCZNMpANi3sNMG` returned Vercel platform 404s. No custom domain or paid add-on configured. No Render resource. |
| GitHub Actions secrets/OIDC | None | No workflow identity configured |
| Proof generation service | None | No remote witness/prover service |
| Monitoring/logging | None | None |

## Guardrails before creation

Every generated resource must use a new unique name tagged `clearing-confidential`; record immutable IDs. Compare against a denylist of all Clearing IDs and hosts before deploy. Store private keys only in restricted secret storage; publish public keys only. Pin Testnet passphrase and reject any mainnet write target in code. Never copy `.env`, credentials, wallets, contract IDs, databases, or deployment settings from reference. Use dry-run and free quotas only; do not enable paid products, custom domains, quota upgrades or billing.

Five official-faucet Testnet wallets and two stateless verifier contracts were created. The independent Vercel project serves the inherited Next.js app behind its existing SSO. No test asset, paid add-on, Cloudflare resource, database, proof service, or cloud secret was created. The original Clearing resources remain untouched. This manifest records absence rather than inventing IDs.
