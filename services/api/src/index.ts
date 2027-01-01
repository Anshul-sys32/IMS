import { Hono } from 'hono';
import {
  syncBatchSchema,
  consignmentCreateSchema,
  stockCountSchema,
  stockAdjustmentSchema,
  reversalSchema
} from '../../../packages/api-contracts/src/index.js';
import { D1InventoryRepository } from './d1-inventory.js';
import { canonicalPayloadHash, InventoryService } from './inventory.js';
import { hasPermission, parseP256PublicJwk, resolveBearerIdentity, sha256Hex, verifyP256Signature, type Role } from './auth.js';
import { z } from 'zod';

interface Env {
  DB: D1Database;
  ATTACHMENTS: R2Bucket;
  ENVIRONMENT: string;
  CORS_ALLOWED_ORIGINS?: string;
  ATTACHMENTS_BUCKET_NAME?: string;
}

const app = new Hono<{ Bindings: Env }>();

app.use('*', async (context, next) => {
  context.header('x-content-type-options', 'nosniff');
  context.header('referrer-policy', 'no-referrer');
  context.header('x-frame-options', 'DENY');
  const origin = context.req.header('origin');
  const allowed = (context.env.CORS_ALLOWED_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    context.header('access-control-allow-origin', origin);
    context.header('vary', 'Origin');
  }
  if (context.req.method === 'OPTIONS') {
    context.header('access-control-allow-methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    context.header('access-control-allow-headers', 'Authorization,Content-Type,X-Device-Id,X-Request-Id');
    context.header('access-control-max-age', '600');
    return context.body(null, 204);
  }
  await next();
});

app.get('/health', context => context.json({ status: 'ok', service: 'ims-api' }));
app.get('/api/v1/health', context => context.json({ status: 'ok', apiVersion: 'v1' }));

app.get('/api/v1/me', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity) return context.json({ error: { code: 'UNAUTHENTICATED', message: 'A valid bearer session is required.' } }, 401);
  const user = await context.env.DB.prepare(`
    SELECT u.id, u.display_name, r.name AS role, u.status
    FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?
  `).bind(identity.userId).first();
  if (!user) return context.json({ error: { code: 'USER_NOT_FOUND', message: 'The authenticated user no longer exists.' } }, 404);
  return context.json({ user, device_id: identity.deviceId });
});

app.get('/api/v1/activity', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || (!hasPermission(identity.role, 'audit:read') && identity.role !== 'STAFF' && identity.role !== 'DRIVER')) return context.json({ error: { code: 'FORBIDDEN', message: 'Activity access is not permitted.' } }, 403);
  const limit = Math.min(Math.max(Number(context.req.query('limit') ?? 100), 1), 200);
  const ownOnly = identity.role === 'STAFF' || identity.role === 'DRIVER';
  const ledgerRows = ownOnly
    ? await context.env.DB.prepare(`SELECT l.transaction_id AS event_id, l.transaction_type, l.cylinder_type_id, l.source_location_id, l.destination_location_id, l.quantity, l.inventory_state_before, l.inventory_state_after, l.server_timestamp, l.client_timestamp, l.reason, u.id AS actor_user_id, u.display_name AS actor_name, r.name AS actor_role, 'LEDGER' AS event_source FROM inventory_ledger l JOIN users u ON u.id = l.user_id JOIN roles r ON r.id = u.role_id WHERE l.user_id = ? ORDER BY l.server_timestamp DESC LIMIT ?`).bind(identity.userId, limit).all()
    : await context.env.DB.prepare(`SELECT l.transaction_id AS event_id, l.transaction_type, l.cylinder_type_id, l.source_location_id, l.destination_location_id, l.quantity, l.inventory_state_before, l.inventory_state_after, l.server_timestamp, l.client_timestamp, l.reason, u.id AS actor_user_id, u.display_name AS actor_name, r.name AS actor_role, 'LEDGER' AS event_source FROM inventory_ledger l JOIN users u ON u.id = l.user_id JOIN roles r ON r.id = u.role_id ORDER BY l.server_timestamp DESC LIMIT ?`).bind(limit).all();
  const auditRows = ownOnly
    ? await context.env.DB.prepare(`SELECT a.id AS event_id, a.action AS transaction_type, NULL AS cylinder_type_id, NULL AS source_location_id, NULL AS destination_location_id, NULL AS quantity, NULL AS inventory_state_before, NULL AS inventory_state_after, a.created_at AS server_timestamp, a.created_at AS client_timestamp, a.details_json AS reason, u.id AS actor_user_id, COALESCE(u.display_name, 'Unknown user') AS actor_name, r.name AS actor_role, 'AUDIT' AS event_source FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN roles r ON r.id = u.role_id WHERE a.actor_user_id = ? ORDER BY a.created_at DESC LIMIT ?`).bind(identity.userId, limit).all()
    : await context.env.DB.prepare(`SELECT a.id AS event_id, a.action AS transaction_type, NULL AS cylinder_type_id, NULL AS source_location_id, NULL AS destination_location_id, NULL AS quantity, NULL AS inventory_state_before, NULL AS inventory_state_after, a.created_at AS server_timestamp, a.created_at AS client_timestamp, a.details_json AS reason, u.id AS actor_user_id, COALESCE(u.display_name, 'Unknown user') AS actor_name, r.name AS actor_role, 'AUDIT' AS event_source FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN roles r ON r.id = u.role_id ORDER BY a.created_at DESC LIMIT ?`).bind(limit).all();
  const activity = [...ledgerRows.results, ...auditRows.results] as Array<Record<string, unknown>>;
  activity.sort((left, right) => Date.parse(String(right.server_timestamp)) - Date.parse(String(left.server_timestamp)));
  return context.json({ activity: activity.slice(0, limit) });
});

app.post('/api/v1/sync/transactions', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity) {
    return context.json({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'A valid bearer session is required.',
        request_id: context.res.headers.get('x-request-id')
      }
    }, 401);
  }
  const deviceId = identity.deviceId;
  if (!hasPermission(identity.role, 'inventory:submit')) {
    return context.json({ error: { code: 'FORBIDDEN', message: 'Inventory submission is not permitted for this role.', request_id: context.res.headers.get('x-request-id') } }, 403);
  }
  if (identity.role === 'DRIVER' || identity.role === 'STAFF') {
    return context.json({ error: { code: 'TRIP_WORKFLOW_REQUIRED', message: 'Field staff must use assigned-trip dispatch and return workflows. Generic stock transfers and adjustments are disabled.', request_id: context.res.headers.get('x-request-id') } }, 403);
  }

  const parsed = syncBatchSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) {
    return context.json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'The request payload is invalid.',
        details: parsed.error.flatten(),
        request_id: context.res.headers.get('x-request-id')
      }
    }, 400);
  }

  const repository = new D1InventoryRepository(context.env.DB);
  const service = new InventoryService(repository);
  const results = [];

  for (const transaction of parsed.data.transactions) {
    const locationIds = [transaction.source_location_id, transaction.destination_location_id].filter((value): value is string => Boolean(value));
    let locationError: string | null = null;
    for (const locationId of locationIds) {
      const location = await context.env.DB.prepare('SELECT location_type, active FROM locations WHERE id = ?')
        .bind(locationId).first<{ location_type: string; active: number }>();
      if (!location || location.active !== 1) {
        locationError = 'Every inventory movement must reference an active location.';
        break;
      }
      if (identity.role === 'STAFF' && location.location_type !== 'OUTER_GODOWN') {
        locationError = 'Staff transactions are restricted to active outer-godown locations.';
        break;
      }
    }
    if (locationError || locationIds.length === 0) {
      results.push({ client_tx_id: transaction.client_tx_id, state: 'REJECTED', code: identity.role === 'STAFF' ? 'OUTER_GODOWN_SCOPE_ONLY' : 'INVALID_LOCATION', reason: locationError ?? 'At least one valid inventory location is required.' });
      continue;
    }
    if (transaction.transaction_type === 'RECEIPT' && !hasPermission(identity.role, 'inventory:approve')) {
      results.push({ client_tx_id: transaction.client_tx_id, state: 'REJECTED', code: 'RECEIPT_NOT_PERMITTED', reason: 'Only an administrator can record a stock receipt.' });
      continue;
    }
    const serverHash = await canonicalPayloadHash(transaction);
    if (transaction.payload_hash !== serverHash) {
      await repository.submitRejected(
        transaction.client_tx_id,
        serverHash,
        deviceId,
        'PAYLOAD_HASH_MISMATCH',
        'The submitted payload hash does not match the server-computed canonical payload.'
      );
      results.push({
        client_tx_id: transaction.client_tx_id,
        state: 'REJECTED',
        code: 'PAYLOAD_HASH_MISMATCH',
        reason: 'The submitted payload hash does not match the server-computed canonical payload.'
      });
      continue;
    }

    const result = await service.submit({ ...transaction, payload_hash: serverHash }, deviceId);
    results.push({ client_tx_id: transaction.client_tx_id, ...result });
  }

  const accepted = results.filter(result => result.state === 'ACCEPTED').length;
  await context.env.DB.batch(results.map(result => context.env.DB.prepare(`
    INSERT INTO audit_logs (
      id, actor_user_id, device_id, action, entity_type, entity_id,
      request_id, outcome, details_json
    ) VALUES (?, ?, ?, 'SYNC_TRANSACTION', 'inventory_transaction', ?, ?, ?, ?)
  `).bind(
    crypto.randomUUID(), identity.userId, deviceId,
    'client_tx_id' in result ? result.client_tx_id : null,
    context.res.headers.get('x-request-id'),
    result.state === 'ACCEPTED' ? 'ACCEPTED' : 'REJECTED',
    JSON.stringify(result)
  )));
  return context.json({
    accepted,
    rejected: results.length - accepted,
    results
  });
});

