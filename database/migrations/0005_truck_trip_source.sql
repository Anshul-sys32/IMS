-- Field dispatches retain their originating outer godown so returns always reconcile to the correct location.
ALTER TABLE truck_trips ADD COLUMN source_location_id TEXT REFERENCES locations(id);

CREATE INDEX IF NOT EXISTS idx_truck_trip_driver_status
ON truck_trips(driver_user_id, status, started_at);
