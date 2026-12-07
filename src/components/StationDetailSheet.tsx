import { useEffect, useState, useRef, useMemo, lazy, Suspense } from 'react'
import {
  X,
  Heart,
  Navigation,
  ExternalLink,
  List,
  MapPin,
  Clock,
  Calendar,
  Tag,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  Zap,
} from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { fetchStationHistory } from '../services/api'
import { shouldShowLastUpdate, formatLastUpdate } from '../utils/date'
import { formatDistance } from '../utils/geo'

const LightweightChart = lazy(() =>
  import('./LightweightChart').then((m) => ({ default: m.LightweightChart }))
)

const FUELS = [
  { id: 9, label: 'Gasolina 95', short: 'G95', key: 'precioG95' as const },
  { id: 12, label: 'Gasolina 98', short: 'G98', key: 'precioG98' as const },
  { id: 6, label: 'Diésel', short: 'DSL', key: 'precioDiesel' as const },
]

const PERIOD_TABS: { label: string; days: number | null }[] = [
  { label: '7 d', days: 7 },
  { label: '30 d', days: 30 },
  { label: 'Todo', days: null },
]

const fmtPrice = (v: number | null | undefined) =>
  v && v > 0 ? `${v.toFixed(3)} €/L` : '—'

export const StationDetailSheet = () => {
  const selectedStationId = useAppStore((s) => s.selectedStationId)
  const filteredStations = useAppStore((s) => s.filteredStations)
  const selectedFuelTypeId = useAppStore((s) => s.selectedFuelTypeId)
  const favoriteStationIds = useAppStore((s) => s.favoriteStationIds)
  const stationDiscounts = useAppStore((s) => s.stationDiscounts)
  const refuelLiters = useAppStore((s) => s.refuelLiters)
  const isRoundTrip = useAppStore((s) => s.isRoundTrip)

  const setSelectedStationId = useAppStore((s) => s.setSelectedStationId)
  const toggleFavorite = useAppStore((s) => s.toggleFavorite)
  const setStationDiscount = useAppStore((s) => s.setStationDiscount)
  const fetchRoute = useAppStore((s) => s.fetchRoute)
  const setViewMode = useAppStore((s) => s.setViewMode)

  const station = useMemo(
    () => (selectedStationId ? filteredStations.find((s) => s.idEstacion === selectedStationId) ?? null : null),
    [selectedStationId, filteredStations]
  )

  const [showHistory, setShowHistory] = useState(false)
  const [activeDays, setActiveDays] = useState<number | null>(7)
  const [historyData, setHistoryData] = useState<any[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [routing, setRouting] = useState(false)
  const fetchRequestId = useRef(0)

  // Reset history panel when switching stations
  useEffect(() => {
    setShowHistory(false)
    setActiveDays(7)
    setHistoryData([])
    setLoadingHistory(false)
  }, [selectedStationId])

  // Close sheet on Escape key
  useEffect(() => {
    if (!station) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedStationId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [station, setSelectedStationId])

  const fuelKey =
    selectedFuelTypeId === 9 ? 'price_95' : selectedFuelTypeId === 12 ? 'price_98' : 'price_diesel'
  const fuelLabel = fuelKey === 'price_95' ? 'G95' : fuelKey === 'price_98' ? 'G98' : 'DSL'

  const loadHistory = async (stationId: number, days: number | null) => {
    const rid = ++fetchRequestId.current
    setLoadingHistory(true)
    setHistoryData([])
    try {
      const fetchDays = days === null ? null : Math.max(days, 30)
      const data = await fetchStationHistory(stationId, fetchDays, (chunkData) => {
        if (rid === fetchRequestId.current) {
          setHistoryData(chunkData)
          setLoadingHistory(false)
        }
      })
      if (rid === fetchRequestId.current) {
        setHistoryData(data)
        setLoadingHistory(false)
      }
    } catch (err) {
      console.error('[StationDetailSheet] Error loading history:', err)
      if (rid === fetchRequestId.current) {
        setLoadingHistory(false)
      }
    }
  }

  const visibleHistoryData = useMemo(() => {
    if (activeDays === null) return historyData
    const since = new Date()
    since.setDate(since.getDate() - activeDays)
    return historyData.filter((d) => new Date(d.recorded_at) >= since)
  }, [historyData, activeDays])

  const chartData = useMemo(() => {
    return visibleHistoryData
      .filter((d) => d[fuelKey] !== null && d[fuelKey] !== undefined && Number(d[fuelKey]) >= 0.1)
      .map((d) => {
        const date = new Date(d.recorded_at)
        if (isNaN(date.getTime())) return null
        return { time: date.toISOString().split('T')[0], value: Number(d[fuelKey]) }
      })
      .filter((item): item is { time: string; value: number } => item !== null)
  }, [visibleHistoryData, fuelKey])

  if (!station) return null

  const isFav = favoriteStationIds.includes(station.idEstacion)
  const currentDiscount = stationDiscounts.get(station.idEstacion) ?? 0

  const handleRoute = async () => {
    if (routing) return
    setRouting(true)
    try {
      await fetchRoute(station.idEstacion, station.latitud, station.longitud)
      setSelectedStationId(null)
    } finally {
      setRouting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-label={station.nombreEstacion}
      className="absolute bottom-0 inset-x-0 xl:bottom-5 xl:left-5 xl:right-auto xl:w-[360px] z-[950] bg-white rounded-t-2xl xl:rounded-2xl shadow-2xl border-t xl:border border-slate-200 max-h-[72dvh] xl:max-h-[calc(100%-96px)] flex flex-col overflow-hidden"
    >
      {/* Mobile drag-handle visual cue */}
      <div className="xl:hidden flex justify-center pt-2 pb-1 shrink-0" aria-hidden="true">
        <div className="w-10 h-1 rounded-full bg-slate-300" />
      </div>

      {/* Header */}
      <div className="px-4 pt-2 pb-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-black text-slate-900 truncate uppercase">
            {station.nombreEstacion}
          </h3>
          <p className="text-xs text-slate-600 truncate">
            {station.municipio}
            {station.distancia !== undefined && ` · ${formatDistance(station.distancia)}`}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => toggleFavorite(station.idEstacion)}
            aria-label={isFav ? 'Quitar de favoritos' : 'Guardar en favoritos'}
            className="w-11 h-11 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <Heart
              size={18}
              className={isFav ? 'text-red-500 fill-red-500' : 'text-slate-500'}
            />
          </button>
          <button
            type="button"
            onClick={() => setSelectedStationId(null)}
            aria-label="Cerrar detalle de estación"
            className="w-11 h-11 flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 custom-scrollbar">
        {/* Fuel Prices */}
        <div className="grid grid-cols-3 gap-2">
          {FUELS.map(({ id, short, key }) => {
            const isActive = selectedFuelTypeId === id
            const rawPrice = station[key]
            const discounted = rawPrice && currentDiscount > 0 ? Math.max(0, rawPrice - currentDiscount) : null
            return (
              <div
                key={id}
                className={`p-2 rounded-xl border text-center transition-colors ${
                  isActive
                    ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                    : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              >
                <div className={`text-[11px] font-bold uppercase ${isActive ? 'text-blue-100' : 'text-slate-600'}`}>
                  {short}
                </div>
                {discounted !== null ? (
                  <div className="mt-0.5">
                    <div className={`text-[11px] line-through ${isActive ? 'text-blue-200' : 'text-slate-500'}`}>
                      {rawPrice?.toFixed(3)}
                    </div>
                    <div className="text-sm font-black">{discounted.toFixed(3)}€</div>
                  </div>
                ) : (
                  <div className="text-sm font-black mt-0.5">{fmtPrice(rawPrice).replace(' €/L', '€')}</div>
                )}
              </div>
            )
          })}
        </div>

        {/* Discount & History Row */}
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 min-h-[40px] px-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-800">
            <Tag size={13} className="shrink-0" />
            <input
              type="number"
              step="0.01"
              min="0"
              max="1.5"
              placeholder="0.00"
              aria-label="Descuento en euros por litro"
              value={currentDiscount || ''}
              onChange={(e) => setStationDiscount(station.idEstacion, parseFloat(e.target.value) || 0)}
              className="w-12 bg-transparent outline-none text-xs font-black text-emerald-900"
            />
            <span>Dto. €/L</span>
          </label>

          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => {
              const next = !showHistory
              setShowHistory(next)
              if (next && historyData.length === 0) {
                loadHistory(station.idEstacion, activeDays)
              }
            }}
            className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <TrendingUp size={14} className="text-blue-600" />
            <span>Historial</span>
            {showHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>

        {/* Expandable History Chart */}
        {showHistory && (
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">Evolución · {fuelLabel}</span>
              <div className="flex gap-1">
                {PERIOD_TABS.map(({ label, days }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      if (days === activeDays) return
                      setActiveDays(days)
                      loadHistory(station.idEstacion, days)
                    }}
                    className={`min-h-[34px] px-2.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                      activeDays === days
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-slate-600 border border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {loadingHistory ? (
              <div className="h-[110px] flex items-center justify-center text-xs text-slate-600">
                Cargando historial...
              </div>
            ) : chartData.length > 0 ? (
              <Suspense
                fallback={
                  <div className="h-[110px] flex items-center justify-center text-xs text-slate-600">
                    Cargando gráfico...
                  </div>
                }
              >
                <LightweightChart data={chartData} height={110} />
              </Suspense>
            ) : (
              <div className="h-16 flex items-center justify-center text-xs text-slate-600 border border-dashed border-slate-300 rounded-lg">
                Sin datos para este período
              </div>
            )}
          </div>
        )}

        {/* Estimated Cost */}
        {station.estimatedCost !== undefined && station.estimatedCost > 0 && (
          <div
            className={`p-2.5 rounded-xl border text-xs ${
              station.isBestOption
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-slate-50 border-slate-200 text-slate-800'
            }`}
          >
            <div className="flex items-center justify-between font-bold">
              <span className="flex items-center gap-1">
                {station.isBestOption && <Zap size={12} className="text-emerald-600 fill-emerald-600" />}
                {station.isBestOption ? 'Opción más rentable' : 'Coste total estimado'}
              </span>
              <span className="text-sm font-black">{station.estimatedCost.toFixed(2)} €</span>
            </div>
            <div className="flex justify-between text-slate-600 mt-1 pt-1 border-t border-slate-200/70">
              <span>Combustible ({refuelLiters}L): {station.refuelCost?.toFixed(2)}€</span>
              <span>Viaje ({isRoundTrip ? '2×' : '1×'}): {station.travelCost?.toFixed(2)}€</span>
            </div>
          </div>
        )}

        {/* Address, Schedule, Freshness */}
        <div className="space-y-1.5 text-xs text-slate-600">
          <div className="flex items-start gap-2">
            <MapPin size={14} className="text-slate-500 mt-0.5 shrink-0" />
            <span>{station.direccion}</span>
          </div>
          <div className="flex items-start gap-2">
            <Clock size={14} className="text-slate-500 mt-0.5 shrink-0" />
            <span>{station.horario}</span>
          </div>
          {shouldShowLastUpdate(station.lastUpdate) && (
            <div className="flex items-center gap-2 text-amber-700 font-semibold">
              <Calendar size={14} className="shrink-0" />
              <span>Actualizado: {formatLastUpdate(station.lastUpdate)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Footer Actions — standard keyboard-accessible onClick */}
      <div className="px-4 py-3 border-t border-slate-100 bg-white space-y-2 shrink-0">
        <button
          type="button"
          onClick={handleRoute}
          disabled={routing}
          className="w-full min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-70 cursor-pointer"
        >
          <Navigation size={15} />
          {routing ? 'Calculando ruta...' : 'Trazar ruta en la app'}
        </button>

        <div className="flex items-center gap-2">
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${station.latitud},${station.longitud}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
          >
            <ExternalLink size={14} />
            Google Maps
          </a>

          <button
            type="button"
            onClick={() => {
              setViewMode('list')
              setSelectedStationId(station.idEstacion)
            }}
            className="xl:hidden flex-1 min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-blue-700 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <List size={14} />
            Ver en lista
          </button>
        </div>
      </div>
    </div>
  )
}
