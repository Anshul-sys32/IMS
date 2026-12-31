PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS server_sequence (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value INTEGER NOT NULL CHECK (value >= 0)
);

INSERT OR IGNORE INTO server_sequence (id, value) VALUES (1, 0);

UPDATE server_sequence
SET value = (
  SELECT COALESCE(MAX(sequence_value), 0)
  FROM (
    SELECT server_sequence AS sequence_value FROM inventory_ledger WHERE server_sequence IS NOT NULL
    UNION ALL
    SELECT server_sequence AS sequence_value FROM sync_transactions WHERE server_sequence IS NOT NULL
  )
)
WHERE id = 1;
