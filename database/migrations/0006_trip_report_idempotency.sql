-- Stable idempotency key for field return reports whose response may be lost during offline synchronization.
ALTER TABLE truck_trips ADD COLUMN return_report_id TEXT;
