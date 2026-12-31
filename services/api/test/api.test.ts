import { describe, expect, it } from 'vitest';
import app from '../src/index.js';

const env = {
  DB: {} as D1Database,
  ATTACHMENTS: {} as R2Bucket,
  ENVIRONMENT: 'test'
};

describe('API foundation', () => {
  it('serves health endpoints', async () => {
    const health = await app.request('/health', {}, env);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok' });

    const versioned = await app.request('/api/v1/health', {}, env);
    expect(versioned.status).toBe(200);
  });

  it('returns a consistent 404 shape', async () => {
    const response = await app.request('/api/v1/does-not-exist', {}, env);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('does not accept a device ID header as authentication', async () => {
    const protectedPaths = [
      '/api/v1/locations',
      '/api/v1/cylinder-types',
      '/api/v1/inventory/balances',
      '/api/v1/plant-consignments',
      '/api/v1/truck-trips',
      '/api/v1/sync/cursor',
      '/api/v1/sync/transactions'
    ];
    for (const path of protectedPaths) {
      const response = await app.request(path, {
        headers: { 'x-device-id': 'known-active-device-id' }
      }, env);
      expect([401, 403]).toContain(response.status);
    }
  });

  it('rejects synchronization without a bearer session', async () => {
    const response = await app.request('/api/v1/sync/transactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transactions: [] })
    }, env);
    expect(response.status).toBe(401);
  });
});
