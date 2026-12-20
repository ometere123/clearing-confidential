#!/usr/bin/env bash
# CI guard: the only database is Cloudflare D1. Fail if Supabase / PostgreSQL dependencies or clients creep back into code or config.
# Documentation and the historical originality/timeline disclosure may mention the removed stack by name; code, manifests, lockfiles and env files may not.
set -euo pipefail
cd "$(dirname "$0")/.."
pat='supabase|@supabase|postgres(ql)?|pg-pool|node-postgres|DATABASE_URL|drizzle-orm/(pg|postgres)|prisma'
hits=$(grep -rniE "$pat" \
  --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.json' --include='*.jsonc' \
  --include='*.toml' --include='*.yml' --include='*.yaml' --include='*.sql' --include='*.sh' --include='.env*' --include='*.rs' \
  --exclude-dir=node_modules --exclude-dir=target --exclude-dir=.next --exclude-dir=.git --exclude-dir=.wrangler \
  --exclude=check-no-legacy-db.sh --exclude=pnpm-lock.yaml --exclude=ci.yml . || true)
if [ -n "$hits" ]; then echo "legacy database reference found:"; echo "$hits"; exit 1; fi
lock=$(grep -niE "supabase|(^|[^a-z])pg@|postgres" pnpm-lock.yaml || true)
if [ -n "$lock" ]; then echo "legacy database package in lockfile:"; echo "$lock"; exit 1; fi
# I44: money is canonical decimal TEXT and is never aggregated or cast in SQL (all arithmetic is exact bigint in application code).
money=$(grep -rniE "\b(sum|avg|cast)\s*\(" packages/db/src packages/db/migrations apps/api/src || true)
if [ -n "$money" ]; then echo "SQL aggregate/cast found (money must not be computed in SQL):"; echo "$money"; exit 1; fi
echo "no-legacy-db: OK (D1 is the only database; no SQL money arithmetic)"
