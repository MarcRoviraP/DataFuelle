export const DEFAULT_MITECO_API_BASE_URL =
  'https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes';

export type MitecoErrorKind =
  | 'http_4xx'
  | 'http_5xx'
  | 'timeout'
  | 'network'
  | 'invalid_json'
  | 'invalid_schema'
  | 'empty_response';

export class MitecoApiError extends Error {
  readonly kind: MitecoErrorKind;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(
    kind: MitecoErrorKind,
    message: string,
    options?: { status?: number; retryable?: boolean; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'MitecoApiError';
    this.kind = kind;
    this.status = options?.status;
    this.retryable = options?.retryable ?? false;
  }
}

export interface MitecoStationRaw {
  IDEESS: string;
  Rótulo: string;
  Dirección: string;
  Municipio: string;
  Provincia: string;
  'C.P.': string;
  Horario: string;
  Latitud: string;
  'Longitud (WGS84)': string;
  Margen?: string;
  Localidad?: string;
  IDMunicipio?: string;
  IDProvincia?: string;
  IDCCAA?: string;
  'Precio Gasolina 95 E5'?: string;
  'Precio Gasolina 98 E5'?: string;
  'Precio Gasoleo A'?: string;
  [key: string]: string | undefined;
}

export interface MitecoStationsEnvelope {
  Fecha?: string;
  ListaEESSPrecio: MitecoStationRaw[];
  Nota?: string;
  ResultadoConsulta?: string;
}

export interface MitecoProvinceItem {
  IDPovincia: string;
  IDCCAA: string;
  Provincia: string;
  CCAA: string;
}

export interface MitecoMunicipalityItem {
  IDMunicipio: string;
  IDProvincia: string;
  IDCCAA: string;
  Municipio: string;
  Provincia: string;
  CCAA: string;
}

export interface MitecoRequestOptions {
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

const stripTrailingSlash = (url: string): string => url.replace(/\/+$/, '');

export const resolveMitecoBaseUrl = (override?: string): string => {
  if (override && override.trim()) {
    return stripTrailingSlash(override.trim());
  }

  const metaEnv =
    typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ? (import.meta as unknown as { env: Record<string, string | undefined> }).env
      : undefined;

  const procEnv =
    typeof process !== 'undefined' && process.env ? process.env : undefined;

  const configured =
    procEnv?.MITECO_API_BASE_URL ||
    metaEnv?.VITE_MITECO_API_BASE_URL ||
    metaEnv?.MITECO_API_BASE_URL;

  return stripTrailingSlash((configured && configured.trim()) || DEFAULT_MITECO_API_BASE_URL);
};

export const getEstacionesTerrestresUrl = (baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/EstacionesTerrestres/`;

export const getComunidadesAutonomasUrl = (baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/Listados/ComunidadesAutonomas/`;

export const getProvinciasUrl = (baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/Listados/Provincias/`;

export const getMunicipiosUrl = (baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/Listados/Municipios/`;

export const getFiltroProvinciaUrl = (provinceId: string, baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/EstacionesTerrestres/FiltroProvincia/${encodeURIComponent(provinceId)}`;

export const getFiltroMunicipioUrl = (municipalityId: string, baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/EstacionesTerrestres/FiltroMunicipio/${encodeURIComponent(municipalityId)}`;

export const getFiltroProductoUrl = (productId: string, baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/EstacionesTerrestres/FiltroProducto/${encodeURIComponent(productId)}`;

export const getEstacionesHistUrl = (dateDdMmYyyy: string, baseUrl?: string): string =>
  `${resolveMitecoBaseUrl(baseUrl)}/EstacionesTerrestresHist/${encodeURIComponent(dateDdMmYyyy)}`;

export const parseMitecoDecimal = (val: string | number | null | undefined): number | null => {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
};

export interface ExtractedFuelPrices {
  price95: number | null;
  price98: number | null;
  priceDiesel: number | null;
}

export const extractFuelPrices = (station: MitecoStationRaw): ExtractedFuelPrices => {
  const toValidPrice = (raw: string | undefined): number | null => {
    const num = parseMitecoDecimal(raw);
    return num !== null && num > 0 ? num : null;
  };

  return {
    price95: toValidPrice(station['Precio Gasolina 95 E5']),
    price98: toValidPrice(station['Precio Gasolina 98 E5']),
    priceDiesel: toValidPrice(station['Precio Gasoleo A']),
  };
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });

export const fetchMitecoJson = async <T>(
  url: string,
  options: MitecoRequestOptions = {}
): Promise<T> => {
  const timeoutMs = options.timeoutMs ?? 15000;
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 500);
  const fetchFn = options.fetchImpl ?? fetch;
  const sleepFn = options.sleepImpl ?? defaultSleep;

  let lastError: MitecoApiError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(options.headers ?? {}),
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        const status = response.status;
        if (status >= 500 || status === 429) {
          throw new MitecoApiError(
            status === 429 ? 'http_4xx' : 'http_5xx',
            `MITECO API returned HTTP ${status}`,
            { status, retryable: true }
          );
        }
        throw new MitecoApiError('http_4xx', `MITECO API returned HTTP ${status}`, {
          status,
          retryable: false,
        });
      }

      const rawText = await response.text();
      if (!rawText || !rawText.trim()) {
        throw new MitecoApiError('invalid_json', 'MITECO API returned an empty body', {
          status: response.status,
          retryable: false,
        });
      }

      try {
        return JSON.parse(rawText) as T;
      } catch (parseErr) {
        throw new MitecoApiError('invalid_json', 'MITECO API returned malformed JSON', {
          status: response.status,
          retryable: false,
          cause: parseErr,
        });
      }
    } catch (err) {
      let apiErr: MitecoApiError;
      if (err instanceof MitecoApiError) {
        apiErr = err;
      } else if (err instanceof Error && err.name === 'AbortError') {
        apiErr = new MitecoApiError(
          'timeout',
          `MITECO API request timed out after ${timeoutMs}ms`,
          { retryable: true, cause: err }
        );
      } else {
        apiErr = new MitecoApiError(
          'network',
          `MITECO API network error: ${err instanceof Error ? err.message : String(err)}`,
          { retryable: true, cause: err }
        );
      }

      lastError = apiErr;

      if (!apiErr.retryable || attempt >= maxRetries) {
        throw apiErr;
      }

      const delayMs = baseDelayMs * Math.pow(2, attempt);
      await sleepFn(delayMs);
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  throw lastError ?? new MitecoApiError('network', 'MITECO API request failed');
};

const validateStationsEnvelope = (
  payload: unknown,
  minStations = 1
): { fecha: string | null; stations: MitecoStationRaw[] } => {
  if (!payload || typeof payload !== 'object') {
    throw new MitecoApiError('invalid_schema', 'MITECO stations payload is not an object');
  }
  const envelope = payload as Partial<MitecoStationsEnvelope>;
  if (!Array.isArray(envelope.ListaEESSPrecio)) {
    throw new MitecoApiError('invalid_schema', 'MITECO payload is missing ListaEESSPrecio array');
  }
  if (envelope.ListaEESSPrecio.length === 0) {
    throw new MitecoApiError('empty_response', 'MITECO API returned 0 stations');
  }
  if (envelope.ListaEESSPrecio.length < minStations) {
    throw new MitecoApiError(
      'empty_response',
      `MITECO API returned incomplete dataset (${envelope.ListaEESSPrecio.length} < ${minStations})`
    );
  }

  return {
    fecha: typeof envelope.Fecha === 'string' && envelope.Fecha.trim() ? envelope.Fecha.trim() : null,
    stations: envelope.ListaEESSPrecio,
  };
};

export const fetchAllStations = async (
  options: MitecoRequestOptions & { minStations?: number } = {}
): Promise<{ fecha: string | null; stations: MitecoStationRaw[] }> => {
  const url = getEstacionesTerrestresUrl(options.baseUrl);
  const payload = await fetchMitecoJson<MitecoStationsEnvelope>(url, options);
  return validateStationsEnvelope(payload, options.minStations ?? 1);
};

export const fetchStationsByProvince = async (
  provinceId: string,
  options: MitecoRequestOptions = {}
): Promise<{ fecha: string | null; stations: MitecoStationRaw[] }> => {
  const url = getFiltroProvinciaUrl(provinceId, options.baseUrl);
  const payload = await fetchMitecoJson<MitecoStationsEnvelope>(url, options);
  return validateStationsEnvelope(payload, 1);
};

export const fetchProvinces = async (
  options: MitecoRequestOptions = {}
): Promise<MitecoProvinceItem[]> => {
  const url = getProvinciasUrl(options.baseUrl);
  const payload = await fetchMitecoJson<unknown>(url, options);
  if (!Array.isArray(payload)) {
    throw new MitecoApiError('invalid_schema', 'MITECO provinces response is not an array');
  }
  if (payload.length === 0) {
    throw new MitecoApiError('empty_response', 'MITECO provinces response is empty');
  }
  return payload as MitecoProvinceItem[];
};

export const fetchMunicipalities = async (
  options: MitecoRequestOptions = {}
): Promise<MitecoMunicipalityItem[]> => {
  const url = getMunicipiosUrl(options.baseUrl);
  const payload = await fetchMitecoJson<unknown>(url, options);
  if (!Array.isArray(payload)) {
    throw new MitecoApiError('invalid_schema', 'MITECO municipalities response is not an array');
  }
  if (payload.length === 0) {
    throw new MitecoApiError('empty_response', 'MITECO municipalities response is empty');
  }
  return payload as MitecoMunicipalityItem[];
};
