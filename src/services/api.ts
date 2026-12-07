import { supabase } from './supabaseClient'
import {
  fetchAllStations,
  getEstacionesTerrestresUrl,
  MitecoApiError,
} from './mitecoClient'

export interface FuelType {
  idFuelType: number
  fuelTypeName: string
}

export interface Station {
  idEstacion: number
  nombreEstacion: string
  direccion: string
  longitud: number
  latitud: number
  margen: string
  codPostal: string
  horario: string
  municipio: string
  provincia: string
  marca: string
  precioCombustible: number
  precioBase?: number
  precioG95: number | null
  precioG98: number | null
  precioDiesel: number | null
  distancia?: number
  // Price changes
  diff?: number
  delta_pct?: number
  precioAnterior?: number
  lastUpdate: string
  // Cost calculations
  estimatedCost?: number
  travelCost?: number
  refuelCost?: number
  isBestOption?: boolean
  savingsVsNearest?: number
  anchorLabel?: string
}

const MITECO_URL = getEstacionesTerrestresUrl()

// In-memory cache for MITECO data
let mitecoCache: {
  data: any[]
  timestamp: number
} | null = null

const CACHE_DURATION = 30 * 60 * 1000 // 30 minutes
let pendingMitecoFetch: Promise<any[]> | null = null

const parseMitecoNumber = (val: string): number => {
  if (!val) return 0
  return parseFloat(val.replace(',', '.')) || 0
}

import { calculateDistance } from '../utils/geo'

export const fetchFuelTypes = async (): Promise<FuelType[]> => {
  // Return static fuel types since MITECO is different
  return [
    { idFuelType: 9, fuelTypeName: 'Gasolina 95' },
    { idFuelType: 12, fuelTypeName: 'Gasolina 98' },
    { idFuelType: 6, fuelTypeName: 'Diésel' },
  ]
}

const cleanStationName = (name: string) => {
  if (!name) return ''
  // Replace + and _ with space, collapse multiple spaces
  const cleaned = name.replace(/[+_]/g, ' ').replace(/\s+/g, ' ').trim()
  // Title Case
  return cleaned
    .toLowerCase()
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

const STATION_SELECT_COLUMNS =
  'external_id,name,address,municipality,province,latitude,longitude,schedule,brand,postal_code,last_price_95,last_price_98,last_price_diesel,updated_at'

const isConstrainedNetwork = (): boolean => {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : null
  const conn = nav?.connection || nav?.mozConnection || nav?.webkitConnection
  if (!conn) return false
  if (conn.saveData) return true
  if (typeof conn.effectiveType === 'string' && ['slow-2g', '2g', '3g'].includes(conn.effectiveType)) {
    return true
  }
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 3) {
    return true
  }
  return false
}

const scheduleBackgroundMitecoRefresh = () => {
  if (typeof window === 'undefined' || isConstrainedNetwork() || !isMitecoHealthy) return
  if (mitecoCache && (Date.now() - mitecoCache.timestamp) < CACHE_DURATION) return
  const run = () => {
    prefetchMitecoData(false).catch(() => {})
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 5000 })
  } else {
    globalThis.setTimeout(run, 3000)
  }
}

