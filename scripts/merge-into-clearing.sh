#!/usr/bin/env bash
# Builds the merged repository in a new local folder. It pushes nothing and changes neither source repository.
# Clearing stays exactly as it is; the private round files are added on top; both full Git histories are kept.
#   scripts/merge-into-clearing.sh <new-folder> [clearing-url-or-path] [this-repo-url-or-path] [this-repo-branch]
set -euo pipefail
OUT=${1:?new folder}; CLEARING=${2:-https://github.com/ometere123/clearing}; PRIVATE=${3:-https://github.com/ometere123/clearing-confidential}; BRANCH=${4:-work}
[ ! -e "$OUT" ] || { echo "$OUT already exists"; exit 1; }
git clone --origin clearing "$CLEARING" "$OUT"; cd "$OUT"
git config user.name PAPITO; git config user.email 45469370+ometere123@users.noreply.github.com
git remote set-url --push clearing DISABLED
git remote add private "$PRIVATE"; git remote set-url --push private DISABLED; git fetch private "$BRANCH"
# Both parents are recorded; the tree starts as Clearing's, so nothing in Clearing can be overwritten by accident.
git merge -s ours --no-commit --allow-unrelated-histories FETCH_HEAD
git checkout FETCH_HEAD -- circuits contracts/Cargo.toml contracts/Cargo.lock contracts/confidential-round contracts/confidential-proof-gate contracts/groth16-verifier contracts/test-token \
  packages/privacy-core apps/web/features/private-round "apps/web/app/(site)/private" apps/web/content/docs/private-rounds.md apps/web/scripts/copy-circuit.mjs \
  apps/web/qa/private-round-judge.cjs apps/web/qa/private-round-wallets.cjs apps/web/qa/private-round-errors.cjs apps/web/qa/private-round-lib.cjs \
  spec/INTERFACE.md EVIDENCE.md deployments/private-round-testnet.json evidence/private-round \
  scripts/private-round.mts scripts/deploy-private-round.mts scripts/reproduce.sh scripts/test-private-page.sh
# Package scope: only npm names change. Text that is hashed into proofs does not contain them.
grep -rlE '@clearing-confidential/' circuits packages/privacy-core apps/web/features apps/web/qa/private-round-* scripts --include='*' --exclude-dir=node_modules | while read -r f; do
  sed -i 's#@clearing-confidential/privacy-core#@clearing-stellar/privacy-core#g; s#@clearing-confidential/circuits#@clearing/circuits#g; s#@clearing-confidential/web#@clearing/web#g' "$f"; done
sed -i 's#@clearing-confidential/web#@clearing/web#g' EVIDENCE.md
node - <<'JS'
const fs = require("node:fs"); const edit = (p, f) => { const d = JSON.parse(fs.readFileSync(p, "utf8")); f(d); fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n"); };
edit("package.json", (d) => {
  Object.assign(d.scripts, { "test:privacy-core": "node --test packages/privacy-core/test/*.test.mjs", round: "tsx scripts/private-round.mts", "deploy:private-round": "tsx scripts/deploy-private-round.mts", "circuit:check": "pnpm --filter @clearing/circuits check", "circuit:test": "pnpm --filter @clearing/circuits test", reproduce: "bash scripts/reproduce.sh" });
  Object.assign(d.devDependencies, { "@clearing-stellar/privacy-core": "workspace:*", snarkjs: "0.8.1", "@stellar/stellar-sdk": d.devDependencies["@stellar/stellar-sdk"] ?? "17.5.0" });
});
edit("apps/web/package.json", (d) => {
  Object.assign(d.dependencies, { "@clearing-stellar/privacy-core": "workspace:*", snarkjs: "0.8.1" });
  for (const s of ["dev", "build"]) if (!d.scripts[s].includes("copy-circuit")) d.scripts[s] = `node scripts/copy-circuit.mjs && ${d.scripts[s]}`;
});
edit("apps/web/tsconfig.json", (d) => { d.compilerOptions.allowImportingTsExtensions = true; });
const add = (p, line) => { const s = fs.readFileSync(p, "utf8"); if (!s.includes(line)) fs.writeFileSync(p, s.trimEnd() + "\n" + line + "\n"); };
add(".gitignore", "apps/web/public/private-round/");
const w = "pnpm-workspace.yaml"; let y = fs.readFileSync(w, "utf8"); if (!y.includes("circuits")) fs.writeFileSync(w, y.replace(/^packages:\n/m, 'packages:\n  - "circuits"\n'));
JS
pnpm install --no-frozen-lockfile
git add -A
echo
echo "Ready in $OUT. Clearing's own files changed: $(git diff --cached --name-only --diff-filter=M HEAD | tr '\n' ' ')"
echo "Check it (MERGE.md, step 3), then commit. The commit keeps both histories; do not squash it."