app.get('/api/v1/locations', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:read')) return context.json({ error: { code: 'FORBIDDEN', message: 'Inventory access is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const result = identity.role === 'STAFF'
    ? await context.env.DB.prepare(`
        SELECT id, code, name, location_type, parent_location_id, active
        FROM locations WHERE active = 1 AND location_type = 'OUTER_GODOWN' ORDER BY code
      `).all()
    : await context.env.DB.prepare(`
        SELECT id, code, name, location_type, parent_location_id, active
        FROM locations WHERE active = 1 ORDER BY code
      `).all();
  return context.json({ locations: result.results });
});

app.get('/api/v1/cylinder-types', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:read')) return context.json({ error: { code: 'FORBIDDEN', message: 'Inventory access is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const result = await context.env.DB.prepare(`
    SELECT ct.id, ct.name, ct.capacity_liters, ct.category_id,
           pc.name AS category_name
    FROM cylinder_types ct
    JOIN product_categories pc ON pc.id = ct.category_id
    WHERE ct.active = 1 ORDER BY pc.name, ct.name
  `).all();
  return context.json({ cylinder_types: result.results });
});

app.get('/api/v1/inventory/balances', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:read')) return context.json({ error: { code: 'FORBIDDEN', message: 'Inventory access is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const locationId = context.req.query('location_id');
  if (identity.role === 'STAFF') {
    if (locationId) {
      const location = await context.env.DB.prepare(`SELECT id FROM locations WHERE id = ? AND active = 1 AND location_type = 'OUTER_GODOWN'`).bind(locationId).first();
      if (!location) return context.json({ error: { code: 'FORBIDDEN', message: 'Staff may only view outer-godown balances.', request_id: context.res.headers.get('x-request-id') } }, 403);
    }
    const result = locationId
      ? await context.env.DB.prepare(`SELECT * FROM inventory_balances WHERE location_id = ? ORDER BY cylinder_type_id, inventory_state`).bind(locationId).all()
      : await context.env.DB.prepare(`SELECT * FROM inventory_balances WHERE location_id IN (SELECT id FROM locations WHERE location_type = 'OUTER_GODOWN' AND active = 1) ORDER BY location_id, cylinder_type_id, inventory_state`).all();
    return context.json({ balances: result.results });
  }
  const result = locationId
    ? await context.env.DB.prepare(`SELECT * FROM inventory_balances WHERE location_id = ? ORDER BY cylinder_type_id, inventory_state`).bind(locationId).all()
    : await context.env.DB.prepare(`SELECT * FROM inventory_balances ORDER BY location_id, cylinder_type_id, inventory_state`).all();
  return context.json({ balances: result.results });
});

app.post('/api/v1/inventory/transfers', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:submit') || identity.role === 'STAFF' || identity.role === 'DRIVER') {
    return context.json({ error: { code: 'FORBIDDEN', message: 'Only administrators can transfer stock between godowns.' } }, 403);
  }
  const schema = z.object({
    source_location_id: z.string().min(1),
    destination_location_id: z.string().min(1),
    cylinder_type_id: z.string().min(1),
    inventory_state: z.enum(['FILLED_GOOD','EMPTY_GOOD','FILLED_DAMAGED','EMPTY_DAMAGED']),
    quantity: z.number().int().positive(),
    note: z.string().max(1000).optional()
  }).refine(value => value.source_location_id !== value.destination_location_id);
  const parsed = schema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid stock transfer.', details: parsed.error.flatten() } }, 400);
  const locations = await context.env.DB.prepare("SELECT id, location_type FROM locations WHERE id IN (?, ?) AND active = 1")
    .bind(parsed.data.source_location_id, parsed.data.destination_location_id).all<{ id: string; location_type: string }>();
  if (locations.results.length !== 2 || locations.results.some(location => !['INNER_GODOWN','OUTER_GODOWN'].includes(location.location_type))) {
    return context.json({ error: { code: 'INVALID_GODOWN', message: 'Transfers must be between active inner and outer godowns.' } }, 400);
  }
  const clientTxId = crypto.randomUUID();
  const transaction = {
    client_tx_id: clientTxId,
    payload_hash: '',
    transaction_type: 'TRANSFER' as const,
    cylinder_type_id: parsed.data.cylinder_type_id,
    inventory_state_before: parsed.data.inventory_state,
    inventory_state_after: parsed.data.inventory_state,
    source_location_id: parsed.data.source_location_id,
    destination_location_id: parsed.data.destination_location_id,
    quantity: parsed.data.quantity,
    client_timestamp: new Date().toISOString(),
    reason: parsed.data.note?.trim() || 'Administrator godown transfer'
  };
  const hash = await canonicalPayloadHash(transaction);
  const result = await new InventoryService(new D1InventoryRepository(context.env.DB))
    .submit({ ...transaction, payload_hash: hash }, identity.deviceId);
  if (result.state !== 'ACCEPTED') return context.json({ error: { code: result.code, message: result.reason } }, 409);
  return context.json({ transaction_id: result.transactionId, state: result.state, server_sequence: result.serverSequence }, 201);
});

app.post('/api/v1/plant-consignments', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'consignments:create')) return context.json({ error: { code: 'FORBIDDEN', message: 'Consignment creation is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const parsed = consignmentCreateSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid consignment payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  if (parsed.data.empty_quantity_dispatched > 0) {
    return context.json({ error: { code: 'LEDGER_POSTING_NOT_IMPLEMENTED', message: 'Recording dispatched empties is disabled until the corresponding stock debit is posted atomically. Create the expected consignment with zero dispatched quantity.' } }, 501);
  }
  const id = crypto.randomUUID();
  await context.env.DB.prepare(`
    INSERT INTO plant_consignments (
      id, challan_reference, invoice_reference, expected_filled_quantity,
      received_filled_quantity, empty_quantity_dispatched, rejected_damaged_quantity,
      status, dispatch_at, created_by
    ) VALUES (?, ?, ?, ?, 0, ?, 0, 'EXPECTED', ?, ?)
  `).bind(
    id,
    parsed.data.challan_reference ?? null,
    parsed.data.invoice_reference ?? null,
    parsed.data.expected_filled_quantity,
    parsed.data.empty_quantity_dispatched,
    parsed.data.dispatch_at ?? null,
    identity.userId
  ).run();
  return context.json({ consignment: { id, status: 'EXPECTED', ...parsed.data } }, 201);
});