const fetchStationsFromSupabaseBackup = async (
  latitud: number,
  longitud: number,
  radio: number,
  idFuelType: number
): Promise<Station[]> => {
  console.log('⚡ [Supabase Fast Path] Consultando estaciones de la zona por bounding box...');
  try {
    // Cálculo aproximado de la caja delimitadora (bounding box) para optimizar la consulta
    // 1 grado de latitud es aproximadamente 111 km
    const deltaLat = radio / 111
    // 1 grado de longitud es aproximadamente 111 * cos(latitud) km
    const deltaLon = radio / (111 * Math.cos(latitud * Math.PI / 180))

    const minLat = latitud - deltaLat
    const maxLat = latitud + deltaLat
    const minLon = longitud - deltaLon
    const maxLon = longitud + deltaLon

    console.log(`[Supabase Fast Path] Rango de búsqueda: Lat [${minLat.toFixed(4)}, ${maxLat.toFixed(4)}], Lon [${minLon.toFixed(4)}, ${maxLon.toFixed(4)}]`);

    // Consultamos solo las columnas necesarias para minimizar el payload en datos móviles
    const { data, error } = await supabase
      .from('stations')
      .select(STATION_SELECT_COLUMNS)
      .gte('latitude', minLat)
      .lte('latitude', maxLat)
      .gte('longitude', minLon)
      .lte('longitude', maxLon)

    if (error) throw error

    if (!data || data.length === 0) {
      console.warn('[Supabase Backup] No se encontraron estaciones en el bounding box de Supabase.');
      return []
    }

    console.log(`[Supabase Backup] Se recuperaron ${data.length} estaciones de Supabase.`);

    const fuelKey = idFuelType === 9 ? 'last_price_95' : 
                    idFuelType === 12 ? 'last_price_98' : 
                    'last_price_diesel'

    return data
      .map((s: any) => {
        const price = s[fuelKey] || 0
        const dist = calculateDistance(latitud, longitud, s.latitude, s.longitude)
        
        return {
          idEstacion: s.external_id,
          nombreEstacion: cleanStationName(s.name || 'Estación sin nombre'),
          direccion: s.address || '',
          municipio: s.municipality || '',
          provincia: s.province || '',
          latitud: s.latitude,
          longitud: s.longitude,
          horario: s.schedule || '',
          marca: s.brand || '',
          margen: '',
          codPostal: s.postal_code || '',
          precioCombustible: price,
          precioBase: price,
          precioG95: s.last_price_95 || null,
          precioG98: s.last_price_98 || null,
          precioDiesel: s.last_price_diesel || null,
          distancia: dist,
          lastUpdate: s.updated_at || new Date().toISOString()
        }
      })
      .filter(s => s.distancia <= radio && s.precioCombustible >= 0.1)
      .sort((a, b) => a.distancia - b.distancia)
  } catch (dbErr) {
    console.error('❌ [Supabase Backup Error] Falló la recuperación de respaldo de base de datos:', dbErr)
    return []
  }
}

let isMitecoHealthy = true
let lastHealthCheck = 0
let isCheckingHealth = false

const getPersistedMitecoCache = async (): Promise<any[] | null> => {
  try {
    if (typeof caches === 'undefined') return null
    const cache = await caches.open('datafuelle-miteco-cache')
    const cachedResponse = await cache.match(MITECO_URL)
    if (cachedResponse) {
      const cachedTimestamp = localStorage.getItem('datafuelle_miteco_timestamp')
      if (cachedTimestamp) {
        const timestamp = parseInt(cachedTimestamp, 10)
        const now = Date.now()
        if (!isNaN(timestamp) && (now - timestamp) < CACHE_DURATION) {
          const data = await cachedResponse.json()
          if (Array.isArray(data) && data.length > 0) {
            return data
          }
        }
      }
    }
  } catch (err) {
    console.warn('⚠️ [MITECO Cache] Error al leer de la caché persistente del navegador:', err)
  }
  return null
}

const persistMitecoCache = async (data: any[]) => {
  try {
    if (typeof caches === 'undefined') return
    const cache = await caches.open('datafuelle-miteco-cache')
    await cache.put(MITECO_URL, new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' }
    }))
    localStorage.setItem('datafuelle_miteco_timestamp', Date.now().toString())
  } catch (err) {
    console.warn('⚠️ [MITECO Cache] Error al escribir en la caché persistente del navegador:', err)
  }
}

