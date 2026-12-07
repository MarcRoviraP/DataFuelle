import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_MITECO_API_BASE_URL,
  MitecoApiError,
  extractFuelPrices,
  fetchAllStations,
  fetchMunicipalities,
  fetchProvinces,
  fetchStationsByProvince,
  getEstacionesTerrestresUrl,
  getFiltroProvinciaUrl,
  resolveMitecoBaseUrl,
  type MitecoStationRaw,
} from '../src/services/mitecoClient';

const SAMPLE_STATION: MitecoStationRaw = {
  IDEESS: '16305',
  Rótulo: 'STELS ',
  Dirección: 'AVENIDA VALENCIA, 35',
  Municipio: 'Ademuz',
  Provincia: 'VALENCIA / VALÈNCIA',
  'C.P.': '46140',
  Horario: 'L-D: 24H',
  Latitud: '40,063028',
  'Longitud (WGS84)': '-1,285361',
  Margen: 'D',
  IDMunicipio: '6966',
  IDProvincia: '46',
  IDCCAA: '10',
  'Precio Gasolina 95 E5': '1,539',
  'Precio Gasolina 98 E5': '1,689',
  'Precio Gasoleo A': '1,499',
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });

describe('mitecoClient — URL configuration & centralized base URL', () => {
  const prevBase = process.env.MITECO_API_BASE_URL;

  beforeEach(() => {
    delete process.env.MITECO_API_BASE_URL;
  });

  afterEach(() => {
    if (prevBase !== undefined) process.env.MITECO_API_BASE_URL = prevBase;
    else delete process.env.MITECO_API_BASE_URL;
  });

  it('defaults to the new energia.serviciosmin.gob.es base URL with trailing slash on EstacionesTerrestres', () => {
    expect(resolveMitecoBaseUrl()).toBe(DEFAULT_MITECO_API_BASE_URL);
    expect(getEstacionesTerrestresUrl()).toBe(
      'https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes/EstacionesTerrestres/'
    );
  });

  it('honors MITECO_API_BASE_URL env var and normalizes trailing slashes', () => {
    process.env.MITECO_API_BASE_URL = 'https://proxy.example.com/miteco///';
    expect(resolveMitecoBaseUrl()).toBe('https://proxy.example.com/miteco');
    expect(getFiltroProvinciaUrl('46')).toBe(
      'https://proxy.example.com/miteco/EstacionesTerrestres/FiltroProvincia/46'
    );
  });
});

