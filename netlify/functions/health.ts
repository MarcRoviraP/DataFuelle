import { createClient } from '@supabase/supabase-js';

const STALE_THRESHOLD_HOURS = 24;

const JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

export interface HealthDependencies {
  getLatestPricesUpdatedAt?: () => Promise<string | null>;
  now?: () => Date;
}

const defaultGetLatestPricesUpdatedAt = async (): Promise<string | null> => {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supabaseKey =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';

  if (!supabaseUrl || !supabaseKey) {
    return null;
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase
    .from('stations')
    .select('updated_at')
    .not('updated_at', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(1);

  if (error || !data || data.length === 0) {
    if (error) {
      console.error('[health] Failed to query latest prices_updated_at:', error.message);
    }
    return null;
  }

  const raw = data[0]?.updated_at;
  if (typeof raw !== 'string') return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

export const createHealthHandler = (deps: HealthDependencies = {}) => {
  return async (event: { httpMethod?: string }) => {
    const method = (event.httpMethod || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      return {
        statusCode: 204,
        headers: JSON_HEADERS,
        body: '',
      };
    }

    if (method !== 'GET') {
      return {
        statusCode: 405,
        headers: JSON_HEADERS,
        body: JSON.stringify({
          error: {
            code: 'method_not_allowed',
            message: 'Only GET requests are supported.',
          },
        }),
      };
    }

    const now = deps.now ? deps.now() : new Date();
    let pricesUpdatedAt: string | null = null;
    try {
      const fetchLatest = deps.getLatestPricesUpdatedAt ?? defaultGetLatestPricesUpdatedAt;
      pricesUpdatedAt = await fetchLatest();
    } catch (err) {
      console.error(
        '[health] Unexpected error checking price freshness:',
        err instanceof Error ? err.message : 'Unknown error'
      );
      pricesUpdatedAt = null;
    }

    if (!pricesUpdatedAt) {
      console.warn('[health] Price freshness degraded: prices_updated_at is unavailable');
      return {
        statusCode: 200,
        headers: JSON_HEADERS,
        body: JSON.stringify({
          status: 'degraded',
          prices_updated_at: null,
          prices_age_hours: null,
        }),
      };
    }

    const updatedMs = new Date(pricesUpdatedAt).getTime();
    const ageHours = Math.max(0, Number(((now.getTime() - updatedMs) / (1000 * 60 * 60)).toFixed(1)));
    const isStale = ageHours > STALE_THRESHOLD_HOURS;

    if (isStale) {
      console.warn(
        `[health] Price freshness degraded: prices_updated_at=${pricesUpdatedAt} (${ageHours}h old > ${STALE_THRESHOLD_HOURS}h threshold)`
      );
    }

    return {
      statusCode: 200,
      headers: JSON_HEADERS,
      body: JSON.stringify({
        status: isStale ? 'degraded' : 'ok',
        prices_updated_at: pricesUpdatedAt,
        prices_age_hours: ageHours,
      }),
    };
  };
};

export const handler = createHealthHandler();
