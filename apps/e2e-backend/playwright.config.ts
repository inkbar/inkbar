import { defineConfig, devices } from '@playwright/test'

import { BACKEND_PORT, VITE_PORT } from './ports.ts'

/**
 * The page comes from the backend and the modules and Inkbar's files from the Vite dev server,
 * on two origins.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${BACKEND_PORT}`, trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'pnpm dev',
      port: VITE_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command: 'pnpm backend',
      port: BACKEND_PORT,
      reuseExistingServer: !process.env.CI,
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
    },
  ],
})