app.get('/api/v1/plant-consignments', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'consignments:read')) return context.json({ error: { code: 'FORBIDDEN', message: 'Consignment access is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const result = await context.env.DB.prepare(`SELECT * FROM plant_consignments ORDER BY created_at DESC`).all();
  return context.json({ consignments: result.results });
});

app.post('/api/v1/plant-consignments/:id/receipt', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'consignments:receive')) return context.json({ error: { code: 'FORBIDDEN', message: 'Receipt reconciliation is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  return context.json({ error: { code: 'LEDGER_POSTING_NOT_IMPLEMENTED', message: 'Consignment receipt is disabled until receipt quantities can be posted atomically to the inventory ledger. No stock or consignment status was changed.' } }, 501);

});

app.post('/api/v1/truck-trips', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'trips:create')) return context.json({ error: { code: 'FORBIDDEN', message: 'Only administrators can create dispatches.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const schema = z.object({
    trip_number: z.string().min(1).max(100),
    source_location_id: z.string().min(1),
    truck_location_id: z.string().min(1),
    driver_user_id: z.string().min(1),
    note: z.string().max(1000).optional(),
    lines: z.array(z.object({ cylinder_type_id: z.string().min(1), quantity: z.number().int().positive() })).min(1).max(50)
  });
  const parsed = schema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid truck dispatch.', details: parsed.error.flatten() } }, 400);
  const db = context.env.DB;
  const source = await db.prepare("SELECT id FROM locations WHERE id = ? AND active = 1 AND location_type = 'OUTER_GODOWN'").bind(parsed.data.source_location_id).first();
  const truck = await db.prepare("SELECT id FROM locations WHERE id = ? AND active = 1 AND location_type = 'TRUCK'").bind(parsed.data.truck_location_id).first<{ id: string }>();
  const driver = await db.prepare("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.status = 'ACTIVE' AND r.name IN ('STAFF','DRIVER')").bind(parsed.data.driver_user_id).first();
  if (!source || !truck || !driver) {
    return context.json({ error: { code: 'INVALID_DISPATCH_ASSIGNMENT', message: 'Select an active outer godown, a truck belonging to it, and an active field staff member.' } }, 400);
  }
  const duplicate = await db.prepare('SELECT id FROM truck_trips WHERE trip_number = ?').bind(parsed.data.trip_number).first();
  if (duplicate) return context.json({ error: { code: 'TRIP_NUMBER_EXISTS', message: 'Trip number already exists.' } }, 409);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db.prepare("INSERT INTO truck_trips (id, trip_number, truck_location_id, source_location_id, driver_user_id, status, started_at) VALUES (?, ?, ?, ?, ?, 'PLANNED', ?)").bind(id, parsed.data.trip_number, parsed.data.truck_location_id, parsed.data.source_location_id, parsed.data.driver_user_id, now),
    ...parsed.data.lines.map(line => db.prepare("INSERT INTO truck_trip_inventory (trip_id, cylinder_type_id, quantity_taken) VALUES (?, ?, ?)").bind(id, line.cylinder_type_id, line.quantity)),
    db.prepare(`UPDATE truck_trips SET status = 'IN_PROGRESS' WHERE id = ? AND status = 'PLANNED'
      AND NOT EXISTS (
        SELECT 1 FROM truck_trip_inventory ti
        LEFT JOIN inventory_balances b ON b.location_id = ? AND b.cylinder_type_id = ti.cylinder_type_id AND b.inventory_state = 'FILLED_GOOD'
        WHERE ti.trip_id = ? AND COALESCE(b.quantity, 0) < ti.quantity_taken
      )`).bind(id, parsed.data.source_location_id, id)
  ];
  for (const line of parsed.data.lines) {
    const txId = crypto.randomUUID();
    statements.push(db.prepare(`UPDATE inventory_balances SET quantity = quantity - ?, updated_at = ?
      WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = 'FILLED_GOOD' AND quantity >= ?
        AND EXISTS (SELECT 1 FROM truck_trips WHERE id = ? AND status = 'IN_PROGRESS')`).bind(line.quantity, now, parsed.data.source_location_id, line.cylinder_type_id, line.quantity, id));
    statements.push(db.prepare(`INSERT INTO inventory_ledger (
      transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id,
      inventory_state_before, inventory_state_after, source_location_id, destination_location_id,
      quantity, user_id, device_id, server_timestamp, client_timestamp, reason, reference_type, reference_id
    ) SELECT ?, ?, ?, 'DISPATCH', ?, 'FILLED_GOOD', 'FILLED_GOOD', ?, ?, ?, ?, ?, ?, ?, ?, 'truck_trip', ?
      WHERE (SELECT changes()) = 1 AND EXISTS (SELECT 1 FROM truck_trips WHERE id = ? AND status = 'IN_PROGRESS')`).bind(
        txId, crypto.randomUUID(), await sha256Hex(id + line.cylinder_type_id + line.quantity + now),
        line.cylinder_type_id, parsed.data.source_location_id, parsed.data.truck_location_id,
        line.quantity, identity.userId, identity.deviceId, now, now, parsed.data.note ?? 'Truck dispatch', id, id
      ));
    statements.push(db.prepare(`INSERT INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity, updated_at)
      SELECT ?, ?, 'FILLED_GOOD', ?, ? WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ?)
      ON CONFLICT(location_id, cylinder_type_id, inventory_state)
      DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`).bind(parsed.data.truck_location_id, line.cylinder_type_id, line.quantity, now, txId));
  }
  statements.push(db.prepare(`INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, outcome, details_json)
    SELECT ?, ?, ?, 'TRUCK_DISPATCH_CREATED', 'truck_trip', ?, 'ACCEPTED', ?
    WHERE EXISTS (SELECT 1 FROM truck_trips WHERE id = ? AND status = 'IN_PROGRESS')`).bind(crypto.randomUUID(), identity.userId, identity.deviceId, id, JSON.stringify({ note: parsed.data.note ?? null, lines: parsed.data.lines }), id));
  await db.batch(statements);
  const trip = await db.prepare("SELECT status FROM truck_trips WHERE id = ?").bind(id).first<{ status: string }>();
  if (trip?.status !== 'IN_PROGRESS') {
    await db.prepare("DELETE FROM truck_trips WHERE id = ? AND status = 'PLANNED'").bind(id).run();
    return context.json({ error: { code: 'INSUFFICIENT_OUTER_STOCK', message: 'Dispatch was not created because the outer-godown balance is insufficient. No stock was moved.' } }, 409);
  }
  return context.json({ trip: { id, trip_number: parsed.data.trip_number, status: 'IN_PROGRESS', driver_user_id: parsed.data.driver_user_id } }, 201);
});

app.get('/api/v1/truck-trips', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'trips:read')) return context.json({ error: { code: 'FORBIDDEN', message: 'Truck trip access is not permitted.' } }, 403);
  const result = identity.role === 'STAFF' || identity.role === 'DRIVER'
    ? await context.env.DB.prepare("SELECT t.*, u.display_name AS driver_name, r.name AS driver_role FROM truck_trips t JOIN users u ON u.id = t.driver_user_id JOIN roles r ON r.id = u.role_id WHERE t.driver_user_id = ? ORDER BY t.started_at DESC").bind(identity.userId).all()
    : await context.env.DB.prepare("SELECT t.*, u.display_name AS driver_name, r.name AS driver_role FROM truck_trips t JOIN users u ON u.id = t.driver_user_id JOIN roles r ON r.id = u.role_id ORDER BY t.started_at DESC").all();
  const trips = [];
  for (const row of result.results as Array<Record<string, unknown>>) {
    const lines = await context.env.DB.prepare("SELECT * FROM truck_trip_inventory WHERE trip_id = ? ORDER BY cylinder_type_id").bind(row.id).all();
    trips.push({ ...row, lines: lines.results });
  }
  return context.json({ trips });
});

