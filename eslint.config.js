import tseslint from 'typescript-eslint'

// A három szabály egy-egy megerősített v3.5.1-hibát tesz lehetetlenné:
export default [
  // A docs/ és design/ csak dokumentáció és tervvázlat, nem forráskód —
  // ne vizsgálja az ESLint.
  {
    ignores: ['docs/**', 'design/**'],
  },
  // TS/TSX-fájlok szintaxisához parser kell, hogy a lenti szabályok egyáltalán
  // lefussanak rajtuk (plugin/típusellenőrzés nélkül, csak a beépített
  // ESLint-szabályokhoz). `.tsx` nélkül a frontend forrás egyáltalán nem is
  // futna át az ESLint-en — ez a felület-tervek első feladatáig ki sem derült,
  // mert addig nem volt `.tsx` fájl a repóban.
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tseslint.parser,
    },
  },
  {
    files: ['apps/api/src/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      // 1. A process.env-hez KIZÁRÓLAG a config.ts nyúl.
      //    A v3.5.1-ben nyolc változó kerülte meg a központi configot.
      'no-restricted-properties': ['error', {
        object: 'process',
        property: 'env',
        message: 'A process.env-et csak az apps/api/src/config.ts olvashatja.',
      }],
      // 2. Strukturált napló, nem console. A v3.5.1-ben 15 console.* hívás volt
      //    a szerverkódban, diagnosztikailag kritikus pontokon.
      'no-console': 'error',
      // 3. Néma elnyelés tilos. Szándékos elnyelésnél kötelező a
      //    `// ponytail: szándékos — <indok>` komment és egy log-sor.
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
  {
    files: ['apps/api/src/config.ts', 'vite.config.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
]
