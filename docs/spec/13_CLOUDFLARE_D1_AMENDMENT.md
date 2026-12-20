# Amendment A1 — Cloudflare Workers + D1 replaces Supabase/PostgreSQL

Version 1.1 | Authored 13 Dec 2026 (planning, pre-window) | Supersedes every conflicting database/backend statement in documents 04, 06, 07, 09, 10, 11, 12 and env.example. All product, security, optimization, UI and competition requirements are unchanged.

## 1. Decision

| Concern | Before | Now |
|---|---|---|
| Database | PostgreSQL / Supabase | **Cloudflare D1 only** (SQLite). No other database is introduced. |
| Backend API | Next.js route handlers on Vercel | **Cloudflare Worker with Hono** (`apps/api`), native D1 binding, no ORM that hides transaction semantics |
| Event indexing / reconciliation | authorized cron + worker | **Cloudflare Cron Triggers** (`scheduled()` handler) with D1 job leases |
| Settlement coordination | DB row locks | **Durable Objects only for proposal execution single-flight** (and sponsor sequence, if sponsorship is enabled). Everything else needs none. |
| Private invoice documents | Supabase storage (implicit) | **Cloudflare R2** (private, Worker-mediated) |
| Frontend | Next.js on Vercel | unchanged: **Next.js on Vercel**; no financial logic, no DB access |
| Authority for money | Soroban | unchanged: **Soroban is the sole authority** |

### Honest platform note
Cloudflare requires new Durable Object classes to be SQLite-backed (`new_sqlite_classes`). That storage is used only as private coordination scratch (a lock and the in-flight tx hash, mirrored write-ahead into D1). It is not an application database, holds no business state, and is lost-safe: if wiped, D1 + chain reconcile everything. This is disclosed in the README; it is not a second system of record.

## 2. Chain-authority invariant (replaces "DB is coordination only")

1. D1 never declares an obligation discharged, a settlement confirmed, a balance, or a policy active. Those facts exist only as `chain_*` projections written by the **reconciler**, which derives them from Soroban RPC (`getEvents`, `getTransaction`, contract simulation reads).
2. API handlers can write only *intent* rows (draft proposals, approval blobs, execution attempts, metadata). No handler has a code path that writes `chain_*` columns or sets a proposal `CONFIRMED`. Enforced structurally: `packages/db` exports `intentRepo(orgId)` to handlers and `chainWriter()` only to `apps/api/src/reconcile/*`; an ESLint boundary rule and a test fail the build on any other import.
3. Defense in depth in SQL: `CHECK`s/triggers reject `status='CONFIRMED'` or `chain_state IN ('settled','accepted',…)` unless `evidence_tx_hash`, `evidence_ledger` and `verified_at` are non-null. Documented limit: anyone with raw D1 write access could forge those columns. Therefore every UI proof view and `/v1/verify` **re-derives from RPC** and labels D1 content "cached, unverified" until it does. A D1 row alone is never proof.
4. Reconciliation always lets chain win: on any mismatch the D1 projection is overwritten from chain state and a `reconcile_discrepancies` row is appended. No reverse direction exists.
5. Timeout after submit => `UNKNOWN`, resolved only by `getTransaction(hash)` or by contract receipt read (`get_receipt(batch_id)`).

## 3. Repository changes

```
apps/web/            Next.js on Vercel; calls /v1/* only (Vercel rewrite -> Worker); no secrets, no DB
apps/api/            Hono Worker: routes, auth, scheduled() indexer/reconciler, DO classes, R2 access
  src/routes/ src/reconcile/ src/do/ src/lib/ wrangler.jsonc
packages/db/         migrations/*.sql, typed repositories, tenant-scoped accessors, schema checksum
(no supabase/, no DATABASE_URL, no pg, no Prisma/Drizzle-PG)
```
`wrangler.jsonc` declares: `d1_databases` (binding `DB`), `r2_buckets` (binding `DOCS`, only if documents feature ships), `durable_objects` + `migrations` with `new_sqlite_classes`, `triggers.crons`, `compatibility_flags: ["nodejs_compat"]`, vars (public only). Secrets via `wrangler secret put`. Exact `wrangler`, `hono`, `@cloudflare/vitest-pool-workers` versions are chosen at G0 against then-current releases and pinned in an ADR.

## 4. D1 engineering rules

