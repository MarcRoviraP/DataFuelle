import { createClient } from '@supabase/supabase-js';
import {
  fetchAllStations,
  parseMitecoDecimal,
  type MitecoStationRaw,
} from '../../src/services/mitecoClient';
import { calculateDistance, geocodeAddress } from '../../src/utils/geo';
import {
  calculateSavingVsNearest,
  calculateStationCosts,
} from '../../src/utils/fuelCost';

export type FuelCode = 'G95' | 'G98' | 'DSL';
export type SortMode = 'profitable' | 'price' | 'distance';

interface FuelSpec {
  code: FuelCode;
  label: string;
  supabaseColumn: 'last_price_95' | 'last_price_98' | 'last_price_diesel';
  mitecoField: 'Precio Gasolina 95 E5' | 'Precio Gasolina 98 E5' | 'Precio Gasoleo A';
}

export interface NormalizedStationRecord {
  id: string;
  brand: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  pricePerLitre: number;
  hours: string;
  updatedAt: string;
}

export interface NearestStationDto {
  id: string;
  brand: string;
  name: string;
  address: string;
  city: string;
  distance_km: number;
  price_per_litre: number;
  fuel_cost: number;
  trip_cost: number;
  total_cost: number;
  hours: string;
  updated_at: string;
}

export interface RankedStationDto extends NearestStationDto {
  rank: number;
  is_winner: boolean;
  saving_vs_nearest: number;
}

export interface CheapestMetaDto {
  queried_at: string;
  city: string | null;
  lat: number;
  lng: number;
  fuel: FuelCode;
  fuel_label: string;
  litres: number;
  consumption_l_per_100km: number;
  round_trip: boolean;
  radius_km: number;
  sort: SortMode;
  currency: 'EUR';
  count: number;
  prices_updated_at: string | null;
}

export interface CheapestResponseDto {
  meta: CheapestMetaDto;
  nearest: NearestStationDto | null;
  stations: RankedStationDto[];
}

export interface CheapestDependencies {
  geocode?: (query: string) => Promise<{ lat: number; lon: number } | null>;
  loadStations?: (
    lat: number,
    lng: number,
    radiusKm: number,
    fuel: FuelSpec
  ) => Promise<NormalizedStationRecord[]>;
  now?: () => Date;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const STATION_SELECT_COLUMNS =
  'external_id,name,address,municipality,province,latitude,longitude,schedule,brand,postal_code,last_price_95,last_price_98,last_price_diesel,updated_at';

const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const responseCache = new Map<
  string,
  { payload: Omit<CheapestResponseDto, 'meta'> & { meta: Omit<CheapestMetaDto, 'queried_at'> }; expiresAt: number }
>();

export const clearCheapestCache = (): void => {
  responseCache.clear();
};

const FUEL_SPECS: Record<FuelCode, FuelSpec> = {
  G95: {
    code: 'G95',
    label: 'Gasolina 95',
    supabaseColumn: 'last_price_95',
    mitecoField: 'Precio Gasolina 95 E5',
  },
  G98: {
    code: 'G98',
    label: 'Gasolina 98',
    supabaseColumn: 'last_price_98',
    mitecoField: 'Precio Gasolina 98 E5',
  },
  DSL: {
    code: 'DSL',
    label: 'Diésel',
    supabaseColumn: 'last_price_diesel',
    mitecoField: 'Precio Gasoleo A',
  },
};

const parseFuel = (raw: string | undefined): FuelSpec | null => {
  if (!raw || !raw.trim()) return FUEL_SPECS.G95;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'g95' || normalized === '95') return FUEL_SPECS.G95;
  if (normalized === 'g98' || normalized === '98') return FUEL_SPECS.G98;
  if (normalized === 'dsl' || normalized === 'diesel' || normalized === 'diésel') return FUEL_SPECS.DSL;
  return null;
};

const parseSort = (raw: string | undefined): SortMode | null => {
  if (!raw || !raw.trim()) return 'profitable';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'profitable' || normalized === 'price' || normalized === 'distance') {
    return normalized;
  }
  return null;
};

const parseBooleanParam = (raw: string | undefined, defaultVal: boolean): boolean | null => {
  if (raw === undefined || raw.trim() === '') return defaultVal;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return null;
};

const parseNumberParam = (
  raw: string | undefined,
  defaultVal: number,
  min: number,
  max: number,
  options?: { integer?: boolean; exclusiveMin?: boolean }
): number | null => {
  if (raw === undefined || raw.trim() === '') return defaultVal;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  if (options?.integer && !Number.isInteger(parsed)) return null;
  if (options?.exclusiveMin ? parsed <= min : parsed < min) return null;
  if (parsed > max) return null;
  return parsed;
};

