# ProduktívPro v4

Magyar nyelvű termelésirányítási rendszer a Magma Kft.-nek: rendelések,
gyártás, készlet, szállítólevél/CMR, árajánlat, jelenlét.

Egyetlen Node-folyamat szolgálja a lebuildelt React SPA-t, a `/api/v1` REST +
SSE végpontokat és a SQLite adatbázist. Nincs külön webszerver.

| | |
|---|---|
| Frontend | React 19 + Vite 7 + TypeScript, Tailwind v4, TanStack Query, React Router |
| Backend | Fastify 5 + Drizzle ORM + better-sqlite3, Zod, JWT-süti |
| PDF | `puppeteer-core` a rendszer-Chromiumot hajtja |
| Monorepo | npm workspaces: `apps/*`, `packages/*` |
| Éles | Docker az Unraidon, `http://192.168.1.7` — lásd [docs/DOCKER.md](docs/DOCKER.md) |

## Indítás

```bash
npm ci
npm run dev
```

A frontend a <http://localhost:5173>-on, az API az 5050-en. A Vite proxyzza az
`/api`-t, tehát a böngészőben csak az 5173-at kell nyitni.

**Nulla konfigurációval indul.** Nincs `.env` szükséges: az adatbázis a
`./data/produktivpro.sqlite`-ba jön létre, a migrációk lefutnak, és ha a
`users` tábla üres, létrejön az első admin **1234**-es PIN-nel (hangos WARN a
logban). Minden eltérés a [`.env.example`](.env.example)-ban van
végigdokumentálva — `cp .env.example .env`, és csak azt írd be, amiben el
akarsz térni. Az éppen feloldott konfigot `npm run doctor` írja ki.

## Parancsok

```bash
npm test                 # vitest — 105 fájl, 1317 teszt
npm run typecheck        # tsc -b a három projektre (api, scripts, web)
npm run lint             # eslint
npm run contracts:check  # a generált contracts naprakész-e
npm run doctor           # a feloldott konfig kiírása
npm run build && STATIC_DIR=./dist npm start   # prod-szerű futtatás Docker nélkül
```

## Adat

**A repóban nincs adat, és nem is kerülhet bele** — a `data/` és a
`produktivpro-backup-*.json` ki van zárva a `.gitignore`-ban, mert valódi
vevő-törzsadatot (név, adószám, cím, e-mail) tartalmaz.

Egy friss klón tehát üres adatbázissal indul: a seed-adminnal be lehet lépni,
de termék, vevő és rendelés nincs. Éles adaton dolgozni csak a tulajdonostól
kapott mentésből lehet, külön könyvtárba, **csak olvasásra** megnyitva.

## Szerkezet

```
src/                     a React SPA (oldalak, komponensek, lib)
apps/api/src/
  routes/                a /api/v1 végpontok
  lib/                   üzleti szolgáltatások (szállítás, készlet, gyártás, PDF…)
  db/migrations/         sorszámozott SQL — soha nem szerkesztjük utólag
packages/contracts/src/  Zod-sémák, típusok és a KÖZÖS pure kalkulációk
docker/                  compose, seccomp-profil, előzetes ellenőrzés
docs/DOCKER.md           az éles telepítés hiteles leírása
ProduktivPro-Rebuild-Spec.md   a v3-ból írt újraépítési brief (lásd CLAUDE.md)
```

A `packages/contracts` a lényeg: a validáció és minden számítás, amit a
szerver és a kliens is használ, ott él egyszer — így a felület és az API nem
tud elcsúszni egymástól.

## Mielőtt belenyúlsz

Olvasd el a [CLAUDE.md](CLAUDE.md)-t. A kemény invariánsok (kiállított papír,
szerep-alapú hozzáférés, migrációk, verziózás) ott vannak összeszedve, és
megsértésük adatvesztés vagy hibás bizonylat.
