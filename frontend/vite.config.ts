/// <reference types="vitest/config" />
import preact from '@preact/preset-vite'
import { defineConfig } from 'vite'

// Under Aspire, WithReference(api) injects API_HTTP (or API_HTTPS) with the backend's URL.
// Running Vite on its own falls back to a backend on the default uvicorn port.
const apiTarget = process.env.API_HTTPS || process.env.API_HTTP || 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [preact()],
  server: {
    proxy: {
      // Only /api and /api/..., not paths that merely start with the letters "api".
      '^/api(/|$)': {
        target: apiTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./test/setup.ts'],
  },
})
