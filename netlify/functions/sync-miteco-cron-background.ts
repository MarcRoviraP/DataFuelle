import { createClient } from '@supabase/supabase-js';
import {
  extractFuelPrices,
  fetchAllStations,
  MitecoApiError,
  parseMitecoDecimal,
  resolveMitecoBaseUrl,
} from '../../src/services/mitecoClient';

/**
 * Scheduled Cron Function — Runs directly as a background function.
 * Schedule: 00:00 and 12:00 UTC daily.
 *
 * Architecture: Cron IS the background function. No HTTP indirection needed.
 * Background functions can run up to 15 minutes (vs 10s for regular functions).
 */

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SECRET_KEY || '';
const MIN_EXPECTED_STATIONS = 100;

const parseMitecoNumber = (val: string | number | undefined): number => {
  return parseMitecoDecimal(val) ?? 0;
};

export const handler = async (_event: any) => {
  const startTime = Date.now();
  console.log('⏰ [Cron] sync-miteco-cron triggered at', new Date().toISOString());

  // Guard: fail fast if env vars missing
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    const msg = '❌ [Cron] CRITICAL: Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars. Check Netlify dashboard > Site configuration > Environment variables.';
    console.error(msg);
    return { statusCode: 500, body: msg };
  }

  try {
    // 1. Fetch MITECO data with timeout, bounded retries, and completeness guard
    const mitecoBaseUrl = resolveMitecoBaseUrl();
    console.log(`📡 [Cron] Fetching from MITECO API (${mitecoBaseUrl})...`);
    const { stations: stationsList, fecha } = await fetchAllStations({
      baseUrl: mitecoBaseUrl,
      timeoutMs: 25000,
      maxRetries: 3,
      baseDelayMs: 1000,
      minStations: MIN_EXPECTED_STATIONS,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DataFuelle-Cron/1.0)',
      },
    });

    console.log(`✅ [Cron] Received ${stationsList.length} stations from MITECO (Fecha: ${fecha ?? 'N/A'})`);

    // 2. Init Supabase with service role (bypasses RLS)
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Test connection
    const { error: testError } = await supabase.from('stations').select('count', { count: 'exact', head: true });
    if (testError) {
      throw new Error(`Supabase connection failed: ${testError.message}`);
    }
    console.log('✅ [Cron] Supabase connection OK');

    const recordedAt = new Date().toISOString();
    const CHUNK_SIZE = 500;
    const CONCURRENCY = 4;
    let totalInsertedHistory = 0;
    let totalSkippedHistory = 0;
    let stationsUpdated = 0;

    const chunks = [];
    for (let i = 0; i < stationsList.length; i += CHUNK_SIZE) {
      chunks.push(stationsList.slice(i, i + CHUNK_SIZE));
    }

    const processChunk = async (chunk: typeof stationsList, chunkNum: number) => {
      console.log(`  -> Chunk ${chunkNum}/${chunks.length}...`);

      const chunkStationIds = chunk.map((s: any) => parseInt(s.IDEESS)).filter(Boolean);

      // Get latest known prices from `stations` (1 row per station, never hits PostgREST 1000-row limit
      // and stays accurate even after old `price_history` rows are archived to Storage).
      const { data: latestStations, error: fetchError } = await supabase
        .from('stations')
        .select('external_id, last_price_95, last_price_98, last_price_diesel')
        .in('external_id', chunkStationIds);

      if (fetchError) {
        console.error(`  ❌ Error fetching current station prices for chunk ${chunkNum}:`, fetchError.message);
        return;
      }

      // Build map of last known prices per station
      const latestMap = new Map<number, { p95: number; p98: number; pD: number }>();
      latestStations?.forEach(r => {
        latestMap.set(r.external_id, {
          p95: Number(r.last_price_95 ?? 0),
          p98: Number(r.last_price_98 ?? 0),
          pD: Number(r.last_price_diesel ?? 0)
        });
      });

      // Upsert station metadata
      const stationsData = chunk.map((s) => {
        const id = parseInt(s.IDEESS, 10);
        if (!id) return null;
        const { price95, price98, priceDiesel } = extractFuelPrices(s);
        return {
          external_id: id,
          name: String(s['Rótulo'] || 'Unknown').trim(),
          brand: String(s['Rótulo'] || 'Unknown').trim(),
          address: s['Dirección'] || '',
          latitude: parseMitecoNumber(s['Latitud']),
          longitude: parseMitecoNumber(s['Longitud (WGS84)']),
          municipality: s['Municipio'] || '',
          province: s['Provincia'] || '',
          postal_code: s['C.P.'] || '',
          schedule: s['Horario'] || '',
          updated_at: recordedAt,
          last_price_95: price95,
          last_price_98: price98,
          last_price_diesel: priceDiesel,
        };
      }).filter(Boolean);

      const { error: stationError } = await supabase.from('stations').upsert(stationsData, { onConflict: 'external_id' });
      if (stationError) {
        console.error(`  ❌ Error upserting stations chunk ${chunkNum}:`, stationError.message);
      } else {
        stationsUpdated += stationsData.length;
      }

      // Insert only changed prices
      const pricesToInsert = chunk.map((s: any) => {
        const id = parseInt(s.IDEESS);
        const p95 = parseMitecoNumber(s['Precio Gasolina 95 E5']);
        const p98 = parseMitecoNumber(s['Precio Gasolina 98 E5']);
        const pDiesel = parseMitecoNumber(s['Precio Gasoleo A']);

        if (p95 <= 0 && pDiesel <= 0 && p98 <= 0) return null;

        const last = latestMap.get(id);
        const hasChanged = !last || (
          Math.abs(last.p95 - p95) > 0.0001 ||
          Math.abs(last.pD - pDiesel) > 0.0001 ||
          Math.abs(last.p98 - p98) > 0.0001
        );

        if (!hasChanged) {
          totalSkippedHistory++;
          return null;
        }

        return {
          station_id: id,
          price_95: p95 > 0 ? p95 : null,
          price_diesel: pDiesel > 0 ? pDiesel : null,
          price_98: p98 > 0 ? p98 : null,
          recorded_at: recordedAt
        };
      }).filter(Boolean);

      if (pricesToInsert.length > 0) {
        const { error: priceError } = await supabase.from('price_history').insert(pricesToInsert);
        if (priceError) {
          console.error(`  ❌ Error inserting price history chunk ${chunkNum}:`, priceError.message);
        } else {
          totalInsertedHistory += pricesToInsert.length;
        }
      }
    };

    // 3. Process in parallel batches to stay well within Netlify's scheduled function timeout
    for (let i = 0; i < chunks.length; i += CONCURRENCY) {
      const batch = chunks.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map((chunk, offset) => processChunk(chunk, i + offset + 1)));
    }

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    const summary = `✅ [Cron] Completed in ${duration}s | Stations updated: ${stationsUpdated} | Price records inserted: ${totalInsertedHistory} | Skipped (no change): ${totalSkippedHistory}`;
    console.log(summary);

    return {
      statusCode: 200,
      body: JSON.stringify({ success: true, duration, stationsUpdated, totalInsertedHistory, totalSkippedHistory })
    };

  } catch (error: unknown) {
    if (error instanceof MitecoApiError) {
      console.error(`❌ [Cron] MITECO failure (${error.kind}): ${error.message}. Preserving existing stored data.`);
      return {
        statusCode: 502,
        body: JSON.stringify({ error: `MITECO sync failed (${error.kind})` }),
      };
    }
    console.error('❌ [Cron] Critical error:', error instanceof Error ? error.message : 'Unknown error');
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Internal synchronization error' }),
    };
  }
};
