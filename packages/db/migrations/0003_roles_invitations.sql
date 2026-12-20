-- Treasury-approver role + invitations that the invitee must accept with their own wallet session.
CREATE TABLE members_v2 (
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','treasury_approver','accountant','reviewer')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, address)
);
INSERT INTO members_v2 (org_id, address, role, created_at) SELECT org_id, address, role, created_at FROM members;
DROP TABLE members;
ALTER TABLE members_v2 RENAME TO members;
CREATE INDEX idx_members_address ON members (address);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','treasury_approver','accountant','reviewer')),
  invited_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','revoked')),
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE UNIQUE INDEX idx_invitations_pending ON invitations (org_id, address) WHERE status = 'pending';
CREATE INDEX idx_invitations_address ON invitations (address, status);
