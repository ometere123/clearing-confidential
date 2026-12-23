# Merging with Clearing

Nothing here has been merged. This page says how to join the two repositories later, with Clearing as Standard mode and the private round as Private mode.

## Commands

One script builds the merged repository in a new local folder. It pushes nothing and disables pushing to both sources.

```bash
scripts/merge-into-clearing.sh ../clearing-merged                 # 1. build it
cd ../clearing-merged && git diff --cached --stat                 # 2. look at it
pnpm --filter @clearing/web build && pnpm test:privacy-core && pnpm circuit:test && pnpm test   # 3. check it
git commit -m "Add Private mode beside Standard mode"             # 4. record the merge
git log --oneline --graph | head                                  # 5. both histories are there
```

Then push it to the new repository. Do not squash or rebase: the merge commit has both repositories as parents, and squashing would drop that history.

The script keeps Clearing's files as they are (`git merge -s ours`) and adds the private round files on top. A trial on 23 December against Clearing `e656f38` changed only six of Clearing's files, listed below. The merged site built with `/private` in it, and the type check, circuit tests and commitment tests passed, and so did the 292 tests in Clearing's own packages and API. The contract tests and page tests were not repeated on the merged copy.

## Files to move

| From here | Notes |
| --- | --- |
| `circuits/` | Keep the circuit, proving key, verification key and `manifest.json` together |
| `contracts/confidential-round`, `confidential-proof-gate`, `groth16-verifier`, `test-token`, `contracts/Cargo.toml`, `contracts/Cargo.lock` | Clearing has no workspace file in `contracts/`, so nothing collides |
| `packages/privacy-core` | |
| `apps/web/features/private-round`, `apps/web/app/(site)/private`, `apps/web/scripts/copy-circuit.mjs`, `apps/web/qa/private-round-*`, `apps/web/content/docs/private-rounds.md` | The page needs no API or database |
| `spec/INTERFACE.md`, `EVIDENCE.md`, `evidence/private-round`, `deployments/private-round-testnet.json`, the four private-round scripts | |

`archive/` stays behind as files. Its history still comes along.

**Clearing files that change:** `.gitignore`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `apps/web/package.json`, `apps/web/tsconfig.json`.

**By hand afterwards:** add a link to `/private` and the documentation entry to Clearing's navigation, and copy the `circuit`, contract and `private-round-testnet` jobs from `.github/workflows/ci.yml`.

## Contract IDs (Testnet)

| Contract | ID |
| --- | --- |
| Round (`confidential-round`) | `CB6T6X55FA6S7XX3HYVJLQ62UOSGCUKXBSAK77KSBM66773HFGSR56X5` |
| Settlement (`confidential-proof-gate`) | `CCZPO7LP6V74WFTSC62UO5WZNSB76CQN6V4W3PE24XAD44VQCDGBL6KT` |
| Proof verifier (`groth16-verifier`) | `CB5EKLV2ZFCGTWNNCIFDWSVS2TIGSXW4MHPQNOQNINVUI4SZGUAUD62D` |
| Test token (`CLRTEST`) | `CCBFCTKJJBSSGDA4MEKVGA4X7LFYLAIEEIZDX5PPCDF5WG5EOVGGLOW6` |

The page reads them from `apps/web/features/private-round/deployment.json`. The verification key is compiled into the verifier, so new keys need a new verifier and a new settlement contract.

## Environment variables

| Here | In Clearing | Used for |
| --- | --- | --- |
| `CLEARING_CONFIDENTIAL_API_ORIGIN` | `CLEARING_API_ORIGIN` | Standard-mode API. Keep Clearing's name |
| `PTAU_CACHE` | none | Optional folder for the Powers of Tau file when rebuilding keys |

The private round needs no environment variables or secrets.

## Database migrations

None. Private rounds live on the ledger, and openings and salts stay in each party's browser. Keep Clearing's migrations unchanged.

## Package names

The script makes these changes. No package name is part of anything hashed or proven.

| Here | Merged |
| --- | --- |
| `@clearing-confidential/privacy-core` | `@clearing-stellar/privacy-core` |
| `@clearing-confidential/circuits` | `@clearing/circuits` |
| `@clearing-confidential/web`, `api`, `db`, `fixtures` | `@clearing/…` (Clearing's copies are used) |
| `@clearing-confidential/sdk`, `cli`, `schema`, `verifier`, `optimizer`, `baselines` | `@clearing-stellar/…` (Clearing's copies are used) |
| `@clearing-confidential/stellar` | `@clearing-stellar/soroban` (Clearing's copy is used) |

## Conflicts

A plain `git merge` of the two current branches gives 49 conflicts, all from shared files that both sides changed. The script avoids them by taking Clearing's side.

| Files | Why | Choice |
| --- | --- | --- |
| `apps/api/src/index.ts`, `apps/api/test/api.test.ts`, `apps/api/wrangler.jsonc` | Separate infrastructure names here | Clearing |
| `apps/web/lib/solver.ts`, `apps/web/qa/{prod-proof,varial-journey}.cjs` | Package names, isolated API | Clearing |
| `packages/{cli,sdk}/{README.md,package.json}`, `package.json`, `pnpm-lock.yaml` | Package names | Clearing, plus the additions above |
| `README.md`, `release.yml`, `scripts/{benchmark,gen-docs}.ts`, `scripts/smoke-install.mjs` | Different text and names | Clearing; then write the private section |
| Status, evidence and video files (32) | Removed or archived here, still updated in Clearing | Clearing |

## Rules for the merged product

1. The user chooses **Standard** or **Private** when creating a round. The choice is fixed.
2. A public invoice never becomes private. Its amount is already known.
3. There is no silent fallback. If a private round cannot be proven or settled, it stops with an error.
4. Private mode says who can see what before anyone enters an amount.
