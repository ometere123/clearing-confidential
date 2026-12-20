-- Clearing D1 schema v1. SQLite-compatible, forward-only.
-- Authority rule: Soroban is the only source of financial truth. Tables prefixed chain_ are
-- projections written solely by the reconciler from RPC data; they are public-by-nature (all of it
-- is already public on-chain) and carry no org data. Everything else is private, org-scoped intent
-- and coordination state. Money is canonical base-10 TEXT (i128 does not fit SQLite INTEGER);
-- NEVER aggregate or compare money in SQL.

PRAGMA foreign_keys = ON;

-- ============================ operational ============================
CREATE TABLE write_guard (v INTEGER NOT NULL);           -- batch abort primitive (see packages/db/src/guard.ts)

CREATE TABLE job_leases (
  name TEXT PRIMARY KEY NOT NULL,
  holder TEXT NOT NULL,
  expires_at INTEGER NOT NULL                            -- unix seconds
);

CREATE TABLE schema_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1');

-- ============================ chain projections (reconciler-only writes) ============================
CREATE TABLE chain_manifest (
  contract_id TEXT PRIMARY KEY NOT NULL,
  network_passphrase TEXT NOT NULL,
  token_id TEXT NOT NULL,
  wasm_hash TEXT,
  deployed_ledger INTEGER,
  recorded_at INTEGER NOT NULL
);

CREATE TABLE indexer_cursor (
  contract_id TEXT PRIMARY KEY NOT NULL,
  last_ledger INTEGER NOT NULL,
  last_event_id TEXT,
  gap_detected INTEGER NOT NULL DEFAULT 0 CHECK (gap_detected IN (0,1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE chain_events (
  event_id TEXT PRIMARY KEY NOT NULL,                    -- RPC event id: natural idempotency key
  contract_id TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  tx_hash TEXT NOT NULL,
  topic TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  ingested_at INTEGER NOT NULL
);
CREATE INDEX idx_chain_events_contract_ledger ON chain_events (contract_id, ledger, event_id);

CREATE TABLE chain_obligations (
  contract_id TEXT NOT NULL,
  id TEXT NOT NULL,                                      -- 64 hex
  version INTEGER NOT NULL,
  debtor TEXT NOT NULL,
  creditor TEXT NOT NULL,
  original_amount TEXT NOT NULL CHECK (original_amount GLOB '[0-9]*' AND original_amount NOT GLOB '*[^0-9]*' AND (original_amount = '0' OR original_amount NOT GLOB '0*') AND length(original_amount) <= 39),
  remaining TEXT NOT NULL CHECK (remaining GLOB '[0-9]*' AND remaining NOT GLOB '*[^0-9]*' AND (remaining = '0' OR remaining NOT GLOB '0*') AND length(remaining) <= 39),
  state TEXT NOT NULL CHECK (state IN ('Proposed','Accepted','Disputed','Rejected','Cancelled','Settled')),
  due INTEGER NOT NULL,
  partial_allowed INTEGER NOT NULL CHECK (partial_allowed IN (0,1)),
  priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 1000000),
  doc_commitment TEXT NOT NULL,
  created_ledger INTEGER NOT NULL,
  updated_ledger INTEGER NOT NULL,
  verified_ledger INTEGER NOT NULL,                      -- ledger at which this row was last confirmed against chain state
  PRIMARY KEY (contract_id, id)
);
CREATE INDEX idx_chain_obl_debtor ON chain_obligations (contract_id, debtor, state);
CREATE INDEX idx_chain_obl_creditor ON chain_obligations (contract_id, creditor, state);

CREATE TABLE chain_policies (
  contract_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  version INTEGER NOT NULL,
  max_debit TEXT NOT NULL CHECK (max_debit NOT GLOB '*[^0-9]*' AND length(max_debit) BETWEEN 1 AND 39),
  min_balance TEXT NOT NULL CHECK (min_balance NOT GLOB '*[^0-9]*' AND length(min_balance) BETWEEN 1 AND 39),
  min_receipt TEXT NOT NULL CHECK (min_receipt NOT GLOB '*[^0-9]*' AND length(min_receipt) BETWEEN 1 AND 39),
  valid_until_ledger INTEGER NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  verified_ledger INTEGER NOT NULL,
  PRIMARY KEY (contract_id, owner)
);

-- A receipt row cannot exist without chain evidence.
CREATE TABLE chain_receipts (
  contract_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  tx_hash TEXT NOT NULL CHECK (length(tx_hash) = 64),
  ledger INTEGER NOT NULL CHECK (ledger > 0),
  gross_discharge TEXT NOT NULL,
  cash_moved TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL,
  cert_hash TEXT NOT NULL,
  transfers_hash TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  verified_at INTEGER NOT NULL,
  PRIMARY KEY (contract_id, batch_id)
);
CREATE UNIQUE INDEX idx_chain_receipts_tx ON chain_receipts (tx_hash);

CREATE TABLE reconcile_discrepancies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  d1_json TEXT,
  chain_json TEXT,
  detected_at INTEGER NOT NULL
);
CREATE INDEX idx_discrepancies_contract ON reconcile_discrepancies (contract_id, detected_at);

-- ============================ tenancy (private, org-scoped) ============================
CREATE TABLE orgs (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind TEXT NOT NULL DEFAULT 'real' CHECK (kind IN ('real','demo')),   -- demo data is never mixed with real wallets
  created_at INTEGER NOT NULL
);

CREATE TABLE members (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','accountant','reviewer')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, address)
);
CREATE INDEX idx_members_address ON members (address);

CREATE TABLE challenges (
  nonce TEXT PRIMARY KEY NOT NULL,
  address TEXT NOT NULL,
  domain TEXT NOT NULL,
  message TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,                  -- sha256 of the opaque cookie token
  address TEXT NOT NULL,
  csrf_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_expiry ON sessions (expires_at);

CREATE TABLE idempotency_keys (
  org_id TEXT NOT NULL,
  key TEXT NOT NULL,
  request_sha256 TEXT NOT NULL,
  status_code INTEGER,
  response_json TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, key)
);

CREATE TABLE obligation_meta (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  contract_id TEXT NOT NULL,
  obligation_id TEXT NOT NULL,
  external_ref TEXT,
  counterparty_label TEXT,
  notes TEXT,
  doc_key TEXT,                                          -- R2 object key (org/{org}/{sha256})
  doc_sha256 TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, contract_id, obligation_id)
);