export const prefetchMitecoData = async (force = false): Promise<any[]> => {
  const now = Date.now()
  
  if (!force && mitecoCache && (now - mitecoCache.timestamp) < CACHE_DURATION) {
    return mitecoCache.data
  }

  if (!force) {
    const persistedData = await getPersistedMitecoCache()
    if (persistedData) {
      const cachedTimestamp = parseInt(localStorage.getItem('datafuelle_miteco_timestamp') || '0', 10)
      mitecoCache = { data: persistedData, timestamp: cachedTimestamp }
      console.log(`📡 [MITECO Prefetch] ¡Éxito! ${persistedData.length} gasolineras recuperadas de la caché persistente del navegador.`)
      return persistedData
    }
  }

  if (isCheckingHealth) {
    if (pendingMitecoFetch) return pendingMitecoFetch
    return mitecoCache?.data || []
  }
  
  isCheckingHealth = true
  console.log('📡 [MITECO Prefetch] Precargando todas las gasolineras de España desde red para renovar caché...')
  
  pendingMitecoFetch = (async () => {
    try {
      const { stations: data } = await fetchAllStations({
        timeoutMs: 12000,
        maxRetries: 2,
        baseDelayMs: 500,
      })

      mitecoCache = { data, timestamp: Date.now() }
      await persistMitecoCache(data)

      isMitecoHealthy = true
      console.log(`📡 [MITECO Prefetch] ¡Éxito! ${data.length} gasolineras precargadas y guardadas en la caché persistente del navegador.`)
      return data
    } catch (err) {
      if (err instanceof MitecoApiError) {
        console.error(`❌ [MITECO Prefetch Error] (${err.kind}): ${err.message}`)
      } else {
        console.error('❌ [MITECO Prefetch Error] No se pudo descargar la base de datos de MITECO desde red:', err)
      }

      // Preserve existing in-memory or persisted dataset on failure
      if (mitecoCache && mitecoCache.data.length > 0) {
        console.warn('⚠️ [MITECO Prefetch Fallback] Conservando caché en memoria anterior ante fallo de red.')
        return mitecoCache.data
      }

      const fallbackData = await getPersistedMitecoCache()
      if (fallbackData) {
        console.warn('⚠️ [MITECO Prefetch Fallback] Usando caché persistente anterior ante fallo de red.')
        mitecoCache = { data: fallbackData, timestamp: now }
        isMitecoHealthy = true
        return fallbackData
      }

      isMitecoHealthy = false
      return []
    } finally {
      pendingMitecoFetch = null
      isCheckingHealth = false
      lastHealthCheck = Date.now()
    }
  })()

  return pendingMitecoFetch
}

export const checkMitecoHealthStatus = async (force = false): Promise<boolean> => {
  if (force || (Date.now() - lastHealthCheck) > CACHE_DURATION) {
    await prefetchMitecoData(force)
  }
  return isMitecoHealthy
}

// Ejecución periódica cada 30 minutos solo en redes rápidas (evita consumir ~12MB en datos móviles)
if (typeof window !== 'undefined') {
  setInterval(async () => {
    if (!isConstrainedNetwork()) {
      await prefetchMitecoData(true)
    }
  }, CACHE_DURATION)
}

