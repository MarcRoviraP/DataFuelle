import { useState, useRef, useEffect } from 'react'
import { Search, X, MapPin } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { fetchSuggestions, geocodeAddress } from '../utils/geo'

const QUICK_FUELS = [
  { id: 9, label: '95', fullName: 'Gasolina 95' },
  { id: 12, label: '98', fullName: 'Gasolina 98' },
  { id: 6, label: 'Diésel', fullName: 'Diésel' },
] as const

export const MapQuickBar = () => {
  const selectedFuelTypeId = useAppStore((s) => s.selectedFuelTypeId)
  const setSelectedFuelTypeId = useAppStore((s) => s.setSelectedFuelTypeId)
  const currentLocation = useAppStore((s) => s.currentLocation)
  const setCurrentLocation = useAppStore((s) => s.setCurrentLocation)
  const addToHistory = useAppStore((s) => s.addToHistory)
  const isLoading = useAppStore((s) => s.isLoading)

  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<Array<{ lat: string; lon: string; display_name: string }>>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [isLayersExpanded, setIsLayersExpanded] = useState(false)
  const debounceRef = useRef<number | null>(null)

  // Observe Leaflet LayersControl expansion to smoothly fade out mobile search bar
  useEffect(() => {
    let classObserver: MutationObserver | null = null
    let attachedEl: Element | null = null

    const attachToLayersControl = () => {
      const el = document.querySelector('.leaflet-control-layers')
      if (!el || el === attachedEl) return false
      attachedEl = el
      const syncState = () => {
        const expanded = el.classList.contains('leaflet-control-layers-expanded')
        setIsLayersExpanded(expanded)
        if (expanded) setShowSuggestions(false)
      }
      syncState()
      classObserver?.disconnect()
      classObserver = new MutationObserver(syncState)
      classObserver.observe(el, { attributes: true, attributeFilter: ['class'] })
      return true
    }

    let domObserver: MutationObserver | null = null
    if (!attachToLayersControl()) {
      domObserver = new MutationObserver(() => {
        if (attachToLayersControl()) {
          domObserver?.disconnect()
          domObserver = null
        }
      })
      domObserver.observe(document.body, { childList: true, subtree: true })
    }

    return () => {
      classObserver?.disconnect()
      domObserver?.disconnect()
    }
  }, [])

  const handleFuelSelect = (id: number) => {
    if (id === selectedFuelTypeId) return
    setSelectedFuelTypeId(id)
    const state = useAppStore.getState()
    if (state.stations.length > 0 && state.currentLocation) {
      state.fetchStations()
    }
  }

  const handleInputChange = (val: string) => {
    setQuery(val)
    if (searchError) setSearchError(null)
    if (debounceRef.current) window.clearTimeout(debounceRef.current)

    if (val.trim().length < 3) {
      setSuggestions([])
      setShowSuggestions(false)
      return
    }

    debounceRef.current = window.setTimeout(async () => {
      const results = await fetchSuggestions(val, currentLocation?.lat, currentLocation?.lon)
      setSuggestions(results)
      setShowSuggestions(results.length > 0)
    }, 300)
  }

  const handleSelectSuggestion = (s: { lat: string; lon: string; display_name: string }) => {
    const simpleName = s.display_name.split(',')[0]
    setQuery(simpleName)
    setSuggestions([])
    setShowSuggestions(false)
    setSearchError(null)
    setCurrentLocation(parseFloat(s.lat), parseFloat(s.lon))
    addToHistory(simpleName)
    useAppStore.getState().fetchStations()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = query.trim()
    if (!trimmed) return

    setSearchError(null)
    setShowSuggestions(false)
    useAppStore.getState().setIsLoading(true)

    try {
      const coords = await geocodeAddress(trimmed)
      if (!coords) {
        useAppStore.getState().setIsLoading(false)
        setSearchError('Ubicación no encontrada')
        return
      }
      setCurrentLocation(coords.lat, coords.lon)
      addToHistory(trimmed)
      await useAppStore.getState().fetchStations()
    } catch {
      useAppStore.getState().setIsLoading(false)
      setSearchError('Error al buscar')
    }
  }

  return (
    <>
      {/* Mobile/Tablet (< xl): Top floating search bar with smooth fade-out when Layers selector opens */}
      <div
        aria-hidden={isLayersExpanded}
        className={`xl:hidden absolute top-4 left-[72px] right-4 z-[400] transition-all duration-200 ease-out ${
          isLayersExpanded
            ? 'opacity-0 -translate-y-1 scale-95 pointer-events-none'
            : 'opacity-100 translate-y-0 scale-100 pointer-events-auto'
        }`}
      >
        <form onSubmit={handleSubmit} className="relative flex items-center">
          <Search
            size={16}
            className="absolute left-3.5 text-slate-500 pointer-events-none shrink-0"
            aria-hidden="true"
          />
          <input
            type="text"
            enterKeyHint="search"
            value={query}
            onChange={(e) => handleInputChange(e.target.value)}
            onBlur={() => window.setTimeout(() => setShowSuggestions(false), 180)}
            onFocus={() => {
              if (suggestions.length > 0) setShowSuggestions(true)
            }}
            placeholder="Municipio o CP..."
            aria-label="Buscar municipio o código postal en el mapa"
            className="w-full h-11 pl-9 pr-9 bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl shadow-lg text-sm font-semibold text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          />
          {isLoading ? (
            <span
              className="absolute right-3 w-4 h-4 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin pointer-events-none"
              aria-hidden="true"
            />
          ) : query ? (
            <button
              type="button"
              onClick={() => handleInputChange('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-1 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-xl"
            >
              <X size={16} />
            </button>
          ) : null}
        </form>

        {searchError && (
          <div
            role="status"
            className="mt-1.5 px-3 py-1.5 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-xl shadow-md"
          >
            {searchError}
          </div>
        )}

        {showSuggestions && suggestions.length > 0 && (
          <div className="mt-1.5 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-60 overflow-y-auto">
            {suggestions.map((s, idx) => (
              <button
                key={`${s.lat}-${s.lon}-${idx}`}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelectSuggestion(s)}
                className="w-full min-h-[44px] text-left px-3.5 py-2.5 hover:bg-blue-50 transition-colors flex items-center gap-2.5 border-b border-slate-100 last:border-none"
              >
                <MapPin size={15} className="text-blue-600 shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-800 truncate">
                    {s.display_name.split(',')[0]}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {s.display_name.split(',').slice(1).join(',')}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive 1-tap Fuel Switcher: bottom-left on < xl, top-left on >= xl */}
      <div
        role="radiogroup"
        aria-label="Seleccionar carburante"
        className="absolute bottom-4 left-4 xl:top-4 xl:bottom-auto xl:left-4 z-[400] h-11 p-1 flex items-center gap-1 bg-white/95 backdrop-blur-md rounded-full shadow-xl border border-slate-200/90"
      >
        {QUICK_FUELS.map((fuel) => {
          const isActive = selectedFuelTypeId === fuel.id
          return (
            <button
              key={fuel.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              aria-label={fuel.fullName}
              onClick={() => handleFuelSelect(fuel.id)}
              className={`h-9 min-w-[48px] px-3 rounded-full text-xs font-extrabold tracking-wide transition-all cursor-pointer ${
                isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              {fuel.label}
            </button>
          )
        })}
      </div>
    </>
  )
}
