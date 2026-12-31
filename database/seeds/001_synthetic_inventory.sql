-- Synthetic development fixtures only. Never use real distributor inventory data.
INSERT OR IGNORE INTO users (id, display_name, status, role_id)
VALUES ('synthetic-user', 'Synthetic Staff', 'ACTIVE', 'role-staff');

INSERT OR IGNORE INTO devices (id, user_id, name, platform, status, public_key, registered_at)
VALUES ('synthetic-device', 'synthetic-user', 'Synthetic Android', 'ANDROID', 'ACTIVE', NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));

INSERT OR IGNORE INTO product_categories (id, name, description)
VALUES ('synthetic-category', 'Synthetic Domestic', 'Test fixture only');

INSERT OR IGNORE INTO cylinder_types (id, category_id, name, capacity_liters)
VALUES ('synthetic-cylinder', 'synthetic-category', 'Synthetic 14 kg', 14);

INSERT OR IGNORE INTO locations (id, code, name, location_type)
VALUES
  ('synthetic-outer', 'SYN-OUTER', 'Synthetic outer godown', 'OUTER_GODOWN'),
  ('synthetic-truck', 'SYN-TRUCK-1', 'Synthetic truck 1', 'TRUCK');

INSERT OR IGNORE INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity)
VALUES ('synthetic-outer', 'synthetic-cylinder', 'FILLED_GOOD', 10);

INSERT OR IGNORE INTO users (id, display_name, status, role_id)
VALUES ('synthetic-admin', 'Synthetic Administrator', 'ACTIVE', 'role-admin');

INSERT OR IGNORE INTO devices (id, user_id, name, platform, status, public_key, registered_at)
VALUES ('synthetic-admin-device', 'synthetic-admin', 'Synthetic Admin Web', 'WEB', 'ACTIVE', NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
