import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import {
  extractFuelPrices,
  fetchAllStations,
  MitecoApiError,
  parseMitecoDecimal,
  resolveMitecoBaseUrl,
  type MitecoStationRaw,
  type MitecoStationsEnvelope,
} from '../src/services/mitecoClient.ts';

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const MIN_EXPECTED_STATIONS = 100;
const CHUNK_SIZE = 500;
const CONCURRENCY = 4;

const parseMitecoNumber = (val: string | number | undefined): number =>
  parseMitecoDecimal(val) ?? 0;

export async function runSync(): Promise<{
  durationSeconds: number;
  stationsUpdated: number;
  totalInsertedHistory: number;
  totalSkippedHistory: number;
  recordedAt: string;
}> {
  const startTime = Date.now();
  console.log('[sync-miteco] Triggered at', new Date().toISOString());

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY environment variables.'
    );
  }

  const localFile = process.env.MITECO_LOCAL_FILE?.trim();
  let stationsList: MitecoStationRaw[];
  let fecha: string | null = null;

  if (localFile) {
    console.log(`[sync-miteco] Loading MITECO snapshot from ${localFile}...`);
    const raw = await readFile(localFile, 'utf8');
    const parsed = JSON.parse(raw) as Partial<MitecoStationsEnvelope>;
    if (!Array.isArray(parsed.ListaEESSPrecio) || parsed.ListaEESSPrecio.length < MIN_EXPECTED_STATIONS) {
      throw new MitecoApiError(
        'empty_response',
        `Local MITECO file has invalid or incomplete dataset (${Array.isArray(parsed.ListaEESSPrecio) ? parsed.ListaEESSPrecio.length : 0} stations)`
      );
    }
    stationsList = parsed.ListaEESSPrecio;
    fecha = typeof parsed.Fecha === 'string' && parsed.Fecha.trim() ? parsed.Fecha.trim() : null;
  } else {
    const mitecoBaseUrl = resolveMitecoBaseUrl();
    console.log(`[sync-miteco] Fetching from MITECO API (${mitecoBaseUrl})...`);

    const result = await fetchAllStations({
      baseUrl: mitecoBaseUrl,
      timeoutMs: 25000,
      maxRetries: 3,
      baseDelayMs: 1000,
      minStations: MIN_EXPECTED_STATIONS,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DataFuelle-Sync/1.0)',
      },
    });
    stationsList = result.stations;
    fecha = result.fecha;
  }

  console.log(
    `[sync-miteco] Received ${stationsList.length} stations from MITECO (Fecha: ${fecha ?? 'N/A'})`
  );

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: testError } = await supabase
    .from('stations')
    .select('count', { count: 'exact', head: true });
  if (testError) {
    throw new Error(`Supabase connection failed: ${testError.message}`);
  }
  console.log('[sync-miteco] Supabase connection OK');

  const recordedAt = new Date().toISOString();
  let totalInsertedHistory = 0;
  let totalSkippedHistory = 0;
  let stationsUpdated = 0;
  let chunkErrors = 0;

  const chunks: MitecoStationRaw[][] = [];
  for (let i = 0; i < stationsList.length; i += CHUNK_SIZE) {
    chunks.push(stationsList.slice(i, i + CHUNK_SIZE));
  }

  const processChunk = async (chunk: MitecoStationRaw[], chunkNum: number) => {
    const chunkStationIds = chunk
      .map((s) => parseInt(s.IDEESS, 10))
      .filter((id) => Number.isFinite(id) && id > 0);

    const { data: latestStations, error: fetchError } = await supabase
      .from('stations')
      .select('external_id, last_price_95, last_price_98, last_price_diesel')
      .in('external_id', chunkStationIds);

    if (fetchError) {
      chunkErrors++;
      console.error(
        `[sync-miteco] Error fetching current station prices for chunk ${chunkNum}/${chunks.length}:`,
        fetchError.message
      );
      return;
    }

    const latestMap = new Map<number, { p95: number; p98: number; pD: number }>();
    latestStations?.forEach((r) => {
      latestMap.set(r.external_id, {
        p95: Number(r.last_price_95 ?? 0),
        p98: Number(r.last_price_98 ?? 0),
        pD: Number(r.last_price_diesel ?? 0),
      });
    });

    const stationsData = chunk
      .map((s) => {
        const id = parseInt(s.IDEESS, 10);
        if (!Number.isFinite(id) || id <= 0) return null;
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
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    const { error: stationError } = await supabase
      .from('stations')
      .upsert(stationsData, { onConflict: 'external_id' });
    if (stationError) {
      chunkErrors++;
      console.error(
        `[sync-miteco] Error upserting stations chunk ${chunkNum}/${chunks.length}:`,
        stationError.message
      );
    } else {
      stationsUpdated += stationsData.length;
    }

    const pricesToInsert = chunk
      .map((s) => {
        const id = parseInt(s.IDEESS, 10);
        if (!Number.isFinite(id) || id <= 0) return null;
        const p95 = parseMitecoNumber(s['Precio Gasolina 95 E5']);
        const p98 = parseMitecoNumber(s['Precio Gasolina 98 E5']);
        const pDiesel = parseMitecoNumber(s['Precio Gasoleo A']);

        if (p95 <= 0 && pDiesel <= 0 && p98 <= 0) return null;

        const last = latestMap.get(id);
        const hasChanged =
          !last ||
          Math.abs(last.p95 - p95) > 0.0001 ||
          Math.abs(last.pD - pDiesel) > 0.0001 ||
          Math.abs(last.p98 - p98) > 0.0001;

        if (!hasChanged) {
          totalSkippedHistory++;
          return null;
        }

        return {
          station_id: id,
          price_95: p95 > 0 ? p95 : null,
          price_diesel: pDiesel > 0 ? pDiesel : null,
          price_98: p98 > 0 ? p98 : null,
          recorded_at: recordedAt,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    if (pricesToInsert.length > 0) {
      const { error: priceError } = await supabase
        .from('price_history')
        .insert(pricesToInsert);
      if (priceError) {
        chunkErrors++;
        console.error(
          `[sync-miteco] Error inserting price history chunk ${chunkNum}/${chunks.length}:`,
          priceError.message
        );
      } else {
        totalInsertedHistory += pricesToInsert.length;
      }
    }
  };

  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map((chunk, offset) => processChunk(chunk, i + offset + 1))
    );
  }

  const durationSeconds = Number(((Date.now() - startTime) / 1000).toFixed(2));
  console.log(
    `[sync-miteco] Completed in ${durationSeconds}s | Stations updated: ${stationsUpdated} | Price records inserted: ${totalInsertedHistory} | Skipped: ${totalSkippedHistory} | Chunk errors: ${chunkErrors}`
  );

  if (stationsUpdated === 0 || chunkErrors > 0) {
    throw new Error(
      `Sync finished with errors (stationsUpdated=${stationsUpdated}, chunkErrors=${chunkErrors})`
    );
  }

  return {
    durationSeconds,
    stationsUpdated,
    totalInsertedHistory,
    totalSkippedHistory,
    recordedAt,
  };
}

runSync().catch((error: unknown) => {
  if (error instanceof MitecoApiError) {
    const cause = error.cause as { code?: string; message?: string; cause?: { code?: string; message?: string } } | undefined;
    const detail = cause?.cause?.code || cause?.code || cause?.message || '';
    console.error(
      `[sync-miteco] MITECO failure (${error.kind}): ${error.message}${detail ? ` [cause: ${detail}]` : ''}. Preserving existing stored data.`
    );
  } else {
    console.error(
      '[sync-miteco] Critical error:',
      error instanceof Error ? error.message : 'Unknown error'
    );
  }
  process.exit(1);
});
