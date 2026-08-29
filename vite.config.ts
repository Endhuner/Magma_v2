/**
 * Vite-konfiguráció — a MÁSIK (és utolsó) hely, ahol környezeti változót olvasunk.
 * A szerveroldali változók az `apps/api/src/config.ts`-hez tartoznak; ide kizárólag
 * a build-időben beégő VITE_* előtagúak.
 *
 * A négy VITE_* változót itt validáljuk, indulás/build ELŐTT — hogy az elgépelt
 * érték ne „csak nem működik a proxy" formában derüljön ki, és hogy production
 * buildbe soha ne égjen bele fejlesztői kapcsoló vagy helyettesítetlen verzió.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { defineConfig, loadEnv } from 'vite'

/** A repo gyökere a saját fájlhelyünkből — nem a cwd-ből. */
const repoRoot = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
// 13. döntés: a verzió EGYETLEN forrása az apps/api/package.json — ugyanaz a fájl,
// amit az apps/api/src/version.ts is olvas. A gyökér package.json verziója NEM ez.
const pkg = require('./apps/api/package.json') as { version?: string }

const VERSION_PATTERN = /^v?\d+\.\d+\.\d+$/

/** Fail-fast: a Vite a dobott hibát kiírja és 1-es kóddal áll le. */
function fail(message: string): never {
  throw new Error(message)
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, repoRoot, 'VITE_')
  const isProductionBuild = command === 'build' && mode === 'production'

  // --- VITE_DEV_API_TARGET: a dev-proxy célja ---
  // 9. döntés: az alapérték 5050, egyetlen helyen — egyezik a config.ts PORT alapértékével.
  const apiTarget = env.VITE_DEV_API_TARGET ?? 'http://localhost:5050'
  try {
    new URL(apiTarget)
  } catch {
    fail(`[build] VITE_DEV_API_TARGET érvénytelen URL: '${apiTarget}' — pl. http://localhost:5050`)
  }

  // --- VITE_API_BASE_URL: alapból ÜRES (azonos origin + dev-proxy) ---
  const apiBaseUrl = env.VITE_API_BASE_URL ?? ''
  if (apiBaseUrl !== '') {
    try {
      new URL(apiBaseUrl)
    } catch {
      fail(`[build] VITE_API_BASE_URL érvénytelen: '${apiBaseUrl}' — hagyd üresen, vagy adj meg abszolút URL-t`)
    }
    if (!isProductionBuild) {
      process.stderr.write(
        '[build] FIGYELEM: VITE_API_BASE_URL be van állítva — a cookie-alapú belépés dev-ben így nem működik, hagyd üresen.\n',
      )
    } else {
      process.stderr.write(
        '[build] FIGYELEM: VITE_API_BASE_URL cross-origin — a session-cookie-hoz SameSite=None + Secure kell.\n',
      )
    }
  }

  // --- VITE_APP_VERSION: alapból az apps/api/package.json-ból; nincs helyettesítetlen placeholder ---
  const rawVersion = env.VITE_APP_VERSION ?? pkg.version ?? ''
  let appVersion: string
  if (VERSION_PATTERN.test(rawVersion)) {
    appVersion = rawVersion
  } else if (isProductionBuild) {
    fail(
      `[build] VITE_APP_VERSION érvénytelen: '${rawVersion}' — production buildhez x.y.z alak kell (az apps/api/package.json version mezőjéből)`,
    )
  } else {
    appVersion = '0.0.0-dev'
  }

  // --- VITE_DEV_AUTH_BYPASS: production buildben tilos ---
  const rawBypass = env.VITE_DEV_AUTH_BYPASS ?? 'false'
  if (rawBypass !== 'true' && rawBypass !== 'false') {
    fail(`[build] VITE_DEV_AUTH_BYPASS érvénytelen: '${rawBypass}' — csak true vagy false`)
  }
  if (rawBypass === 'true' && isProductionBuild) {
    fail('[build] VITE_DEV_AUTH_BYPASS=true production buildben tilos')
  }

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': path.resolve(repoRoot, 'src') },
      // Egyetlen React-példány — különben a dev-szerver „Invalid hook call"-t okozhat.
      dedupe: ['react', 'react-dom'],
    },
    define: {
      // Explicit beégetés: így soha nem marad helyettesítetlen érték a dist/index.html-ben.
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion),
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(apiBaseUrl),
      'import.meta.env.VITE_DEV_AUTH_BYPASS': JSON.stringify(rawBypass),
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        // REST: /api/v1/* → az API ugyanazon az origin-en látszik, ezért megy át a cookie.
        '/api': { target: apiTarget, changeOrigin: true, secure: false },
        // SSE: külön bejegyzés, mert a 60 mp-es alap-timeout elvágná a hosszú életű kapcsolatot.
        '/api/v1/events': {
          target: apiTarget,
          changeOrigin: true,
          secure: false,
          timeout: 0,
          proxyTimeout: 0,
        },
      },
    },
    build: { outDir: 'dist', sourcemap: true },
  }
})