export const fetchStationsByRadius = async (
  latitud: number,
  longitud: number,
  radio: number,
  idFuelType: number
): Promise<Station[]> => {
  const now = Date.now()

  // 1. Si ya tenemos caché MITECO fresca en memoria o en Cache API local (0 bytes de red), úsala al instante
  let rawStations: any[] = []
  if (mitecoCache && (now - mitecoCache.timestamp) < CACHE_DURATION) {
    rawStations = mitecoCache.data
  } else {
    const persisted = await getPersistedMitecoCache()
    if (persisted && persisted.length > 0) {
      const cachedTimestamp = parseInt(localStorage.getItem('datafuelle_miteco_timestamp') || '0', 10)
      mitecoCache = { data: persisted, timestamp: cachedTimestamp || now }
      rawStations = persisted
    }
  }

  // 2. Carga en frío (sin caché local): NO bloquear descargando ~12MB de MITECO.
  // Consultar directamente el bounding box en Supabase (~30-60KB, ~150ms en 4G).
  if (rawStations.length === 0) {
    const supabaseStations = await fetchStationsFromSupabaseBackup(latitud, longitud, radio, idFuelType)
    if (supabaseStations.length > 0) {
      scheduleBackgroundMitecoRefresh()
      return supabaseStations
    }

    // Fallback final a MITECO solo si Supabase devolvió vacío
    if (isMitecoHealthy) {
      try {
        rawStations = await prefetchMitecoData()
      } catch (err) {
        console.error('[MITECO] Error al precargar datos para consulta por radio:', err)
        rawStations = []
      }
    }
    if (rawStations.length === 0) return []
  }

  // Map MITECO fields to our Station interface
  const fuelKey = idFuelType === 9 ? 'Precio Gasolina 95 E5' : 
                  idFuelType === 12 ? 'Precio Gasolina 98 E5' : 
                  'Precio Gasoleo A'

  return rawStations
    .map((s: any) => {
      const sLat = parseMitecoNumber(s['Latitud'])
      const sLon = parseMitecoNumber(s['Longitud (WGS84)'])
      const dist = calculateDistance(latitud, longitud, sLat, sLon)
      
      const price = parseMitecoNumber(s[fuelKey])
      
      return {
        idEstacion: parseInt(s['IDEESS']),
        nombreEstacion: cleanStationName(s['Rótulo'] || 'Estación sin nombre'),
        direccion: s['Dirección'],
        municipio: s['Municipio'],
        provincia: s['Provincia'],
        latitud: sLat,
        longitud: sLon,
        horario: s['Horario'],
        marca: s['Rótulo'],
        margen: s['Margen'],
        codPostal: s['C.P.'],
        precioCombustible: price,
        precioBase: price,
        precioG95: parseMitecoNumber(s['Precio Gasolina 95 E5']),
        precioG98: parseMitecoNumber(s['Precio Gasolina 98 E5']),
        precioDiesel: parseMitecoNumber(s['Precio Gasoleo A']),
        distancia: dist,
        lastUpdate: new Date().toISOString()
      }
    })
    .filter(s => s.distancia <= radio && s.precioCombustible >= 0.1)
    .sort((a, b) => a.distancia - b.distancia)
}

