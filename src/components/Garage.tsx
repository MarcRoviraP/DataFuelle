import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '../store/useAppStore'
import { CarSelector } from './CarSelector'
import { Trash2, Star, Plus, Car as CarIcon, X, Zap } from 'lucide-react'

export const Garage = ({ onClose }: { onClose: () => void }) => {
  const { userCars, selectedCarId, removeUserCar, setSelectedCarId } = useAppStore()
  const [showSelector, setShowSelector] = useState(false)

  useEffect(() => {
    if (showSelector) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showSelector, onClose])

  if (showSelector) {
    return <CarSelector onClose={() => setShowSelector(false)} />
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mi Garaje"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[9000] flex items-center justify-center p-4 animate-in fade-in duration-200"
    >
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85dvh] animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-5 pb-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="bg-blue-600 p-2 rounded-xl shadow-lg shadow-blue-100">
              <Zap size={20} className="text-white" fill="white" />
            </div>
            <div>
              <h3 className="text-xl font-black text-slate-900">Mi Garaje</h3>
              <p className="text-xs font-semibold text-slate-600">Gestiona tus vehículos</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Mi Garaje"
            className="w-11 h-11 flex items-center justify-center hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
          >
            <X size={20} className="text-slate-600" />
          </button>
        </div>

        {/* List of Cars */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
          {userCars.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center space-y-4">
              <div className="w-20 h-20 bg-slate-100 rounded-full flex items-center justify-center text-slate-500">
                <CarIcon size={40} />
              </div>
              <div>
                <p className="font-bold text-slate-800">Tu garaje está vacío</p>
                <p className="text-xs text-slate-600 max-w-[220px] mx-auto mt-1">Añade un coche para calcular el ahorro real en cada gasolinera.</p>
              </div>
            </div>
          ) : (
            userCars.map(car => (
              <div 
                key={car.id}
                className={`relative p-4 rounded-2xl border-2 transition-all ${
                  selectedCarId === car.id 
                    ? 'border-blue-600 bg-blue-50/50 shadow-md ring-4 ring-blue-50' 
                    : 'border-slate-100 bg-white hover:border-slate-200'
                }`}
              >
                {selectedCarId === car.id && (
                  <div className="absolute -top-2.5 right-4 bg-blue-600 text-white text-[10px] font-black px-2 py-0.5 rounded-full uppercase tracking-tight shadow-sm">
                    Predeterminado
                  </div>
                )}
                
                <div className="flex justify-between items-start gap-2">
                  <div className="flex gap-3 min-w-0">
                    <div className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                      selectedCarId === car.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}>
                      <CarIcon size={24} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="font-black text-slate-900 leading-tight truncate">{car.make} {car.model}</h4>
                      <p className="text-xs font-semibold text-slate-600 mt-0.5">{car.year} • {car.combustible}</p>
                      <div className="flex items-center gap-1.5 mt-1.5">
                        <span className="text-xs font-black text-blue-700">{car.consumo_l_100km} L/100km</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <button 
                      type="button"
                      onClick={() => removeUserCar(car.id)}
                      aria-label={`Eliminar ${car.make} ${car.model}`}
                      className="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all cursor-pointer"
                      title="Eliminar"
                    >
                      <Trash2 size={16} />
                    </button>
                    {selectedCarId !== car.id && (
                      <button 
                        type="button"
                        onClick={() => setSelectedCarId(car.id)}
                        aria-label={`Marcar ${car.make} ${car.model} como predeterminado`}
                        className="w-11 h-11 flex items-center justify-center text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all cursor-pointer"
                        title="Marcar como predeterminado"
                      >
                        <Star size={16} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer with Add Button */}
        <div className="p-5 bg-slate-50 border-t border-slate-100">
          <button 
            type="button"
            onClick={() => setShowSelector(true)}
            className="w-full min-h-[48px] py-3.5 bg-slate-900 text-white rounded-2xl font-black text-sm uppercase tracking-wider flex items-center justify-center gap-2 hover:bg-slate-800 active:scale-[0.98] transition-all shadow-xl shadow-slate-200 cursor-pointer"
          >
            <Plus size={18} />
            Añadir nuevo coche
          </button>
          <p className="text-xs text-center text-slate-600 font-medium mt-3">
            DataFuelle usa estos datos solo para tus cálculos locales.
          </p>
        </div>
      </div>
    </div>,
    document.body
  )
}