CREATE TABLE imports (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('STAGED','CONFIRMED','COMMITTED','FAILED')),
  row_count INTEGER NOT NULL,
  error_count INTEGER NOT NULL,
  rows_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, id)
);

CREATE TABLE snapshots (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  contract_id TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  snapshot_hash TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, snapshot_hash)
);

-- Proposal lifecycle. CONFIRMED is unreachable without chain evidence (see CHECK + trigger).
CREATE TABLE proposals (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','SOLVED','VERIFIED','COLLECTING_APPROVALS','READY','SUBMITTING','CONFIRMED','REJECTED','UNKNOWN','STALE','EXPIRED')),
  solve_status TEXT NOT NULL,
  result_json TEXT NOT NULL,
  plan_json TEXT,
  batch_id TEXT,
  cert_hash TEXT,
  expires_ledger INTEGER,
  verified_ok INTEGER NOT NULL DEFAULT 0 CHECK (verified_ok IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  tx_hash TEXT,
  evidence_ledger INTEGER,
  verified_at INTEGER,
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, snapshot_id) REFERENCES snapshots (org_id, id),
  CHECK (status <> 'CONFIRMED' OR (tx_hash IS NOT NULL AND length(tx_hash) = 64 AND evidence_ledger IS NOT NULL AND evidence_ledger > 0 AND verified_at IS NOT NULL))
);
CREATE INDEX idx_proposals_org_status ON proposals (org_id, status, created_at);
CREATE UNIQUE INDEX idx_proposals_batch ON proposals (org_id, batch_id) WHERE batch_id IS NOT NULL;

CREATE TRIGGER trg_proposals_confirmed_final
BEFORE UPDATE OF status ON proposals
WHEN OLD.status = 'CONFIRMED' AND NEW.status <> 'CONFIRMED'
BEGIN SELECT RAISE(ABORT, 'CONFIRMED is terminal'); END;

CREATE TRIGGER trg_proposals_plan_immutable
BEFORE UPDATE OF plan_json, batch_id, snapshot_id ON proposals
WHEN OLD.plan_json IS NOT NULL AND (NEW.plan_json IS NOT OLD.plan_json OR NEW.batch_id IS NOT OLD.batch_id OR NEW.snapshot_id <> OLD.snapshot_id)
BEGIN SELECT RAISE(ABORT, 'a plan is immutable: mutate by creating a new proposal'); END;

CREATE TABLE approvals (
  org_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  address TEXT NOT NULL,
  auth_entry_enc TEXT NOT NULL,                          -- AES-GCM envelope (org_id/proposal_id/address bound as AAD)
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, proposal_id, address),
  FOREIGN KEY (org_id, proposal_id) REFERENCES proposals (org_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_approvals_expiry ON approvals (expires_at);

CREATE TABLE execution_attempts (
  org_id TEXT NOT NULL,
  id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  tx_hash TEXT NOT NULL CHECK (length(tx_hash) = 64),    -- computed from the signed envelope BEFORE submission (write-ahead)
  status TEXT NOT NULL CHECK (status IN ('SUBMITTING','PENDING','CONFIRMED','FAILED','UNKNOWN')),
  error TEXT,
  submitted_at INTEGER,
  resolved_at INTEGER,
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, idempotency_key),
  UNIQUE (tx_hash),
  FOREIGN KEY (org_id, proposal_id) REFERENCES proposals (org_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_attempts_proposal ON execution_attempts (org_id, proposal_id, status);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_org ON audit_log (org_id, id);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
