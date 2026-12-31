import { Hono } from 'hono';
import { syncBatchSchema } from '../../../packages/api-contracts/src/index.js';

interface Env {
  DB: D1Database;
  ATTACHMENTS: R2Bucket;
  ENVIRONMENT: string;
}

const app = new Hono<{ Bindings: Env }>();

app.use('*', async (context, next) => {
  const requestId = context.req.header('x-request-id') ?? crypto.randomUUID();
  context.header('x-request-id', requestId);
  await next();
});

app.get('/health', context => context.json({ status: 'ok', service: 'ims-api' }));
app.get('/api/v1/health', context => context.json({ status: 'ok', apiVersion: 'v1' }));

app.post('/api/v1/sync/transactions', async context => {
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

  return context.json({
    accepted: 0,
    rejected: parsed.data.transactions.length,
    results: parsed.data.transactions.map(() => ({
      state: 'REJECTED',
      code: 'NOT_PROVISIONED',
      reason: 'Device authentication and inventory repository initialization are required before synchronization.'
    }))
  }, 501);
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

export default app;
