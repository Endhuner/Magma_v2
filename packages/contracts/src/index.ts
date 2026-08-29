/**
 * `@produktivpro/contracts` — a backend és a frontend KÖZÖS szerződései.
 *
 * A `generated/` mappa tartalma gépi: az `apps/api/src/db/schema.ts`-ből készül
 * (`npm run contracts`), és a `contracts:check` diffeli — eltérés = build-hiba.
 *
 * A kézzel írt, tiszta számítási magok (pl. a jelenlét-számítómag, egy későbbi
 * tervben) ide, a barrel alá kerülnek külön export-sorral; a `generated/` mappát
 * SOHA nem szerkesztjük kézzel (ld. 00-dontesek.md 12. döntése).
 */
export * from './generated/schema.js'
