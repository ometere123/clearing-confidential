-- Mutual obligation actions (both parties authorise one transaction), financial entities separate from workspace members,
-- and network membership that can end (leave / revoke) as well as begin.
CREATE TABLE joint_actions (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cancel','resolve_dispute')),
  obligation_id TEXT NOT NULL,
  obligation_version INTEGER NOT NULL,
  debtor TEXT NOT NULL,
  creditor TEXT NOT NULL,
  remaining TEXT NOT NULL,
  requests_json TEXT NOT NULL,                       -- unsigned auth requests, one per party
  entries_json TEXT NOT NULL DEFAULT '{}',           -- address -> sealed signed entry
  status TEXT NOT NULL CHECK (status IN ('COLLECTING','SUBMITTED','CONFIRMED','FAILED','EXPIRED')),
  tx_hash TEXT,
  ledger INTEGER,
  expires_ledger INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_joint_open ON joint_actions (contract_id, obligation_id, kind, obligation_version) WHERE status IN ('COLLECTING','SUBMITTED');
CREATE INDEX idx_joint_debtor ON joint_actions (debtor, status);
CREATE INDEX idx_joint_creditor ON joint_actions (creditor, status);

-- A financial entity is a Stellar address an organisation speaks for on-chain. It is NOT a workspace member: members operate the
-- workspace, entities are the parties to obligations. An entity becomes active only when the wallet that controls it consents.
CREATE TABLE org_entities (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  status TEXT NOT NULL CHECK (status IN ('pending','active','revoked')),
  requested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  PRIMARY KEY (org_id, address)
);
CREATE INDEX idx_entities_address ON org_entities (address, status);

-- Network membership can now end: an organisation leaves, an invitation is declined, or the creating organisation removes a member.
CREATE TABLE network_orgs_v2 (
  network_id TEXT NOT NULL REFERENCES networks (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('invited','active','left','declined','removed')),
  invited_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (network_id, org_id)
);
INSERT INTO network_orgs_v2 SELECT network_id, org_id, status, invited_by, created_at FROM network_orgs;
DROP TABLE network_orgs;
ALTER TABLE network_orgs_v2 RENAME TO network_orgs;
CREATE INDEX idx_network_orgs_org ON network_orgs (org_id, status);