**Platform limits (verified in Cloudflare docs 13 Dec 2026, re-verify at G0):** 100 bound parameters per query; 100 KB per SQL statement; 2 MB max row/string; 1000 queries per Worker invocation (Paid) / 50 (Free), where one `db.batch()` counts as one; each database is single-threaded (throughput = 1/query duration); 10 GB per database, not increasable; 30 s max query; local dev via Miniflare/`wrangler dev --local`.

1. **Money.** Amounts are `TEXT` canonical base-10 integer strings (i128 does not fit SQLite INTEGER). Column `CHECK (amt GLOB '[0-9]*' AND amt NOT GLOB '*[^0-9]*' AND (amt='0' OR amt NOT GLOB '0*') AND length(amt)<=39)`; the repository additionally enforces `0 <= v <= i128::MAX` via BigInt. **No SQL arithmetic, `SUM`, `AVG`, `CAST`, or numeric comparison on money, ever** (SQLite would coerce to float or overflow int64). All arithmetic is BigInt in TypeScript or checked i128 in Rust. A lint rule rejects SQL text containing `SUM(`/`CAST(` against money columns; a property test round-trips 10,000 random values including 0, 1, 2^63±1, 2^127−1 through D1 and asserts bit-exact equality.
2. **Atomicity.** D1 Worker API has no interactive transactions. All multi-row writes use `db.batch([...])` (atomic, rolled back on any failed statement). Never emulate transactions with sequential `run()` calls.
3. **Conditional writes in a batch (optimistic locking).** Pattern: `UPDATE t SET …, version=version+1 WHERE id=? AND org_id=? AND version=?;` followed by `INSERT INTO write_guard(v) SELECT CASE WHEN changes()=1 THEN 1 END;` where `write_guard.v INTEGER NOT NULL`. A zero-row update yields NULL, violates NOT NULL, and aborts the entire batch. The API maps this to `STALE_VERSION`. This pattern is verified by tests against local D1 **and** the deployed D1 before being relied on.
4. **Idempotent writes.** Every mutating endpoint requires `Idempotency-Key`. Table `idempotency_keys(org_id, key, request_sha256, status, response_json, created_at)` with `UNIQUE(org_id, key)`; first write uses `INSERT … ON CONFLICT DO NOTHING` inside the same batch as the effect. Same key + different request hash => 422 `IDEMPOTENCY_MISMATCH`. Chain-derived rows use natural keys (`event_id`, `batch_id`, `(contract_id, obligation_id)`) with `ON CONFLICT DO NOTHING/UPDATE WHERE excluded.ledger >= ledger`.
5. **Parameter and statement limits.** Bulk inserts chunk at ≤ 90 parameters per statement and ≤ 500 statements per batch; CSV import (up to the documented row cap) is staged then committed in chunked batches under one import ID, resumable and idempotent. Tests insert 5,000 rows and assert none of the platform limits is hit.
6. **Indexes and query discipline.** Every query path has a named index; a test runs `EXPLAIN QUERY PLAN` on each repository query and fails on `SCAN` of a large table. Pagination is keyset, never OFFSET. Hot reads assert `meta.rows_read` ≤ documented bound. Because a D1 database is single-threaded, no handler runs an unbounded query; long work is chunked across cron invocations.
7. **Tenant isolation (D1 has no RLS).** Every private table has `org_id NOT NULL` and composite keys `(org_id, id)`; foreign keys include `org_id`, making cross-org references unrepresentable. Handlers receive only `scoped(orgId)` repositories; raw `env.DB` is importable solely from `packages/db` and `reconcile/`. Chain-derived tables (`chain_obligations`, `chain_events`, `chain_policies`, `chain_receipts`) are public-by-nature and carry no org data; private metadata joins to them by id inside the org scope. Tests I41/I42 attempt cross-org read/write/enumeration on every route.
8. **Migrations.** `packages/db/migrations/NNNN_description.sql`, applied with `wrangler d1 migrations apply` (local and remote), forward-only, idempotent in CI by applying to an empty DB and to the previous release's DB. A committed `schema.sha256` is regenerated from `sqlite_master` and compared in CI (drift fails). `STRICT` tables and `PRAGMA foreign_keys` behaviour are verified on actual D1 at G0 before use; SQLite `ALTER TABLE` limits are respected (table-rebuild migrations tested with data). Seeds are separate from migrations and never run remotely.
9. **Timestamps/ids.** Ledger sequence is the time authority for protocol facts; wall-clock ISO-8601 UTC text only for operational fields. IDs are random 128-bit or content hashes, never autoincrement exposed publicly.
10. **Secrets and PII.** No signing secrets in D1. Approval entries (signed auth entries) are non-secret but sensitive: stored with envelope encryption using a Worker secret key (AES-GCM, per-row nonce, `org_id` in AAD), deleted on expiry by cron. Logs exclude bodies.
11. **Sessions/auth.** Wallet challenge: `challenges(nonce UNIQUE, address, domain, expires_at, consumed_at)`; verify consumes atomically via the guard pattern. Session token is 256-bit random, only its SHA-256 stored; cookie `HttpOnly; Secure; SameSite=Lax`, issued on the first-party origin via Vercel rewrite of `/v1/*` to the Worker (no cross-site cookies, CORS closed). CSRF: Origin check + double-submit token on mutations. Private-read auth never authorizes chain actions.
12. **Rate limiting.** Use the Workers Rate Limiting binding or Cloudflare rules if available on the account tier (verify); if not, a coarse fixed-window D1 counter keyed per IP/org with documented write-cost. Never claim limits that were not tested.

