import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * Gyökér vitest-konfiguráció.
 *
 * A `docs/superpowers/plans/blocks/` alatt referencia-implementációk élnek egy
 * korábbi tervezési körből — vázlatok, NEM a rendszer forráskódja. Vannak köztük
 * `*.test.ts` fájlok is, amiknek nincs telepítve a függőségük, és nem is kellene:
 * ezeket a tervek másolják be egyesével, amikor a hozzájuk tartozó feladat sorra kerül.
 *
 * Enélkül a `npm test` mindig bukna, és nem lehetne kapuként használni.
 */
export default defineConfig({
  // A frontend `@/` aliasát a vite.config.ts is így oldja fel — a vitest a
  // saját configját olvassa, ezért itt is kell (a src/ tesztjeihez).
  resolve: {
    alias: { '@': path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'src') },
  },
  // A .tsx tesztekhez az automatikus JSX-futtatókörnyezet kell (React 19-ben
  // nincs globális `React`); a vite.config.ts-ben ezt a react-plugin adja.
  esbuild: { jsx: 'automatic' },
  test: {
    // A `tokens.test.ts` a CSS-t `?raw`-val olvassa be, hogy KISZÁMOLHASSA az
    // állapot-színeket. Vitest alapból üres sztringet ad minden CSS-importra —
    // enélkül a mérés vakon zöld lenne.
    css: true,
    include: ['apps/**/src/**/*.test.ts', 'packages/**/src/**/*.test.ts', 'src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'docs/**', 'design/**', '**/dist/**'],
  },
})
