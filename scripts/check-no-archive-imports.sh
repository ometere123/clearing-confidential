#!/usr/bin/env bash
# Product code must not reach into archive/ (stopped research) or the old experiments/ folder.
set -euo pipefail
cd "$(dirname "$0")/.."
if grep -rnE "(experiments|archive)/" --include='*.ts' --include='*.tsx' --include='*.mts' --include='*.mjs' --include='*.cjs' --include='*.rs' --include='*.toml' --include='*.circom' --include='package.json' \
  --exclude-dir=node_modules --exclude-dir=target --exclude-dir=.next --exclude-dir=.docs-compile apps packages contracts circuits crates scripts package.json; then
  echo "product code references archived research"; exit 1
fi
[ ! -e experiments ] || { echo "experiments/ must stay archived"; exit 1; }
echo "no product code uses archive/"