## 5. Indexing and reconciliation on Cron Triggers

- `triggers.crons = ["* * * * *"]` for both Clearing Workers. The dispatcher uses the scheduled UTC timestamp: index and resolve pending transactions each minute; reconcile at minutes divisible by 10; expire approvals and run housekeeping at minute 17. Keep explicit dispatch support for dedicated `*/10 * * * *` and `17 * * * *` expressions if spare account cron slots become available. The account's five live trigger slots were occupied, so separate triggers were not deployable without changing another Worker.
- **Lease.** Cron invocations can overlap or be delayed; `job_leases(name PRIMARY KEY, holder, expires_at)` is taken by compare-and-set in a guarded batch. Loser exits. No DO required.
- **Indexer.** Cursor row `indexer_cursor(contract_id, network_passphrase_hash, last_ledger, last_event_id)`. Each minute run: `getEvents` from cursor for the manifest contract and token, bounded to two pages of 50 events; insert events `ON CONFLICT(event_id) DO NOTHING`; advance cursor in the same batch as the inserts. Idempotent replay and duplicates are no-ops (I33). Pending transaction resolution is bounded to five attempts and two READY proposals per run.
- **Gap and retention handling.** If `cursor.last_ledger` is older than RPC's oldest retained ledger, record `GAP` and rebuild affected state from contract reads (`get_obligation`, `get_policy`, `get_receipt`); history older than retention is shown "partial", never synthesized.
- **Reconciler.** On scheduled UTC minutes divisible by ten, inspect at most ten projected obligations/policies per invocation using a persisted round-robin cursor; read chain truth, repair projections and append discrepancies. The bounded reconciliation runs in the same invocation as minute indexing because the account cron limit is full. Eligible-snapshot generation requires projection `verified_ledger` within N ledgers of tip or performs a live read, otherwise `STALE_PROJECTION`.
- **Local test.** `wrangler dev --test-scheduled` and `GET /cdn-cgi/local/scheduled?cron=…`, plus Vitest invoking `scheduled()` with a mocked RPC server and a real Quickstart localnet in integration.
- **Manual trigger.** `POST /v1/admin/reconcile` guarded by `CRON_SECRET` header (constant-time compare), rate limited.

## 6. Durable Objects (only where genuinely required)

`ProposalCoordinator` keyed by proposal ID, used for exactly: (a) serializing approval-entry acceptance for one proposal, (b) single-flight `execute`: write-ahead `execution_attempts` row in D1 (status `SUBMITTING`, tx hash computed from the signed XDR before send) → submit once → record result. Duplicate/concurrent execute calls return the in-flight attempt. (c) If fee sponsorship is enabled: `SponsorSequencer` singleton serializing the sponsor account sequence number. No other DOs. Acceptance test (I32/I31): 20 concurrent executes ⇒ exactly one network submission and one tx hash; kill the DO mid-flight ⇒ reconciler resolves by hash with no double submit. If this cannot be demonstrated, the DO is removed rather than claimed.

## 7. R2 (private invoice documents)

Optional attachment per obligation. Object key `org/{org_id}/{sha256}`; private bucket, no public URL; only the Worker reads/writes after auth + org check; size/type caps; SHA-256 computed server-side and compared to the on-chain document commitment before accepting; downloads streamed through the Worker with short-lived signed tokens; delete-on-request path. No document content in D1 or on chain. Not claimed as confidential storage beyond Cloudflare's server-side encryption.

