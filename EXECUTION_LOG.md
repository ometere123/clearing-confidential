# Execution log

## 2026-12-19 — initialization and research pass

- Read the full attached `Clearing_Confidential_PRD.pdf` (12 pages). Text extraction retained in `docs/source/Clearing_Confidential_PRD.txt`.
- Workspace checkout was empty (`work`, no commits); remote is `https://github.com/ometere123/clearing-confidential.git`.
- Read-only reference clone created outside this repo at `/workspace/reference-clearing`; pinned `main` `8ff1677d646ed8ea9c50d972dad96e762082a228`, `work` `9531c61e8f010356fba4b68ffc8b4f766e7f6847`. Verified root MIT license. No edits made to that clone.
- Inspected reference README, Cargo/TypeScript package layout, exact optimizer and certificate implementation files, contract, acceptance/security docs and Testnet manifests. Findings and use boundary are in research, math and integration docs. No code copied.
- Read complete text of Bottazzi et al., ePrint 2024/2037 via its PDF mirror after the ePrint host returned a bot challenge. Primary paper URL and mirror are cited. Current CAP-0080 text confirms its nine BN254/BLS12-381 host functions require Protocol 26; this is a capability lead, not proof that Testnet supports it or that a verifier fits resource limits.
- Environment status: running, unrestricted network; no injected secrets/runtime variables/provider identities. Node 22.24.3 and pnpm 11.25.0 exist; Rust/Cargo/Stellar CLI do not.
- Added local prototype and Node test vectors. Test results and exact command are recorded in `BENCHMARKS.md` / `EVIDENCE_INDEX.md` after execution.
- No account creation, cloud resource provisioning, external outreach, live deployment, cost-incurring action, or video recording occurred.

## 2026-12-19 — Testnet identity and local product demo

- Read-only Soroban Testnet `getNetwork` returned protocol version 30 and the expected Testnet passphrase.
- Pinned `@stellar/stellar-sdk` to 17.5.0; Node direct fetch was blocked by the environment's network path, while `curl` was allowed. The wallet setup uses `execFile`/curl without shell interpolation, validates the network and official Friendbot domain, and confirms public account IDs/balances through Horizon.
- Generated five unique Ed25519 accounts for deployer, relayer and three participants. Official Friendbot transactions and Horizon balances are recorded in `deployments/testnet-wallets.json`. Each balance was 10,000 XLM. Seeds are outside Git under `/workspace/.cc-wallet-secrets-20261219`, 0700 directory/0600 files. No secret values were printed or committed.
- Added a static product landing page and local commitment lab. Shared canonical/preimage encoding is used by browser and Node implementations. No external fonts, analytics, API or chain calls are in the page.
- The first direct-path Friendbot request returned 404; use of the official documented `?addr=` query succeeded on retry. The partially created deployer seed was safely reused by the resumed setup; no additional account was funded for that failed request.
- No contract build, contract deployment, asset issuance, settlement call, cloud resource, real funds, video, or external contact occurred.

## 2026-12-19 — Rust/Soroban toolchain setup

- Installed user-local Rust 1.100.1 with `rustfmt`, `clippy`, `wasm32-unknown-unknown` and `wasm32v1-none` under `/workspace/.cc-rustup` and `/workspace/.cc-cargo`; no system package or repo credential was used.
- Built `stellar-cli` 30.0.1 with `--locked --no-default-features`; the default build could not find `dbus-1.pc`. Verified binary commit `f2a7b74175c34585f3b30a1abf42a2d41cbcc390`. Optional secure-store/hardware-wallet integration is absent from this local build; raw-key use for the isolated Testnet spike is handled in memory by the SDK script.

## 2026-12-20 — Groth16 research spike and isolated Testnet verifier