export const fetchRecentPriceChanges = async (
  _idFuelType: number,
  _params?: { fechaInicio?: string; fechaFin?: string }
): Promise<any[]> => {
  // MITECO API doesn't provide deltas directly. 
  // We return empty for now to maintain store compatibility.
  return []
}
export const fetchStationHistory = async (
  idEstacion: number,
  days: number | null = 30,
  onChunk?: (data: any[]) => void
): Promise<any[]> => {
  console.log('🚀 [API] fetchStationHistory LLAMADA para estación:', idEstacion, 'días:', days);

  let dbData: any[] = [];
  let parquetData: any[] = [];

  // Función de ayuda para combinar y de-duplicar
  const mergeAndEmit = (chunkFromDb: any[], chunkFromParquet: any[]) => {
    const combined = [...chunkFromParquet, ...chunkFromDb];
    const validCombined = combined.filter(item => {
      if (!item.recorded_at) return false;
      const date = new Date(item.recorded_at);
      return !isNaN(date.getTime()) && (item.price_95 !== null || item.price_98 !== null || item.price_diesel !== null);
    });

    const uniqueMap = new Map();
    validCombined.forEach(item => {
      uniqueMap.set(item.recorded_at, item);
    });

    const unique = Array.from(uniqueMap.values());
    const sorted = unique.sort((a, b) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime());
    
    if (onChunk) {
      onChunk(sorted);
    }
    return sorted;
  };

  // 1. Cargar datos de la DB primero (muy rápido)
  try {
    let query = supabase
      .from('price_history')
      .select('*')
      .eq('station_id', idEstacion)
      .order('recorded_at', { ascending: true });

    if (days !== null) {
      const since = new Date();
      since.setDate(since.getDate() - days);
      query = query.gte('recorded_at', since.toISOString());
    }

    const { data: rawDbData, error } = await query;
    if (error) throw error;

    console.log(`[API] Se obtuvieron ${rawDbData?.length || 0} registros de la DB`);
    
    const cleanPrice = (val: any) => {
      if (val === null || val === undefined) return null;
      const n = Number(val);
      return (!isNaN(n) && n >= 0.1) ? n : null;
    };

    dbData = (rawDbData || [])
      .map((d: any) => ({
        ...d,
        price_95: cleanPrice(d.price_95),
        price_98: cleanPrice(d.price_98),
        price_diesel: cleanPrice(d.price_diesel)
      }))
      .filter((d: any) => {
        if (isNaN(new Date(d.recorded_at).getTime())) return false;
        return d.price_95 !== null || d.price_98 !== null || d.price_diesel !== null;
      });

    // Emitir inmediatamente con lo que tenemos de la DB
    mergeAndEmit(dbData, []);
  } catch (error) {
    console.error('[DB History Error]', error);
  }

  // 2. Cargar datos de Parquet (más lento, de forma incremental)
  try {
    if (days === null || days >= 7) {
      console.log('[API] Buscando histórico en Parquet vía DuckDB para estación:', idEstacion, 'días:', days);
      const { fetchHistoryFromParquet } = await import('./historicalData');
      parquetData = await fetchHistoryFromParquet(idEstacion, days, (partialParquet) => {
        let filteredPartial = partialParquet;
        if (days !== null) {
          const since = new Date();
          since.setDate(since.getDate() - days);
          filteredPartial = partialParquet.filter(d => new Date(d.recorded_at) >= since);
        }
        mergeAndEmit(dbData, filteredPartial);
      });

      if (days !== null) {
        const since = new Date();
        since.setDate(since.getDate() - days);
        parquetData = parquetData.filter(d => new Date(d.recorded_at) >= since);
      }
    }
  } catch (error) {
    console.error('[API] Error al obtener datos de Parquet:', error);
  }

  // Retornar el set final completo combinando todo
  return mergeAndEmit(dbData, parquetData);
}

