import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '../store/useAppStore'
import type { Car } from '../store/useAppStore'
import { supabase } from '../services/supabaseClient'
import { Search, ChevronRight, Car as CarIcon, X, Loader2 } from 'lucide-react'

interface CarSelectorProps {
  onClose: () => void
}

export const CarSelector = ({ onClose }: CarSelectorProps) => {
  const { addUserCar } = useAppStore()
  const [step, setStep] = useState<'make' | 'model' | 'custom'>('make')
  const [makes, setMakes] = useState<string[]>([])
  
  const [customMake, setCustomMake] = useState('')
  const [customModel, setCustomModel] = useState('')
  const [customConsumo, setCustomConsumo] = useState('')
  const [models, setModels] = useState<Car[]>([])
  const [loading, setLoading] = useState(false)
  const [makeSearch, setMakeSearch] = useState('')
  const [modelSearch, setModelSearch] = useState('')
  const [selectedMake, setSelectedMake] = useState('')

  // Cache
  const [makesCache, setMakesCache] = useState<string[]>([])

  useEffect(() => {
    fetchMakes()
  }, [])

  const fetchMakes = async () => {
    setLoading(true)
    console.log('📡 [CarSelector] Fetching makes...')
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 8000)

    try {
      if (makesCache.length > 0) {
        setMakes(makesCache)
      } else {
        const { data, error } = await supabase
          .from('car_makes')
          .select('make')
        
        clearTimeout(timeoutId)
        if (error) throw error

        const uniqueMakes = data.map((d: any) => d.make)
          .filter((m: any) => isNaN(Number(m)))
        
        setMakes(uniqueMakes)
        setMakesCache(uniqueMakes)
      }
    } catch (err: any) {
      clearTimeout(timeoutId)
      if (err.name === 'AbortError') {
        console.error('💥 [CarSelector] Fetch makes timed out after 8s')
      } else {
        console.error('💥 [CarSelector] Critical error in fetchMakes:', err)
      }
    } finally {
      setLoading(false)
    }
  }

  const fetchModels = async (make: string) => {
    setLoading(true)
    setSelectedMake(make)
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 8000)

    try {
      const { data, error } = await supabase
        .from('cars')
        .select('*')
        .eq('make', make)
        .order('model', { ascending: true })
      
      clearTimeout(timeoutId)
      if (error) throw error
      setModels(data as Car[])
      setStep('model')
      setModelSearch('')
    } catch (err: any) {
      clearTimeout(timeoutId)
      if (err.name === 'AbortError') {
        console.error('💥 [CarSelector] Fetch models timed out after 8s')
      } else {
        console.error('💥 [CarSelector] Critical error in fetchModels:', err)
      }
    } finally {
      setLoading(false)
    }
  }

  const filteredMakes = makes.filter(m => m.toLowerCase().includes(makeSearch.toLowerCase()))
  const filteredModels = models.filter(m => m.model.toLowerCase().includes(modelSearch.toLowerCase()))

  const handleSelectCar = (car: Car) => {
    addUserCar(car)
    onClose()
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Añadir vehículo"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[9100] flex items-center justify-center p-4 animate-in fade-in duration-200"
    >
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-5 pb-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h3 className="text-xl font-black text-slate-900">Añadir Vehículo</h3>
            <p className="text-xs font-semibold text-slate-600">
              {step === 'custom' ? 'Introduce los datos' : step === 'make' ? 'Paso 1: Selecciona la marca' : `Paso 2: Modelos de ${selectedMake}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector de vehículo"
            className="w-11 h-11 flex items-center justify-center hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
          >
            <X size={20} className="text-slate-600" />
          </button>
        </div>

        {/* Search */}
        {step !== 'custom' && (
          <div className="p-4 bg-white">
            <div className="relative group">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 transition-colors" size={18} />
              <input
                type="text"
                placeholder={step === 'make' ? "Buscar marca..." : "Buscar modelo..."}
                className="w-full pl-12 pr-4 py-3.5 bg-slate-50 border-2 border-slate-100 rounded-2xl focus:outline-none focus:border-blue-500 transition-all font-semibold"
                value={step === 'make' ? makeSearch : modelSearch}
                onChange={(e) => step === 'make' ? setMakeSearch(e.target.value) : setModelSearch(e.target.value)}
                autoFocus
              />
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto p-2 custom-scrollbar">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 text-slate-400 gap-3">
              <Loader2 className="animate-spin" size={32} />
              <span className="font-bold text-sm uppercase tracking-widest">Cargando...</span>
            </div>
          ) : step === 'make' ? (
            <div className="grid grid-cols-1 gap-1">
              {filteredMakes.map(make => (
                <button
                  key={make}
                  onClick={() => fetchModels(make)}
                  className="flex items-center justify-between p-4 hover:bg-blue-50 rounded-2xl transition-all group border border-transparent hover:border-blue-100"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 bg-slate-100 rounded-xl flex items-center justify-center text-slate-500 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                      <CarIcon size={20} />
                    </div>
                    <span className="font-bold text-slate-700">{make}</span>
                  </div>
                  <ChevronRight size={18} className="text-slate-300 group-hover:text-blue-500 group-hover:translate-x-1 transition-all" />
                </button>
              ))}
              
              <button
                onClick={() => setStep('custom')}
                className="mt-2 p-4 text-sm font-bold text-slate-500 bg-slate-50 hover:bg-slate-100 rounded-2xl transition-all flex items-center justify-center gap-2 w-full border-2 border-dashed border-slate-200"
              >
                ¿No encuentras tu coche? Añadir manualmente
              </button>
            </div>
          ) : step === 'custom' ? (
            <div className="flex flex-col gap-4 p-4">
              <button 
                onClick={() => setStep('make')}
                className="mb-2 p-3 text-xs font-black text-blue-600 hover:bg-blue-50 rounded-xl transition-all flex items-center gap-2 uppercase w-max"
              >
                ← Volver
              </button>
              
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2 block">Marca</label>
                <input 
                  type="text" 
                  value={customMake}
                  onChange={(e) => setCustomMake(e.target.value)}
                  placeholder="Ej: Toyota"
                  className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl focus:border-blue-500 focus:outline-none font-semibold transition-colors"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2 block">Modelo</label>
                <input 
                  type="text" 
                  value={customModel}
                  onChange={(e) => setCustomModel(e.target.value)}
                  placeholder="Ej: Corolla"
                  className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl focus:border-blue-500 focus:outline-none font-semibold transition-colors"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2 block">Consumo medio (L/100km)</label>
                <input 
                  type="number" 
                  step="0.1"
                  value={customConsumo}
                  onChange={(e) => setCustomConsumo(e.target.value)}
                  placeholder="Ej: 5.5"
                  className="w-full px-4 py-3 bg-slate-50 border-2 border-slate-100 rounded-xl focus:border-blue-500 focus:outline-none font-semibold transition-colors"
                />
              </div>

              <button
                onClick={() => {
                  if (customMake && customModel && customConsumo) {
                    const car: Car = {
                      id: Date.now(),
                      make: customMake,
                      model: customModel,
                      year: new Date().getFullYear(),
                      combustible: 'Personalizado',
                      consumo_l_100km: parseFloat(customConsumo)
                    }
                    handleSelectCar(car)
                  }
                }}
                disabled={!customMake || !customModel || !customConsumo}
                className="mt-2 p-4 text-sm font-black text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:bg-slate-300 rounded-2xl transition-all flex items-center justify-center"
              >
                Guardar vehículo manual
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-1">
              <button 
                onClick={() => setStep('make')}
                className="mb-2 p-3 text-xs font-black text-blue-600 hover:bg-blue-50 rounded-xl transition-all flex items-center gap-2 uppercase"
              >
                ← Volver a marcas
              </button>
              {filteredModels.map(car => (
                <button
                  key={car.id}
                  onClick={() => handleSelectCar(car)}
                  className="flex flex-col p-4 hover:bg-blue-50 rounded-2xl transition-all group border border-transparent hover:border-blue-100 text-left"
                >
                  <div className="flex justify-between items-start">
                    <span className="font-bold text-slate-700">{car.model}</span>
                    <span className="text-[10px] bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full font-black uppercase">
                      {car.year}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 mt-1 text-[10px] font-bold text-slate-400 uppercase tracking-tight">
                    <span>{car.combustible}</span>
                    <span>•</span>
                    <span className="text-blue-600">{car.consumo_l_100km} L/100KM</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-100">
          <p className="text-xs text-center text-slate-600 font-medium">
            Selecciona tu vehículo para activar el filtro inteligente
          </p>
        </div>
      </div>
    </div>,
    document.body
  )
}
