import { inkbar } from '@inkbar/core/vite'
import { defineConfig } from 'vite'

import { VITE_PORT } from './ports.ts'

// The page comes from the backend on another port, as in a Laravel, Rails or Django app, so the
// dev server names its own origin for the URLs it gives out.
export default defineConfig({
  plugins: [inkbar()],
  server: {
    port: VITE_PORT,
    strictPort: true,
    origin: `http://localhost:${VITE_PORT}`,
  },
})