export const fetchPredictions = async (_idFuelType: number, stationIds?: number[]): Promise<any[]> => {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');
  const day = String(today.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${day}`;

  // Fetch predictions and join with station details
  let query = supabase
    .from('price_predictions')
    .select(`
      *,
      station:stations!inner(external_id, name, brand, province, municipality, address, last_price_95, last_price_98, last_price_diesel)
    `)
    .gte('target_date', todayStr)
    .order('target_date', { ascending: true });

  if (stationIds) {
    if (stationIds.length === 0) return [];
    query = query.in('station_id', stationIds);
  }

  const { data, error } = await query;

  if (error) {
    console.error('[Prediction Fetch Error]', error);
    return [];
  }

  return data || [];
}

export const fetchStationsFromSupabaseBackupByRegion = async (
  provincia: string,
  municipio: string | null,
  idFuelType: number,
  userLat?: number,
  userLon?: number
): Promise<Station[]> => {
  try {
    let query = supabase
      .from('stations')
      .select('*')
      .ilike('province', provincia)
      
    if (municipio) {
      query = query.ilike('municipality', municipio)
    }
    
    const { data, error } = await query
    if (error) throw error
    if (!data || data.length === 0) return []

    const fuelKey = idFuelType === 9 ? 'last_price_95' : 
                    idFuelType === 12 ? 'last_price_98' : 
                    'last_price_diesel'

    return data
      .map((s: any) => {
        const price = s[fuelKey] || 0
        const dist = (userLat && userLon) ? calculateDistance(userLat, userLon, s.latitude, s.longitude) : undefined
        
        return {
          idEstacion: s.external_id,
          nombreEstacion: cleanStationName(s.name || 'Estación sin nombre'),
          direccion: s.address || '',
          municipio: s.municipality || '',
          provincia: s.province || '',
          latitud: s.latitude,
          longitud: s.longitude,
          horario: s.schedule || '',
          marca: s.brand || '',
          margen: '',
          codPostal: s.postal_code || '',
          precioCombustible: price,
          precioBase: price,
          precioG95: s.last_price_95 || null,
          precioG98: s.last_price_98 || null,
          precioDiesel: s.last_price_diesel || null,
          distancia: dist,
          lastUpdate: s.updated_at || new Date().toISOString()
        }
      })
      .filter(s => s.precioCombustible >= 0.1)
      .sort((a, b) => {
        if (a.distancia !== undefined && b.distancia !== undefined) return a.distancia - b.distancia;
        return a.precioCombustible - b.precioCombustible;
      })
  } catch (dbErr) {
    console.error('❌ [Supabase Region Backup Error] Falló la recuperación:', dbErr)
    return []
  }
}

export const fetchStationsByProvinceOrMunicipality = async (
  provincia: string,
  municipio: string | null,
  idFuelType: number,
  userLat?: number,
  userLon?: number
): Promise<Station[]> => {
  const now = Date.now()
  let rawStations: any[] = []

  if (mitecoCache && (now - mitecoCache.timestamp) < CACHE_DURATION) {
    rawStations = mitecoCache.data
  } else {
    const persisted = await getPersistedMitecoCache()
    if (persisted && persisted.length > 0) {
      rawStations = persisted
    }
  }

  if (rawStations.length === 0) {
    const regionStations = await fetchStationsFromSupabaseBackupByRegion(provincia, municipio, idFuelType, userLat, userLon)
    if (regionStations.length > 0) {
      scheduleBackgroundMitecoRefresh()
      return regionStations
    }
    rawStations = await prefetchMitecoData()
    if (rawStations.length === 0) return []
  }

  const fuelKey = idFuelType === 9 ? 'Precio Gasolina 95 E5' : 
                  idFuelType === 12 ? 'Precio Gasolina 98 E5' : 
                  'Precio Gasoleo A'

  const cleanProvInput = provincia.toLowerCase().trim()
  const cleanMunInput = municipio ? municipio.toLowerCase().trim() : null

  return rawStations
    .filter((s: any) => {
      const sProv = s['Provincia']?.toLowerCase().trim() || ''
      if (sProv !== cleanProvInput) return false
      if (cleanMunInput) {
        const sMun = s['Municipio']?.toLowerCase().trim() || ''
        return sMun === cleanMunInput
      }
      return true
    })
    .map((s: any) => {
      const sLat = parseMitecoNumber(s['Latitud'])
      const sLon = parseMitecoNumber(s['Longitud (WGS84)'])
      const dist = (userLat && userLon) ? calculateDistance(userLat, userLon, sLat, sLon) : undefined
      const price = parseMitecoNumber(s[fuelKey])
      
      return {
        idEstacion: parseInt(s['IDEESS']),
        nombreEstacion: cleanStationName(s['Rótulo'] || 'Estación sin nombre'),
        direccion: s['Dirección'],
        municipio: s['Municipio'],
        provincia: s['Provincia'],
        latitud: sLat,
        longitud: sLon,
        horario: s['Horario'],
        marca: s['Rótulo'],
        margen: s['Margen'],
        codPostal: s['C.P.'],
        precioCombustible: price,
        precioBase: price,
        precioG95: parseMitecoNumber(s['Precio Gasolina 95 E5']),
        precioG98: parseMitecoNumber(s['Precio Gasolina 98 E5']),
        precioDiesel: parseMitecoNumber(s['Precio Gasoleo A']),
        distancia: dist,
        lastUpdate: new Date().toISOString()
      }
    })
    .filter(s => s.precioCombustible >= 0.1)
    .sort((a, b) => {
      if (a.distancia !== undefined && b.distancia !== undefined) return a.distancia - b.distancia;
      return a.precioCombustible - b.precioCombustible;
    })
}