- Read and pinned Nethermind Stellar Private Payments source (`111c8d2fd35bcd1f5e5fec667903a66ea17cfd34`) including its Soroban Groth16 verifier, type serialization and circuit licenses. Its WIP/unaudited pool statement is adjacent prior art, not a confidential clearing solution. No source code was copied; the verifier here was independently authored using Soroban BN254 host bindings.
- Pinned Rust 1.100.1, `soroban-sdk` 30.1.0, Stellar CLI 30.0.1 and `wasm32v1-none`. `stellar contract build` produced a 12,251-byte verifier with WASM SHA-256 `8af616417a1acc5d3af514f57d13133757b22aef36b00746a01a9ffa90b44eb4`. The contract embeds the VK at build time and has no storage or asset functions.
- Built Circom 2.2.3 circuit with circomlib 2.0.5 / snarkjs 0.8.1. The statement commits `Poseidon(amount, blinding)` and constrains private `amount` to 64 bits and `amount <= public cap`. R1CS: 716 constraints/wires, 2 private witness inputs, 1 public input plus 1 public output. The proof is 256 bytes; public inputs total 64 bytes. A witness above cap failed calculation; a valid proof verified off-chain; decrementing the public cap failed off-chain verification. Synthetic witness and setup intermediates stayed outside Git.
- Generated a local, one-operator powers-of-tau and circuit-specific Groth16 setup for the research spike. This is not a reviewed multiparty ceremony and does not support a production soundness claim. Circuit/tool licenses and exact pins are in `experiments/groth16/THIRD_PARTY_NOTICES.md` and `toolchain.json`.
- Deployed WASM and created contract `CDLXUFDBFQBI4NI2XK3J2FMZTCS6BUWOHKAKTJNWQ7AQ4KEXPQGR4WJI` on Testnet Protocol 30. Upload tx `af74be23e6d3316c667346ecee0640ca969b73c3ad16582a59eef7009fafdc5c`; create tx `060fca12cc3b3bd201e36e38a0efb089ddd9435986b2b0c1e1cb765dc2bad5e5`.
- Valid Testnet verification succeeded in tx `3bf10e46fb785b316d5c291f99e07285a97d87fcaae48f0129561a121b96795f` (ledger 6,340,436). Testnet RPC simulation took 194 ms in the recorded run and end-to-end SDK run 7.52 s; proof size 256 bytes; public inputs 64 bytes; instruction budget 29,072,610; actual fee charged 11,103 stroops, including a 100-stroop inclusion fee.
- A proof for the same commitment with the public cap decremented by one was submitted through the fail-closed entry point and failed on ledger in tx `233829ba0c513644e02bff47770197cefd389773301cf038da5b41f5364038ea` (ledger 6,340,439). Contract state is empty and the failed transaction wrote no contract state. Simulation resource budget: 29,074,182 instructions; charged fee: 11,102 stroops. Details are machine-recorded in `deployments/testnet-groth16-verifier.json`.
- Installed Node dependencies from the lockfile again after removing a temporary, ignored circomlib build copy. No npm GPL package source is retained in the product repo.

## 2026-12-20 — canonical encoding hardening and Testnet replay

- Reviewed Soroban SDK 30 BN254 decoding behavior and added explicit big-endian range checks against the BN254 scalar modulus r and base-field modulus p before host conversion. The guard checks both coordinates of each G1 point and all four encoded G2 coordinates; the host remains responsible for curve and subgroup checks.
- Added local host cases for a public scalar exactly equal to r and a G1 coordinate exactly equal to p. `cargo test --locked --manifest-path contracts/Cargo.toml -p clearing-confidential-groth16-verifier` passed 5 tests; `cargo fmt` and the 7 Node privacy-core tests passed.
- Built with Rust 1.100.1 / Soroban SDK 30.1.0 / Stellar CLI 30.0.1. WASM SHA-256 `6f8c5754eee4fd6972eac1dd999eddce6f7836e2dc0a26a2dd47677cfcec2c06`, 18,438 bytes.
- Uploaded and deployed independent guarded contract `CDLXSLGYSOBAC6WHWBHG6DEUQDBFU44VSUJE7GELSUHD4L3K23SWSVVA`. Upload tx `4e835a4ba4315ef76fdb8a66e5b9a63e7f96094eb463337ccd0e4598900ad571`; deploy tx `7939d6478f6fc268d74686642e306f58eb09f5b3c7051ac1d4852709057abe85`. Earlier deployment manifest and address remain preserved as historical evidence.
- First guarded-contract run: authentic proof succeeded in tx `ff492ee0de8beb57407a13bb8b61517ccd775c5456d7475d862be759946fb7ca` (ledger 6,340,980). Wrong cap, altered valid-curve G1 proof point, scalar equal to r, and G1 coordinate equal to p failed in txs `c2a1de0e8927c8b84d8bc4291b888e6514a56e6019722aeabed98a0e9989ac51`, `aa9b6daea879294d82dd2a3dfe5775343ab384b9c096de5b66a79e68824d54f7`, `dfb683b29f755214f591ae1a703f3fd8a12d6c197469c7defa1cc320e7a169ee`, and `5ff31416c2811d480394f03af693068269ea747a15a5ef4eee1ce905511539ce`. Full fees, budgets, ledgers and timings are preserved in `deployments/testnet-groth16-verifier-canonical-first-run.json`.
- No financial state is present in either verifier, so the tests establish fail-closed verification but not financial-state invariance. No independent review or audit was performed.
- Captured a continuous desktop video of a fresh five-call Testnet run tied to this source revision. Fresh valid proof succeeded in tx `a72c5d67b429806418e88d096efa23841dafe0854d6c37a48b9e21c0a05aed4d` (ledger 6,341,099); wrong cap, altered valid-curve proof, scalar equal to r and G1 coordinate equal to p failed in txs `a3a721d37b4ba79e176ea43fae91a623ca1bdae650533c9083e59b988568761e`, `4c231561ae77d218ad498e4b98f55c74304e3d659d1f680581fb81d65d1f5241`, `38f1ffde188175133434ce761183d6638537d550edccc900ad0b5614cb7747f2`, and `e5850b514bccfc58ac88d25be3beda9df21735dc34fc4a15a840da3506e0996e` (ledgers 6,341,100–6,341,103). Original SHA-256 `9237cfaa1b30c7bed35894bad44d7207426f57e978471a31051cf1193ef98912`; sanitized 35-second clip SHA-256 `955f6e988f11b596a2ab72292311a36e0f059a4dc5a197249782da657b30d8c0`. Captions and test receipt mapping are in `evidence/video/`.

