#!/usr/bin/env bash
# Local release verification. Runs the checks against the CURRENT checkout and writes
# evidence/local-verification/<sha>.json with commands, exit codes and the commit.
# These are LOCAL results; they are never GitHub Actions results.
# Usage: scripts/verify-local.sh [quick|full]   (full adds web build, browser tests, localnet integration)
set -uo pipefail
cd "$(dirname "$0")/.."
MODE=${1:-quick}
SHA=$(git rev-parse HEAD); DIRTY=$(git status --porcelain | wc -l)
OUT=evidence/local-verification; mkdir -p "$OUT"
REC=$(mktemp); : > "$REC"
FAIL=0
docker_cmd() {
  env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    docker --host=unix:///run/codex-docker/docker.sock "$@"
}
step() { # name, command...
  local name=$1; shift
  local t0=$SECONDS; echo "== $name"
  if "$@" > "$REC.log" 2>&1; then rc=0; else rc=$?; FAIL=1; tail -20 "$REC.log"; fi
  printf '%s\t%s\t%s\t%s\n' "$name" "$*" "$rc" "$((SECONDS-t0))" >> "$REC"
}
step workflow-lint python3 -c "import yaml,glob;[yaml.safe_load(open(f)) for f in glob.glob('.github/workflows/*.yml')]"
step no-legacy-db scripts/check-no-legacy-db.sh
step synthetic-reference-solve pnpm exec tsx packages/cli/src/main.ts solve examples/flagship-snapshot.json
step rust-fmt cargo fmt --all -- --check
step clearing-contract-fmt cargo fmt --manifest-path contracts/clearing/Cargo.toml -- --check
step smart-account-fmt cargo fmt --manifest-path contracts/smart-account/Cargo.toml -- --check
step private-round-contracts-fmt cargo fmt --manifest-path contracts/Cargo.toml --all -- --check
step rust-clippy cargo clippy --workspace --all-targets --release --locked -- -D warnings
step rust-test cargo test --workspace --profile ci --locked
step clearing-contract-test cargo test --manifest-path contracts/clearing/Cargo.toml --locked
step smart-account-test cargo test --manifest-path contracts/smart-account/Cargo.toml --locked
step private-round-contracts-test cargo test --manifest-path contracts/Cargo.toml --workspace --locked
step no-archive-imports scripts/check-no-archive-imports.sh
step circuit-check pnpm circuit:check
step circuit-test pnpm circuit:test
step native-solver cargo build --release -p clearing-optimizer --locked
W=packages/optimizer/clearing_optimizer.wasm; COMMITTED=$(sha256sum "$W" | cut -d' ' -f1)
step solver-wasm bash scripts/build-solver-wasm.sh
# Informational: a local toolchain may produce different WASM bytes than the pinned CI build. The committed artifact is restored
# so local runs never alter tracked release files; the reproducibility gate is the release workflow's.
LOCALHASH=$(sha256sum "$W" | cut -d' ' -f1)
echo "wasm committed=$COMMITTED local=$LOCALHASH"
step ts-typecheck pnpm typecheck
step ts-test pnpm test
step docs-check pnpm docs:check
step benchmark-smoke bash -c 'pnpm exec tsx scripts/benchmark.ts > /dev/null'
if [ "$MODE" = full ]; then
  step web-build env CLEARING_CONFIDENTIAL_API_ORIGIN=http://localhost:8787 pnpm --filter @clearing-confidential/web build
  step no-test-signer-in-bundle bash -c "! grep -rl '__clr""Sign' apps/web/.next"
  CLEARING_CONFIDENTIAL_API_ORIGIN=http://localhost:8787 pnpm --filter @clearing-confidential/web exec next start -p 3100 > "$REC.web" 2>&1 &
  WEBPID=$!; timeout 60 bash -c 'until curl -sf localhost:3100 >/dev/null; do sleep 1; done'
  step a11y node apps/web/qa/a11y.cjs
  step docs-ui node apps/web/qa/docs-ui.cjs
  step playground-mutation node apps/web/qa/playground-mutation.cjs
  kill $WEBPID 2>/dev/null
  step contract-build bash -c 'cd contracts/clearing && CARGO_TARGET_DIR=../../target stellar contract build'
  if docker_cmd info >/dev/null 2>&1; then step localnet-integration scripts/run-localnet-integration.sh
  else echo "== localnet-integration SKIPPED (no Docker here; the CI localnet job runs it)"; printf '%s\t%s\t%s\t%s\n' "localnet-integration-SKIPPED-no-docker" "-" "0" "0" >> "$REC"; fi
  PK=$(mktemp -d); for n in schema verifier optimizer sdk cli baselines; do (cd packages/$n && pnpm pack --pack-destination "$PK" >/dev/null 2>&1); done; (cd packages/stellar && pnpm pack --pack-destination "$PK" >/dev/null 2>&1)
  step archive-validation node scripts/validate-archives.mjs "$PK"
  V=$(node -p 'require("./packages/sdk/package.json").version')
  step smoke-install node scripts/smoke-install.mjs "$PK" "$V"
fi
git checkout -- packages/optimizer apps/api/src/solver benchmarks 2>/dev/null || true
cp packages/optimizer/clearing_optimizer.wasm apps/api/src/solver/clearing_optimizer.wasm 2>/dev/null || true
python3 - "$REC" "$SHA" "$DIRTY" "$MODE" "$OUT" <<'PY'
import sys,json,datetime
rec,sha,dirty,mode,out=sys.argv[1:]
steps=[dict(zip(("name","command","exit","seconds"),l.rstrip("\n").split("\t"))) for l in open(rec)]
for s in steps: s["exit"]=int(s["exit"]); s["seconds"]=int(s["seconds"])
d={"kind":"LOCAL verification (not GitHub Actions)","commit":sha,"dirty_files":int(dirty),"mode":mode,
   "at":datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None).isoformat()+"Z","passed":all(s["exit"]==0 for s in steps),"steps":steps}
json.dump(d,open(f"{out}/{sha[:12]}-{mode}.json","w"),indent=1); print("passed" if d["passed"] else "FAILED",sha[:12])
PY
exit $FAIL
