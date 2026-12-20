-- Clearing networks: organisations that agree to see each other's obligations and share settlement rooms.
CREATE TABLE networks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by_org TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE TABLE network_orgs (
  network_id TEXT NOT NULL REFERENCES networks (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('invited','active')),
  invited_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (network_id, org_id)
);
CREATE INDEX idx_network_orgs_org ON network_orgs (org_id, status);
-- A coordinating organisation shares one of its proposals with a network; participants of the plan then see it and approve for their own address only.
CREATE TABLE proposal_shares (
  org_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  network_id TEXT NOT NULL REFERENCES networks (id) ON DELETE CASCADE,
  shared_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, proposal_id, network_id),
  FOREIGN KEY (org_id, proposal_id) REFERENCES proposals (org_id, id) ON DELETE CASCADE
);
