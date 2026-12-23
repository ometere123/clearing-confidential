#!/usr/bin/env bash
# Settles rounds through the built page on Stellar Testnet. Needs: pnpm --filter @clearing-confidential/web build
set -euo pipefail
cd "$(dirname "$0")/../apps/web"
export OUT="${OUT:-$(mktemp -d)}" PORT="${PORT:-3300}"; export BASE="http://localhost:$PORT"; mkdir -p "$OUT"
pnpm exec next start -p "$PORT" > "$OUT/server.log" 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null || true; pkill -P $SERVER 2>/dev/null || true' EXIT
timeout 60 bash -c 'until curl -fsS "$BASE/private" >/dev/null 2>&1; do sleep 0.5; done'
declare -A pids
run() { local name=$1; shift; env "$@" > "$OUT/$name.log" 2>&1 & pids[$name]=$!; }
run judge-1280 W=1280 node --no-warnings qa/private-round-judge.cjs
run judge-390 W=390 SAME=1 node --no-warnings qa/private-round-judge.cjs
run wallets node --no-warnings qa/private-round-wallets.cjs
run errors node --no-warnings qa/private-round-errors.cjs
fail=0
for name in "${!pids[@]}"; do if wait "${pids[$name]}"; then echo "PASS $name"; grep SETTLED "$OUT/$name.log" || true; else echo "FAIL $name"; cat "$OUT/$name.log"; fail=1; fi; done
exit $fail
