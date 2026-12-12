import { describe, expect, it } from 'vitest';
import { createHealthHandler } from '../netlify/functions/health';

describe('/api/health', () => {
  it('returns status ok when prices are fresher than 24 hours', async () => {
    const handler = createHealthHandler({
      now: () => new Date('2026-12-12T12:00:00.000Z'),
      getLatestPricesUpdatedAt: async () => '2026-12-12T06:00:00.000Z',
    });

    const res = await handler({ httpMethod: 'GET' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      status: 'ok',
      prices_updated_at: '2026-12-12T06:00:00.000Z',
      prices_age_hours: 6,
    });
  });

  it('returns status degraded when prices are older than 24 hours', async () => {
    const handler = createHealthHandler({
      now: () => new Date('2026-12-12T12:00:00.000Z'),
      getLatestPricesUpdatedAt: async () => '2026-12-09T12:00:00.000Z',
    });

    const res = await handler({ httpMethod: 'GET' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      status: 'degraded',
      prices_updated_at: '2026-12-09T12:00:00.000Z',
      prices_age_hours: 72,
    });
  });

  it('returns status degraded when prices_updated_at cannot be loaded', async () => {
    const handler = createHealthHandler({
      now: () => new Date('2026-12-12T12:00:00.000Z'),
      getLatestPricesUpdatedAt: async () => null,
    });

    const res = await handler({ httpMethod: 'GET' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      status: 'degraded',
      prices_updated_at: null,
      prices_age_hours: null,
    });
  });

  it('rejects non-GET methods with 405', async () => {
    const handler = createHealthHandler({
      getLatestPricesUpdatedAt: async () => '2026-12-12T12:00:00.000Z',
    });

    const res = await handler({ httpMethod: 'POST' });
    expect(res.statusCode).toBe(405);
  });
});
