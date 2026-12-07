import { useState, useRef, useMemo, useEffect, lazy, Suspense } from 'react'
import { useAppStore } from '../store/useAppStore'
import { fetchSuggestions, geocodeAddress } from '../utils/geo'
import {
  Search,
  MapPin,
  Fuel,
  X,
  LogIn,
  LogOut,
  Zap,
  Car,
  ChevronDown,
  Clock,
  CalendarCheck,
  Heart,
  Pin,
} from 'lucide-react'

const Garage = lazy(() => import('./Garage').then((m) => ({ default: m.Garage })))

const RADIUS_STEPS = [
  ...Array.from({ length: 50 }, (_, i) => i + 1),
  100, 200, 300, 400, 500, 750, 1000, 1250, 1500, 2000,
]

const RADIUS_QUICK_PICKS = [5, 15, 30, 50, 100]

export const Sidebar = () => {
  const {
    currentLocation,
    setCurrentLocation,
    radius,
    setRadius,
    stations,
    searchHistory,
    addToHistory,
    isLoading,
    selectedBrands,
    setSelectedBrands,
    showOnlyOpen,
    setShowOnlyOpen,
    showOnlyUpdatedToday,
    setShowOnlyUpdatedToday,
    showOnlyFavorites,
    setShowOnlyFavorites,
    setIsSidebarOpen,
    user,
    signOut,
    sortBy,
    setSortBy,
    refuelLiters,
    setRefuelLiters,
    vehicleConsumption,
    setVehicleConsumption,
    isRoundTrip,
    setIsRoundTrip,
    pinnedLocations,
    removePinnedLocation,
    clearPinnedLocations,
    userCars,
    selectedCarId,
  } = useAppStore()

  const [isGarageOpen, setIsGarageOpen] = useState(false)
  const [isCostOpen, setIsCostOpen] = useState(false)
  const [isBrandsOpen, setIsBrandsOpen] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [searchError, setSearchError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<Array<{ lat: string; lon: string; display_name: string }>>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const debounceRef = useRef<number | null>(null)
  const radiusDebounceRef = useRef<number | null>(null)

  const [localRadius, setLocalRadius] = useState<number>(radius)

  useEffect(() => {
    setLocalRadius(radius)
  }, [radius])

  const selectedCar = useMemo(() => userCars.find((c) => c.id === selectedCarId), [userCars, selectedCarId])

  const brandsToShow = useMemo(
    () => [
      'REPSOL', 'GALP', 'CEPSA', 'MOEVE', 'BP', 'SHELL', 'BALLENOIL',
      'PLENERGY', 'INTERMARCHÉ', 'PRIO', 'PETROPRIX', 'PETRONOR',
      'ALVES BANDEIRA', 'CARREFOUR', 'AVIA',
    ],
    []
  )

  const handleInputChange = (val: string) => {
    setSearchQuery(val)
    if (searchError) setSearchError(null)
    if (debounceRef.current) clearTimeout(debounceRef.current)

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

  const handleSelectSuggestion = (suggestion: { lat: string; lon: string; display_name: string }) => {
    const simpleName = suggestion.display_name.split(',')[0]
    setSearchQuery(simpleName)
    setSuggestions([])
    setShowSuggestions(false)
    setSearchError(null)
    setCurrentLocation(parseFloat(suggestion.lat), parseFloat(suggestion.lon))
    addToHistory(simpleName)
    useAppStore.getState().fetchStations()
    if (window.innerWidth < 1280) {
      setIsSidebarOpen(false)
    }
  }

  const handleSearch = async (overrideQuery?: string) => {
    const query = (overrideQuery ?? searchQuery).trim()
    setSearchError(null)

    if (query) {
      useAppStore.getState().setIsLoading(true)
      const coords = await geocodeAddress(query)
      if (coords) {
        setCurrentLocation(coords.lat, coords.lon)
        addToHistory(query)
        setShowSuggestions(false)
      } else {
        setSearchError('No se encontró ese municipio o CP.')
        useAppStore.getState().setIsLoading(false)
        return
      }
    }

    if (!currentLocation && !query) {
      setSearchError('Escribe un municipio o usa el botón de ubicación en el mapa.')
      return
    }

    try {
      await useAppStore.getState().fetchStations()
      setSearchQuery('')
      if (window.innerWidth < 1280) {
        setIsSidebarOpen(false)
      }
    } catch {
      setSearchError('Error al buscar estaciones. Inténtalo de nuevo.')
    }
  }

  const handleRadiusChange = (r: number) => {
    setLocalRadius(r)
    if (radiusDebounceRef.current) clearTimeout(radiusDebounceRef.current)
    radiusDebounceRef.current = window.setTimeout(() => {
      setRadius(r)
      if (useAppStore.getState().stations.length > 0 && useAppStore.getState().currentLocation) {
        useAppStore.getState().fetchStations()
      }
    }, 30)
  }

  return (
    <>
      <aside className="w-full xl:w-[332px] h-full bg-white flex flex-col border-r border-slate-200/80 z-20 overflow-hidden">
        {/* Clean Minimal Header */}
        <div className="px-4 py-3.5 shrink-0 flex items-center justify-between gap-2 border-b border-slate-100">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex items-center gap-2 min-w-0 rounded-xl py-1 pr-2 text-left hover:opacity-85 transition-opacity cursor-pointer"
          >
            <div className="bg-blue-600 p-1.5 rounded-lg shrink-0">
              <Fuel size={16} className="text-white" />
            </div>
            <span className="text-base sm:text-lg font-black text-slate-900 tracking-tight whitespace-nowrap">
              Data<span className="text-blue-600">Fuelle</span>
            </span>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            {!user ? (
              <button
                type="button"
                onClick={() => useAppStore.getState().setIsAuthScreenOpen(true)}
                className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl text-xs font-bold text-slate-700 hover:text-blue-600 hover:bg-slate-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogIn size={15} />
                <span>Entrar</span>
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <div
                  className="w-7 h-7 bg-blue-600 text-white rounded-full flex items-center justify-center font-bold text-xs"
                  title={user.email ?? 'Cuenta activa'}
                >
                  {user.email?.[0].toUpperCase()}
                </div>
                <button
                  type="button"
                  onClick={() => signOut()}
                  aria-label="Cerrar sesión"
                  className="min-h-[44px] px-2.5 text-slate-600 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors flex items-center gap-1 text-xs font-bold cursor-pointer"
                >
                  <LogOut size={15} />
                  <span>Salir</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsSidebarOpen(false)}
              aria-label="Cerrar panel de filtros"
              className="xl:hidden w-11 h-11 flex items-center justify-center text-slate-600 hover:bg-slate-100 rounded-xl transition-colors shrink-0 cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Minimalist Scrollable Body */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 space-y-5 custom-scrollbar">
          {/* 1. Location Search */}
          <section className="space-y-2 relative">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleSearch()
              }}
              className="relative flex items-center"
            >
              <MapPin
                size={16}
                className="absolute left-3.5 text-slate-500 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                enterKeyHint="search"
                placeholder="Municipio o CP..."
                aria-label="Buscar municipio o código postal"
                className="w-full h-11 pl-10 pr-12 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors text-sm text-slate-800 placeholder:text-slate-500 font-medium"
                value={searchQuery}
                onChange={(e) => handleInputChange(e.target.value)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                onFocus={() => {
                  if (suggestions.length > 0) setShowSuggestions(true)
                }}
              />

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => handleInputChange('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-11 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-800"
                >
                  <X size={15} />
                </button>
              )}

              <button
                type="submit"
                aria-label="Buscar ubicación"
                className="absolute right-1 w-9 h-9 flex items-center justify-center bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
              >
                {isLoading ? (
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin block" />
                ) : (
                  <Search size={16} />
                )}
              </button>
            </form>

            {searchError && (
              <p role="status" className="text-xs font-medium text-red-600 px-1">
                {searchError}
              </p>
            )}

            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden z-50 max-h-56 overflow-y-auto">
                {suggestions.map((s, i) => (
                  <button
                    key={`${s.lat}-${s.lon}-${i}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectSuggestion(s)}
                    className="w-full min-h-[44px] text-left px-3.5 py-2 hover:bg-slate-50 transition-colors flex items-center gap-2.5 border-b border-slate-100 last:border-none"
                  >
                    <MapPin size={14} className="text-blue-600 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-sm font-semibold text-slate-800 block truncate">
                        {s.display_name.split(',')[0]}
                      </span>
                      <span className="text-xs text-slate-500 block truncate">
                        {s.display_name.split(',').slice(1).join(',')}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Compact Recent Searches */}
            {searchHistory.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                {searchHistory.slice(0, 4).map((h, i) => (
                  <button
                    key={`${h}-${i}`}
                    type="button"
                    onClick={() => {
                      setSearchQuery(h)
                      handleSearch(h)
                    }}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    {h}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => useAppStore.getState().clearHistory()}
                  className="text-xs text-slate-500 hover:text-red-600 px-1.5 py-1 transition-colors cursor-pointer"
                >
                  Limpiar
                </button>
              </div>
            )}
          </section>

          {/* 2. Sorting */}
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Ordenar por
            </h2>
            <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
              {[
                { id: 'smart' as const, label: 'Rentable', icon: Zap },
                { id: 'distance' as const, label: 'Distancia', icon: null },
                { id: 'price' as const, label: 'Precio', icon: null },
              ].map(({ id, label, icon: Icon }) => {
                const active = sortBy === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSortBy(id)}
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer ${
                      active
                        ? 'bg-white text-blue-600 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {Icon && <Icon size={12} className={active ? 'fill-blue-600' : ''} />}
                    {label}
                  </button>
                )
              })}
            </div>
          </section>

          {/* 3. Search Radius */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Radio
              </h2>
              <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full">
                {localRadius} km
              </span>
            </div>
            <input
              type="range"
              min="0"
              max={RADIUS_STEPS.length - 1}
              step="1"
              aria-label="Radio de búsqueda en kilómetros"
              value={RADIUS_STEPS.indexOf(localRadius) !== -1 ? RADIUS_STEPS.indexOf(localRadius) : 39}
              onChange={(e) => handleRadiusChange(RADIUS_STEPS[parseInt(e.target.value, 10)])}
              className="w-full h-6 bg-transparent cursor-pointer accent-blue-600"
            />
            <div className="grid grid-cols-5 gap-1">
              {RADIUS_QUICK_PICKS.map((km) => (
                <button
                  key={km}
                  type="button"
                  onClick={() => handleRadiusChange(km)}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    localRadius === km
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {km} km
                </button>
              ))}
            </div>
          </section>

          {/* 4. Quick Status Pills (single row instead of 3 stacked cards) */}
          <section className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Filtros rápidos
            </h2>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                aria-pressed={showOnlyOpen}
                onClick={() => setShowOnlyOpen(!showOnlyOpen)}
                className={`min-h-[40px] px-2 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  showOnlyOpen
                    ? 'bg-blue-50 border-blue-500 text-blue-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Clock size={13} />
                Abierta
              </button>
              <button
                type="button"
                aria-pressed={showOnlyUpdatedToday}
                onClick={() => setShowOnlyUpdatedToday(!showOnlyUpdatedToday)}
                className={`min-h-[40px] px-2 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  showOnlyUpdatedToday
                    ? 'bg-blue-50 border-blue-500 text-blue-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <CalendarCheck size={13} />
                Hoy
              </button>
              <button
                type="button"
                aria-pressed={showOnlyFavorites}
                onClick={() => setShowOnlyFavorites(!showOnlyFavorites)}
                className={`min-h-[40px] px-2 rounded-xl text-xs font-semibold border transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  showOnlyFavorites
                    ? 'bg-red-50 border-red-400 text-red-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Heart size={13} className={showOnlyFavorites ? 'fill-red-500 text-red-500' : ''} />
                Favoritas
              </button>
            </div>
          </section>

          {/* 5. Collapsible Accordion: Consumption & Tank */}
          <section className="border-t border-slate-100 pt-3">
            <button
              type="button"
              aria-expanded={isCostOpen}
              onClick={() => setIsCostOpen(!isCostOpen)}
              className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left rounded-xl px-1 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Consumo y depósito
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-semibold text-slate-500">
                  {refuelLiters}L · {vehicleConsumption}L · {isRoundTrip ? '2×' : '1×'}
                </span>
                <ChevronDown
                  size={16}
                  className={`text-slate-500 transition-transform duration-200 ${isCostOpen ? 'rotate-180' : ''}`}
                />
              </div>
            </button>

            {isCostOpen && (
              <div className="mt-2.5 p-3 bg-slate-50 rounded-xl border border-slate-200/70 space-y-3">
                {/* Liters */}
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-semibold text-slate-700">Litros</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min="1"
                        max="300"
                        aria-label="Litros a repostar"
                        value={refuelLiters}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10)
                          if (!isNaN(val) && val >= 1) setRefuelLiters(val)
                        }}
                        className="w-16 min-h-[36px] px-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-blue-600 text-center focus:outline-none focus:border-blue-500"
                      />
                      <span className="text-xs font-medium text-slate-500">L</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {[20, 35, 50, 65].map((l) => (
                      <button
                        key={l}
                        type="button"
                        onClick={() => setRefuelLiters(l)}
                        className={`min-h-[36px] text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                          refuelLiters === l
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
                        }`}
                      >
                        {l}L
                      </button>
                    ))}
                  </div>
                </div>

                {/* Consumption */}
                <div className="flex justify-between items-center pt-2 border-t border-slate-200/60">
                  <div>
                    <span className="text-xs font-semibold text-slate-700 block">Consumo</span>
                    {selectedCar && (
                      <span className="text-xs text-blue-600 font-medium">
                        {selectedCar.make} {selectedCar.model}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="0.1"
                      min="1"
                      max="30"
                      aria-label="Consumo medio en litros por 100 km"
                      value={vehicleConsumption}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value)
                        if (!isNaN(val) && val >= 0.1) setVehicleConsumption(val)
                      }}
                      className="w-16 min-h-[36px] px-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-blue-600 text-center focus:outline-none focus:border-blue-500"
                    />
                    <span className="text-xs font-medium text-slate-500">L/100</span>
                  </div>
                </div>

                {/* Trip mode */}
                <div className="grid grid-cols-2 gap-1 bg-slate-200/70 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setIsRoundTrip(true)}
                    className={`min-h-[36px] text-xs font-bold rounded-md transition-colors cursor-pointer ${
                      isRoundTrip ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Ida y vuelta (2×)
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRoundTrip(false)}
                    className={`min-h-[36px] text-xs font-bold rounded-md transition-colors cursor-pointer ${
                      !isRoundTrip ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Solo ida (1×)
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 6. Collapsible Accordion: Brands */}
          <section className="border-t border-slate-100 pt-3">
            <button
              type="button"
              aria-expanded={isBrandsOpen}
              onClick={() => setIsBrandsOpen(!isBrandsOpen)}
              className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left rounded-xl px-1 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Marcas
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {selectedBrands.length > 0 && (
                  <span className="text-xs font-bold bg-blue-600 text-white px-2 py-0.5 rounded-full">
                    {selectedBrands.length}
                  </span>
                )}
                <ChevronDown
                  size={16}
                  className={`text-slate-500 transition-transform duration-200 ${isBrandsOpen ? 'rotate-180' : ''}`}
                />
              </div>
            </button>

            {isBrandsOpen && (
              <div className="mt-2.5 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {brandsToShow.map((brand) => {
                    const active = selectedBrands.includes(brand)
                    return (
                      <button
                        key={brand}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          const newBrands = active
                            ? selectedBrands.filter((b) => b !== brand)
                            : [...selectedBrands, brand]
                          setSelectedBrands(newBrands)
                          if (currentLocation && (stations.length === 0 || !active)) {
                            useAppStore.getState().fetchStations()
                          }
                        }}
                        className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:border-blue-300'
                        }`}
                      >
                        {brand}
                      </button>
                    )
                  })}
                </div>
                {selectedBrands.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedBrands([])}
                    className="w-full min-h-[38px] text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                  >
                    Limpiar marcas
                  </button>
                )}
              </div>
            )}
          </section>

          {/* 7. Pinned Comparison Zones (only when active) */}
          {pinnedLocations.length > 0 && (
            <section className="border-t border-slate-100 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Zonas comparadas ({pinnedLocations.length})
                </h2>
                <button
                  type="button"
                  onClick={clearPinnedLocations}
                  className="text-xs font-semibold text-red-600 hover:text-red-700 px-2 py-1 cursor-pointer"
                >
                  Borrar
                </button>
              </div>
              <div className="space-y-1.5">
                {pinnedLocations.map((pin) => (
                  <div
                    key={pin.id}
                    className="flex items-center justify-between pl-3 pr-1 py-1 bg-amber-50/70 rounded-xl border border-amber-200/80 text-xs font-semibold text-amber-950"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Pin size={14} className="text-amber-600 shrink-0" />
                      <span className="truncate">{pin.label}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removePinnedLocation(pin.id)}
                      aria-label={`Eliminar ${pin.label}`}
                      className="w-9 h-9 flex items-center justify-center text-slate-500 hover:text-red-600 rounded-lg transition-colors cursor-pointer"
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 8. Compact Garage Row (when logged in) */}
          {user && (
            <section className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setIsGarageOpen(true)}
                className="w-full min-h-[48px] px-3 py-2 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-slate-50 transition-colors flex items-center gap-3 text-left cursor-pointer"
              >
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Car size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-800 truncate">
                    {selectedCar ? `${selectedCar.make} ${selectedCar.model}` : 'Mi Garaje'}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {selectedCar ? `${selectedCar.consumo_l_100km} L/100km` : 'Configurar vehículo'}
                  </div>
                </div>
              </button>
            </section>
          )}
        </div>
      </aside>

      {isGarageOpen && (
        <Suspense fallback={null}>
          <Garage onClose={() => setIsGarageOpen(false)} />
        </Suspense>
      )}
    </>
  )
}
