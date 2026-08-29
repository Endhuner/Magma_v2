import { defineConfig } from 'vitest/config'

// Külön konfig, mert a gyökér vite.config.ts a frontendé (React + Vite):
// a szerveroldali tesztek nem függhetnek a frontend build-láncától.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
