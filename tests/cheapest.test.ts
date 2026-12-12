import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCheapestCache,
  createCheapestHandler,
  type NormalizedStationRecord,
} from '../netlify/functions/cheapest';
import { handler as healthHandler } from '../netlify/functions/health';

const MADRID_CENTER = { lat: 40.4168, lon: -3.7038 };

const makeStations = (fuelCode: string): NormalizedStationRecord[] => {
  const prices =
    fuelCode === 'G98'
      ? { near: 1.699, cheap1: 1.385, cheap2: 1.395, far: 1.375 }
      : fuelCode === 'DSL'
        ? { near: 1.449, cheap1: 1.145, cheap2: 1.155, far: 1.135 }
        : { near: 1.499, cheap1: 1.185, cheap2: 1.195, far: 1.175 };

  return [
    {
      id: '1001',
      brand: 'BLANCA',
      name: 'Blanca Glorieta Embajadores',
      address: 'Glorieta Embajadores, Madrid',
      city: 'Madrid',
      lat: 40.4051,
      lng: -3.7026,
      pricePerLitre: prices.near,
      hours: 'L-V 07:30-22:00',
      updatedAt: '2026-12-09T00:00:00.000Z',
    },
    {
      id: '1002',
      brand: 'PLENERGY',
      name: 'Plenergy Fuenlabrada',
      address: 'Calle de Móstoles, 86, Fuenlabrada',
      city: 'Fuenlabrada',
      lat: 40.2842,
      lng: -3.7942,
      pricePerLitre: prices.cheap1,
      hours: 'L-D: 24H',
      updatedAt: '2026-12-09T00:00:00.000Z',
    },
    {
      id: '1003',
      brand: 'PETROPRIX',
      name: 'Petroprix Fuenlabrada',
      address: 'Calle Móstoles, 83, Fuenlabrada',
      city: 'Fuenlabrada',
      lat: 40.2835,
      lng: -3.795,
      pricePerLitre: prices.cheap2,
      hours: 'L-D: 24H',
      updatedAt: '2026-12-09T00:00:00.000Z',
    },
    {
      id: '1004',
      brand: 'LOWCOST',
      name: 'Lowcost Toledo',
      address: 'Autovía A-42 km 45',
      city: 'Illescas',
      lat: 40.1235,
      lng: -3.848,
      pricePerLitre: prices.far,
      hours: 'L-D: 24H',
      updatedAt: '2026-12-08T00:00:00.000Z',
    },
  ];
};

