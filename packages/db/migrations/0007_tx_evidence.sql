-- The settling transaction's own evidence (envelope, result, emitted events), captured when the execution binding was verified.
-- Soroban RPC only serves recent transactions (days), so proof bundles must be able to carry this evidence later. It is evidence, never truth:
-- bundle verifiers re-derive every claim from it and can re-confirm it against the chain.
CREATE TABLE tx_evidence (
  tx_hash TEXT PRIMARY KEY NOT NULL,
  ledger INTEGER NOT NULL,
  evidence_json TEXT NOT NULL,
  captured_at INTEGER NOT NULL
);