app.post('/api/v1/truck-trips/:id/reconcile', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'trips:reconcile') || !['STAFF','DRIVER'].includes(identity.role)) return context.json({ error: { code: 'FORBIDDEN', message: 'Only assigned field staff can submit a truck return report.' } }, 403);
  const schema = z.object({
    report_id: z.string().uuid(),
    lines: z.array(z.object({
      cylinder_type_id: z.string().min(1),
      quantity_sold: z.number().int().nonnegative(),
      good_empty_returned: z.number().int().nonnegative(),
      damaged_empty_returned: z.number().int().nonnegative().default(0)
    })).min(1).max(50),
    note: z.string().max(1000).optional()
  });
  const parsed = schema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid truck return report.', details: parsed.error.flatten() } }, 400);
  const db = context.env.DB;
  const tripId = context.req.param('id');
  const trip = await db.prepare(`SELECT id, driver_user_id, truck_location_id, source_location_id, status, return_report_id
    FROM truck_trips WHERE id = ?`).bind(tripId).first<{ id: string; driver_user_id: string; truck_location_id: string; source_location_id: string | null; status: string; return_report_id: string | null }>();
  if (!trip || trip.driver_user_id !== identity.userId || !trip.source_location_id) return context.json({ error: { code: 'TRIP_NOT_ASSIGNED', message: 'This trip is not assigned to your account or has no linked outer godown.' } }, 404);
  if (trip.status === 'CLOSED') {
    if (trip.return_report_id === parsed.data.report_id) return context.json({ trip_id: tripId, status: 'CLOSED', already_processed: true });
    return context.json({ error: { code: 'TRIP_ALREADY_CLOSED', message: 'A different return report has already been accepted for this trip.' } }, 409);
  }
  if (trip.status !== 'IN_PROGRESS') return context.json({ error: { code: 'TRIP_NOT_ACTIVE', message: 'This trip is not active.' } }, 409);
  const dispatched = await db.prepare("SELECT cylinder_type_id, quantity_taken FROM truck_trip_inventory WHERE trip_id = ?").bind(tripId).all<{ cylinder_type_id: string; quantity_taken: number }>();
  if (parsed.data.lines.length !== dispatched.results.length) return context.json({ error: { code: 'REPORT_LINES_MISMATCH', message: 'Submit one return line for every cylinder type in the dispatch.' } }, 400);
  const byType = new Map(parsed.data.lines.map(line => [line.cylinder_type_id, line]));
  for (const item of dispatched.results) {
    const report = byType.get(item.cylinder_type_id);
    if (!report || report.quantity_sold > item.quantity_taken) return context.json({ error: { code: 'INVALID_SOLD_QUANTITY', message: 'Sold quantity must not exceed the dispatched quantity for each cylinder type.' } }, 400);
  }
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [
    db.prepare(`UPDATE truck_trips SET status = 'CLOSED', closed_at = ?, return_report_id = ?
      WHERE id = ? AND driver_user_id = ? AND status = 'IN_PROGRESS'
      AND NOT EXISTS (
        SELECT 1 FROM truck_trip_inventory ti
        LEFT JOIN inventory_balances b ON b.location_id = ? AND b.cylinder_type_id = ti.cylinder_type_id AND b.inventory_state = 'FILLED_GOOD'
        WHERE ti.trip_id = ? AND COALESCE(b.quantity, 0) < ti.quantity_taken
      )`).bind(now, parsed.data.report_id, tripId, identity.userId, trip.truck_location_id, tripId),
    db.prepare(`INSERT INTO truck_trip_returns (report_id, trip_id, status, details_json, created_by, device_id, created_at)
      SELECT ?, ?, 'POSTING', ?, ?, ?, ?
      WHERE (SELECT changes()) = 1
      ON CONFLICT(report_id) DO NOTHING`).bind(parsed.data.report_id, tripId, JSON.stringify({ report_id: parsed.data.report_id, note: parsed.data.note ?? null, lines: parsed.data.lines }), identity.userId, identity.deviceId, now)
  ];
  for (const item of dispatched.results) {
    const report = byType.get(item.cylinder_type_id)!;
    const unsold = item.quantity_taken - report.quantity_sold;
    const saleId = crypto.randomUUID();
    const returnId = crypto.randomUUID();
    const emptyId = crypto.randomUUID();
    const damagedId = crypto.randomUUID();
    statements.push(db.prepare(`UPDATE inventory_balances SET quantity = quantity - ?, updated_at = ?
      WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = 'FILLED_GOOD'
      AND quantity >= ? AND EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(item.quantity_taken, now, trip.truck_location_id, item.cylinder_type_id, item.quantity_taken, tripId));
    if (report.quantity_sold > 0) statements.push(db.prepare(`INSERT INTO inventory_ledger (
      transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id,
      inventory_state_before, source_location_id, quantity, user_id, device_id, server_timestamp, client_timestamp, reason, reference_type, reference_id
    ) SELECT ?, ?, ?, 'SALE', ?, 'FILLED_GOOD', ?, ?, ?, ?, ?, ?, ?, 'truck_trip', ?
      WHERE EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(saleId, crypto.randomUUID(), await sha256Hex(tripId + saleId), item.cylinder_type_id, trip.truck_location_id, report.quantity_sold, identity.userId, identity.deviceId, now, now, parsed.data.note ?? 'Field delivery', tripId, tripId));
    if (unsold > 0) {
      statements.push(db.prepare(`INSERT INTO inventory_ledger (
        transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id,
        inventory_state_before, inventory_state_after, source_location_id, destination_location_id,
        quantity, user_id, device_id, server_timestamp, client_timestamp, reason, reference_type, reference_id
      ) SELECT ?, ?, ?, 'RETURN', ?, 'FILLED_GOOD', 'FILLED_GOOD', ?, ?, ?, ?, ?, ?, ?, ?, 'truck_trip', ?
        WHERE EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(returnId, crypto.randomUUID(), await sha256Hex(tripId + returnId), item.cylinder_type_id, trip.truck_location_id, trip.source_location_id, unsold, identity.userId, identity.deviceId, now, now, parsed.data.note ?? 'Unsold filled cylinders returned', tripId, tripId));
      statements.push(db.prepare(`INSERT INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity, updated_at)
        SELECT ?, ?, 'FILLED_GOOD', ?, ? WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ?)
        ON CONFLICT(location_id, cylinder_type_id, inventory_state) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`).bind(trip.source_location_id, item.cylinder_type_id, unsold, now, returnId));
    }
    if (report.good_empty_returned > 0) {
      statements.push(db.prepare(`INSERT INTO inventory_ledger (
        transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id,
        inventory_state_after, destination_location_id, quantity, user_id, device_id, server_timestamp, client_timestamp, reason, reference_type, reference_id
      ) SELECT ?, ?, ?, 'RETURN', ?, 'EMPTY_GOOD', ?, ?, ?, ?, ?, ?, ?, 'truck_trip', ?
        WHERE EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(emptyId, crypto.randomUUID(), await sha256Hex(tripId + emptyId), item.cylinder_type_id, trip.source_location_id, report.good_empty_returned, identity.userId, identity.deviceId, now, now, parsed.data.note ?? 'Empty cylinders collected in field', tripId, tripId));
      statements.push(db.prepare(`INSERT INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity, updated_at)
        SELECT ?, ?, 'EMPTY_GOOD', ?, ? WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ?)
        ON CONFLICT(location_id, cylinder_type_id, inventory_state) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`).bind(trip.source_location_id, item.cylinder_type_id, report.good_empty_returned, now, emptyId));
    }
    if (report.damaged_empty_returned > 0) {
      statements.push(db.prepare(`INSERT INTO inventory_ledger (
        transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id,
        inventory_state_after, destination_location_id, quantity, user_id, device_id, server_timestamp, client_timestamp, reason, reference_type, reference_id
      ) SELECT ?, ?, ?, 'RETURN', ?, 'EMPTY_DAMAGED', ?, ?, ?, ?, ?, ?, ?, 'truck_trip', ?
        WHERE EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(damagedId, crypto.randomUUID(), await sha256Hex(tripId + damagedId), item.cylinder_type_id, trip.source_location_id, report.damaged_empty_returned, identity.userId, identity.deviceId, now, now, parsed.data.note ?? 'Damaged empties collected in field', tripId, tripId));
      statements.push(db.prepare(`INSERT INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity, updated_at)
        SELECT ?, ?, 'EMPTY_DAMAGED', ?, ? WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ?)
        ON CONFLICT(location_id, cylinder_type_id, inventory_state) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`).bind(trip.source_location_id, item.cylinder_type_id, report.damaged_empty_returned, now, damagedId));
    }
    statements.push(db.prepare(`UPDATE truck_trip_inventory SET quantity_sold = ?, unsold_filled_returned = ?, good_empty_returned = ?, damaged_empty_returned = ?, discrepancy_quantity = 0
      WHERE trip_id = ? AND cylinder_type_id = ? AND EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(report.quantity_sold, unsold, report.good_empty_returned, report.damaged_empty_returned, tripId, item.cylinder_type_id, tripId));
  }
  statements.push(db.prepare(`INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, outcome, details_json)
    SELECT ?, ?, ?, 'TRUCK_RETURN_RECONCILED', 'truck_trip', ?, 'ACCEPTED', ?
    WHERE EXISTS (SELECT 1 FROM truck_trip_returns WHERE trip_id = ? AND status = 'POSTING')`).bind(crypto.randomUUID(), identity.userId, identity.deviceId, tripId, JSON.stringify({ report_id: parsed.data.report_id, note: parsed.data.note ?? null, lines: parsed.data.lines }), tripId));
  statements.push(db.prepare("UPDATE truck_trip_returns SET status = 'POSTED', posted_at = ? WHERE trip_id = ? AND status = 'POSTING'").bind(now, tripId));
  await db.batch(statements);
  const finalTrip = await db.prepare("SELECT status, return_report_id FROM truck_trips WHERE id = ?").bind(tripId).first<{ status: string; return_report_id: string | null }>();
  if (finalTrip?.status !== 'CLOSED' || finalTrip.return_report_id !== parsed.data.report_id) return context.json({ error: { code: 'TRIP_STOCK_CONFLICT', message: 'The return report was not posted because the dispatch changed or another report was accepted. No duplicate stock movement was applied.' } }, 409);
  return context.json({ trip_id: tripId, status: 'CLOSED', message: 'Return report posted to the linked outer godown.' });
});

