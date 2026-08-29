/**
 * `@produktivpro/contracts` — a backend és a frontend KÖZÖS szerződései.
 *
 * A `generated/` mappa tartalma gépi: az `apps/api/src/db/schema.ts`-ből készül
 * (`npm run contracts:generate`), és a CI diffeli — eltérés = build-hiba.
 *
 * A kézzel írt, tiszta számítási magok (pl. `attendanceCalc.ts`) ide, a barrel
 * alá kerülnek külön export-sorral; a `generated/` mappát SOHA nem szerkesztjük.
 */
export * from './generated/schema.js'
