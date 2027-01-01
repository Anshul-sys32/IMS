PRAGMA foreign_keys = ON;

-- A ledger entry can be reversed at most once.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_single_reversal
  ON inventory_ledger(reversal_of_transaction_id)
  WHERE reversal_of_transaction_id IS NOT NULL;
