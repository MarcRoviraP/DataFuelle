import { useState, memo, useRef, useMemo, lazy, Suspense } from 'react'
import { fetchStationHistory, type Station } from '../services/api'
import {
  MapPin,
  Clock,
  Navigation,
  Tag,
  Calendar,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  Heart,
  Zap,
  Pin,
} from 'lucide-react'
import { shouldShowLastUpdate, formatLastUpdate } from '../utils/date'
import { formatDistance } from '../utils/geo'
import { useAppStore } from '../store/useAppStore'

const LightweightChart = lazy(() =>
  import('./LightweightChart').then((m) => ({ default: m.LightweightChart }))
)

interface StationCardProps {
  station: Station
  isSelected?: boolean
  onClick?: () => void
}

const FUEL_TYPES = [
  { key: 'precioG95' as const, label: 'G95' },
  { key: 'precioG98' as const, label: 'G98' },
  { key: 'precioDiesel' as const, label: 'DSL' },
]

const PERIOD_TABS: { label: string; days: number | null }[] = [
  { label: '7 d', days: 7 },
  { label: '30 d', days: 30 },
  { label: 'Todo', days: null },
]

export const StationCard = memo(({ station, isSelected, onClick }: StationCardProps) => {
  const currentDiscount = useAppStore((state) => state.stationDiscounts.get(station.idEstacion) || 0)
  const setStationDiscount = useAppStore((state) => state.setStationDiscount)
  const selectedFuelTypeId = useAppStore((state) => state.selectedFuelTypeId)
  const favoriteStationIds = useAppStore((state) => state.favoriteStationIds)
  const toggleFavorite = useAppStore((state) => state.toggleFavorite)
  const refuelLiters = useAppStore((state) => state.refuelLiters)
  const isRoundTrip = useAppStore((state) => state.isRoundTrip)
  const isFav = favoriteStationIds.includes(station.idEstacion)

  const [showDetails, setShowDetails] = useState(false)
  const [activeDays, setActiveDays] = useState<number | null>(7)
  const [historyData, setHistoryData] = useState<any[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const fetchRequestId = useRef(0)

  const fuelKey =
    selectedFuelTypeId === 9 ? 'price_95' : selectedFuelTypeId === 12 ? 'price_98' : 'price_diesel'
  const fuelLabel = fuelKey === 'price_95' ? 'G95' : fuelKey === 'price_98' ? 'G98' : 'DSL'

  const loadHistory = async (days: number | null) => {
    const rid = ++fetchRequestId.current
    setLoadingHistory(true)
    setHistoryData([])

    try {
      const fetchDays = days === null ? null : Math.max(days, 30)
      const data = await fetchStationHistory(station.idEstacion, fetchDays, (chunkData) => {
        if (rid === fetchRequestId.current) {
          setHistoryData(chunkData)
          setLoadingHistory(false)
        }
      })
      if (rid === fetchRequestId.current) {
        setHistoryData(data)
        setLoadingHistory(false)
      }
    } catch (error) {
      console.error('[StationCard] Error loading history:', error)
      if (rid === fetchRequestId.current) {
        setLoadingHistory(false)
      }
    }
  }

  const handleTab = async (days: number | null) => {
    if (days === activeDays) return
    setActiveDays(days)
    await loadHistory(days)
  }

  const handleGoogleMaps = (e: React.MouseEvent) => {
    e.stopPropagation()
    const url = `https://www.google.com/maps/dir/?api=1&destination=${station.latitud},${station.longitud}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const visibleHistoryData = useMemo(() => {
    if (activeDays === null) return historyData
    const since = new Date()
    since.setDate(since.getDate() - activeDays)
    return historyData.filter((d) => new Date(d.recorded_at) >= since)
  }, [historyData, activeDays])

  const trendBadge =
    visibleHistoryData.length > 1
      ? (() => {
          const first = Number(visibleHistoryData[0][fuelKey])
          const last = Number(visibleHistoryData[visibleHistoryData.length - 1][fuelKey])
          const diff = last - first
          const color =
            diff > 0
              ? 'bg-red-100 text-red-700'
              : diff < 0
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-slate-100 text-slate-600'
          const icon = diff > 0 ? '▲' : diff < 0 ? '▼' : '='
          return (
            <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded ${color}`}>
              {icon} {Math.abs(diff).toFixed(3)}€
            </span>
          )
        })()
      : null

  const chartData = useMemo(() => {
    return visibleHistoryData
      .filter((d) => d[fuelKey] !== null && d[fuelKey] !== undefined && Number(d[fuelKey]) >= 0.1)
      .map((d) => {
        try {
          const date = new Date(d.recorded_at)
          if (isNaN(date.getTime())) return null
          return {
            time: date.toISOString().split('T')[0],
            value: Number(d[fuelKey]),
          }
        } catch {
          return null
        }
      })
      .filter((item): item is { time: string; value: number } => item !== null)
  }, [visibleHistoryData, fuelKey])

  const cheapestDay = useMemo(() => {
    if (historyData.length === 0) return null
    const now = Date.now()
    const weeksData = Array.from({ length: 4 }, () =>
      Array.from({ length: 7 }, () => [] as number[])
    )

    historyData.forEach((d) => {
      const price = Number(d[fuelKey])
      if (price >= 0.1) {
        const date = new Date(d.recorded_at)
        const time = date.getTime()
        if (!isNaN(time)) {
          const deltaDays = (now - time) / (1000 * 60 * 60 * 24)
          if (deltaDays <= 28) {
            const weekIdx = Math.floor(deltaDays / 7)
            if (weekIdx >= 0 && weekIdx < 4) {
              weeksData[weekIdx][date.getDay()].push(price)
            }
          }
        }
      }
    })

    const dayWeights = [0, 0, 0, 0, 0, 0, 0]
    const weights = [1.0, 0.83, 0.66, 0.5]
    for (let w = 0; w < 4; w++) {
      let minAvg = Infinity
      let minDay = -1
      for (let day = 0; day < 7; day++) {
        const prices = weeksData[w][day]
        if (prices.length > 0) {
          const avg = prices.reduce((a, b) => a + b, 0) / prices.length
          if (avg < minAvg) {
            minAvg = avg
            minDay = day
          }
        }
      }
      if (minDay !== -1) dayWeights[minDay] += weights[w]
    }

    let bestDay = -1
    let maxWeight = -1
    for (let i = 0; i < 7; i++) {
      if (dayWeights[i] > maxWeight && dayWeights[i] > 0) {
        maxWeight = dayWeights[i]
        bestDay = i
      }
    }
    if (bestDay === -1) return null

    const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
    return { name: dayNames[bestDay] }
  }, [historyData, fuelKey])

  return (
    <article
      className={`p-3.5 rounded-2xl border transition-all cursor-pointer hover:shadow-md ${
        isSelected
          ? 'border-blue-500 bg-blue-50/70 shadow-sm'
          : station.isBestOption
            ? 'border-emerald-300 bg-emerald-50/25'
            : 'border-slate-200/80 bg-white'
      }`}
      onClick={onClick}
    >
      {/* Top Row: Favorite + Name + Price */}
      <div className="flex justify-between items-start gap-2">
        <div className="flex items-start gap-1.5 flex-1 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              toggleFavorite(station.idEstacion)
            }}
            aria-label={
              isFav
                ? `Quitar ${station.nombreEstacion} de favoritos`
                : `Guardar ${station.nombreEstacion} en favoritos`
            }
            className="w-11 h-11 -ml-2 -mt-2 flex items-center justify-center text-slate-500 hover:text-red-500 active:scale-95 transition-all shrink-0 cursor-pointer rounded-xl"
            title={isFav ? 'Quitar de favoritos' : 'Guardar en favoritos'}
          >
            <Heart
              size={18}
              className={isFav ? 'text-red-500 fill-red-500' : 'text-slate-500 hover:text-red-500'}
            />
          </button>

          <div className="min-w-0 flex-1 pt-0.5">
            <h3 className="font-bold text-slate-900 leading-snug line-clamp-2 text-xs uppercase">
              {station.nombreEstacion}
            </h3>
            <div className="flex items-center gap-1.5 flex-wrap mt-1">
              {station.isBestOption && (
                <span className="inline-flex items-center gap-1 bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-md">
                  <Zap size={10} fill="currentColor" />
                  Más rentable
                </span>
              )}
              {station.anchorLabel && station.anchorLabel !== 'Ubicación actual' && (
                <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold px-1.5 py-0.5 rounded-md max-w-full truncate">
                  <Pin size={10} className="shrink-0" />
                  {station.anchorLabel}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Hero Price */}
        <div className="flex flex-col items-end shrink-0">
          <div className="flex items-baseline gap-1">
            {currentDiscount > 0 && station.precioBase && (
              <span className="text-xs font-semibold text-slate-500 line-through">
                {station.precioBase.toFixed(3)}
              </span>
            )}
            <span className="text-xl font-black text-blue-600 leading-none">
              {station.precioCombustible ? `${station.precioCombustible.toFixed(3)}€` : '---'}
            </span>
          </div>
          {station.diff !== undefined && station.diff !== 0 && (
            <span
              className={`text-xs font-bold mt-0.5 ${
                station.diff < 0 ? 'text-emerald-700' : 'text-red-600'
              }`}
            >
              {station.diff > 0 ? '+' : ''}
              {station.diff.toFixed(3)}€
            </span>
          )}
        </div>
      </div>

      {/* Compact Key Metrics Row (3-second scan) */}
      <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-slate-600">
        <div className="flex items-center gap-1.5 min-w-0 truncate">
          {station.distancia !== undefined && (
            <span className="font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md shrink-0">
              {formatDistance(station.distancia)}
            </span>
          )}
          <span className="truncate font-medium">{station.municipio}</span>
        </div>

        {station.estimatedCost !== undefined && station.estimatedCost > 0 && (
          <div className="shrink-0 font-bold text-slate-800">
            Total: <span className="text-slate-900">{station.estimatedCost.toFixed(2)} €</span>
          </div>
        )}
      </div>

      {station.savingsVsNearest !== undefined && station.savingsVsNearest > 0.05 && (
        <p className="mt-1.5 text-xs font-bold text-emerald-700">
          Ahorras {station.savingsVsNearest.toFixed(2)} € vs. la más cercana
        </p>
      )}

      {/* 1-Line Address + Actions */}
      <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-1 text-xs text-slate-600">
          <MapPin size={13} className="text-slate-500 shrink-0" />
          <span className="truncate">{station.direccion}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-expanded={showDetails}
            onClick={(e) => {
              e.stopPropagation()
              const next = !showDetails
              setShowDetails(next)
              if (next && historyData.length === 0) loadHistory(activeDays)
            }}
            className="min-h-[40px] px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
          >
            <span>Detalles</span>
            {showDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          <button
            type="button"
            onClick={handleGoogleMaps}
            className="min-h-[40px] min-w-[58px] flex items-center justify-center gap-1 px-3 bg-blue-600 text-white text-xs font-bold rounded-xl hover:bg-blue-700 transition-colors cursor-pointer"
          >
            <Navigation size={13} fill="currentColor" />
            IR
          </button>
        </div>
      </div>

      {/* Expandable Details: All Fuels, Discount, Cost Breakdown, Schedule & History Chart */}
      {showDetails && (
        <div
          className="mt-3 pt-3 border-t border-slate-200/80 space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Fuels + Editable Discount */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex gap-1.5 flex-wrap">
              {FUEL_TYPES.map(({ key, label }) => {
                const raw = station[key]
                if (!raw || raw < 0.1) return null
                const final = currentDiscount > 0 ? Math.max(0, raw - currentDiscount) : null
                return (
                  <div
                    key={key}
                    className="flex flex-col items-center bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 min-w-[54px]"
                  >
                    <span className="text-[10px] font-bold text-slate-600 uppercase">{label}</span>
                    <span className="text-xs font-black text-slate-900">
                      {(final ?? raw).toFixed(3)}
                    </span>
                  </div>
                )
              })}
            </div>

            <label className="flex items-center gap-1.5 min-h-[38px] px-2.5 bg-emerald-50 text-emerald-800 rounded-xl text-xs font-bold border border-emerald-200">
              <Tag size={12} />
              <input
                type="number"
                step="0.01"
                min="0"
                max="1.5"
                placeholder="0.00"
                aria-label="Descuento en euros por litro"
                value={currentDiscount || ''}
                onChange={(e) =>
                  setStationDiscount(station.idEstacion, parseFloat(e.target.value) || 0)
                }
                className="w-11 bg-transparent outline-none text-emerald-900 text-xs font-black"
              />
              <span>Dto. €/L</span>
            </label>
          </div>

          {/* Cost Breakdown */}
          {station.estimatedCost !== undefined && station.estimatedCost > 0 && (
            <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/70">
              <span>
                Combustible ({refuelLiters}L):{' '}
                <strong className="text-slate-800">{station.refuelCost?.toFixed(2)}€</strong>
              </span>
              <span>
                Viaje ({isRoundTrip ? '2×' : '1×'}):{' '}
                <strong className="text-slate-800">{station.travelCost?.toFixed(2)}€</strong>
              </span>
            </div>
          )}

          {/* Schedule & Last Update */}
          <div className="space-y-1 text-xs text-slate-600">
            <div className="flex items-start gap-2">
              <Clock size={13} className="text-slate-500 mt-0.5 shrink-0" />
              <span>{station.horario}</span>
            </div>
            {shouldShowLastUpdate(station.lastUpdate) && (
              <div className="flex items-center gap-2 text-amber-700 font-semibold">
                <Calendar size={13} className="shrink-0" />
                <span>Actualizado: {formatLastUpdate(station.lastUpdate)}</span>
              </div>
            )}
          </div>

          {/* Price History Chart */}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
            <div className="flex justify-between items-center gap-2">
              <div className="flex items-center gap-1.5">
                <TrendingUp size={14} className="text-blue-600" />
                <span className="text-xs font-bold text-slate-700">Historial · {fuelLabel}</span>
              </div>
              {trendBadge}
            </div>

            <div className="flex gap-1.5">
              {PERIOD_TABS.map(({ label, days }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => handleTab(days)}
                  className={`min-h-[36px] min-w-[48px] text-xs px-3 rounded-full font-bold transition-colors cursor-pointer ${
                    activeDays === days
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:border-blue-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {loadingHistory ? (
              <div className="h-24 flex items-center justify-center text-xs text-slate-600">
                Cargando historial...
              </div>
            ) : chartData.length > 0 ? (
              <>
                <Suspense
                  fallback={
                    <div className="h-[120px] flex items-center justify-center text-xs text-slate-600">
                      Cargando gráfico...
                    </div>
                  }
                >
                  <LightweightChart data={chartData} />
                </Suspense>
                <div className="flex justify-between items-center text-xs text-slate-600">
                  {cheapestDay ? (
                    <span className="font-semibold text-blue-700">
                      Mejor día: <strong className="uppercase">{cheapestDay.name}</strong>
                    </span>
                  ) : (
                    <span />
                  )}
                  <span>{historyData.length} registros</span>
                </div>
              </>
            ) : (
              <div className="h-16 flex items-center justify-center text-xs text-slate-600 border border-dashed border-slate-300 rounded-lg">
                Sin datos para este período
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  )
})
