-- Relayer sequence coordination: the highest sequence number this system has handed to the network for the relayer account.
-- Not financial truth; only prevents tx_bad_seq between back-to-back submissions before the first is included.
CREATE TABLE relayer_state (
  name TEXT PRIMARY KEY,
  last_seq TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
