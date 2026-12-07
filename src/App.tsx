import { Suspense, lazy, useEffect, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { StationList } from './components/StationList'
import { MapView } from './components/MapView'
import { MapQuickBar } from './components/MapQuickBar'
import { useAppStore } from './store/useAppStore'
import { Map as MapIcon, List } from 'lucide-react'
import { Menu } from 'lucide-react'

const AuthScreen = lazy(() => import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen })))
const DocuScreen = lazy(() => import('./components/DocuScreen').then((m) => ({ default: m.DocuScreen })))

function App() {
  const [currentPath, setCurrentPath] = useState(window.location.pathname)

  const { 
    isSidebarOpen, 
    setIsSidebarOpen, 
    setCurrentLocation, 
    viewMode,
    setViewMode,
    isAuthScreenOpen,
    isListExpanded
  } = useAppStore()

  useEffect(() => {
    const handleLocationChange = () => {
      setCurrentPath(window.location.pathname)
    }
    window.addEventListener('popstate', handleLocationChange)
    return () => window.removeEventListener('popstate', handleLocationChange)
  }, [])

  useEffect(() => {
    const store = useAppStore.getState()

    // Detectar si la ruta actual es una landing SEO local (/gasolineras/... o /gasolineras-baratas/...)
    const match = currentPath.match(/^\/(?:gasolineras|gasolineras-baratas)\/([^/]+)(?:\/([^/]+))?$/)
    let seoFilter: { provincia: string; municipio?: string } | null = null

    if (match) {
      const provincia = decodeURIComponent(match[1]).replace(/-/g, ' ')
      const municipio = match[2] ? decodeURIComponent(match[2]).replace(/-/g, ' ') : undefined
      seoFilter = { provincia, municipio }
    }

    // Guardar el filtro SEO detectado en el store antes de cargar estaciones
    useAppStore.setState({ activeSEOFilter: seoFilter })

    // 1. Carga inicial de estaciones basada en el estado actual
    store.fetchStations()

    // 2. Intentar obtener la ubicación real si no se ha guardado una previamente
    const hasSavedLocation = !!localStorage.getItem('datafuelle_current_location')
    if (!hasSavedLocation && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords
          setCurrentLocation(latitude, longitude)
          // Re-fetch para calcular distancias con la ubicación real si está disponible
          store.fetchStations()
        },
        (error) => {
          console.warn('Geolocation unavailable, using default center.', error)
        },
        { timeout: 5000 }
      )
    }
  }, [currentPath, setCurrentLocation])

  useEffect(() => {
    if (!isSidebarOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsSidebarOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isSidebarOpen, setIsSidebarOpen])

  if (currentPath === '/docu') {
    return (
      <Suspense fallback={<div className="h-[100dvh] w-full bg-slate-50" />}>
        <DocuScreen />
      </Suspense>
    )
  }

  return (
    <div className="flex h-[100dvh] w-full bg-slate-100 overflow-hidden font-sans text-slate-800 antialiased relative">
      {!isAuthScreenOpen && !isSidebarOpen && (
        <button 
          type="button"
          onClick={() => setIsSidebarOpen(true)}
          aria-label="Abrir filtros y búsqueda"
          className="xl:hidden fixed top-4 left-4 z-[1000] w-11 h-11 flex items-center justify-center bg-white/95 backdrop-blur-xl border border-slate-200/90 rounded-2xl shadow-xl text-slate-700 hover:bg-white transition-all active:scale-95"
        >
          <Menu size={22} />
        </button>
      )}

      {isAuthScreenOpen && (
        <Suspense fallback={null}>
          <AuthScreen />
        </Suspense>
      )}
      
      {/* Filters Drawer (< xl) / Sidebar (Desktop >= xl) */}
      <div className={`fixed inset-0 z-[2000] xl:relative xl:z-10 transition-transform duration-300 transform ${
        isSidebarOpen ? 'translate-x-0' : '-translate-x-full xl:translate-x-0'
      }`}>
        <div 
          className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm xl:hidden shadow-2xl" 
          onClick={() => setIsSidebarOpen(false)}
        />
        <div className="relative h-full flex shrink-0 w-[min(85vw,320px)] sm:w-[380px] xl:w-auto shadow-2xl xl:shadow-none bg-white">
          <Sidebar />
        </div>
      </div>

      <main className="flex-1 flex flex-col xl:flex-row overflow-hidden relative">
        {/* Results List - Visible on XL or if explicitly selected on mobile */}
        <section className={`flex-1 min-h-0 flex-col border-r border-slate-200 bg-white ${
          viewMode === 'list' ? 'flex' : 'hidden'
        } ${
          isListExpanded ? 'xl:flex xl:flex-1' : 'xl:flex xl:flex-none xl:w-[350px] xl:shrink-0'
        }`}>
          <StationList />
        </section>

        {/* Map View - Full screen on mobile unless List is active, or persistent on XL */}
        <section className={`flex-1 min-h-0 shadow-inner relative ${
          viewMode === 'map' ? 'flex' : 'hidden'
        } ${
          isListExpanded ? 'xl:hidden' : 'xl:flex'
        }`}>
          <MapView />
          <MapQuickBar />
        </section>

        {/* Bottom Navigation for Mobile */}
        <nav
          aria-label="Navegación principal"
          className="xl:hidden min-h-[72px] bg-white border-t border-slate-200 flex items-center justify-around px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] z-[1001] shadow-[0_-5px_20px_-10px_rgba(0,0,0,0.1)]"
        >
          <button 
            type="button"
            onClick={() => setViewMode('map')}
            className={`min-h-[48px] min-w-[96px] flex flex-col items-center justify-center gap-1 px-6 py-2 rounded-2xl transition-all ${
              viewMode === 'map' ? 'text-blue-600 bg-blue-50' : 'text-slate-500'
            }`}
          >
            <MapIcon size={20} />
            <span className="text-[10px] font-bold uppercase tracking-widest">Mapa</span>
          </button>
          
          <button 
            type="button"
            onClick={() => setViewMode('list')}
            className={`min-h-[48px] min-w-[96px] flex flex-col items-center justify-center gap-1 px-6 py-2 rounded-2xl transition-all ${
              viewMode === 'list' ? 'text-blue-600 bg-blue-50' : 'text-slate-500'
            }`}
          >
            <List size={20} />
            <span className="text-[10px] font-bold uppercase tracking-widest">Lista</span>
          </button>

        </nav>
      </main>
    </div>
  )
}

export default App
