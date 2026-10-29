/**
 * `@produktivpro/contracts` — a backend és a frontend KÖZÖS szerződései.
 *
 * A `generated/` mappa tartalma gépi: az `apps/api/src/db/schema.ts`-ből készül
 * (`npm run contracts`), és a `contracts:check` diffeli — eltérés = build-hiba.
 *
 * A kézzel írt, tiszta számítási magok (pl. a jelenlét-számítómag, egy későbbi
 * tervben) ide, a barrel alá kerülnek külön export-sorral; a `generated/` mappát
 * SOHA nem szerkesztjük kézzel (ld. 00-dontesek.md 12. döntése).
 *
 * A `.ts` kiterjesztés (NEM `.js`) SZÁNDÉKOS: a `package.json` `main`-je erre a
 * fájlra mutat KÖZVETLENÜL (nincs saját `dist`-je), tehát ezt a fájlt mindenki —
 * dev-ben a `tsx`/Vitest, éles kiszolgáláskor a fordított `apps/api/dist/index.js`
 * futtatásakor a Node — nyers `.ts`-ként tölti be. Egy `.js`-re mutató specifikátor
 * a `generated/schema.ts` mellett nem létező `schema.js`-t keresne
 * (`ERR_MODULE_NOT_FOUND`) — pontosan ez törte a `npm start`-ot. A `tsconfig.base.json`
 * `rewriteRelativeImportExtensions`-e gondoskodik róla, hogy ha valaha mégis
 * lefordítanánk ezt a csomagot, a kimenetben ez helyesen `.js`-re váltson.
 */
export * from './generated/schema.ts'
export * from './templateCatalog.ts'
export * from './templateLayout.ts'
export * from './formCatalog.ts'
export * from './workCalendar.ts'
export * from './attendanceCalc.ts'
export * from './productionCalc.ts'
export * from './materialCalc.ts'
export * from './shipmentCalc.ts'
export * from './fieldLabels.ts'
export * from './materialPriceCalc.ts'
export * from './quoteCalc.ts'
export * from './quoteSheet.ts'
export * from './permissions.ts'
