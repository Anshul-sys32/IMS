PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  is_system_role INTEGER NOT NULL DEFAULT 0 CHECK (is_system_role IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  external_id TEXT UNIQUE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  role_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (role_id) REFERENCES roles(id)
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ANDROID','WINDOWS','WEB')),
  public_key TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','REVOKED','LOST')),
  registered_at TEXT,
  revoked_at TEXT,
  last_seen_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS device_enrollments (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  public_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING','USED','EXPIRED','REVOKED')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS product_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);

CREATE TABLE IF NOT EXISTS cylinder_types (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  name TEXT NOT NULL,
  capacity_liters INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  UNIQUE(category_id, name),
  FOREIGN KEY (category_id) REFERENCES product_categories(id)
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  location_type TEXT NOT NULL CHECK (location_type IN ('INNER_GODOWN','OUTER_GODOWN','TRUCK','TEMPORARY','PLANT','OTHER')),
  parent_location_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  FOREIGN KEY (parent_location_id) REFERENCES locations(id)
);

CREATE TABLE IF NOT EXISTS inventory_balances (
  location_id TEXT NOT NULL,
  cylinder_type_id TEXT NOT NULL,
  inventory_state TEXT NOT NULL CHECK (inventory_state IN ('FILLED_GOOD','EMPTY_GOOD','FILLED_DAMAGED','EMPTY_DAMAGED')),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (location_id, cylinder_type_id, inventory_state),
  FOREIGN KEY (location_id) REFERENCES locations(id),
  FOREIGN KEY (cylinder_type_id) REFERENCES cylinder_types(id)
);

CREATE TABLE IF NOT EXISTS inventory_ledger (
  transaction_id TEXT PRIMARY KEY,
  client_tx_id TEXT NOT NULL,
  payload_hash_sha256 TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  cylinder_type_id TEXT NOT NULL,
  inventory_state_before TEXT,
  inventory_state_after TEXT,
  source_location_id TEXT,
  destination_location_id TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  quantity_good_before INTEGER,
  quantity_good_after INTEGER,
  quantity_damaged_before INTEGER,
  quantity_damaged_after INTEGER,
  user_id TEXT NOT NULL,
  device_id TEXT,
  server_timestamp TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  client_timestamp TEXT NOT NULL,
  server_sequence INTEGER,
  reason TEXT,
  reference_type TEXT,
  reference_id TEXT,
  attachment_id TEXT,
  related_transaction_id TEXT,
  reversal_of_transaction_id TEXT,
  UNIQUE(client_tx_id),
  FOREIGN KEY (cylinder_type_id) REFERENCES cylinder_types(id),
  FOREIGN KEY (source_location_id) REFERENCES locations(id),
  FOREIGN KEY (destination_location_id) REFERENCES locations(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (device_id) REFERENCES devices(id),
  FOREIGN KEY (related_transaction_id) REFERENCES inventory_ledger(transaction_id),
  FOREIGN KEY (reversal_of_transaction_id) REFERENCES inventory_ledger(transaction_id)
);

CREATE TABLE IF NOT EXISTS plant_consignments (
  id TEXT PRIMARY KEY,
  challan_reference TEXT,
  invoice_reference TEXT,
  expected_filled_quantity INTEGER NOT NULL CHECK (expected_filled_quantity >= 0),
  received_filled_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_filled_quantity >= 0),
  empty_quantity_dispatched INTEGER NOT NULL DEFAULT 0 CHECK (empty_quantity_dispatched >= 0),
  rejected_damaged_quantity INTEGER NOT NULL DEFAULT 0 CHECK (rejected_damaged_quantity >= 0),
  discrepancy_quantity INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','EXPECTED','PARTIAL','RECEIVED','DISPUTED','CLOSED','CANCELLED')),
  dispatch_at TEXT,
  received_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS receipt_line_items (
  id TEXT PRIMARY KEY,
  consignment_id TEXT NOT NULL,
  cylinder_type_id TEXT NOT NULL,
  inventory_state TEXT NOT NULL CHECK (inventory_state IN ('FILLED_GOOD','EMPTY_GOOD','FILLED_DAMAGED','EMPTY_DAMAGED')),
  expected_quantity INTEGER NOT NULL DEFAULT 0 CHECK (expected_quantity >= 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  rejected_quantity INTEGER NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
  FOREIGN KEY (consignment_id) REFERENCES plant_consignments(id) ON DELETE CASCADE,
  FOREIGN KEY (cylinder_type_id) REFERENCES cylinder_types(id)
);

CREATE TABLE IF NOT EXISTS truck_trips (
  id TEXT PRIMARY KEY,
  trip_number TEXT NOT NULL UNIQUE,
  truck_location_id TEXT NOT NULL,
  driver_user_id TEXT NOT NULL,
  vehicle_reference TEXT,
  status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','IN_PROGRESS','AWAITING_RECONCILIATION','CLOSED','CANCELLED')),
  started_at TEXT,
  closed_at TEXT,
  FOREIGN KEY (truck_location_id) REFERENCES locations(id),
  FOREIGN KEY (driver_user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS truck_trip_inventory (
  trip_id TEXT NOT NULL,
  cylinder_type_id TEXT NOT NULL,
  quantity_taken INTEGER NOT NULL DEFAULT 0 CHECK (quantity_taken >= 0),
  quantity_sold INTEGER NOT NULL DEFAULT 0 CHECK (quantity_sold >= 0),
  unsold_filled_returned INTEGER NOT NULL DEFAULT 0 CHECK (unsold_filled_returned >= 0),
  good_empty_returned INTEGER NOT NULL DEFAULT 0 CHECK (good_empty_returned >= 0),
  damaged_empty_returned INTEGER NOT NULL DEFAULT 0 CHECK (damaged_empty_returned >= 0),
  missing_unreturned_empty INTEGER NOT NULL DEFAULT 0 CHECK (missing_unreturned_empty >= 0),
  discrepancy_quantity INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (trip_id, cylinder_type_id),
  FOREIGN KEY (trip_id) REFERENCES truck_trips(id) ON DELETE CASCADE,
  FOREIGN KEY (cylinder_type_id) REFERENCES cylinder_types(id)
);

CREATE TABLE IF NOT EXISTS physical_stock_counts (
  id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL,
  cylinder_type_id TEXT NOT NULL,
  inventory_state TEXT NOT NULL CHECK (inventory_state IN ('FILLED_GOOD','EMPTY_GOOD','FILLED_DAMAGED','EMPTY_DAMAGED')),
  counted_quantity INTEGER NOT NULL CHECK (counted_quantity >= 0),
  system_quantity INTEGER NOT NULL CHECK (system_quantity >= 0),
  variance_quantity INTEGER NOT NULL,
  counted_by TEXT NOT NULL,
  counted_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  approved_by TEXT,
  FOREIGN KEY (location_id) REFERENCES locations(id),
  FOREIGN KEY (cylinder_type_id) REFERENCES cylinder_types(id),
  FOREIGN KEY (counted_by) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS stock_adjustments (
  id TEXT PRIMARY KEY,
  physical_count_id TEXT,
  location_id TEXT NOT NULL,
  cylinder_type_id TEXT NOT NULL,
  inventory_state TEXT NOT NULL CHECK (inventory_state IN ('FILLED_GOOD','EMPTY_GOOD','FILLED_DAMAGED','EMPTY_DAMAGED')),
  adjustment_quantity INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','POSTED','REJECTED')),
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  posted_transaction_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (physical_count_id) REFERENCES physical_stock_counts(id),
  FOREIGN KEY (location_id) REFERENCES locations(id),
  FOREIGN KEY (cylinder_type_id) REFERENCES cylinder_types(id),
  FOREIGN KEY (requested_by) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id),
  FOREIGN KEY (posted_transaction_id) REFERENCES inventory_ledger(transaction_id)
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  storage_key TEXT NOT NULL UNIQUE,
  storage_bucket TEXT NOT NULL,
  file_name TEXT NOT NULL,
  content_type TEXT,
  byte_size INTEGER CHECK (byte_size >= 0),
  sha256 TEXT,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (uploaded_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  device_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  request_id TEXT,
  ip_address TEXT,
  outcome TEXT NOT NULL,
  details_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (actor_user_id) REFERENCES users(id),
  FOREIGN KEY (device_id) REFERENCES devices(id)
);

CREATE TABLE IF NOT EXISTS sync_transactions (
  client_tx_id TEXT PRIMARY KEY,
  transaction_id TEXT,
  device_id TEXT NOT NULL,
  payload_hash_sha256 TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ACCEPTED','REJECTED')),
  server_sequence INTEGER,
  rejection_code TEXT,
  rejection_reason TEXT,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  accepted_at TEXT,
  FOREIGN KEY (transaction_id) REFERENCES inventory_ledger(transaction_id),
  FOREIGN KEY (device_id) REFERENCES devices(id)
);

CREATE TABLE IF NOT EXISTS device_sync_cursors (
  device_id TEXT PRIMARY KEY,
  last_server_sequence INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (device_id) REFERENCES devices(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ledger_client_tx ON inventory_ledger(client_tx_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_ledger_payload ON inventory_ledger(client_tx_id, payload_hash_sha256);
CREATE INDEX IF NOT EXISTS idx_inventory_balance_lookup ON inventory_balances(location_id, cylinder_type_id, inventory_state);
CREATE INDEX IF NOT EXISTS idx_ledger_sequence ON inventory_ledger(server_sequence);
CREATE INDEX IF NOT EXISTS idx_ledger_location_type ON inventory_ledger(source_location_id, destination_location_id, cylinder_type_id);
CREATE INDEX IF NOT EXISTS idx_ledger_server_timestamp ON inventory_ledger(server_timestamp);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_server_sequence ON inventory_ledger(server_sequence) WHERE server_sequence IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_server_sequence ON sync_transactions(server_sequence) WHERE server_sequence IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sync_device_sequence ON sync_transactions(device_id, server_sequence);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_devices_user_status ON devices(user_id, status);

CREATE TRIGGER inventory_ledger_no_update
BEFORE UPDATE ON inventory_ledger
BEGIN
  SELECT RAISE(ABORT, 'inventory ledger entries are immutable');
END;

CREATE TRIGGER inventory_ledger_no_delete
BEFORE DELETE ON inventory_ledger
BEGIN
  SELECT RAISE(ABORT, 'inventory ledger entries are immutable');
END;

INSERT OR IGNORE INTO roles (id, name, description, is_system_role) VALUES
  ('role-master-admin', 'MASTER_ADMIN', 'Full platform and inventory administration', 1),
  ('role-admin', 'ADMIN', 'Inventory, reporting, and approval access', 1),
  ('role-staff', 'STAFF', 'Authorized godown operations', 1),
  ('role-driver', 'DRIVER', 'Assigned truck and reconciliation operations', 1);