const cleanStationName = (name: string): string => {
  if (!name) return '';
  const cleaned = name.replace(/[+_]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned
    .toLowerCase()
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
};

const toIsoDate = (raw: string | null | undefined, fallbackIso: string): string => {
  if (!raw) return fallbackIso;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return fallbackIso;
  return parsed.toISOString();
};

const roundTo = (value: number, decimals: number): number => Number(value.toFixed(decimals));

const jsonError = (statusCode: number, code: string, message: string) => ({
  statusCode,
  headers: {
    ...BASE_HEADERS,
    'Cache-Control': 'no-store',
  },
  body: JSON.stringify({
    error: { code, message },
  }),
});

const fetchStationsFromSupabase = async (
  lat: number,
  lng: number,
  radiusKm: number,
  fuel: FuelSpec,
  nowIso: string
): Promise<NormalizedStationRecord[]> => {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';

  if (!supabaseUrl || !supabaseKey) {
    return [];
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const deltaLat = radiusKm / 111;
    const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
    const deltaLon = radiusKm / (111 * cosLat);

    const { data, error } = await supabase
      .from('stations')
      .select(STATION_SELECT_COLUMNS)
      .gte('latitude', lat - deltaLat)
      .lte('latitude', lat + deltaLat)
      .gte('longitude', lng - deltaLon)
      .lte('longitude', lng + deltaLon);

    if (error || !data || data.length === 0) {
      return [];
    }

    return (data as Record<string, unknown>[])
      .map((row) => {
        const price = Number(row[fuel.supabaseColumn] ?? 0);
        const sLat = Number(row.latitude);
        const sLng = Number(row.longitude);
        const brand = String(row.brand || '').trim();
        const rawName = String(row.name || brand || 'Estación sin nombre');

        return {
          id: String(row.external_id ?? ''),
          brand,
          name: cleanStationName(rawName),
          address: String(row.address || '').trim(),
          city: String(row.municipality || '').trim(),
          lat: sLat,
          lng: sLng,
          pricePerLitre: price,
          hours: String(row.schedule || '').trim(),
          updatedAt: toIsoDate(typeof row.updated_at === 'string' ? row.updated_at : null, nowIso),
        };
      })
      .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.pricePerLitre >= 0.1);
  } catch (err) {
    console.warn('[cheapest] Supabase query failed, falling back to MITECO:', err);
    return [];
  }
};

const fetchStationsFromMiteco = async (
  fuel: FuelSpec,
  nowIso: string
): Promise<NormalizedStationRecord[]> => {
  const { stations } = await fetchAllStations({
    timeoutMs: 12000,
    maxRetries: 1,
    baseDelayMs: 400,
  });

  return stations
    .map((s: MitecoStationRaw) => {
      const sLat = parseMitecoDecimal(s['Latitud']) ?? NaN;
      const sLng = parseMitecoDecimal(s['Longitud (WGS84)']) ?? NaN;
      const price = parseMitecoDecimal(s[fuel.mitecoField]) ?? 0;
      const brand = String(s['Rótulo'] || '').trim();

      return {
        id: String(s['IDEESS'] || '').trim(),
        brand,
        name: cleanStationName(brand || 'Estación sin nombre'),
        address: String(s['Dirección'] || '').trim(),
        city: String(s['Municipio'] || '').trim(),
        lat: sLat,
        lng: sLng,
        pricePerLitre: price,
        hours: String(s['Horario'] || '').trim(),
        updatedAt: nowIso,
      };
    })
    .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.pricePerLitre >= 0.1);
};

const defaultLoadStations = async (
  lat: number,
  lng: number,
  radiusKm: number,
  fuel: FuelSpec,
  nowIso: string
): Promise<NormalizedStationRecord[]> => {
  const supabaseStations = await fetchStationsFromSupabase(lat, lng, radiusKm, fuel, nowIso);
  if (supabaseStations.length > 0) {
    return supabaseStations;
  }
  return fetchStationsFromMiteco(fuel, nowIso);
};

