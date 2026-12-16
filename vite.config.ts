/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

import { cloudflare } from "@cloudflare/vite-plugin";

// https://vite.dev/config/
export default defineConfig({
  envPrefix: ['VITE_', 'CARTO_'],
  test: {
    environment: 'jsdom',
    globals: true,
  },
  plugins: [react(), tailwindcss(), cloudflare()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('leaflet') || id.includes('react-leaflet')) {
              return 'vendor-map';
            }
            if (id.includes('lucide-react') || id.includes('react-virtuoso') || id.includes('zustand')) {
              return 'vendor-ui';
            }
          }
        }
      }
    }
  }
})