import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

try {
  const savedLayer = localStorage.getItem('datafuelle_map_layer')
  if (savedLayer === 'Noche' || savedLayer === 'Oscuro' || savedLayer === 'Modo noche') {
    document.documentElement.classList.add('dark')
  }
} catch {}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
