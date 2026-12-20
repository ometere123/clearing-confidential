-- Crash-consistent indexing: the event cursor and the set of obligations/policies that still need a chain re-read are persisted in the SAME
-- D1 batch, so a process that dies right after the cursor advances still has a durable to-do list.
CREATE TABLE pending_projection (
  contract_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('obligation','policy')),
  subject TEXT NOT NULL,
  enqueued_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  PRIMARY KEY (contract_id, kind, subject)
);