## 2026-12-20 — independent repository and static site deployment

- Committed the initial independent research baseline as `0541b95631d315b1a185b6f8e96612cbd5130df4` and pushed `work` to `ometere123/clearing-confidential`. The original Clearing repository was not modified.
- GitHub Actions run `50563250514` completed successfully: npm install, seven privacy-core tests, Rust formatting, five Soroban host tests and whitespace check passed.
- Created Vercel project `clearing-confidential-web` (`prj_MqJgssD6mCPIKCX8Gpuvaw2XXrJQ`) linked to only this repository, root `apps/web`, branch `work`. Deployment `dpl_HZayEQoTxLqVB4GVxbzsEmABDU2F` reports `READY` at https://clearing-confidential-web.vercel.app for commit `0541b95631d315b1a185b6f8e96612cbd5130df4`. No custom domain or paid add-on was configured.
- The source push `11a2511b6fbd551452e1073e95c628fdf00869d2` triggered a separate ready Vercel deployment `dpl_Ghs8ZUcsVdEcLF2pVihs8bHqRZrF` at the same stable URL. The project continues to track the independent repository only.
- GitHub Actions run `50565387743` for `11a2511b6fbd551452e1073e95c628fdf00869d2` passed all 14 package tests, formatting, Soroban host tests and whitespace checks.
- No Cloudflare resource was created because the available account view cannot confirm billing/quota scope. Existing Clearing resources remain untouched.

## 2026-12-20 — bounded exact clearing reference

- Added `packages/clearing-math` with canonical integer inputs, a complete bounded enumeration solver, deterministic priority-tier objective, residual liabilities, net settlement positions, and a separate exhaustive checking traversal. The checker shares schema normalization but implements its own feasibility/objective enumeration. This is not a succinct cryptographic optimality proof.
- Added three-party synthetic input and a recorded result. Both traversals covered the full 210-assignment space, found 44 feasible assignments and agreed on discharges 60 / 50 / 0 for priority tiers 3 / 2 / 1.
- Added `npm test` coverage with 1,000 deterministic small two-obligation cases; all **14 tests passed**. After clean `npm ci`, the full suite completed in 202.4 ms and the 1,000 solver/checker comparisons took 99.2 ms. CLI output was independently checked with `npm run clear:reference`.
- Added checked-in feasible and infeasible fixture reproduction to the Node suite. Latest local run: **15 passed / 0 failed**, 281.4 ms overall; the 1,000 fixed-seed solver/checker comparisons took 99.3 ms. Both sample CLI outputs match the recorded machine-readable certificates.
- Scope boundary: 1,000,000 candidate default ceiling; one supplied network/asset; step-sized discrete discharges; caller-supplied acceptance/authorization/liveness flags and balances; no signatures, completeness, freshness, privacy, fees, contract settlement or production scaling claim.

## 2026-12-20 — multi-participant bounded workload

- Generated reproducible 6/6, 8/12 and 12/18 participant/obligation workloads with directed ring and skip edges, three priority tiers, indivisible 25-unit discharges, participant reserve/spend/receipt rules and period budgets.
- Complete solver and separate checker traversals agreed on `OPTIMAL` for all 64, 4,096 and 262,144 candidates, with 57, 3,302 and 199,140 feasible assignments respectively.
- The reproducible benchmark command on Node 24.22.3 and five available AMD EPYC 9V74 vCPUs measured 4.587/3.340 ms, 54.765/33.681 ms and 1,242.850/915.036 ms for solver/checker across the three cases. These one-run synthetic timings do not establish general throughput: there is no repeated timing distribution, memory measurement or chain settlement. Full scope and artifact hashes are in `BENCHMARKS.md`.
- GitHub Actions runs `50565726974`, `50566508511` and `50567023787` for commits `0dfdae945d5acb4124e80e96b070d30db6928d8b`, `89c489c1d34bbf90fa3d65f05e0cde789c2c41e4` and `b79e91b4d4693c33dcedfd63e63943dc6043f342` completed successfully, including 15 Node tests, formatting, five Soroban host tests and whitespace checks. Deployment `dpl_Hybz2KPAVY8xDaxiTvoHDAn2dD7p` for commit `b79e91b4d4693c33dcedfd63e63943dc6043f342` was reported `READY`.

## Open next actions

Read the full IBM/Cao 2020 paper and CPMI PFMI requirements; inspect Rift and commercial netting systems with exact sources; run comparisons beyond this single proof statement; bind a context/network/asset/policy/round; implement actual confidential multilateral computation and mathematical verification; develop settlement lifecycle and SDK/API; capture true video; complete adversarial/scale evidence; obtain provider identities only if free independent resources can be created; push reviewed commits if repository access allows.