export const createCheapestHandler = (deps: CheapestDependencies = {}) => {
  return async (event: {
    httpMethod?: string;
    queryStringParameters?: Record<string, string | undefined> | null;
  }) => {
    const method = (event.httpMethod || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      return {
        statusCode: 204,
        headers: BASE_HEADERS,
        body: '',
      };
    }

    if (method !== 'GET') {
      return jsonError(405, 'method_not_allowed', 'Only GET requests are supported.');
    }

    const params = event.queryStringParameters ?? {};
    const rawCity = params.city?.trim() || '';
    const hasLat = params.lat !== undefined && params.lat.trim() !== '';
    const hasLng = params.lng !== undefined && params.lng.trim() !== '';

    if (!rawCity && !hasLat && !hasLng) {
      return jsonError(
        400,
        'missing_location',
        "Provide either 'city' or both 'lat' and 'lng' query parameters."
      );
    }

    if (hasLat !== hasLng) {
      return jsonError(
        400,
        'invalid_coordinates',
        "Both 'lat' and 'lng' must be provided together."
      );
    }

    let lat: number | null = null;
    let lng: number | null = null;
    if (hasLat && hasLng) {
      const parsedLat = Number(params.lat);
      const parsedLng = Number(params.lng);
      if (
        !Number.isFinite(parsedLat) ||
        !Number.isFinite(parsedLng) ||
        parsedLat < -90 ||
        parsedLat > 90 ||
        parsedLng < -180 ||
        parsedLng > 180
      ) {
        return jsonError(
          400,
          'invalid_coordinates',
          "Parameters 'lat' (-90..90) and 'lng' (-180..180) must be valid numbers."
        );
      }
      lat = parsedLat;
      lng = parsedLng;
    }

    const fuelSpec = parseFuel(params.fuel);
    if (!fuelSpec) {
      return jsonError(
        400,
        'invalid_fuel',
        "Invalid 'fuel'. Supported values: G95, 95, G98, 98, DSL, diesel."
      );
    }

    const litres = parseNumberParam(params.litres, 35, 0, 500, { exclusiveMin: true });
    if (litres === null) {
      return jsonError(400, 'invalid_litres', "Parameter 'litres' must be a number between 0 and 500.");
    }

    const consumption = parseNumberParam(params.consumption, 6.5, 0, 50, { exclusiveMin: true });
    if (consumption === null) {
      return jsonError(
        400,
        'invalid_consumption',
        "Parameter 'consumption' must be a number between 0 and 50 L/100km."
      );
    }

    const roundTrip = parseBooleanParam(params.round_trip, true);
    if (roundTrip === null) {
      return jsonError(400, 'invalid_round_trip', "Parameter 'round_trip' must be 'true' or 'false'.");
    }

    const radiusKm = parseNumberParam(params.radius_km, 40, 5, 100);
    if (radiusKm === null) {
      return jsonError(400, 'invalid_radius', "Parameter 'radius_km' must be a number between 5 and 100.");
    }

    const limit = parseNumberParam(params.limit, 3, 1, 10, { integer: true });
    if (limit === null) {
      return jsonError(400, 'invalid_limit', "Parameter 'limit' must be an integer between 1 and 10.");
    }

    const sort = parseSort(params.sort);
    if (!sort) {
      return jsonError(
        400,
        'invalid_sort',
        "Invalid 'sort'. Supported values: profitable, price, distance."
      );
    }

    const now = deps.now ? deps.now() : new Date();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();

    const cacheKey = JSON.stringify({
      city: rawCity ? rawCity.toLowerCase() : null,
      lat: lat !== null ? roundTo(lat, 4) : null,
      lng: lng !== null ? roundTo(lng, 4) : null,
      fuel: fuelSpec.code,
      litres,
      consumption,
      roundTrip,
      radiusKm,
      limit,
      sort,
    });

    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      const responseBody: CheapestResponseDto = {
        meta: {
          queried_at: nowIso,
          ...cached.payload.meta,
        },
        nearest: cached.payload.nearest,
        stations: cached.payload.stations,
      };
      return {
        statusCode: 200,
        headers: {
          ...BASE_HEADERS,
          'Cache-Control': 'public, max-age=900, s-maxage=900',
        },
        body: JSON.stringify(responseBody),
      };
    }

    if (lat === null || lng === null) {
      const geocodeFn = deps.geocode ?? geocodeAddress;
      const geocoded = await geocodeFn(rawCity.slice(0, 100));
      if (!geocoded) {
        return jsonError(404, 'city_not_found', `Could not geocode city '${rawCity}'.`);
      }
      lat = geocoded.lat;
      lng = geocoded.lon;
    }

    let rawStations: NormalizedStationRecord[];
    try {
      rawStations = deps.loadStations
        ? await deps.loadStations(lat, lng, radiusKm, fuelSpec)
        : await defaultLoadStations(lat, lng, radiusKm, fuelSpec, nowIso);
    } catch (err) {
      console.error('[cheapest] Failed to load stations:', err);
      return jsonError(502, 'upstream_unavailable', 'Unable to fetch fuel station prices right now.');
    }

    const inRadius = rawStations
      .map((s) => {
        const rawDistance = calculateDistance(lat!, lng!, s.lat, s.lng);
        const costs = calculateStationCosts(
          s.pricePerLitre,
          rawDistance,
          litres,
          consumption,
          roundTrip
        );
        return {
          station: s,
          rawDistance,
          costs,
        };
      })
      .filter((item) => item.rawDistance <= radiusKm && item.station.pricePerLitre >= 0.1);

    let latestUpdatedAt: string | null = null;
    for (const item of inRadius) {
      if (!latestUpdatedAt || item.station.updatedAt > latestUpdatedAt) {
        latestUpdatedAt = item.station.updatedAt;
      }
    }

    const metaWithoutQueriedAt: Omit<CheapestMetaDto, 'queried_at'> = {
      city: rawCity || null,
      lat: roundTo(lat, 4),
      lng: roundTo(lng, 4),
      fuel: fuelSpec.code,
      fuel_label: fuelSpec.label,
      litres,
      consumption_l_per_100km: consumption,
      round_trip: roundTrip,
      radius_km: radiusKm,
      sort,
      currency: 'EUR',
      count: inRadius.length,
      prices_updated_at: latestUpdatedAt,
    };

    if (inRadius.length === 0) {
      const emptyPayload = {
        meta: metaWithoutQueriedAt,
        nearest: null,
        stations: [] as RankedStationDto[],
      };
      responseCache.set(cacheKey, { payload: emptyPayload, expiresAt: nowMs + CACHE_TTL_MS });
      return {
        statusCode: 200,
        headers: {
          ...BASE_HEADERS,
          'Cache-Control': 'public, max-age=900, s-maxage=900',
        },
        body: JSON.stringify({
          meta: { queried_at: nowIso, ...metaWithoutQueriedAt },
          nearest: null,
          stations: [],
        } satisfies CheapestResponseDto),
      };
    }

    const nearestEntry = inRadius.reduce((prev, curr) =>
      curr.rawDistance < prev.rawDistance ? curr : prev
    );

    const nearestDto: NearestStationDto = {
      id: nearestEntry.station.id,
      brand: nearestEntry.station.brand,
      name: nearestEntry.station.name,
      address: nearestEntry.station.address,
      city: nearestEntry.station.city,
      distance_km: roundTo(nearestEntry.rawDistance, 1),
      price_per_litre: roundTo(nearestEntry.station.pricePerLitre, 3),
      fuel_cost: nearestEntry.costs.refuelCost,
      trip_cost: nearestEntry.costs.travelCost,
      total_cost: nearestEntry.costs.estimatedCost,
      hours: nearestEntry.station.hours,
      updated_at: nearestEntry.station.updatedAt,
    };

    const sorted = [...inRadius].sort((a, b) => {
      if (sort === 'profitable') {
        if (a.costs.estimatedCost !== b.costs.estimatedCost) {
          return a.costs.estimatedCost - b.costs.estimatedCost;
        }
        return a.rawDistance - b.rawDistance;
      }
      if (sort === 'price') {
        if (a.station.pricePerLitre !== b.station.pricePerLitre) {
          return a.station.pricePerLitre - b.station.pricePerLitre;
        }
        return a.rawDistance - b.rawDistance;
      }
      return a.rawDistance - b.rawDistance;
    });

    const rankedStations: RankedStationDto[] = sorted.slice(0, limit).map((item, idx) => ({
      rank: idx + 1,
      is_winner: idx === 0,
      id: item.station.id,
      brand: item.station.brand,
      name: item.station.name,
      address: item.station.address,
      city: item.station.city,
      distance_km: roundTo(item.rawDistance, 1),
      price_per_litre: roundTo(item.station.pricePerLitre, 3),
      fuel_cost: item.costs.refuelCost,
      trip_cost: item.costs.travelCost,
      total_cost: item.costs.estimatedCost,
      saving_vs_nearest: calculateSavingVsNearest(
        nearestEntry.costs.estimatedCost,
        item.costs.estimatedCost
      ),
      hours: item.station.hours,
      updated_at: item.station.updatedAt,
    }));

    const cachePayload = {
      meta: metaWithoutQueriedAt,
      nearest: nearestDto,
      stations: rankedStations,
    };
    responseCache.set(cacheKey, { payload: cachePayload, expiresAt: nowMs + CACHE_TTL_MS });

    const responseBody: CheapestResponseDto = {
      meta: {
        queried_at: nowIso,
        ...metaWithoutQueriedAt,
      },
      nearest: nearestDto,
      stations: rankedStations,
    };

    return {
      statusCode: 200,
      headers: {
        ...BASE_HEADERS,
        'Cache-Control': 'public, max-age=900, s-maxage=900',
      },
      body: JSON.stringify(responseBody),
    };
  };
};

export const handler = createCheapestHandler();