app.post('/api/v1/attachments', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'attachments:upload')) return context.json({ error: { code: 'FORBIDDEN', message: 'Attachment upload is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);

  let form: FormData;
  try {
    form = await context.req.formData();
  } catch {
    return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Multipart form data is required.', request_id: context.res.headers.get('x-request-id') } }, 400);
  }

  const uploaded = form.get('file');
  if (!uploaded || typeof uploaded === 'string') {
    return context.json({ error: { code: 'VALIDATION_ERROR', message: 'A non-empty file field is required.', request_id: context.res.headers.get('x-request-id') } }, 400);
  }

  const uploadedFile = uploaded as unknown as {
    size: number;
    name: string;
    type: string;
    arrayBuffer(): Promise<ArrayBuffer>;
  };

  if (uploadedFile.size === 0) {
    return context.json({ error: { code: 'VALIDATION_ERROR', message: 'A non-empty file field is required.', request_id: context.res.headers.get('x-request-id') } }, 400);
  }

  if (uploadedFile.size > 10 * 1024 * 1024) {
    return context.json({ error: { code: 'ATTACHMENT_TOO_LARGE', message: 'Attachments are limited to 10 MiB.', request_id: context.res.headers.get('x-request-id') } }, 413);
  }

  const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
  if (!allowedTypes.has(uploadedFile.type)) {
    return context.json({ error: { code: 'UNSUPPORTED_ATTACHMENT_TYPE', message: 'Only PDF, JPEG, PNG, and WebP attachments are accepted.', request_id: context.res.headers.get('x-request-id') } }, 415);
  }

  const id = crypto.randomUUID();
  const safeName = uploadedFile.name.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 255);
  const storageKey = `attachments/${id}/${safeName}`;
  const bytes = await uploadedFile.arrayBuffer();
  const view = new Uint8Array(bytes);
  const startsWith = (...signature: number[]) => signature.every((value, index) => view[index] === value);
  const validSignature =
    (uploadedFile.type === 'application/pdf' && new TextDecoder().decode(view.slice(0, 5)) === '%PDF-') ||
    (uploadedFile.type === 'image/png' && startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) ||
    (uploadedFile.type === 'image/jpeg' && startsWith(0xff, 0xd8, 0xff)) ||
    (uploadedFile.type === 'image/webp' && new TextDecoder().decode(view.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(view.slice(8, 12)) === 'WEBP');
  if (!validSignature) {
    return context.json({ error: { code: 'ATTACHMENT_SIGNATURE_MISMATCH', message: 'The file content does not match its declared media type.', request_id: context.res.headers.get('x-request-id') } }, 415);
  }

  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const bucketName = context.env.ATTACHMENTS_BUCKET_NAME ?? 'ims-attachments-local';

  await context.env.ATTACHMENTS.put(storageKey, bytes, {
    httpMetadata: { contentType: uploadedFile.type }
  });

  try {
    await context.env.DB.prepare(`
      INSERT INTO attachments (
        id, storage_key, storage_bucket, file_name, content_type,
        byte_size, sha256, uploaded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(id, storageKey, bucketName, safeName, uploadedFile.type, uploadedFile.size, sha256, identity.userId).run();
  } catch (error) {
    await context.env.ATTACHMENTS.delete(storageKey);
    throw error;
  }

  return context.json({ attachment: { id, storage_key: storageKey, file_name: safeName, content_type: uploadedFile.type || 'application/octet-stream', byte_size: uploadedFile.size, sha256 } }, 201);
});

app.get('/api/v1/sync/cursor', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  const deviceId = identity?.deviceId ?? '';
  if (!identity) return context.json({ error: { code: 'DEVICE_NOT_ACTIVE', message: 'The device or bound user is not active.', request_id: context.res.headers.get('x-request-id') } }, 401);
  const row = await context.env.DB.prepare(`SELECT last_server_sequence, updated_at FROM device_sync_cursors WHERE device_id = ?`).bind(deviceId).first<{ last_server_sequence: number; updated_at: string }>();
  return context.json({ cursor: row?.last_server_sequence ?? 0, updated_at: row?.updated_at ?? null });
});

app.get('/api/v1/sync/transactions', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  const deviceId = identity?.deviceId ?? '';
  if (!identity || !hasPermission(identity.role, 'inventory:read')) return context.json({ error: { code: 'FORBIDDEN', message: 'Inventory synchronization access is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  if (identity.role === 'DRIVER') return context.json({ error: { code: 'TRIP_WORKFLOW_REQUIRED', message: 'Driver synchronization is limited to assigned-trip workflows, which are not yet enabled.' } }, 403);

  const cursorRow = await context.env.DB.prepare(`SELECT last_server_sequence FROM device_sync_cursors WHERE device_id = ?`).bind(deviceId).first<{ last_server_sequence: number }>();
  const requestedCursor = Number(context.req.query('cursor') ?? cursorRow?.last_server_sequence ?? 0);
  const limit = Math.min(Math.max(Number(context.req.query('limit') ?? 100), 1), 100);
  const result = identity.role === 'STAFF'
    ? await context.env.DB.prepare(`
        SELECT transaction_id, client_tx_id, transaction_type, cylinder_type_id,
               source_location_id, destination_location_id, quantity,
               inventory_state_before, inventory_state_after,
               server_sequence, server_timestamp, client_timestamp,
               reason, reference_type, reference_id, attachment_id
        FROM inventory_ledger
        WHERE server_sequence > ?
          AND user_id = ?
          AND (source_location_id IN (SELECT id FROM locations WHERE location_type = 'OUTER_GODOWN')
            OR destination_location_id IN (SELECT id FROM locations WHERE location_type = 'OUTER_GODOWN'))
        ORDER BY server_sequence ASC
        LIMIT ?
      `).bind(requestedCursor, identity.userId, limit).all()
    : await context.env.DB.prepare(`
        SELECT transaction_id, client_tx_id, transaction_type, cylinder_type_id,
               source_location_id, destination_location_id, quantity,
               inventory_state_before, inventory_state_after,
               server_sequence, server_timestamp, client_timestamp,
               reason, reference_type, reference_id, attachment_id
        FROM inventory_ledger
        WHERE server_sequence > ?
        ORDER BY server_sequence ASC
        LIMIT ?
      `).bind(requestedCursor, limit).all();

  const rows = result.results as Array<{ server_sequence: number }>;
  const nextCursor = rows.length ? rows[rows.length - 1]?.server_sequence : requestedCursor;
  await context.env.DB.prepare(`
    INSERT INTO device_sync_cursors (device_id, last_server_sequence, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      last_server_sequence = excluded.last_server_sequence,
      updated_at = excluded.updated_at
  `).bind(deviceId, nextCursor ?? requestedCursor, new Date().toISOString()).run();

  return context.json({ transactions: result.results, cursor: nextCursor ?? requestedCursor, has_more: rows.length === limit });
});

app.onError((error, context) => {
  console.error(error);
  return context.json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
      request_id: context.res.headers.get('x-request-id')
    }
  }, 500);
});

app.notFound(context => context.json({
  error: {
    code: 'NOT_FOUND',
    message: 'Endpoint not found.',
    request_id: context.res.headers.get('x-request-id')
  }
}, 404));

// Devices are credentials for their user, so only a master admin may manage a master admin's devices.
async function outranks(db: D1Database, actorRole: Role, targetUserId: string): Promise<boolean> {
  if (actorRole === 'MASTER_ADMIN') return false;
  const target = await db.prepare(`SELECT r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`).bind(targetUserId).first<{ role_name: string }>();
  return target?.role_name === 'MASTER_ADMIN';
}

const deviceEnrollmentCreateSchema = z.object({
  user_id: z.string().min(1),
  device_name: z.string().min(1).max(200).default('Provisioned device'),
  platform: z.enum(['ANDROID', 'WINDOWS', 'WEB']),
  expires_minutes: z.number().int().min(1).max(30).default(10)
});

const deviceEnrollmentCompleteSchema = z.object({
  public_key: z.string().min(20).max(10000),
  device_name: z.string().min(1).max(200).optional()
});

app.post('/api/v1/device-enrollments', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  const deviceId = identity?.deviceId ?? '';
  if (!identity || !hasPermission(identity.role, 'devices:manage')) return context.json({ error: { code: 'FORBIDDEN', message: 'Device provisioning is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const parsed = deviceEnrollmentCreateSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid enrollment payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);

  const targetUser = await context.env.DB.prepare(`SELECT id, status FROM users WHERE id = ?`).bind(parsed.data.user_id).first<{ id: string; status: string }>();
  if (!targetUser || targetUser.status !== 'ACTIVE') return context.json({ error: { code: 'USER_NOT_ACTIVE', message: 'The target user is not active.', request_id: context.res.headers.get('x-request-id') } }, 404);

  if (await outranks(context.env.DB, identity.role, parsed.data.user_id)) return context.json({ error: { code: 'FORBIDDEN', message: 'Only a master admin may manage a master admin\'s devices.', request_id: context.res.headers.get('x-request-id') } }, 403);

  const enrollmentId = crypto.randomUUID();
  const code = crypto.randomUUID().replaceAll('-', '');
  const codeHash = await sha256Hex(code);
  const expiresAt = new Date(Date.now() + parsed.data.expires_minutes * 60 * 1000).toISOString();
  await context.env.DB.prepare(`
    INSERT INTO device_enrollments (
      id, user_id, code_hash, status, expires_at, created_at
    ) VALUES (?, ?, ?, 'PENDING', ?, ?)
  `).bind(enrollmentId, parsed.data.user_id, codeHash, expiresAt, new Date().toISOString()).run();

  await context.env.DB.prepare(`
    INSERT INTO audit_logs (
      id, actor_user_id, device_id, action, entity_type, entity_id,
      request_id, outcome, details_json
    ) VALUES (?, ?, ?, 'DEVICE_ENROLLMENT_CREATED', 'device_enrollment', ?, ?, 'ACCEPTED', ?)
  `).bind(crypto.randomUUID(), identity.userId, deviceId, enrollmentId, context.res.headers.get('x-request-id'), JSON.stringify({ expires_at: expiresAt, platform: parsed.data.platform })).run();

  return context.json({
    enrollment: { id: enrollmentId, code, expires_at: expiresAt, platform: parsed.data.platform, status: 'PENDING' },
    warning: 'The code is secret and shown once. It must never be reused as a permanent credential.'
  }, 201);
});

app.post('/api/v1/device-enrollments/:code/complete', async context => {
  const parsed = deviceEnrollmentCompleteSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid enrollment completion payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  try {
    parseP256PublicJwk(parsed.data.public_key);
  } catch {
    return context.json({ error: { code: 'INVALID_PUBLIC_KEY', message: 'Only P-256 public EC keys are accepted; private-key material is prohibited.', request_id: context.res.headers.get('x-request-id') } }, 400);
  }
  const code = context.req.param('code');
  const codeHash = await sha256Hex(code);
  const enrollment = await context.env.DB.prepare(`
    SELECT id, user_id, status, expires_at
    FROM device_enrollments
    WHERE code_hash = ?
  `).bind(codeHash).first<{ id: string; user_id: string; status: string; expires_at: string }>();

  if (!enrollment) return context.json({ error: { code: 'ENROLLMENT_INVALID', message: 'The enrollment code is invalid.', request_id: context.res.headers.get('x-request-id') } }, 404);
  if (enrollment.status !== 'PENDING') return context.json({ error: { code: 'ENROLLMENT_ALREADY_USED', message: 'The enrollment code was already used or revoked.', request_id: context.res.headers.get('x-request-id') } }, 409);
  if (new Date(enrollment.expires_at).getTime() <= Date.now()) {
    await context.env.DB.prepare(`UPDATE device_enrollments SET status = 'EXPIRED' WHERE id = ?`).bind(enrollment.id).run();
    return context.json({ error: { code: 'ENROLLMENT_EXPIRED', message: 'The enrollment code has expired.', request_id: context.res.headers.get('x-request-id') } }, 410);
  }

  const deviceId = crypto.randomUUID();
  const now = new Date().toISOString();
  const enrollmentResults = await context.env.DB.batch([
    context.env.DB.prepare(`
      INSERT INTO devices (
        id, user_id, name, platform, public_key, status, registered_at
      )
      SELECT ?, ?, ?, 'ANDROID', ?, 'PENDING', ?
      WHERE EXISTS (
        SELECT 1 FROM device_enrollments
        WHERE id = ? AND status = 'PENDING' AND expires_at > ?
      )
    `).bind(deviceId, enrollment.user_id, parsed.data.device_name ?? 'Provisioned Android device', parsed.data.public_key, now, enrollment.id, now),
    context.env.DB.prepare(`
      UPDATE device_enrollments
      SET device_id = ?, public_key = ?, status = 'USED', used_at = ?
      WHERE id = ? AND status = 'PENDING' AND expires_at > ?
        AND EXISTS (SELECT 1 FROM devices WHERE id = ?)
    `).bind(deviceId, parsed.data.public_key, now, enrollment.id, now, deviceId)
  ]);
  if ((enrollmentResults[0]?.meta.changes ?? 0) !== 1 || (enrollmentResults[1]?.meta.changes ?? 0) !== 1) {
    return context.json({ error: { code: 'ENROLLMENT_ALREADY_USED', message: 'The enrollment code was already consumed or expired by another request.' } }, 409);
  }

  return context.json({ device: { id: deviceId, status: 'PENDING_APPROVAL' } }, 201);
});

app.post('/api/v1/device-enrollments/:id/approve', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  const deviceId = identity?.deviceId ?? '';
  if (!identity || !hasPermission(identity.role, 'devices:manage')) return context.json({ error: { code: 'FORBIDDEN', message: 'Device approval is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const enrollmentId = context.req.param('id');
  const enrollment = await context.env.DB.prepare(`SELECT id, device_id, user_id FROM device_enrollments WHERE id = ? AND status = 'USED'`).bind(enrollmentId).first<{ id: string; device_id: string | null; user_id: string }>();
  if (!enrollment?.device_id) return context.json({ error: { code: 'NOT_FOUND', message: 'Completed enrollment not found.', request_id: context.res.headers.get('x-request-id') } }, 404);
  if (await outranks(context.env.DB, identity.role, enrollment.user_id)) return context.json({ error: { code: 'FORBIDDEN', message: 'Only a master admin may manage a master admin\'s devices.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const approval = await context.env.DB.prepare(`UPDATE devices SET status = 'ACTIVE', registered_at = ? WHERE id = ? AND status = 'PENDING'`).bind(new Date().toISOString(), enrollment.device_id).run();
  if (approval.meta.changes < 1) return context.json({ error: { code: 'DEVICE_NOT_PENDING', message: 'Only a pending device can be approved.', request_id: context.res.headers.get('x-request-id') } }, 409);
  await context.env.DB.prepare(`
    INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, request_id, outcome)
    VALUES (?, ?, ?, 'DEVICE_APPROVED', 'device', ?, ?, 'ACCEPTED')
  `).bind(crypto.randomUUID(), identity.userId, deviceId, enrollment.device_id, context.res.headers.get('x-request-id')).run();
  return context.json({ device_id: enrollment.device_id, status: 'ACTIVE' });
});

const authChallengeSchema = z.object({ device_id: z.string().min(1) });
const authVerifySchema = z.object({
  challenge_id: z.string().uuid(),
  nonce: z.string().min(32).max(128),
  signature: z.string().min(64).max(8192)
});

app.post('/api/v1/auth/challenges', async context => {
  const parsed = authChallengeSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid challenge request.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  const device = await context.env.DB.prepare(`
    SELECT d.id, d.status, d.public_key, u.status AS user_status
    FROM devices d JOIN users u ON u.id = d.user_id
    WHERE d.id = ?
  `).bind(parsed.data.device_id).first<{ id: string; status: string; public_key: string | null; user_status: string }>();
  if (!device || device.status !== 'ACTIVE' || device.user_status !== 'ACTIVE' || !device.public_key) {
    return context.json({ error: { code: 'DEVICE_NOT_AUTHENTICABLE', message: 'The device is not active or does not have a public key.', request_id: context.res.headers.get('x-request-id') } }, 403);
  }
  const challengeId = crypto.randomUUID();
  const nonce = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const nonceHash = await sha256Hex(nonce);
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  await context.env.DB.prepare(`
    INSERT INTO auth_challenges (id, device_id, nonce, nonce_hash, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).bind(challengeId, device.id, nonce, nonceHash, expiresAt).run();
  return context.json({ challenge_id: challengeId, challenge: nonce, expires_at: expiresAt }, 201);
});

app.post('/api/v1/auth/verify', async context => {
  const parsed = authVerifySchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid proof payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  const challenge = await context.env.DB.prepare(`
    SELECT c.id, c.device_id, c.nonce, c.nonce_hash, c.expires_at, c.consumed_at,
           d.public_key, d.status AS device_status, u.id AS user_id, u.status AS user_status
    FROM auth_challenges c
    JOIN devices d ON d.id = c.device_id
    JOIN users u ON u.id = d.user_id
    WHERE c.id = ?
  `).bind(parsed.data.challenge_id).first<{
    id: string; device_id: string; nonce: string; nonce_hash: string; expires_at: string; consumed_at: string | null;
    public_key: string | null; device_status: string; user_id: string; user_status: string;
  }>();
  if (!challenge) return context.json({ error: { code: 'CHALLENGE_NOT_FOUND', message: 'The challenge was not found.', request_id: context.res.headers.get('x-request-id') } }, 404);
  if (challenge.consumed_at) return context.json({ error: { code: 'CHALLENGE_USED', message: 'The challenge was already consumed.', request_id: context.res.headers.get('x-request-id') } }, 409);
  if (new Date(challenge.expires_at).getTime() <= Date.now()) return context.json({ error: { code: 'CHALLENGE_EXPIRED', message: 'The challenge has expired.', request_id: context.res.headers.get('x-request-id') } }, 410);
  if (challenge.nonce !== parsed.data.nonce || await sha256Hex(parsed.data.nonce) !== challenge.nonce_hash) {
    return context.json({ error: { code: 'CHALLENGE_MISMATCH', message: 'The challenge nonce is incorrect.', request_id: context.res.headers.get('x-request-id') } }, 400);
  }
  if (!challenge.public_key || challenge.device_status !== 'ACTIVE' || challenge.user_status !== 'ACTIVE') {
    return context.json({ error: { code: 'DEVICE_NOT_AUTHENTICABLE', message: 'The device or bound user is not active.', request_id: context.res.headers.get('x-request-id') } }, 403);
  }

  let verified = false;
  try {
    verified = await verifyP256Signature(challenge.public_key, parsed.data.nonce, parsed.data.signature);
  } catch {
    verified = false;
  }
  if (!verified) return context.json({ error: { code: 'INVALID_SIGNATURE', message: 'The challenge signature is invalid.', request_id: context.res.headers.get('x-request-id') } }, 401);

  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = [...tokenBytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const consumedAt = new Date().toISOString();
  const sessionResults = await context.env.DB.batch([
    context.env.DB.prepare(`UPDATE auth_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ?`).bind(consumedAt, challenge.id, consumedAt),
    context.env.DB.prepare(`
      INSERT INTO auth_sessions (id, device_id, user_id, token_hash, expires_at)
      SELECT ?, ?, ?, ?, ? WHERE (SELECT changes()) = 1
    `).bind(crypto.randomUUID(), challenge.device_id, challenge.user_id, tokenHash, expiresAt)
  ]);
  if ((sessionResults[0]?.meta.changes ?? 0) !== 1 || (sessionResults[1]?.meta.changes ?? 0) !== 1) {
    return context.json({ error: { code: 'CHALLENGE_USED', message: 'The challenge was already consumed by another request.' } }, 409);
  }
  return context.json({ access_token: token, token_type: 'Bearer', expires_at: expiresAt });
});

app.post('/api/v1/devices/:id/revoke', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'devices:manage')) {
    return context.json({ error: { code: 'FORBIDDEN', message: 'Device revocation is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  }
  const deviceId = context.req.param('id');
  const device = await context.env.DB.prepare(`SELECT id, status, user_id FROM devices WHERE id = ?`).bind(deviceId).first<{ id: string; status: string; user_id: string }>();
  if (!device) return context.json({ error: { code: 'NOT_FOUND', message: 'Device not found.', request_id: context.res.headers.get('x-request-id') } }, 404);
  if (await outranks(context.env.DB, identity.role, device.user_id)) return context.json({ error: { code: 'FORBIDDEN', message: 'Only a master admin may manage a master admin\'s devices.', request_id: context.res.headers.get('x-request-id') } }, 403);

  const now = new Date().toISOString();
  await context.env.DB.batch([
    context.env.DB.prepare(`UPDATE devices SET status = 'REVOKED', revoked_at = ? WHERE id = ?`).bind(now, deviceId),
    context.env.DB.prepare(`UPDATE auth_sessions SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL`).bind(now, deviceId),
    context.env.DB.prepare(`UPDATE auth_challenges SET consumed_at = COALESCE(consumed_at, ?) WHERE device_id = ? AND consumed_at IS NULL`).bind(now, deviceId),
    context.env.DB.prepare(`INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, request_id, outcome) VALUES (?, ?, ?, 'DEVICE_REVOKED', 'device', ?, ?, 'ACCEPTED')`).bind(crypto.randomUUID(), identity.userId, identity.deviceId, deviceId, context.res.headers.get('x-request-id'))
  ]);
  return context.json({ device_id: deviceId, status: 'REVOKED' });
});

app.post('/api/v1/auth/revoke', async context => {
  const authorization = context.req.header('authorization');
  const identity = await resolveBearerIdentity(context.env.DB, authorization);
  if (!identity || !authorization?.startsWith('Bearer ')) {
    return context.json({ error: { code: 'UNAUTHENTICATED', message: 'A valid bearer session is required.', request_id: context.res.headers.get('x-request-id') } }, 401);
  }
  const token = authorization.slice('Bearer '.length).trim();
  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();
  await context.env.DB.prepare(`UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`).bind(now, tokenHash).run();
  return context.json({ status: 'REVOKED' });
});

app.post('/api/v1/devices/:id/rotate-key', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity) return context.json({ error: { code: 'UNAUTHENTICATED', message: 'A valid bearer session is required.', request_id: context.res.headers.get('x-request-id') } }, 401);
  const deviceId = context.req.param('id');
  if (identity.deviceId !== deviceId) return context.json({ error: { code: 'FORBIDDEN', message: 'A device may only rotate its own key.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const parsed = z.object({ public_key: z.string().min(20).max(10000) }).safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'A P-256 public JWK is required.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  try { parseP256PublicJwk(parsed.data.public_key); } catch {
    return context.json({ error: { code: 'INVALID_PUBLIC_KEY', message: 'Only P-256 public EC keys are accepted.', request_id: context.res.headers.get('x-request-id') } }, 400);
  }
  const now = new Date().toISOString();
  await context.env.DB.batch([
    context.env.DB.prepare(`UPDATE devices SET public_key = ? WHERE id = ?`).bind(parsed.data.public_key, deviceId),
    context.env.DB.prepare(`UPDATE auth_sessions SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL`).bind(now, deviceId),
    context.env.DB.prepare(`INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, request_id, outcome) VALUES (?, ?, ?, 'DEVICE_KEY_ROTATED', 'device', ?, ?, 'ACCEPTED')`).bind(crypto.randomUUID(), identity.userId, deviceId, deviceId, context.res.headers.get('x-request-id'))
  ]);
  return context.json({ device_id: deviceId, status: 'KEY_ROTATED' });
});

app.post('/api/v1/stock-counts', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:adjust')) return context.json({ error: { code: 'FORBIDDEN', message: 'Stock counts are not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const parsed = stockCountSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid stock count payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  const balance = await context.env.DB.prepare(`SELECT quantity FROM inventory_balances WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = ?`).bind(parsed.data.location_id, parsed.data.cylinder_type_id, parsed.data.inventory_state).first<{ quantity: number }>();
  const systemQuantity = balance?.quantity ?? 0;
  const variance = parsed.data.counted_quantity - systemQuantity;
  const id = crypto.randomUUID();
  await context.env.DB.prepare(`
    INSERT INTO physical_stock_counts (
      id, location_id, cylinder_type_id, inventory_state,
      counted_quantity, system_quantity, variance_quantity,
      counted_by, counted_at, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
  `).bind(id, parsed.data.location_id, parsed.data.cylinder_type_id, parsed.data.inventory_state, parsed.data.counted_quantity, systemQuantity, variance, identity.userId, parsed.data.counted_at).run();
  await context.env.DB.prepare(`INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, request_id, outcome, details_json) VALUES (?, ?, ?, 'STOCK_COUNT_RECORDED', 'physical_stock_count', ?, ?, 'ACCEPTED', ?)`).bind(crypto.randomUUID(), identity.userId, identity.deviceId, id, context.res.headers.get('x-request-id'), JSON.stringify({ variance_quantity: variance })).run();
  return context.json({ stock_count: { id, system_quantity: systemQuantity, counted_quantity: parsed.data.counted_quantity, variance_quantity: variance, status: 'PENDING' } }, 201);
});

app.post('/api/v1/stock-adjustments', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:adjust')) return context.json({ error: { code: 'FORBIDDEN', message: 'Stock adjustments are not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const parsed = stockAdjustmentSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid stock adjustment payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  const targetLocation = await context.env.DB.prepare('SELECT location_type FROM locations WHERE id = ? AND active = 1').bind(parsed.data.location_id).first<{ location_type: string }>();
  if (!targetLocation || !['INNER_GODOWN', 'OUTER_GODOWN'].includes(targetLocation.location_type)) return context.json({ error: { code: 'INVALID_GODOWN', message: 'Adjustments are restricted to active inner or outer godowns.' } }, 400);
  const id = crypto.randomUUID();
  const adjustmentReason = parsed.data.note?.trim() ? parsed.data.reason + ' — ' + parsed.data.note.trim() : parsed.data.reason;
  await context.env.DB.prepare(`
    INSERT INTO stock_adjustments (
      id, physical_count_id, location_id, cylinder_type_id,
      inventory_state, adjustment_quantity, reason, status, requested_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
  `).bind(id, parsed.data.physical_count_id ?? null, parsed.data.location_id, parsed.data.cylinder_type_id, parsed.data.inventory_state, parsed.data.adjustment_quantity, adjustmentReason, identity.userId).run();
  await context.env.DB.prepare(`
    INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, outcome, details_json)
    VALUES (?, ?, ?, 'STOCK_ADJUSTMENT_REQUESTED', 'stock_adjustment', ?, 'PENDING', ?)
  `).bind(crypto.randomUUID(), identity.userId, identity.deviceId, id, JSON.stringify({
    location_id: parsed.data.location_id, cylinder_type_id: parsed.data.cylinder_type_id,
    inventory_state: parsed.data.inventory_state, adjustment_quantity: parsed.data.adjustment_quantity,
    reason: parsed.data.reason, note: parsed.data.note ?? null
  })).run();
  return context.json({ stock_adjustment: { id, status: 'PENDING', ...parsed.data } }, 201);
});

app.post('/api/v1/stock-adjustments/:id/approve', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:approve')) return context.json({ error: { code: 'FORBIDDEN', message: 'Adjustment approval is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const id = context.req.param('id');
  const adjustment = await context.env.DB.prepare(`SELECT * FROM stock_adjustments WHERE id = ? AND status = 'PENDING'`).bind(id).first<{ location_id: string; cylinder_type_id: string; inventory_state: string; adjustment_quantity: number; reason: string }>();
  if (!adjustment) return context.json({ error: { code: 'NOT_FOUND', message: 'Pending stock adjustment not found.', request_id: context.res.headers.get('x-request-id') } }, 404);

  const now = new Date().toISOString();
  const transactionId = crypto.randomUUID();
  const db = context.env.DB;
  const sequence = await new D1InventoryRepository(db).nextSequence();
  const quantity = Math.abs(adjustment.adjustment_quantity);
  const increase = adjustment.adjustment_quantity > 0;
  const pending = `EXISTS (SELECT 1 FROM stock_adjustments WHERE id = ? AND status = 'PENDING')`;
  const posted = `EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ?)`;
  const ledger = db.prepare(`
    INSERT INTO inventory_ledger (transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id, inventory_state_before, inventory_state_after, source_location_id, destination_location_id, quantity, user_id, device_id, server_timestamp, client_timestamp, server_sequence, reason)
    SELECT ?, ?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ${increase ? pending : '(SELECT changes()) = 1'}
  `).bind(transactionId, crypto.randomUUID(), await sha256Hex(id + ':' + transactionId), adjustment.cylinder_type_id, adjustment.inventory_state, adjustment.inventory_state, increase ? null : adjustment.location_id, increase ? adjustment.location_id : null, quantity, identity.userId, identity.deviceId, now, now, sequence, adjustment.reason, ...(increase ? [id] : []));
  const close = db.prepare(`UPDATE stock_adjustments SET status = 'POSTED', approved_by = ?, posted_transaction_id = ? WHERE id = ? AND status = 'PENDING' AND ${posted}`).bind(identity.userId, transactionId, id, transactionId);
  const results = await db.batch(increase
    ? [
        ledger,
        db.prepare(`INSERT INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${posted} ON CONFLICT(location_id, cylinder_type_id, inventory_state) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`).bind(adjustment.location_id, adjustment.cylinder_type_id, adjustment.inventory_state, quantity, now, transactionId),
        close
      ]
    : [
        db.prepare(`UPDATE inventory_balances SET quantity = quantity - ?, updated_at = ? WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = ? AND quantity >= ? AND ${pending}`).bind(quantity, now, adjustment.location_id, adjustment.cylinder_type_id, adjustment.inventory_state, quantity, id),
        ledger,
        close
      ]);
  if ((results[increase ? 0 : 1]?.meta.changes ?? 0) !== 1) {
    return context.json({ error: { code: 'ADJUSTMENT_NOT_POSTED', message: 'No stock was changed: the balance is insufficient or the adjustment was already processed.', request_id: context.res.headers.get('x-request-id') } }, 409);
  }
  await db.prepare(`
    INSERT INTO audit_logs (id, actor_user_id, device_id, action, entity_type, entity_id, outcome, details_json)
    VALUES (?, ?, ?, 'STOCK_ADJUSTMENT_POSTED', 'stock_adjustment', ?, 'ACCEPTED', ?)
  `).bind(crypto.randomUUID(), identity.userId, identity.deviceId, id, JSON.stringify({ transaction_id: transactionId, quantity: adjustment.adjustment_quantity, reason: adjustment.reason })).run();
  return context.json({ stock_adjustment_id: id, status: 'POSTED', transaction_id: transactionId });
});

app.post('/api/v1/inventory/transactions/:id/reverse', async context => {
  const identity = await resolveBearerIdentity(context.env.DB, context.req.header('authorization'));
  if (!identity || !hasPermission(identity.role, 'inventory:approve')) return context.json({ error: { code: 'FORBIDDEN', message: 'Reversal approval is not permitted.', request_id: context.res.headers.get('x-request-id') } }, 403);
  const parsed = reversalSchema.safeParse(await context.req.json().catch(() => null));
  if (!parsed.success) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid reversal payload.', details: parsed.error.flatten(), request_id: context.res.headers.get('x-request-id') } }, 400);
  const originalId = context.req.param('id');
  if (originalId !== parsed.data.transaction_id) return context.json({ error: { code: 'VALIDATION_ERROR', message: 'Transaction ID mismatch.', request_id: context.res.headers.get('x-request-id') } }, 400);
  const original = await context.env.DB.prepare(`SELECT * FROM inventory_ledger WHERE transaction_id = ?`).bind(originalId).first<{ transaction_type: string; cylinder_type_id: string; source_location_id: string | null; destination_location_id: string | null; quantity: number; inventory_state_before: string | null; inventory_state_after: string | null }>();
  if (!original) return context.json({ error: { code: 'NOT_FOUND', message: 'Inventory transaction not found.', request_id: context.res.headers.get('x-request-id') } }, 404);
  if (original.transaction_type === 'REVERSAL') return context.json({ error: { code: 'REVERSAL_NOT_REVERSIBLE', message: 'A reversal cannot itself be reversed.', request_id: context.res.headers.get('x-request-id') } }, 409);
  const reversalId = crypto.randomUUID();
  const now = new Date().toISOString();
  const db = context.env.DB;
  const sequence = await new D1InventoryRepository(db).nextSequence();
  const notReversed = `NOT EXISTS (SELECT 1 FROM inventory_ledger WHERE reversal_of_transaction_id = ?)`;
  const statements: D1PreparedStatement[] = [];
  if (original.destination_location_id) statements.push(db.prepare(`UPDATE inventory_balances SET quantity = quantity - ?, updated_at = ? WHERE location_id = ? AND cylinder_type_id = ? AND inventory_state = ? AND quantity >= ? AND ${notReversed}`).bind(original.quantity, now, original.destination_location_id, original.cylinder_type_id, original.inventory_state_after, original.quantity, originalId));
  const ledgerIndex = statements.length;
  statements.push(db.prepare(`INSERT INTO inventory_ledger (transaction_id, client_tx_id, payload_hash_sha256, transaction_type, cylinder_type_id, inventory_state_before, inventory_state_after, source_location_id, destination_location_id, quantity, user_id, device_id, server_timestamp, client_timestamp, server_sequence, reason, reversal_of_transaction_id) SELECT ?, ?, ?, 'REVERSAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${original.destination_location_id ? '(SELECT changes()) = 1' : notReversed}`).bind(reversalId, crypto.randomUUID(), await sha256Hex(originalId + ':' + reversalId), original.cylinder_type_id, original.inventory_state_after, original.inventory_state_before, original.destination_location_id, original.source_location_id, original.quantity, identity.userId, identity.deviceId, now, now, sequence, parsed.data.reason, originalId, ...(original.destination_location_id ? [] : [originalId])));
  if (original.source_location_id) statements.push(db.prepare(`INSERT INTO inventory_balances (location_id, cylinder_type_id, inventory_state, quantity, updated_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM inventory_ledger WHERE transaction_id = ?) ON CONFLICT(location_id, cylinder_type_id, inventory_state) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`).bind(original.source_location_id, original.cylinder_type_id, original.inventory_state_before, original.quantity, now, reversalId));
  const results = await db.batch(statements);
  if ((results[ledgerIndex]?.meta.changes ?? 0) !== 1) {
    return context.json({ error: { code: 'REVERSAL_NOT_POSTED', message: 'No stock was changed: the transaction was already reversed or the stock has since moved.', request_id: context.res.headers.get('x-request-id') } }, 409);
  }
  return context.json({ reversal_transaction_id: reversalId, reverses: originalId, status: 'POSTED' });
});

export default app;
