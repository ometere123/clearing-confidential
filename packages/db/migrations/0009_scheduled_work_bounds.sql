-- Durable scheduler cursor and indexes for bounded, resumable operational jobs.
CREATE TABLE scheduler_cursors (
  name TEXT PRIMARY KEY NOT NULL,
  cursor TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_chain_events_settlement_scan
  ON chain_events (contract_id, topic, event_id DESC);

CREATE INDEX idx_chain_obligations_reconcile
  ON chain_obligations (contract_id, id);

CREATE INDEX idx_pending_projection_queue
  ON pending_projection (contract_id, enqueued_at, subject);

CREATE INDEX idx_attempts_pending_scan
  ON execution_attempts (status, submitted_at, org_id, proposal_id);

CREATE INDEX idx_proposals_ready_scan
  ON proposals (org_id, id)
  WHERE status = 'READY' AND batch_id IS NOT NULL;
