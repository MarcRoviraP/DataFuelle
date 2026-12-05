import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { handler } from '../netlify/functions/gemini-advice';

describe('gemini-advice Netlify Function', () => {
  const originalKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    if (originalKey !== undefined) {
      process.env.GEMINI_API_KEY = originalKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  });

  it('rejects non-POST methods with 405', async () => {
    const res = await handler({ httpMethod: 'GET' });
    expect(res.statusCode).toBe(405);
    expect(res.headers.Allow).toBe('POST');
  });

  it('returns 503 with safe fallback when GEMINI_API_KEY is not configured', async () => {
    const res = await handler({ httpMethod: 'POST', body: '{}' });
    expect(res.statusCode).toBe(503);
    const parsed = JSON.parse(res.body);
    expect(parsed.advice).toBeTruthy();
    expect(res.body).not.toContain('GEMINI_API_KEY');
  });

  it('returns 400 on malformed JSON when key is present', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const res = await handler({ httpMethod: 'POST', body: '{not-json' });
    expect(res.statusCode).toBe(400);
  });

  it('returns 400 on missing or out-of-range fields', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const res = await handler({
      httpMethod: 'POST',
      body: JSON.stringify({
        poblacion: 'Valencia',
        precioActual: 999,
        precioPrediccion: 1.5,
        estacionNombre: 'Estación Test',
        estacionDireccion: 'Calle 1',
      }),
    });
    expect(res.statusCode).toBe(400);
  });
});
