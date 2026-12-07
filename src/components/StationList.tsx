import { useRef, useEffect } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { useAppStore } from '../store/useAppStore'
import { StationCard } from './StationCard'
import { LoadingSkeleton } from './LoadingSkeleton'
import { Maximize2, Minimize2, MapPin, ArrowLeft } from 'lucide-react'

export const StationList = () => {
  const { filteredStations, isLoading, selectedStationId, setSelectedStationId, setViewMode, viewMode, isListExpanded, setIsListExpanded } = useAppStore()
  const virtuosoRef = useRef<VirtuosoHandle>(null)

  // Auto-scroll to selected station when it changes (e.g. from map click)
  useEffect(() => {
    if (selectedStationId && filteredStations.length > 0) {
      const index = filteredStations.findIndex(s => s.idEstacion === selectedStationId)
      if (index !== -1) {
        // Small delay to ensure Virtuoso has layout if it was hidden
        const timer = setTimeout(() => {
          virtuosoRef.current?.scrollToIndex({
            index,
            align: 'center',
            behavior: 'smooth'
          })
        }, 100)
        return () => clearTimeout(timer)
      }
    }
  }, [selectedStationId, filteredStations, viewMode])

  if (isLoading && filteredStations.length === 0) {
    return <LoadingSkeleton />
  }

  if (filteredStations.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-slate-50">
        <div className="w-16 h-16 bg-slate-100 border border-slate-200 rounded-2xl flex items-center justify-center mb-4 text-slate-500">
          <MapPin size={28} />
        </div>
        <h3 className="font-bold text-slate-900">No hay estaciones cerca</h3>
        <p className="text-sm text-slate-600 mt-2 max-w-xs">Prueba a aumentar el radio de búsqueda o cambiar el tipo de combustible.</p>
        <button 
          type="button"
          onClick={() => setViewMode('map')}
          className="xl:hidden mt-6 min-h-[44px] px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold shadow-lg active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft size={16} />
          Volver al Mapa
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full bg-slate-50 border-r border-slate-200">
      <div className="p-4 pl-[72px] xl:pl-4 min-h-[72px] bg-white border-b border-slate-200 sticky top-0 z-10 flex items-center justify-between shadow-sm">
        <h2 className="font-bold text-slate-800 flex items-center gap-2">
          Estaciones
          <span className="bg-blue-100 text-blue-700 text-xs px-2 py-0.5 rounded-full font-semibold">
            {filteredStations.length}
          </span>
        </h2>
        
        {/* Desktop Expand Button */}
        <button
          type="button"
          onClick={() => setIsListExpanded(!isListExpanded)}
          aria-label={isListExpanded ? "Contraer lista" : "Expandir lista"}
          className="hidden xl:flex items-center justify-center p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors active:scale-95"
          title={isListExpanded ? "Contraer lista" : "Expandir lista"}
        >
          {isListExpanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>
      </div>

      <div className="flex-1 min-h-0 bg-slate-50">
        <Virtuoso
          ref={virtuosoRef}
          data={filteredStations}
          initialTopMostItemIndex={selectedStationId ? filteredStations.findIndex(s => s.idEstacion === selectedStationId) : 0}
          itemContent={(_index, station) => (
            <div className="p-2 pb-1">
              <StationCard
                station={station}
                isSelected={selectedStationId === station.idEstacion}
                onClick={() => {
                  setSelectedStationId(station.idEstacion)
                  if (window.innerWidth < 1280) {
                    setViewMode('map')
                  }
                }}
              />
            </div>
          )}
          style={{ height: '100%' }}
          className="custom-scrollbar"
        />
      </div>
    </div>
  )
}
