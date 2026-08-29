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
  test: {
    include: ['apps/**/src/**/*.test.ts', 'packages/**/src/**/*.test.ts', 'src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'docs/**', 'design/**', '**/dist/**'],
  },
})