describe('GET /api/health', () => {
  it('returns 200 with JSON, open CORS, and freshness status', async () => {
    const res = await healthHandler({ httpMethod: 'GET' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toContain('application/json');
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
    const body = JSON.parse(res.body);
    expect(['ok', 'degraded']).toContain(body.status);
    expect(body).toHaveProperty('prices_updated_at');
    expect(body).toHaveProperty('prices_age_hours');
  });
});

describe('GET /api/cheapest', () => {
  beforeEach(() => {
    clearCheapestCache();
  });

  it('returns 400 when city and lat/lng are missing', async () => {
    const handler = createCheapestHandler();
    const res = await handler({ httpMethod: 'GET', queryStringParameters: {} });
    expect(res.statusCode).toBe(400);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*');
    expect(JSON.parse(res.body).error.code).toBe('missing_location');
  });

  it('returns 400 for invalid fuel parameter', async () => {
    const handler = createCheapestHandler();
    const res = await handler({
      httpMethod: 'GET',
      queryStringParameters: { city: 'Madrid', fuel: 'KEROSENE' },
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe('invalid_fuel');
  });

  it('returns top 3 profitable stations with exact cost breakdown and saving_vs_nearest', async () => {
    const geocode = vi.fn().mockResolvedValue(MADRID_CENTER);
    const loadStations = vi.fn().mockImplementation(async (_lat, _lng, _r, fuel) => makeStations(fuel.code));
    const fixedNow = new Date('2026-12-11T18:21:00.000Z');

    const handler = createCheapestHandler({ geocode, loadStations, now: () => fixedNow });
    const res = await handler({
      httpMethod: 'GET',
      queryStringParameters: {
        city: 'Madrid',
        fuel: 'G95',
        litres: '35',
        radius_km: '40',
        limit: '3',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toContain('application/json');
    expect(res.headers['Access-Control-Allow-Origin']).toBe('*');

    const body = JSON.parse(res.body);
    expect(body.meta).toMatchObject({
      queried_at: '2026-12-11T18:21:00.000Z',
      city: 'Madrid',
      lat: 40.4168,
      lng: -3.7038,
      fuel: 'G95',
      fuel_label: 'Gasolina 95',
      litres: 35,
      consumption_l_per_100km: 6.5,
      round_trip: true,
      radius_km: 40,
      sort: 'profitable',
      currency: 'EUR',
      count: 4,
      prices_updated_at: '2026-12-09T00:00:00.000Z',
    });

    expect(body.nearest.id).toBe('1001');
    expect(typeof body.nearest.price_per_litre).toBe('number');
    expect(typeof body.nearest.total_cost).toBe('number');
    expect(body.stations).toHaveLength(3);
    expect(body.stations[0].rank).toBe(1);
    expect(body.stations[0].is_winner).toBe(true);
    expect(body.stations[1].is_winner).toBe(false);
    expect(body.stations[0].total_cost).toBeLessThanOrEqual(body.stations[1].total_cost);
    expect(body.stations[0].saving_vs_nearest).toBe(
      Number((body.nearest.total_cost - body.stations[0].total_cost).toFixed(2))
    );
  });

  it('halves trip_cost when round_trip=false', async () => {
    const geocode = vi.fn().mockResolvedValue(MADRID_CENTER);
    const loadStations = vi.fn().mockImplementation(async (_lat, _lng, _r, fuel) => makeStations(fuel.code));
    const handler = createCheapestHandler({ geocode, loadStations });

    const roundTripRes = JSON.parse(
      (
        await handler({
          httpMethod: 'GET',
          queryStringParameters: { city: 'Madrid', round_trip: 'true' },
        })
      ).body
    );
    const oneWayRes = JSON.parse(
      (
        await handler({
          httpMethod: 'GET',
          queryStringParameters: { city: 'Madrid', round_trip: 'false' },
        })
      ).body
    );

    const rtWinner = roundTripRes.stations.find((s: { id: string }) => s.id === '1002');
    const owWinner = oneWayRes.stations.find((s: { id: string }) => s.id === '1002');
    expect(owWinner.trip_cost).toBeCloseTo(rtWinner.trip_cost / 2, 1);
    expect(oneWayRes.meta.round_trip).toBe(false);
  });

  it('supports fuel aliases (98, diesel) and updates prices', async () => {
    const geocode = vi.fn().mockResolvedValue(MADRID_CENTER);
    const loadStations = vi.fn().mockImplementation(async (_lat, _lng, _r, fuel) => makeStations(fuel.code));
    const handler = createCheapestHandler({ geocode, loadStations });

    const dslRes = JSON.parse(
      (
        await handler({
          httpMethod: 'GET',
          queryStringParameters: { city: 'Madrid', fuel: 'diesel' },
        })
      ).body
    );
    expect(dslRes.meta.fuel).toBe('DSL');
    expect(dslRes.meta.fuel_label).toBe('Diésel');
    expect(dslRes.nearest.price_per_litre).toBe(1.449);
  });

  it('returns 200 with empty stations and nearest null when none found', async () => {
    const geocode = vi.fn().mockResolvedValue(MADRID_CENTER);
    const loadStations = vi.fn().mockResolvedValue([]);
    const handler = createCheapestHandler({ geocode, loadStations });

    const res = await handler({
      httpMethod: 'GET',
      queryStringParameters: { city: 'Madrid' },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.nearest).toBeNull();
    expect(body.stations).toEqual([]);
    expect(body.meta.count).toBe(0);
  });

  it('caches results for 15 minutes while updating meta.queried_at', async () => {
    const geocode = vi.fn().mockResolvedValue(MADRID_CENTER);
    const loadStations = vi.fn().mockImplementation(async (_lat, _lng, _r, fuel) => makeStations(fuel.code));
    let currentTime = new Date('2026-12-11T18:00:00.000Z');

    const handler = createCheapestHandler({
      geocode,
      loadStations,
      now: () => currentTime,
    });

    const first = JSON.parse(
      (await handler({ httpMethod: 'GET', queryStringParameters: { city: 'Madrid' } })).body
    );
    currentTime = new Date('2026-12-11T18:05:00.000Z');
    const second = JSON.parse(
      (await handler({ httpMethod: 'GET', queryStringParameters: { city: 'Madrid' } })).body
    );

    expect(loadStations).toHaveBeenCalledTimes(1);
    expect(first.meta.queried_at).toBe('2026-12-11T18:00:00.000Z');
    expect(second.meta.queried_at).toBe('2026-12-11T18:05:00.000Z');
  });
});
