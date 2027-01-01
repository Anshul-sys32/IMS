-- A single, atomically claimed return-report posting per trip prevents concurrent duplicate reports.
CREATE TABLE IF NOT EXISTS truck_trip_returns (
  report_id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('POSTING','POSTED')),
  details_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  device_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  posted_at TEXT,
  FOREIGN KEY (trip_id) REFERENCES truck_trips(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (device_id) REFERENCES devices(id)
);

CREATE INDEX IF NOT EXISTS idx_trip_return_status ON truck_trip_returns(status, created_at);