## 8. Solver placement
Rust solver compiled to WASM runs inside the Worker if measured instantiate size/CPU fit current Worker limits (measured at G2, recorded); otherwise bounded instances are solved in the browser (WASM) and the Worker only stores/validates canonical snapshot hashes and verifies certificates with the independent TS checker. Resource limits return `UNKNOWN/FEASIBLE_ONLY`, never false infeasible/optimal. `@stellar/stellar-sdk` under `nodejs_compat` on Workers is verified at G0; fallback is `@stellar/stellar-base` + `fetch` JSON-RPC.

## 9. Local, CI and deployment

- **Local:** `pnpm dev` → `wrangler dev` (apps/api, local D1 persisted under `.wrangler/state`, ignored by git) + `next dev`; `pnpm db:migrate:local`; Stellar Quickstart Docker for chain. `pnpm test:api` uses `@cloudflare/vitest-pool-workers` against real Miniflare D1/DO/R2 bindings.
- **CI:** adds `d1-migrations` (empty + upgrade path + schema checksum), `api-tests` (workerd), `explain-plans`, `tenant-isolation`, `no-legacy-db` (fails if the repo contains `supabase`, `postgres`, `pg`, `DATABASE_URL`, `@supabase/*`, `prisma`, `drizzle-orm/pg-core`; allow-list: `docs/submission/ORIGINALITY_AND_TIMELINE.md` and ADR docs that record the removal). Remote deploy job is manual/`main` only with `CLOUDFLARE_API_TOKEN` (least-privilege: Workers Scripts, D1, R2 edit on one account) and never runs on fork PRs.
- **Deploy script** `scripts/deploy-cloudflare.sh` (idempotent): preflight (authenticated, account id, no mainnet), `wrangler d1 create` if absent, remote migrations, secrets via prompt/CI secrets, `wrangler deploy`, smoke test `/v1/health` and a scheduled-handler dry run, record Worker version ID and D1 database ID in `deployments/manifest.json`. Vercel deploy afterwards with `NEXT_PUBLIC_API_ORIGIN` / rewrite target.
- **Recovery:** D1 Time Travel for operational mistakes; `wrangler d1 export` snapshots are optional archives. Because chain is authoritative, total D1 loss is recoverable by re-indexing within RPC retention plus reconciling live contract state; private metadata (org membership, off-chain invoice metadata, approvals) would be lost — documented and tested in a "wipe D1 and reconcile" drill.

## 10. New and changed acceptance tests

Added to the 06 matrix:

| ID | Test | Expected |
|---|---|---|
| I41 | cross-org read/write/enumeration on every route and repository | reject; no rows leaked |
| I42 | composite FK: cross-org reference insert | impossible at schema level |
| I43 | money round-trip through D1 incl. 2^127−1, leading zeros, signs, whitespace | exact or reject by CHECK |
| I44 | SQL-side aggregate/cast on money | lint/CI fails |
| I45 | optimistic-lock batch with stale version | whole batch rolled back, `STALE_VERSION` |
| I46 | duplicate request with same/different idempotency key and body | same response / 422; one effect |
| I47 | D1 row marked CONFIRMED without chain evidence | SQL rejects; verifier/UI reject forged evidence columns |
| I48 | indexer: duplicates, reorder, gap, cursor older than retention, RPC outage | idempotent, gap flagged, no synthesis |
| I49 | overlapping cron invocations | exactly one holds the lease |
| I50 | 20 concurrent `execute` calls, DO killed mid-flight | one submission; reconciled by hash |
| I51 | wipe D1 then reconcile | projections rebuilt from chain; private data loss reported honestly |
| I52 | bulk import above 100-parameter/statement limits | chunked, resumable, no partial state under one import ID |

## 11. Window gating and provenance
The scored build window is reported as opening 14 Dec 2026 16:00 UTC (official DoraHacks rules were unreachable from the planning environment on 13 Dec; confirm in a browser). This amendment is planning only and is disclosed as such. Repository code, commits, Cloudflare resources and deployments begin after the window opens, and original git timestamps are never altered.

## 12. Removal checklist (done = grep clean + CI `no-legacy-db` green)
Supabase client/CLI/RLS/auth/storage; PostgreSQL connection strings and pooling; `DATABASE_URL`; Prisma/Drizzle-pg; pg-specific SQL (`SERIAL`, `jsonb`, `uuid-ossp`, `ON CONFLICT … RETURNING` assumptions, `SELECT … FOR UPDATE`, advisory locks); docker-compose Postgres; Vercel serverless API routes holding business logic (`apps/web` keeps only static/rendering and a thin rewrite).
