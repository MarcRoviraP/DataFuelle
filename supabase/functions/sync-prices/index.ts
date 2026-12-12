import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const MITECO_API_BASE_URL = (
  Deno.env.get("MITECO_API_BASE_URL") ??
  "https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes"
).replace(/\/+$/, "");
const API_URL = `${MITECO_API_BASE_URL}/EstacionesTerrestres/`;
const MIN_EXPECTED_STATIONS = 100;
const CHUNK_SIZE = 500;
const CONCURRENCY = 4;

const parseMitecoNumber = (val: string | number | undefined): number => {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const parsed = parseFloat(String(val).trim().replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
};

async function fetchWithRetry(
  url: string,
  options: RequestInit,
  maxRetries = 3,
  timeoutMs = 20000
): Promise<Response> {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return response;
      console.warn(`Attempt ${i + 1} failed with status ${response.status}`);
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        throw new Error(`Non-retryable HTTP ${response.status}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Attempt ${i + 1} failed: ${msg}`);
      if (i === maxRetries - 1 || msg.startsWith("Non-retryable")) throw err;
    }
    await new Promise((r) => setTimeout(r, 1500 * Math.pow(2, i)));
  }
  throw new Error("Failed to fetch after retries");
}

function extractCallerKey(req: Request): string {
  const auth = req.headers.get("authorization") ?? "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return (req.headers.get("apikey") ?? "").trim();
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ success: false, error: "Method not allowed. Use POST." }),
      { status: 405, headers: { "Content-Type": "application/json" } }
    );
  }

  const callerKey = extractCallerKey(req);
  if (!SUPABASE_URL || !callerKey) {
    return new Response(
      JSON.stringify({ success: false, error: "Unauthorized" }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  const supabase = createClient(SUPABASE_URL, callerKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Verify caller key has admin/service-role privileges
  const { error: authError } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 1,
  });
  if (authError) {
    return new Response(
      JSON.stringify({ success: false, error: "Forbidden: admin key required" }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  const startTime = Date.now();
  const region = Deno.env.get("SB_REGION") ?? "unknown";
  console.log(`[sync-prices] Starting MITECO sync in region=${region}...`);

  try {
    const response = await fetchWithRetry(API_URL, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (compatible; DataFuelle-Sync/1.0)",
      },
    });

    const rawText = await response.text();
    let json: { Fecha?: string; ListaEESSPrecio?: unknown };
    try {
      json = JSON.parse(rawText);
    } catch {
      throw new Error("Malformed JSON response from MITECO API — preserving existing data");
    }

    const stationsList = json.ListaEESSPrecio;
    if (!Array.isArray(stationsList) || stationsList.length < MIN_EXPECTED_STATIONS) {
      throw new Error(
        `Invalid or incomplete response from MITECO API (${Array.isArray(stationsList) ? stationsList.length : 0} stations) — preserving existing data`
      );
    }

    console.log(
      `[sync-prices] Received ${stationsList.length} stations from MITECO (Fecha: ${json.Fecha ?? "N/A"})`
    );

    const recordedAt = new Date().toISOString();
    let totalInsertedHistory = 0;
    let totalSkippedHistory = 0;
    let stationsUpdated = 0;
    let chunkErrors = 0;

    const chunks: Record<string, string>[][] = [];
    for (let i = 0; i < stationsList.length; i += CHUNK_SIZE) {
      chunks.push(stationsList.slice(i, i + CHUNK_SIZE));
    }

    const processChunk = async (chunk: Record<string, string>[], chunkIdx: number) => {
      const chunkStationIds = chunk
        .map((s) => parseInt(s.IDEESS, 10))
        .filter((id) => Number.isFinite(id) && id > 0);

      const { data: latestStations, error: fetchError } = await supabase
        .from("stations")
        .select("external_id, last_price_95, last_price_98, last_price_diesel")
        .in("external_id", chunkStationIds);

      if (fetchError) {
        chunkErrors++;
        console.error(`Error fetching stations chunk [${chunkIdx}]:`, fetchError.message);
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

          const p95 = parseMitecoNumber(s["Precio Gasolina 95 E5"]);
          const p98 = parseMitecoNumber(s["Precio Gasolina 98 E5"]);
          const pDiesel = parseMitecoNumber(s["Precio Gasoleo A"]);

          return {
            external_id: id,
            name: String(s["Rótulo"] || "Unknown").trim(),
            brand: String(s["Rótulo"] || "Unknown").trim(),
            address: s["Dirección"] || "",
            latitude: parseMitecoNumber(s["Latitud"]),
            longitude: parseMitecoNumber(s["Longitud (WGS84)"]),
            municipality: s["Municipio"] || "",
            province: s["Provincia"] || "",
            postal_code: s["C.P."] || "",
            schedule: s["Horario"] || "",
            updated_at: recordedAt,
            last_price_95: p95 > 0 ? p95 : null,
            last_price_98: p98 > 0 ? p98 : null,
            last_price_diesel: pDiesel > 0 ? pDiesel : null,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      const { error: stationError } = await supabase
        .from("stations")
        .upsert(stationsData, { onConflict: "external_id" });
      if (stationError) {
        chunkErrors++;
        console.error(`Error upserting stations chunk [${chunkIdx}]:`, stationError.message);
      } else {
        stationsUpdated += stationsData.length;
      }

      const pricesToInsert = chunk
        .map((s) => {
          const id = parseInt(s.IDEESS, 10);
          if (!Number.isFinite(id) || id <= 0) return null;
          const p95 = parseMitecoNumber(s["Precio Gasolina 95 E5"]);
          const p98 = parseMitecoNumber(s["Precio Gasolina 98 E5"]);
          const pDiesel = parseMitecoNumber(s["Precio Gasoleo A"]);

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
          .from("price_history")
          .insert(pricesToInsert);
        if (priceError) {
          chunkErrors++;
          console.error(`Error inserting price_history chunk [${chunkIdx}]:`, priceError.message);
        } else {
          totalInsertedHistory += pricesToInsert.length;
        }
      }
    };

    for (let i = 0; i < chunks.length; i += CONCURRENCY) {
      const batch = chunks.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map((chunk, offset) => processChunk(chunk, i + offset + 1)));
    }

    const duration = Number(((Date.now() - startTime) / 1000).toFixed(2));
    console.log(
      `[sync-prices] Completed in ${duration}s | updated=${stationsUpdated} | inserted=${totalInsertedHistory} | skipped=${totalSkippedHistory} | errors=${chunkErrors}`
    );

    if (stationsUpdated === 0 || chunkErrors > 0) {
      return new Response(
        JSON.stringify({
          success: false,
          region,
          error: `Sync completed with errors (updated=${stationsUpdated}, errors=${chunkErrors})`,
        }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        region,
        miteco_fecha: json.Fecha ?? null,
        stats: {
          total: stationsList.length,
          updated_stations: stationsUpdated,
          inserted_history: totalInsertedHistory,
          skipped_history: totalSkippedHistory,
          duration_seconds: duration,
        },
        timestamp: recordedAt,
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("[sync-prices] Critical error:", error);
    return new Response(
      JSON.stringify({
        success: false,
        region,
        error: error instanceof Error ? error.message : String(error),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