describe('mitecoClient — Core API retrieval, parsing, and error handling', () => {
  const noOpSleep = vi.fn(async () => {});

  beforeEach(() => {
    noOpSleep.mockClear();
  });

  it('1. retrieves all stations successfully', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        Fecha: '07/12/2026 18:29:46',
        ResultadoConsulta: 'OK',
        ListaEESSPrecio: [SAMPLE_STATION],
      })
    ) as unknown as typeof fetch;

    const result = await fetchAllStations({ fetchImpl: fetchMock, sleepImpl: noOpSleep });
    expect(result.fecha).toBe('07/12/2026 18:29:46');
    expect(result.stations).toHaveLength(1);
    expect(result.stations[0].IDEESS).toBe('16305');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('2. retrieves province and municipality lists successfully', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/Listados/Provincias/')) {
        return jsonResponse([{ IDPovincia: '46', IDCCAA: '10', Provincia: 'VALENCIA / VALÈNCIA', CCAA: 'Comunitat Valenciana' }]);
      }
      if (url.endsWith('/Listados/Municipios/')) {
        return jsonResponse([{ IDMunicipio: '6966', IDProvincia: '46', IDCCAA: '10', Municipio: 'Ademuz', Provincia: 'VALENCIA / VALÈNCIA', CCAA: 'Comunitat Valenciana' }]);
      }
      return new Response('Not found', { status: 404 });
    }) as unknown as typeof fetch;

    const provinces = await fetchProvinces({ fetchImpl: fetchMock, sleepImpl: noOpSleep });
    const municipalities = await fetchMunicipalities({ fetchImpl: fetchMock, sleepImpl: noOpSleep });

    expect(provinces).toHaveLength(1);
    expect(provinces[0].IDPovincia).toBe('46');
    expect(municipalities).toHaveLength(1);
    expect(municipalities[0].IDMunicipio).toBe('6966');
  });

  it('3. extracts Gasolina 95, Gasolina 98, and Diesel prices without fabricating missing fields', () => {
    expect(extractFuelPrices(SAMPLE_STATION)).toEqual({
      price95: 1.539,
      price98: 1.689,
      priceDiesel: 1.499,
    });

    const partial: MitecoStationRaw = {
      ...SAMPLE_STATION,
      'Precio Gasolina 95 E5': '',
      'Precio Gasolina 98 E5': undefined,
      'Precio Gasoleo A': 'not-a-number',
    };
    expect(extractFuelPrices(partial)).toEqual({
      price95: null,
      price98: null,
      priceDiesel: null,
    });
  });

  it('4. rejects empty API responses with empty_response error', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ Fecha: '07/12/2026', ListaEESSPrecio: [] })
    ) as unknown as typeof fetch;

    await expect(
      fetchAllStations({ fetchImpl: fetchMock, sleepImpl: noOpSleep })
    ).rejects.toMatchObject({
      name: 'MitecoApiError',
      kind: 'empty_response',
      retryable: false,
    });
  });

  it('5. rejects invalid JSON responses without retrying', async () => {
    const fetchMock = vi.fn(async () =>
      new Response('<html><body>Maintenance</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    ) as unknown as typeof fetch;

    await expect(
      fetchAllStations({ fetchImpl: fetchMock, sleepImpl: noOpSleep, maxRetries: 3 })
    ).rejects.toMatchObject({
      name: 'MitecoApiError',
      kind: 'invalid_json',
      retryable: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('6. handles HTTP 4xx (no retry) and HTTP 5xx (retries with backoff)', async () => {
    const fetch404 = vi.fn(async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch;
    await expect(
      fetchStationsByProvince('999', { fetchImpl: fetch404, sleepImpl: noOpSleep, maxRetries: 2 })
    ).rejects.toMatchObject({
      kind: 'http_4xx',
      status: 404,
      retryable: false,
    });
    expect(fetch404).toHaveBeenCalledTimes(1);

    const fetch503 = vi.fn(async () => new Response('Service Unavailable', { status: 503 })) as unknown as typeof fetch;
    await expect(
      fetchAllStations({ fetchImpl: fetch503, sleepImpl: noOpSleep, maxRetries: 2, baseDelayMs: 100 })
    ).rejects.toMatchObject({
      kind: 'http_5xx',
      status: 503,
      retryable: true,
    });
    expect(fetch503).toHaveBeenCalledTimes(3);
    expect(noOpSleep).toHaveBeenNthCalledWith(1, 100);
    expect(noOpSleep).toHaveBeenNthCalledWith(2, 200);
  });

  it('7. handles timeout (AbortError) and network connection failures', async () => {
    const fetchTimeout = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    await expect(
      fetchAllStations({
        fetchImpl: fetchTimeout,
        sleepImpl: noOpSleep,
        timeoutMs: 10,
        maxRetries: 1,
        baseDelayMs: 5,
      })
    ).rejects.toMatchObject({
      kind: 'timeout',
      retryable: true,
    });
    expect(fetchTimeout).toHaveBeenCalledTimes(2);

    const fetchConnErr = vi.fn(async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    }) as unknown as typeof fetch;

    await expect(
      fetchAllStations({
        fetchImpl: fetchConnErr,
        sleepImpl: noOpSleep,
        maxRetries: 1,
        baseDelayMs: 5,
      })
    ).rejects.toMatchObject({
      kind: 'network',
      retryable: true,
    });
    expect(fetchConnErr).toHaveBeenCalledTimes(2);
  });

  it('8. recovers on retry when a transient 503 is followed by HTTP 200', async () => {
    let calls = 0;
    const fetchFlaky = vi.fn(async () => {
      calls++;
      if (calls < 3) {
        return new Response('Temporarily unavailable', { status: 503 });
      }
      return jsonResponse({ Fecha: '07/12/2026', ListaEESSPrecio: [SAMPLE_STATION] });
    }) as unknown as typeof fetch;

    const result = await fetchAllStations({
      fetchImpl: fetchFlaky,
      sleepImpl: noOpSleep,
      maxRetries: 3,
      baseDelayMs: 50,
    });

    expect(result.stations).toHaveLength(1);
    expect(fetchFlaky).toHaveBeenCalledTimes(3);
    expect(noOpSleep).toHaveBeenNthCalledWith(1, 50);
    expect(noOpSleep).toHaveBeenNthCalledWith(2, 100);
  });

  it('9. preserves existing stored dataset when synchronization fails or returns incomplete data', async () => {
    // Simulated persistent store holding last valid snapshot
    let storedStations: MitecoStationRaw[] = [SAMPLE_STATION];
    let writeCount = 0;

    const syncWithGuard = async (fetchImpl: typeof fetch) => {
      try {
        const { stations } = await fetchAllStations({
          fetchImpl,
          sleepImpl: noOpSleep,
          maxRetries: 1,
          baseDelayMs: 10,
          minStations: 100,
        });
        storedStations = stations;
        writeCount++;
      } catch (err) {
        if (!(err instanceof MitecoApiError)) throw err;
        // Preserve existing stored data on API downtime or incomplete payload
      }
    };

    // Case A: HTTP 503 outage
    await syncWithGuard(vi.fn(async () => new Response('Down', { status: 503 })) as unknown as typeof fetch);
    expect(writeCount).toBe(0);
    expect(storedStations).toEqual([SAMPLE_STATION]);

    // Case B: Incomplete response (only 1 station when >= 100 expected for national sync)
    await syncWithGuard(
      vi.fn(async () => jsonResponse({ Fecha: '07/12/2026', ListaEESSPrecio: [SAMPLE_STATION] })) as unknown as typeof fetch
    );
    expect(writeCount).toBe(0);
    expect(storedStations).toEqual([SAMPLE_STATION]);
  });
});
