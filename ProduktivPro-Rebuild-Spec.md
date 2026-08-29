# ProduktívPro — Teljes újraépítési specifikáció (rebuild prompt)

> **Cél:** Ez a dokumentum önmagában elegendő ahhoz, hogy a ProduktívPro termelésirányítási rendszert **1:1-ben** újra felépítsd. Add oda egy fejlesztőnek vagy egy kódgeneráló AI-nak, és a leírt architektúra, adatmodell, funkciók és **szabályok** alapján ugyanaz a rendszer jön létre, mint ami most éles.
>
> A dokumentum két rétegű: (1) **globális szabályok és architektúra** (ez a fejezet), amit MINDENHOL be kell tartani; (2) **alrendszerenkénti részletes spec** (a számozott fejezetek), amiből az egyes modulok rekonstruálhatók.

---

## 0. Prompt egy kódgeneráló AI-nak (másold be egy az egyben)

> Építsd fel a „ProduktívPro" nevű magyar nyelvű termelésirányítási PWA-t az alábbi teljes specifikáció alapján. Tartsd be SZÓ SZERINT a „Globális szabályok" fejezetet minden modulnál. A stack kötött: React 19 + Vite + TypeScript frontend, Fastify + Drizzle ORM + better-sqlite3 backend, közös Zod-sémák egy `packages/shared` csomagban, monorepo, all-in-one Docker (egyetlen Node-folyamat szolgálja a statikus SPA-t, a `/api/v1` REST + SSE végpontokat és a SQLite-ot). A UI magyar nyelvű, shadcn/ui (Radix + Tailwind v4) komponensekkel. Haladj fejezetenként; minden entitást, mezőt, enumot, végpontot és üzleti szabályt pontosan a megadott néven és viselkedéssel valósíts meg. Ahol egy fejezetben „**SZABÁLY:**" szerepel, az kötelező invariáns — ne térj el tőle. A végén a rendszernek migrálhatónak, biztonságosan telepíthetőnek (adatvesztés nélkül) és szerep-alapú hozzáféréssel védettnek kell lennie.

---

## A. Globális, kötelező szabályok (minden modulra érvényes)

Ezek a rendszer gerince. Bármely modul rekonstruálásakor ELŐBB ezeket kell teljesíteni.

**SZABÁLY — Adatbiztonság mindenek előtt.** A migrációk **idempotensek** és **kizárólag additívak**: soha nem törölnek adatot, soha nem írnak felül oszlopot destruktívan. Induláskor a rendszer ELŐBB biztonsági mentést készít (`/data/backups/`), csak UTÁNA migrál. Egy „already exists" hibát a migrátor tolerál (tovább lép).

**SZABÁLY — Már deployolt migrációt SOHA nem szerkesztünk.** Új séma-igény = ÚJ sorszámozott migrációs fájl + új journal-bejegyzés. A meglévő 0000…0028 fájlok érinthetetlenek.

**SZABÁLY — Új rendelés-státuszhoz NEM kell DB-migráció.** Az `orders.status`-nak nincs adatbázis-CHECK-constraintje; a státusz-halmazt kizárólag a Zod-séma és a TS-union `OrderStatus` őrzi. Új státusz = a Zod enum + a TS union + a UI szín/opció bővítése.

**SZABÁLY — Szerep-alapú hozzáférés (RBAC), KEMÉNY.** A felhasználói szerep szerint korlátozott az adathozzáférés. Jogosulatlan szerep (pl. Műhely) NE lásson bizalmas iroda-adatot (árak, vevők, pénzügy). A védés KÉT rétegű: frontend útvonal-gating (`RequireRole`) ÉS backend permission (`registerCrudRoutes` `permissions.read/create/update/delete: role[]`). Hozzáférés-változtatásnál mindig jelezni kell a hatását.

**SZABÁLY — Minden érdemi adatváltozás auditált.** Az `appendAudit(...)` naplózza a mező-szintű before/after változásokat (entitás, művelet, ki, mikor, jegyzet). A napló méret-korlátos (pruning a felső határnál).

**SZABÁLY — Minden kódváltozás verziót kap** (`src/version.ts`, semver). Major = szerkezeti/nagy UI-váltás; **minor = valóban ÚJ funkció/panel** (pl. rész-szállítás = v3.5.0); **patch = kisebb tweak/hibajavítás** (mező-kiegészítés, alapérték-váltás, PDF-pozíció igazítás → pl. v3.5.1). Kétségnél kisebb tweaknél → patch. A verzió build-időben injektálódik (`VITE_APP_VERSION` build-arg → beégetve a bundle-be), a fejlécben látszik.

**SZABÁLY — Valós idejű szinkron.** Az entitás-listák szerver-oldali CRUD + **SSE** (`/api/v1/events`) alapon frissülnek; egy kliens változtatása a többinél is megjelenik (optimista frissítés + SSE-invalidáció).

**SZABÁLY — Közös sémák egy helyen.** A validáció (Zod) és a típusok a `packages/shared`-ben élnek, a frontend és a backend is ezt használja. A DB-oszlopok `snake_case`, a TS-mezők `camelCase`; a komplex mezők JSON-ként tárolódnak (a route `jsonFields` listája szerint szerializálva/deszerializálva).

**SZABÁLY — Magyar UI.** Minden felhasználó felé néző szöveg magyar. A domain-kifejezéseket megtartjuk (rendelés, szállítólevél, műszak, hulladék, hátralék, selejt, raklap).

---

## B. Telepítési / futtatási invariánsok

**SZABÁLY — All-in-one image.** Egyetlen Node-folyamat (Fastify) szolgálja: a statikus React SPA-t (`@fastify/static`, `/app/public`), a `/api/v1` REST + SSE-t, és a SQLite-ot (`/data/produktivpro.sqlite`). Nincs külön nginx.

**SZABÁLY — Perzisztens adat bind-mounton.** A DB, a JWT-titok (`/data/.jwt_secret`) és a mentések a `/data` köteten élnek — a konténer cseréje/törlése az adatot NEM érinti. A JWT-t a startup a `/data/.jwt_secret`-ből tölti → a session-ök megmaradnak újraépítés után.

**SZABÁLY — A telepítés adatvesztés nélküli.** Kód-frissítés = új image build + konténer-csere UGYANARRA a `/data` mountra; a startup backupol és a MÉG nem futott migrációkat alkalmazza.

Éles környezet (referencia): Unraid, `magma_folyamat` konténer, `br0` macvlan, fix IP `192.168.1.5`, port 80 (`http://192.168.1.5`), adat: `/mnt/user/appdata/produktivpro/data:/data`, PDF-archív: `/mnt/user/Data/... :/pdf-output`. A build-arg `APP_VERSION=vX.Y.Z` adja a fejléc-verziót. PDF-motor: `puppeteer-core` a rendszer-Chromiumot hajtja (Alpine `chromium` csomag).

---

## Tartalom

- [A. Globális, kötelező szabályok](#a-globális-kötelező-szabályok-minden-modulra-érvényes)
- [B. Telepítési / futtatási invariánsok](#b-telepítési--futtatási-invariánsok)
- [1. Áttekintés, tech-stack, repo-szerkezet, build & deploy](#1-áttekintés-tech-stack-repo-szerkezet-build--deploy)
- [2. Adatmodell — összes entitás és mező](#2-adatmodell--összes-entitás-és-mező)
- [3. Adatbázis és migrációs rendszer](#3-adatbázis-és-migrációs-rendszer)
- [4. Backend API réteg (Fastify)](#4-backend-api-réteg-fastify)
- [5. Frontend architektúra és adatáramlás](#5-frontend-architektúra-és-adatáramlás)
- [6. Rendelések alrendszer](#6-rendelések-alrendszer)
- [7. Szállítólevél / CMR / RÉSZLEGES SZÁLLÍTÁS](#7-szállítólevél--cmr--részleges-szállítás)
- [8. Gyártás alrendszer](#8-gyártás-alrendszer)
- [9. Készlet, anyagok, eszközök](#9-készlet-anyagok-eszközök)
- [10. Árajánlat, árlisták, kalkulátor, aktuális árak](#10-árajánlat-árlisták-kalkulátor-aktuális-árak)
- [11. Jelenlét, dokumentumok/űrlapok, beállítások](#11-jelenlét-dokumentumokűrlapok-beállítások)
- [12. Keresztmetsző szabályok — RBAC, audit, sorszámozás, soft-delete](#12-keresztmetsző-szabályok--rbac-audit-sorszámozás-soft-delete)
- [13. UI-komponenskönyvtár és dizájn-konvenciók](#13-ui-komponenskönyvtár-és-dizájn-konvenciók)

---

## 1. Áttekintés, tech-stack, repo-szerkezet, build & deploy

### 1.1 A rendszer célja és felhasználói szerepei

A **ProduktívPro** (kód-/repo-név: `produktivpro-tir`, konténer-név: **`magma_folyamat`**) egy magyar nyelvű **termelésirányítási PWA** egy fém- és fröccsöntő gyártó cégnek. Egyetlen Node.js folyamat szolgálja ki: a React SPA-t, a REST API-t (`/api/v1/...`), az SSE-eseményfolyamot (`/api/v1/events`) és egy beágyazott SQLite adatbázist. Telepítés: all-in-one Docker konténer Unraid szerveren.

A rendszer műhelyi **műszakrögzítést** és gyártáskövetést támogat (a `<title>` és a manifest description szerint). A domain fő fogalmai: **rendelés**, **szállítólevél** (delivery / CMR), **műszak** (shift), **hulladék** (trash), **gép** (machine), **anyag** (material), **karbantartás** (maintenance), **árajánlat** (quote), **árlista** (price list), **jelenlét/fizetés** (attendance). Szerepalapú hozzáférés-vezérlés (RBAC) van érvényben.

**SZABÁLY:** Szerep-alapú hozzáférés KEMÉNY invariáns — a „Műhely" és „Iroda" szerepek nem láthatnak jogosulatlan adatot; minden auth-ellenőrzés kötelező (kivéve a dev-only `DISABLE_AUTH=true`, ami **sosem** használható production-ban).

### 1.2 Tech-stack + fő verziók

**Frontend (repo gyökér, `src/`):**
- React **19** (`react` / `react-dom` `^19.0.0`), TypeScript `~5.7.2`
- Vite **7** (`vite ^7.2.6`) + `@vitejs/plugin-react-swc ^4.2.2` (SWC-alapú React transform)
- Tailwind CSS **4** (`tailwindcss ^4.1.11`, `@tailwindcss/vite`, `@tailwindcss/postcss`, `@tailwindcss/container-queries`), shadcn/ui (new-york stílus, lucide ikonok), Radix UI primitívek teljes készlete
- `@tanstack/react-query ^5.83.1` (szerver-state), `react-router-dom ^7.18.1`, `react-hook-form ^7.54.2` + `@hookform/resolvers`, `zod ^3.25.76`
- `vite-plugin-pwa ^1.3.0` + `workbox-window` (service worker / offline), `dexie ^4` (IndexedDB), `next-themes` (téma)
- Vizualizáció/segéd: `recharts`, `d3`, `three ^0.175`, `framer-motion`, `exceljs`/`xlsx`, `pdf-lib`, `marked`, `sonner` (toast), `@octokit/core`/`octokit` (önfrissítés-ellenőrzés)
- Teszt: `vitest ^2.1.0` + `fake-indexeddb`

**Backend (`apps/api/`, csomag: `@produktivpro/api`):**
- Fastify **5** (`fastify ^5.1.0`) + pluginek: `@fastify/cookie`, `@fastify/cors`, `@fastify/jwt`, `@fastify/sensible`, `@fastify/static`
- Drizzle ORM `^0.36.4` + `drizzle-zod` + `drizzle-kit` (migrációk), `better-sqlite3 ^11.5.0` (natív SQLite)
- `bcryptjs` (PIN-hash), `uuid`, `zod`, `dotenv`
- `puppeteer-core ^25.1.0` — HTML→PDF generálás (rendszer-Chromiummal)
- Dev-futtatás: `tsx` (TypeScript közvetlen futtatás); prod: fordított `dist/index.js`

**Közös (`packages/shared/`, csomag: `@produktivpro/shared`):**
- `zod`-alapú közös sémák és típusok; frontend és backend egyaránt importálja

Node-verzió mindkét build- és runtime-stage-ben: **node:22-alpine**.

### 1.3 Monorepo-szerkezet

npm workspaces monorepo (`package.json` → `workspaces.packages: ["apps/*", "packages/*"]`).

```
/ (repo gyökér = frontend SPA)
├── package.json          # gyökér: frontend deps + workspaces gyökér, name: produktivpro-tir, version 0.1.0
├── vite.config.ts        # Vite konfig (alias @→src, dedupe react, dev-proxy)
├── tsconfig.json         # frontend TS (bundler mode, noEmit, @/* → ./src/*)
├── tailwind.config.js    # Tailwind 4 (Radix-színskála CSS-változókból, darkMode: [data-appearance="dark"])
├── components.json        # shadcn/ui config (new-york, baseColor neutral, css src/main.css)
├── index.html            # SPA belépő + PWA meta + SW-regisztráció
├── src/                  # React alkalmazás
│   ├── main.tsx, main.css, index.css, App.tsx, ErrorFallback.tsx
│   ├── version.ts        # APP_VERSION = 'v3.5.1'  ← itt a verziószám
│   ├── components/, pages/, hooks/, lib/, utils/, styles/
├── apps/api/             # backend (@produktivpro/api)
│   ├── package.json, drizzle.config.ts, .env.example
│   └── src/
│       ├── index.ts      # Fastify app belépő
│       ├── config.ts     # központi env-konfig
│       ├── db/           # connection.ts, migrate.ts, migrations/ (0000..NNNN .sql + meta/_journal.json)
│       ├── routes/       # REST végpontok
│       └── lib/          # üzleti segédek, PDF stb.
├── packages/shared/      # közös sémák (@produktivpro/shared)
│   └── src/ index.ts, types.ts, schemas.ts, materialCalc.ts
├── Dockerfile            # 3-stage all-in-one build
├── docker-compose.yml    # helyi build+run (magma_folyamat, br0/192.168.1.5, ./data:/data)
├── .dockerignore
├── DEPLOY-GUIDE.md
├── deploy/unraid/        # startup.sh, backup.sh, crontab, update-magma.sh
├── .github/workflows/release.yml   # CI: GHCR build+push
├── build-and-deploy.sh
├── data/                 # lokál SQLite + JWT secret + backupok (bind-mount cél)
├── public/, docs/, dist/
```

**Mappaszerepek:**
- **gyökér** = a frontend SPA projektje (Vite root). A `vite build` csak a `src/` SPA-t buildeli.
- **`apps/api/src/db/migrations/`** — sorszámozott SQL migrációk (`0000_...sql` … `00NN_...sql`) + `meta/_journal.json` (Drizzle journal). Ez a séma egyetlen forrása.
- **`packages/shared/`** — `main`/`types` a `./src/*.ts`-re mutat dev-ben; production buildben JS-re fordul és a `package.json` `exports`-ját a Dockerfile átírja `./dist/*.js`-re.

### 1.4 Build-parancsok

**Frontend** (gyökér `package.json`):
- `npm run build` → `tsc -b --noCheck && vite build` (típusinfó `--noCheck`-kel átugorva, majd Vite prod bundle a `dist/`-be)
- `npm run dev` → `vite`; `npm test` → `vitest run`; `npm run lint` → `eslint .`

**API** (`apps/api`):
- `npm run build` → `tsc -p tsconfig.json --noCheck` (TS→JS `dist/`-be)
- `npm run dev` → `tsx watch src/index.ts`; `npm run start:prod` → `node dist/index.js`
- `npm run db:generate` → `drizzle-kit generate`; `npm run db:migrate` → `tsx src/db/migrate.ts`; `npm run db:studio` → `drizzle-kit studio`
- `typecheck` → `tsc --noEmit`

**Shared** (`packages/shared`): csak `typecheck` (`tsc --noEmit`); a Dockerfile explicit `npx tsc`-vel fordítja `dist/`-be.

**SZABÁLY:** A production image `tsx` NÉLKÜL fut — a Node nem tud `.ts`-t futtatni, ezért a shared csomagot és az API-t build-időben JS-re KELL fordítani, és a shared `package.json` `main`/`exports` mezőit a fordított `dist/`-re kell átírni.

### 1.5 Az all-in-one Dockerfile 3 stage-e

Egyetlen Node.js folyamat (nincs nginx, nincs supervisord). Build: `docker build -f Dockerfile -t produktivpro:latest .`

**Stage 1 — `build-frontend` (`node:22-alpine`, WORKDIR `/app`):**
1. `ARG APP_VERSION=dev` → `ENV VITE_APP_VERSION=$APP_VERSION` (a Vite a `VITE_` prefixű env-et a kliens-bundle-be égeti; a CI a git-tagből vagy `src/version.ts`-ből adja).
2. `COPY package.json package-lock.json`, majd `COPY packages/`, `RUN npm ci`.
3. `COPY . .` → `RUN npm run build` (csak a SPA a gyökér `vite.config.ts` szerint). Kimenet: `/app/dist`.

**Stage 2 — `build-api` (`node:22-alpine`, WORKDIR `/repo`):**
1. `apk add python3 make g++` — a `better-sqlite3` natív kompilációjához.
2. `COPY` a gyökér + shared + api `package.json`-okat, `npm ci` (workspace-ek).
3. `COPY packages/shared`, `COPY apps/api`.
4. **Shared fordítása** (`/repo/packages/shared`): `npx tsc src/index.ts src/types.ts src/schemas.ts --noEmit false --outDir dist --module nodenext --moduleResolution nodenext --target ES2022 --declaration false --skipLibCheck --esModuleInterop true`, majd egy inline `node -e` átírja a `package.json`-t: `main=./dist/index.js`, `exports={'.':{import:'./dist/index.js'},'./types':{import:'./dist/types.js'}}`.
5. **API fordítása** (`/repo/apps/api`): `npm run build` → `apps/api/dist`.
6. `npm prune --workspace=@produktivpro/api --omit=dev` — production-only `node_modules`.

**Stage 3 — `runtime` (`node:22-alpine`, WORKDIR `/app`):**
1. `mkdir -p /data`.
2. **Chromium** telepítése PDF-generáláshoz: `apk add chromium nss freetype harfbuzz ca-certificates ttf-freefont font-noto`. `ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true`, `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser` (a `puppeteer-core` a rendszer-Chromiumot használja).
3. Másolás a build-api stage-ből: `node_modules` → `./node_modules`; `packages/shared/dist` + `package.json`; `apps/api/dist` + `package.json`; **a migrációs SQL-eket külön**: `apps/api/src/db/migrations` → `./apps/api/dist/db/migrations` (a fordító nem viszi át az `.sql`-eket).
4. Frontend statikus fájlok: `build-frontend /app/dist` → `./public` (ezt a `@fastify/static` szolgálja ki).
5. `COPY deploy/unraid/startup.sh /startup.sh` (+ `chmod +x`); `COPY deploy/unraid/backup.sh /backup.sh` (+ `chmod +x`); `COPY deploy/unraid/crontab /etc/crontabs/root`.
6. `EXPOSE 80`; `HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:${PORT:-80}/health`.
7. `CMD ["/startup.sh"]`.

**SZABÁLY:** A Dockerfile **szándékosan NEM** deklarál `VOLUME ["/data"]` — a névtelen volume per-container-instance, `docker rm` után elveszne. A perzisztenciát a compose named-volume vagy a kézi `-v` bind-mount adja.

**Runtime env-változók (Dockerfile `ENV`, stage 3 alapértékek):**
`NODE_ENV=production`, `HOST=0.0.0.0`, **`PORT=80`**, `DATABASE_FILE=/data/produktivpro.sqlite`, `STATIC_DIR=/app/public`, `LOG_LEVEL=info`, `CORS_ORIGIN=*`, `DEFAULT_AUDIT_USER=system`, `SESSION_TTL_SECONDS=28800` (8 óra), `COOKIE_SECURE=false`, `DEFAULT_ADMIN_NAME=Admin`. (Megjegyzés: a `config.ts` alapértéke `PORT=5050`, `DATABASE_FILE=./data/produktivpro.sqlite` — a konténerben ezeket a fenti `ENV`-ek felülírják; a startup-log a `${PORT:-5050}` fallbacket említi, de a tényleges port a konténerben 80.)

**A `config.ts` env-feldolgozása (kulcslogika):** `requireEnv(key, fallback)` (hiányzó kötelező → hiba), `parsePort` (1–65535), `parseOrigins` (`*`/`true` → `true`, egyébként vesszős lista tömbbé), `parseBool` (`true|1|yes`), `parseTtl` (1s–30 nap). Extra env: `DEFAULT_ADMIN_PIN` (első admin PIN-je), `DISABLE_AUTH` (dev-only).

**SZABÁLY (JWT):** Production-ban (`NODE_ENV=production`) a `JWT_SECRET` KÖTELEZŐ és min. 32 karakter — hiány/rövidség esetén az app induláskor **fail-fast** leáll. Dev-ben rövid/hiányzó kulcsnál ephemeral kulcsra esik vissza (minden restart kijelentkeztet).

### 1.6 startup.sh (a konténer belépőpontja)

Sorrend (`set -e`, `DATA_DIR=/data`, `DB_FILE=/data/produktivpro.sqlite`, `BACKUP_DIR=/data/backups`, `SECRET_FILE=/data/.jwt_secret`, `MARKER_FILE=/data/.volume_ok`):
1. **Volume-ellenőrzés:** `mkdir -p /data`; írhatóság-teszt (`.write_test`) — ha nem írható, `exit 1`. `MARKER_FILE` hiánya → „ELSŐ INDÍTÁS" figyelmeztetés (perzisztencia-diagnózis), majd dátum a markerbe. Kiírja a DB méretét.
2. **JWT_SECRET biztosítása:** ha env-ben nincs — a `/data/.jwt_secret`-ből olvassa; ha az sincs, `node -e "randomBytes(48).toString('hex')"`-szel generál, `chmod 600`-zal elmenti; `export JWT_SECRET`. **SZABÁLY:** a JWT titok a `/data`-ban perzisztálódik, hogy a restartok ne jelentkeztessenek ki mindenkit.
3. **Indítás előtti SQLite backup:** ha van DB, `cp` a `backups/produktivpro_YYYYMMDD_HHMMSS.sqlite`-ba; **max 14 backup** megőrzése (`ls -1t | tail -n +15 | xargs rm`).
4. **DB migrációk:** `cd /app/apps/api && node dist/db/migrate.js`. **SZABÁLY:** ha a migráció sikertelen, a szerver NEM indul el (`exit 1`). A migrate.ts saját, resiliens runner: minden migrációt külön futtat, a „duplicate column name" / „already exists" hibákat figyelmeztetésként (nem fatálisként) kezeli és a migrációt alkalmazottnak jelöli; idempotens; tracking-tábla `__drizzle_migrations`, a `migrations/meta/_journal.json` journal alapján.
5. **Cron démon:** `crond -l 8 -L /data/cron.log -b` (Alpine busybox) — időszakos backup.
6. **Szerver:** `exec node dist/index.js`.

**Backup cron** (`/etc/crontabs/root`): `0 6 * * *` és `0 18 * * *` → `/backup.sh >> /data/backup.log 2>&1`. A `backup.sh` a DB-t a `backups/`-ba másolja (max 14 megőrzés, ~7 nap 2/nap ütemmel), napló: `/data/backup.log`.

Health-végpont: **`GET /health`** (a Docker HEALTHCHECK és a smoke-teszt ezt hívja).

### 1.7 Unraid deploy lényege

- **Konténer:** `magma_folyamat`, a **br0** Unraid LAN-hálózaton **fix IP-vel: 192.168.1.5**, port **80** (ezért az URL-ben nincs port: `http://192.168.1.5`). Nincs host-port map — az IP-t a br0 makvlan adja. A `br0` hálózat `external: true` (a compose nem hozza létre).
- **Adat bind-mount:** `/mnt/user/appdata/produktivpro/data:/data` (a compose-ban `./data:/data`). Itt él a `produktivpro.sqlite`, a `.jwt_secret`, a `backups/`, a cron/backup logok. **SZABÁLY:** a working dir NEM git-klón; élesítés csak a lefordított kóddal történik, az adat mindig a volume-ban marad.
- **PDF-kimenet mount:** `/mnt/user/Data/Magma - Iroda/CMR:/pdf-output`, env `PDF_OUTPUT_DIR=/pdf-output`.
- **Frissítés — `update-magma.sh`** (Unraid host-on fut): a GHCR registry-API-ból (`~/.docker/config.json` `ghcr.io` basic-authjával, rövid életű pull-tokennel, `tags/list` → `vX.Y.Z` szűrés → `sort -V | tail -1`) kideríti a **legújabb verzió-taget** (nem a `:latest`-et), lehúzza pontosan azt (`IMAGE_REPO=ghcr.io/endhuner/magma_folyamat:vX.Y.Z`); ha az image-azonosító megegyezik a futóéval, nincs teendő; egyébként leállítja+törli a régi konténert és a helyes flagekkel (`--restart unless-stopped --network br0 --ip 192.168.1.5 -v <data> -v <pdf> -e PDF_OUTPUT_DIR`) újraindítja. Fallback: `:latest`.
- **CI (`.github/workflows/release.yml`):** trigger `main` push (csak `:latest` tag) vagy `v*.*.*` git-tag (`:latest` + `:vX.Y.Z` + `:X.Y.Z` + `:X.Y` tagek) vagy `workflow_dispatch`. Buildx-szel `linux/amd64` image-et épít, GHCR-be push-ol (`ghcr.io/<repo-lowercase>`), `build-args: APP_VERSION=<verzió>` (tagből, vagy main-en `src/version.ts` `APP_VERSION`-ből, kiolvasva regexszel; fallback `dev-<sha7>`), GHA-cache (`scope=unraid`). Tag-push esetén GitHub Release is készül.

**SZABÁLY (verzió):** A megjelenő verziószám egyetlen forrása a **`src/version.ts` → `APP_VERSION = 'v3.5.1'`**. Ezt kell minden érdemi kiadásnál léptetni (major/minor/patch). A build-időben a `VITE_APP_VERSION` build-arg égeti a bundle-be (a `sw.js?v=%VITE_APP_VERSION%` cache-busthoz és a fejléc-kijelzéshez); git-tag push a tag-értékkel felülírja.

### 1.8 PWA / service worker viselkedés (index.html)

`lang="hu"`, `<title>ProduktívPro - Termelésirányítás</title>`, `theme-color #2563eb`, teljes PWA-meta (manifest, apple-touch-icon, `mobile-web-app-capable`), IBM Plex Sans + JetBrains Mono fontok. A `main.css`-t a `main.tsx` importálja (nem `<link>` — a Vite dev CSS-t JS-modulként szolgálja, MIME-hiba elkerülése végett). **SW-regisztráció:** dev-ben (localhost / `*.localhost` / port 5173 vagy 5000) minden SW-registrationt és cache-t töröl és kilép; production-ban `/sw.js?v=%VITE_APP_VERSION%` scope `/`, új verziónál `controllerchange` → automatikus `location.reload()`, az új SW `SKIP_WAITING` üzenettel azonnal átveszi az irányítást.

### 1.9 Dev-környezet (vite.config.ts)

Plugins: `react()` (SWC) + `tailwindcss()`. Alias `@` → `src`. `dedupe: ['react','react-dom']` és `optimizeDeps.include: ['next-themes']` — az „Invalid hook call" elkerülésére (egyetlen React-példány). Dev-proxy: `/api` → `http://localhost:5050` (`VITE_DEV_API_TARGET`), és külön `/api/v1/events` bejegyzés SSE-hez `timeout: 0`/`proxyTimeout: 0`-val (long-lived stream, nincs 60s-es levágás). **SZABÁLY:** production-ban (azonos hoston, nginx/Fastify mögött) a `/api/v1` ugyanazt a hostot célozza — a dev-proxy csak fejlesztéshez van.

`tsconfig.json`: bundler mode (`moduleResolution: bundler`, `allowImportingTsExtensions`, `isolatedModules`, `noEmit`), `strictNullChecks`, `jsx: react-jsx`, `paths` `@/*` → `./src/*`, a `*.test.ts(x)` kizárva. `tailwind.config.js`: Radix-színskálák (`neutral`, `accent`, `accent-secondary`) CSS-változókból, teljes `--size-*` alapú spacing-skála, `darkMode: ["selector", '[data-appearance="dark"]']`, coarse/fine/pwa custom screenek, opcionális `theme.json` merge. `components.json`: shadcn new-york, `baseColor: neutral`, CSS-változók, `css: src/main.css`, lucide ikonok.

---

## 2. Adatmodell — összes entitás és mező

Ez a szekció a teljes perzisztens adatmodellt írja le. Három forrás tartja karban a modellt, és ezekből rekonstruálható 1:1-ben:

- **`apps/api/src/db/schema.ts`** — Drizzle ORM tábladefiníciók (SQLite, better-sqlite3). Ez a perzisztencia igazsága: itt vannak a `snake_case` oszlopnevek, `notNull`/`default`, indexek, enum-hintek.
- **`src/lib/types.ts`** — a frontend TS-interfészek (`camelCase`). Ez a *bővebb, élő* szerződés (több mezőt tartalmaz, mint a `packages/shared/src/types.ts` régi másolata).
- **`packages/shared/src/schemas.ts`** — a közös Zod-sémák (`*CreateSchema`/`*UpdateSchema`). Ezek végzik az API input-validációt; az `*UpdateSchema` mindig a create-séma `.partial()`-ja.

### 2.0 Általános konvenciók és globális invariánsok

- **SZABÁLY: minden tábla `id`-ja `TEXT`, tartalma UUID v4** (a frontend `uuid` v11-gyel generálja). Kivételek a kulcs-táblák: `app_settings` PK = `key`, `customer_sequences` PK = `customer_id`.
- **SZABÁLY: minden időbélyeg ISO-string `TEXT`**, nem unix epoch. A DB-default `nowDefault = sql\`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))\`` (UTC, ms-pontosság). A dátum-only mezők formátuma `YYYY-MM-DD`.
- **SZABÁLY: az enumok SQLite-ban sima `text`-ként tárolódnak**, natív enum nincs. A `text({ enum: [...] })` csak típushint; az érvényesítés a Zod-rétegben történik (service layer), nem a DB-ben.
- **SZABÁLY: JSON-mezők `text`-ként tárolódnak**, a service-réteg szerializál/deszerializál. A JSON-oszlopok default-ja rendszerint `'[]'` (tömb), `'{}'` (objektum), vagy `NULL` (opcionális).
- **SZABÁLY: idegen kulcsok ON DELETE RESTRICT** (Drizzle default) — függő rekordokat előbb tisztítani kell, nincs árva sor. (A hivatkozások többsége azonban nem deklarált FK, csak logikai id-mező — ld. az egyes entitásoknál.)
- **camelCase ↔ snake_case leképezés**: a TS-mező `camelCase`, a DB-oszlop `snake_case` (pl. `postalCode` → `postal_code`, `ownOrderNumber` → `own_order_number`, `endShotsAbsolute` → `end_shots_absolute`). Ahol nincs külön jelölve, a leképezés a szokásos szabály szerint történik.
- **Az API szigorú**: a Zod-sémák nem `passthrough`-oznak, az ismeretlen mezőket eldobják. (A frontend `backupSchema` viszont `passthrough` — ott a forward-compat fontosabb.)
- **Verzió-divergencia**: `packages/shared/src/types.ts` egy régebbi, szűkebb pillanatkép (pl. hiányzik belőle a `'Részben szállítva'` státusz, a `shippedQuantities`, a `Customer.email`, az `InventoryItem.itemType`, a `ProductionShift.endShotsAbsolute/machineId`, a `Product.labelTemplateId`). Az **igazság a `src/lib/types.ts` + `schema.ts`**; a shared-types eltéréseit az érintett entitásoknál jelzem.

---

### 2.1 Order (rendelés) — `orders` tabla

A központi entitás: egy vevői rendelés egy termékre.

**Enum — `OrderStatus`** (`ORDER_STATUSES`, 10 érték, sorrendben):
`'Felvéve'` | `'Szünetel'` | `'Kiszállítva'` | `'Kiszállítva/Számlázva'` | `'Csomagolás alatt'` | `'Folyamatban'` | `'Előkészítve'` | `'Javítás alatt'` | `'Elkészült'` | `'Részben szállítva'`

- **SZABÁLY: a `orderStatusSchema` `.catch('Felvéve')`** — ismeretlen/hibás státuszt visszautasítás helyett csendben `'Felvéve'`-re állít. DB-default szintén `'Felvéve'`.
- **SZABÁLY: a `'Részben szállítva'` státusz** akkor él, ha a rendelésből már ment ki szállítmány, de a teljes `amountPc` még nem (ld. rész-szállítás, 2.4).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `customer` | `customer` | string, default `''` | vevő **neve** (string, nem id) |
| `productId?` | `product_id` | string \| null | hivatkozott `products.id` — opcionális (régi rendelések név-alapúak) |
| `productName` | `product_name` | string, `''` | termék megnevezés |
| `designation` | `designation` | string, `''` | jelölés/kiegészítő megnevezés |
| `notes` | `notes` | string, `''` | megjegyzés |
| `ownOrderNumber` | `own_order_number` | string, `''` | saját (belső) rendelésszám |
| `material` | `material` | string, `''` | anyag |
| `orderNumber` | `order_number` | string, `''` | vevői rendelésszám |
| `amountPc` | `amount_pc` | integer, `0`, `>=0` | rendelt darabszám (a **teljes** rendelt mennyiség) |
| `orderDate` | `order_date` | string, `''` | rendelés dátuma |
| `requiredDate` | `required_date` | string, `''` | kért határidő |
| `pickupDate` | `pickup_date` | string, `''` | elszállítás/átvétel dátuma |
| `invoiced` | `invoiced` | string, `''` | számlázás dátuma/jelölése |
| `ready` | `ready` | string, `''` | elkészülés dátuma/jelölése |
| `surfaceTreatment` | `surface_treatment` | string, `''` | felületkezelés |
| `boxesCount` | `boxes_count` | integer \| null, `>=0` | dobozszám |
| `palletsCount` | `pallets_count` | integer \| null, `>=0` | raklapszám |
| `grossWeightKg` | `gross_weight_kg` | string, `''` | bruttó súly (kg, stringként) |
| `requiredMaterialKg` | `required_material_kg` | string, `''` | szükséges anyag (kg) |
| `plannedProductionHours` | `planned_production_hours` | string, `''` | tervezett gyártási óra |
| `deliveryNote` | `delivery_note` | string, `''` | szállítólevél-hivatkozás (szám/jelölés) |
| `cmr` | `cmr` | string, `''` | CMR-hivatkozás |
| `labelDoneAt?` | `label_done_at` | string, `''` | termékcímke (etikett) elkészültének dátuma; üres = nincs |
| `palletLabelDoneAt?` | `pallet_label_done_at` | string, `''` | raklapcímke elkészültének dátuma; üres = nincs |
| `status` | `status` | OrderStatus, `'Felvéve'` | státusz |
| `pos?` | `pos` | integer \| null | pozíció/prioritás szám (rendezéshez) |
| `createdAt` | `created_at` | string (ISO) | létrehozás |
| `updatedAt` | `updated_at` | string (ISO) | módosítás |

Indexek: `orders_status_idx(status)`, `orders_customer_idx(customer)`, `orders_order_number_idx(order_number)`, `orders_product_id_idx(product_id)`.

- **SZABÁLY: `findProductForOrder` párosítás** — a termékkeresés először a `productId`-t használja; ha üres, fallback a `customer` + `productName`/`designation` egyezésre.
- **SZABÁLY: `amountPc` szemantikája** — ez mindig a teljes rendelt mennyiség marad; a rész-szállítások nem csökkentik. A hátralék a szállítólevelek `shippedQuantities`-éből számolódik (ld. 2.4).

---

### 2.2 Customer (vevő) — `customers` tabla

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `name` | `name` | string, **notNull, min 1** | vevő neve (Zod: „A név kötelező") |
| `language` | `language` | string, `''` | nyelv (dokumentum-nyelvhez) |
| `city` | `city` | string, `''` | város |
| `postalCode` | `postal_code` | string, `''` | irányítószám |
| `street` | `street` | string, `''` | utca |
| `country` | `country` | string, `''` | ország |
| `fullAddress` | `full_address` | string, `''` | teljes cím (előre összeállítva) |
| `taxNumber` | `tax_number` | string, `''` | adószám |
| `email?` | `email` | string, `''` | e-mail; Zod: `email().or(literal(''))` |
| `deliveryTemplateId?` | `delivery_template_id` | string \| null | szállítólevél-sablon (`saved_templates.id`) |
| `cmrTemplateId?` | `cmr_template_id` | string \| null | CMR-sablon |
| `labelTemplateId?` | `label_template_id` | string \| null | címke-sablon |
| `createdAt`/`updatedAt` | `created_at`/`updated_at` | string | |

Index: `customers_name_idx(name)`.
Divergencia: `Customer.email` a shared-types-ból hiányzik.

---

### 2.3 Product (termék) — `products` tabla

Törzsadat egy gyártott termékről.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `customer` | `customer` | string, `''` | vevő **neve** (string, nem id) |
| `drawingNumber` | `drawing_number` | string, `''` | rajzszám |
| `productName` | `product_name` | string, `''` | megnevezés |
| `notes` | `notes` | string, `''` | megjegyzés |
| `nestCount` | `nest_count` | string, `''` | fészekszám (stringként!) — a darabszám-számítás kulcsa |
| `weightPerPiece` | `weight_per_piece` | string, `''` | egységsúly |
| `material` | `material` | string, `''` | anyag |
| `surfaceTreatment` | `surface_treatment` | string, `''` | felületkezelés |
| `cycleTime` | `cycle_time` | string, `''` | ciklusidő |
| `postProcessingTime` | `post_processing_time` | string, `''` | utómunka-idő |
| `postProcessing` | `post_processing` | string, `''` | utómunka leírás |
| `boxSize` | `box_size` | string, `''` | doboz méret |
| `piecesPerBox` | `pieces_per_box` | string, `''` | db/doboz |
| `boxesPerPallet` | `boxes_per_pallet` | string, `''` | doboz/raklap |
| `articleNumber` | `article_number` | string, `''` | cikkszám |
| `warehouse` | `warehouse` | string, `''` | raktár |
| `spruWeight` | `spru_weight` | string, `''` | beömlő (spru) súly |
| `autoUpdateInventory?` | `auto_update_inventory` | boolean (integer mode), **default `true`** | automatikus készletfrissítés műszakrögzítéskor |
| `lowStockThreshold?` | `low_stock_threshold` | integer \| null, `>=0` | alacsony készlet küszöb (db); a warning-banner ez alatt jelez |
| `labelTemplateId?` | `label_template_id` | string \| null | termékhez rendelt egyedi címke-sablon; null = aktív sablon érvényes |
| `createdAt`/`updatedAt` | | string | |

Indexek: `products_drawing_idx(drawing_number)`, `products_customer_idx(customer)`.
Divergencia: `labelTemplateId` a shared-types-ból hiányzik.

- **SZABÁLY: darabszám-képlet** — a műszakrögzítéskor gyártott darabszám = `shotsCount × Number(nestCount)`. A `nestCount` string, de numerikusan értelmezendő.
- **SZABÁLY: `autoUpdateInventory === true`** esetén a műszak `producedQuantity`-je automatikusan `'in'` (bevét) készlettranzakcióként átvezetődik.

---

### 2.4 DeliveryNote (szállítólevél / CMR) — `delivery_notes` tabla

Egy kiállított szállítási dokumentum. Kétféle lehet.

**Enum — `type`** (`DELIVERY_TYPES`, notNull, kötelező): `'delivery'` (szállítólevél) | `'cmr'`.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `type` | `type` | `'delivery'`\|`'cmr'`, notNull | dokumentumtípus |
| `sequenceNumber` | `sequence_number` | string, `''` | sorszám (vevőnkénti számláló, ld. 2.20) |
| `customer` | `customer` | string, `''` | vevő neve |
| `orderIds` | `order_ids` | **JSON** `string[]`, default `'[]'` | a jegyre tett rendelések id-i |
| `fileName` | `file_name` | string, `''` | generált fájlnév |
| `exportDate` | `export_date` | string, `''` | export/kiállítás dátuma |
| `issueDate?` | `issue_date` | string \| null | kiállítási dátum (opcionális) |
| `exportData?` | `export_data` | **JSON** `Record<string,string\|number\|null\|undefined>[]` \| null | nyomtatott sorok nyers adata |
| `extraItems?` | `extra_items` | **JSON** `ExtraDeliveryItem[]`, default `'[]'` | kiegészítő tételek |
| `recipient?` | `recipient` | **JSON** `DeliveryRecipient` \| null | egyéni (rendelés nélküli) címzett |
| `shippedQuantities?` | `shipped_quantities` | **JSON** `Record<orderId, ShippedLine>` \| null | rész-szállítás mennyiségei |
| `createdAt`/`updatedAt` | | string | |

Indexek: `delivery_notes_type_idx(type)`, `delivery_notes_customer_idx(customer)`.

**`ExtraDeliveryItem`** (beágyazott, JSON): `name: string` (min 1) · `quantity: number` · `unit: 'db' | 'kg'` (default `'db'`) · `notes?: string`. Jelentés: rendszerben nem lévő szabad sor, vagy készletből (szerszám/alapanyag/termék) felvett tétel; a nyomtatott dokumentumon a rendelés-sorok után jelenik meg.

**`DeliveryRecipient`** (beágyazott, JSON): `name: string` (kötelező) · `address?` · `city?` · `postalCode?` · `country?` · `taxNumber?`. Jelentés: egyéni szállítólevél címzettje, aki nincs a vevőtörzsben.
- **SZABÁLY: egyéni szállítólevélnél `orderIds` üres**, és a `recipient` van kitöltve.

**`ShippedLine`** (beágyazott, JSON, a `shippedQuantities` egy értéke): `qtyPc: number` (`>=0`, ezen a jegyen szállított darab) · `boxes: number | null` · `pallets: number | null` · `grossWeightKg: string`.
**`ShippedOverride`** = `Map<Order.id, ShippedLine>` — futásidejű típus, amit a dokumentum-generátoroknak adnak át felülírásként.

- **SZABÁLY: rész-szállítás szemantika** — ha egy `Order.id`-hoz nincs bejegyzés a `shippedQuantities`-ben, akkor a jegy a teljes rendelést szállította (régi, teljes-szállítás viselkedés). Ha van, csak a `qtyPc` ment ezen a jegyen.
- **SZABÁLY: hátralék-képlet** — egy rendelés hátraléka = `Order.amountPc − Σ(az összes szállítólevél shippedQuantities[orderId].qtyPc)`. Ha ez > 0 és már ment ki valami, a rendelés `'Részben szállítva'`.

Divergencia: a shared-types `DeliveryNote`-jából hiányzik a `shippedQuantities`; ott az `extraItems` inline objektumtömb.

---

### 2.5 InventoryItem (készlet-tétel) — `inventory_items` tabla

Egy termék/szerszám/alapanyag aktuális készlete egy polchelyen.

**Enum — `itemType`**: `'termek'` (kész termék) | `'szerszam'` | `'alapanyag'`. DB-default `'termek'`; a polc-nézet színkódjához.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `productId` | `product_id` | string, **notNull** | hivatkozott `products.id` |
| `productName` | `product_name` | string, `''` | cache-elt megnevezés |
| `drawingNumber` | `drawing_number` | string, `''` | cache-elt rajzszám |
| `customer` | `customer` | string, `''` | cache-elt vevő |
| `quantity` | `quantity` | integer, `0` | aktuális készlet (db) |
| `totalShots?` | `total_shots` | integer \| null, `>=0` | össz rögzített lövés a termék teljes élettartama alatt (kumulatív) |
| `nestCount?` | `nest_count` | string \| null | cache-elt fészekszám |
| `itemType?` | `item_type` | enum, notNull `'termek'` | tétel-típus (szín) |
| `location` | `location` | string, `''` | polchely |
| `notes` | `notes` | string, `''` | megjegyzés |
| `lastUpdated` | `last_updated` | string (ISO) | utolsó készletmozgás ideje |
| `createdAt` | `created_at` | string | |

Index: `inventory_product_idx(product_id)`. Megjegyzés: nincs `updatedAt`, csak `lastUpdated` + `createdAt`.
Divergencia: `itemType` a shared-types-ból hiányzik.

---

### 2.6 InventoryTransaction (készletmozgás) — `inventory_transactions` tabla

Append-only mozgásnapló egy készlet-tételhez.

**Enum — `type`** (`INVENTORY_TX_TYPES`, notNull): `'in'` (bevét) | `'out'` (kivét) | `'adjustment'` (korrekció).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `inventoryItemId` | `inventory_item_id` | string, **notNull** | hivatkozott `inventory_items.id` |
| `type` | `type` | enum, notNull | mozgástípus |
| `quantity` | `quantity` | integer, **notNull** | mennyiség (előjeles szemantika a `type` szerint) |
| `orderId?` | `order_id` | string \| null | kapcsolódó rendelés |
| `shiftId?` | `shift_id` | string \| null | ha műszakból származik: `production_shifts.id` |
| `notes` | `notes` | string, `''` | megjegyzés |
| `userId?` | `user_id` | string \| null | ki rögzítette |
| `createdAt` | `created_at` | string | |

Indexek: `inv_tx_item_idx(inventory_item_id)`, `inv_tx_order_idx(order_id)`, `inv_tx_shift_idx(shift_id)`.
- **SZABÁLY: `shiftId` kitöltve** → a bevét egy műszakrögzítésből jött (automatikus `'in'`).

---

### 2.7 ProductionShift (gyártási műszak) — `production_shifts` tabla

Egy nap – egy műszak – egy rendelés kombináció rögzítése.

**Enum — `shift`** (`SHIFT_PERIODS`, notNull): `'de'` (délelőtt) | `'du'` (délután).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `orderId` | `order_id` | string, **notNull** | hivatkozott `orders.id` |
| `date` | `date` | string, notNull, **`^\d{4}-\d{2}-\d{2}$`** | nap (YYYY-MM-DD) |
| `shift` | `shift` | `'de'`\|`'du'`, notNull | műszak |
| `shotsCount` | `shots_count` | integer, `0`, `>=0` | lövésszám |
| `producedQuantity` | `produced_quantity` | integer, `0`, `>=0` | kalkulált gyártott db a rögzítés pillanatában |
| `notes` | `notes` | string, `''` | megjegyzés |
| `userId?` | `user_id` | string \| null | ki rögzítette |
| `endShotsAbsolute?` | `end_shots_absolute` | integer \| null | abszolút vég-lövésszám (számláló-állás a műszak végén) |
| `machineId?` | `machine_id` | string \| null | opcionális `machines.id` |
| `createdAt` | `created_at` | string | |
| `updatedAt?` | `updated_at` | string \| null | |

Indexek: `shifts_order_idx(order_id)`, `shifts_date_idx(date)`.
- **SZABÁLY: `producedQuantity = shotsCount × Number(Product.nestCount)`** a rögzítés pillanatában kiszámítva és bemerevítve.
- **SZABÁLY: `endShotsAbsolute` a következő műszak kezdő-értékének auto-kitöltéséhez** — a következő rögzítés `shotsCount`-ja az előző abszolút végállásból számolható.

Divergencia: `endShotsAbsolute` és `machineId` a shared-types-ból hiányzik.

---

### 2.8 ProductionDefect (selejt) — `production_defects` tabla

Selejt-rögzítés egy rendeléshez, a műszaktól külön entitásként (mert lehet műszakhoz nem köthető, db-ben számolt, külön jelentendő).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `orderId` | `order_id` | string, **notNull** | hivatkozott `orders.id` |
| `shiftId?` | `shift_id` | string \| null | opcionális `production_shifts.id` |
| `quantity` | `quantity` | integer, `0`, `>=0` | selejt mennyiség (**db**) |
| `reason` | `reason` | string, `''` | indok/megjegyzés |
| `date` | `date` | string, notNull | YYYY-MM-DD |
| `userId?` | `user_id` | string \| null | |
| `createdAt`/`updatedAt` | | string | |

Indexek: `defects_order_idx(order_id)`, `defects_shift_idx(shift_id)`.
- **SZABÁLY: a selejt mennyisége darabban** van (nem lövésben), szemben a műszakkal, ahol lövés × fészek alapján számolódik.

---

### 2.9 ProductionLog (gyártási napló) — `production_logs` tabla

Szabad-szöveges eseménynapló egy rendeléshez (státuszváltás, műszak, javítás).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `productId?` | `product_id` | string \| null | opcionális termék |
| `orderId` | `order_id` | string, **notNull** | rendelés |
| `action` | `action` | string, notNull | esemény típus (szabad string) |
| `notes` | `notes` | string, `''` | leírás |
| `userId?` | `user_id` | string \| null | |
| `createdAt` | `created_at` | string | |

Index: `plog_order_idx(order_id)`.

---

### 2.10 Machine (gép) — `machines` tabla

A műhely gépei; a beágyazott listák JSON-ként tárolódnak.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `name` | `name` | string, `''` (Zod min 1) | gép neve |
| `serialNumber` | `serial_number` | string, `''` | gyári szám |
| `type` | `type` | string, `''` | típus |
| `capacity` | `capacity` | string, `''` | kapacitás |
| `notes` | `notes` | string, `''` | megjegyzés |
| `photoUrl?` | `photo_url` | string, `''` | kép URL vagy base64 data URI |
| `oils?` | `oils` | **JSON** `MachineItem[]`, `'[]'` | olajok/kenőanyagok |
| `accessories?` | `accessories` | **JSON** `MachineItem[]`, `'[]'` | kiegészítők |
| `repairs?` | `repairs` | **JSON** `MachineRepair[]`, `'[]'` | javítási tételek |
| `createdBy?` | `created_by` | string \| null | létrehozó user-id (jogosultsághoz) |
| `createdAt`/`updatedAt` | | string | |

**`MachineItem`** (beágyazott): `id` · `name` (megnevezés) · `drawingNumber` (rajzszám) · `quantity: number` · `unit: string` (db/l/kg/m…) · `source: string` (honnan) · `notes` · `createdAt`.
**`MachineRepair`** (beágyazott): mint a `MachineItem`, plusz `date: string` (YYYY-MM-DD) és **`status: 'tervezett' | 'elvégzett'`**.

Divergencia: `photoUrl` és `createdBy` a shared-types `Machine`-ből hiányzik.

---

### 2.11 MachineMaintenance (gép-karbantartás) — `machine_maintenance` tabla

Az ad-hoc `MachineRepair` mellett az ütemezett/esedékes karbantartások külön, lekérdezhető táblája.

**Enum — `type`**: `'scheduled'` (tervezett) | `'repair'` (javítás) | `'inspection'` (ellenőrzés). DB-default `'scheduled'`.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `machineId` | `machine_id` | string, **notNull** (Zod min 1) | `machines.id` |
| `type` | `type` | enum, `'scheduled'` | karbantartás típus |
| `description` | `description` | string, `''` | leírás |
| `performedAt` | `performed_at` | string, `''` | elvégzés dátuma (ISO), üres = még nem |
| `nextDueAt` | `next_due_at` | string, `''` | következő esedékesség, üres = nem ismétlődő |
| `cost` | `cost` | string, `''` | költség |
| `performedBy` | `performed_by` | string, `''` | ki végezte |
| `createdAt`/`updatedAt` | | string | |

Indexek: `machine_maintenance_machine_idx(machine_id)`, `machine_maintenance_due_idx(next_due_at)`.

---

### 2.12 MachinePlanningAssignment (gyártástervező hozzárendelés) — `machine_planning_assignments` tabla

Aktuális állapot: melyik rendelés melyik gépen, milyen sorrendben.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `machineId` | `machine_id` | string, **notNull** (min 1) | `machines.id` |
| `orderId` | `order_id` | string, **notNull** (min 1) | `orders.id` |
| `position` | `position` | integer, `0` | sorrend a gépen belül (kisebb = előrébb) |
| `plannedHoursOverride` | `planned_hours_override` | string, `''` | tervezett óra felülírás |
| `assignedAt` | `assigned_at` | string, **notNull** | hozzárendelés ideje |
| `createdAt`/`updatedAt` | | string | |

- **SZABÁLY: exkluzív hozzárendelés** — egy rendelés egyszerre csak egy gépen lehet.
- Átrendezés: `machinePlanningReorderSchema = { orderedIds: string[] }` — a `position` a tömb-index lesz.

---

### 2.13 MachinePlanningLogEntry (gépalap-napló) — `machine_planning_log` tabla

Append-only napló: mikor melyik termék melyik gépre került/mozgott. **Soha nem törlünk belőle.**

**Enum — `action`**: `'assigned'` | `'removed'` | `'moved'`.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `machineId` | `machine_id` | string, notNull | cél/érintett gép |
| `orderId` | `order_id` | string, notNull | rendelés |
| `action` | `action` | enum | művelet |
| `productName` | `product_name` | string, `''` | cache |
| `designation` | `designation` | string, `''` | cache |
| `ownOrderNumber` | `own_order_number` | string, `''` | cache |
| `customer` | `customer` | string, `''` | cache |
| `fromMachineId` | `from_machine_id` | string, `''` | `'moved'`-nél az előző gép |
| `userId` | `user_id` | string, `''` | |
| `userName` | `user_name` | string, `''` | |
| `timestamp` | `timestamp` | string, notNull | esemény ideje (ISO) |
| `createdAt` | `created_at` | string | |

---

### 2.14 User (felhasználó) — `users` tabla

**Enum — `UserRole` / `userRoleSchema`**: `'admin'` | `'operator'` | `'viewer'`. DB-default `'operator'`.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `name` | `name` | string, `''` (Zod min 1) | név |
| `email` | `email` | string, `''` | e-mail (Zod: email vagy üres) |
| `role` | `role` | enum, `'operator'` | jogosultsági osztály |
| `notes` | `notes` | string, `''` | megjegyzés |
| `pinHash?` | `pin_hash` | string \| null | bcrypt-hash a 4–8 jegyű PIN-ből |
| `active?` | `active` | boolean (integer mode), **notNull, default `true`** | false = zárolt (nem lép be) |
| `skin?` | `skin` | string, `''` | felhasználónkénti megjelenés; '' = alap |
| `lastLoginAt?` | `last_login_at` | string \| null | utolsó sikeres login |
| `createdAt`/`updatedAt` | | string | |

Index: `users_active_idx(active)`.

- **SZABÁLY: a `pinHash`/`pin_hash` SOHA nem kerül ki a backendből** — a `/me` és `/users` válaszokból kifejezetten kihagyva. A típus csak azért tartalmazza, hogy a Drizzle-row típus egyezzen.
- **SZABÁLY: a PIN plaintextként érkezik** (`pin: /^\d{4,8}$/` a `userCreateSchema`-ban és a `loginInputSchema`-ban), a backend bcrypt-eli. Tárolni csak a hash-t szabad.
- **SZABÁLY: tiltás törlés helyett** — `active=false`, hogy az audit-logban a `userName` rekonstruálható maradjon.
- Kapcsolódó sémák: `loginInputSchema = { userId (min1), pin }`, `currentUserSchema = { id, name, role, skin }` (a kliensnek küldött publikus alak), `skinUpdateSchema = { skin: max 32 }` (POST /auth/me/skin).

---

### 2.15 Material (anyag) — `materials` tabla

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `name` | `name` | string, `''` (Zod min 1) | anyag neve |
| `type` | `type` | string, `''` | típus |
| `supplier` | `supplier` | string, `''` | beszállító |
| `unitPrice` | `unit_price` | string, `''` | egységár (stringként) |
| `unit` | `unit` | string, `''` | mértékegység |
| `notes` | `notes` | string, `''` | megjegyzés |
| `createdBy?` | `created_by` | string \| null | létrehozó user-id (jogosultsághoz) |
| `createdAt`/`updatedAt` | | string | |

Divergencia: `createdBy` a shared-types-ból hiányzik.

---

### 2.16 AuditLogEntry (változásnapló) — `audit_log` tabla

Minden jelentős entitás-művelet egy sort generál. Csak a backend ír bele; az API-n csak lekérdezhető.

**Enum — `AuditEntityType`** — a TS `src/lib/types.ts` teljes készlete (19 érték):
`'order'` | `'customer'` | `'product'` | `'machine'` | `'user'` | `'material'` | `'shift'` | `'defect'` | `'inventory'` | `'inventoryTransaction'` | `'quote'` | `'priceList'` | `'employee'` | `'attendance'` | `'leave'` | `'datasheet'` | `'filledForm'` | `'tool'`.
Megjegyzés: a **DB-séma `AUDIT_ENTITY_TYPES` enum-hintje szűkebb** (csak: order, customer, product, machine, user, material, shift, defect, inventory, inventoryTransaction, tool). A shared-types még tartalmaz `'maintenance'` és `'message'` értéket is. Mivel a tárolás sima `text`, a bővebb TS-készlet ténylegesen előfordulhat.

**Enum — `AuditAction`** (`AUDIT_ACTIONS`, 9 érték): `'create'` | `'update'` | `'delete'` | `'status'` | `'in'` | `'out'` | `'adjustment'` | `'bulkDelete'` | `'bulkImport'`.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `entityType` | `entity_type` | enum, notNull | érintett entitás típus |
| `entityLabel` | `entity_label` | string, `''` | magyar entitásnév (pl. „Rendelés") |
| `entityId` | `entity_id` | string, notNull | érintett rekord id |
| `entityName` | `entity_name` | string, `''` | olvasható megnevezés (rendelésszám/vevő/név) |
| `action` | `action` | enum, notNull | művelet |
| `changes?` | `changes` | **JSON** `AuditFieldChange[]` \| null | mező-szintű változások |
| `notes?` | `notes` | string \| null | összegzés |
| `userId?` | `user_id` | string \| null | |
| `userName?` | `user_name` | string \| null | |
| `createdAt` | `created_at` | string | |

Indexek: `audit_entity_idx(entity_type, entity_id)`, `audit_created_idx(created_at)`.

**`AuditFieldChange`** (beágyazott): `field: string` · `label?: string` (magyar mező-felirat, pl. „Mennyiség (db)") · `before: unknown` · `after: unknown`.

- **SZABÁLY: `changes` csak `'update'`-nál kötelező**, egyéb műveleteknél opcionális.
- **SZABÁLY: csak tényleges változás naplózódik** — egy mező akkor kerül a `changes`-be, ha az értéke ténylegesen különbözik (mély-egyenlőséggel detektálva).
- Lekérdezés: `auditLogQuerySchema = { entityType?, entityId?, action?, limit(1..1000, def 100), offset(>=0, def 0), since? }` (ISO vagy YYYY-MM-DD).

---

### 2.17 AppMessage (üzenet / feladat) — `messages` tabla

Felhasználók közti üzenet vagy feladat.

**Enum — `kind`**: `'uzenet'` | `'feladat'`. DB-default `'uzenet'`.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `kind` | `kind` | enum, `'uzenet'` | üzenet vagy feladat |
| `body` | `body` | string, **notNull**, Zod min 1 / **max 2000** | tartalom |
| `fromUserId` | `from_user_id` | string, `''` | küldő id |
| `fromUserName` | `from_user_name` | string, `''` | küldő neve |
| `toUserId` | `to_user_id` | string, **notNull** (min 1) | címzett id vagy `'all'` |
| `toUserName` | `to_user_name` | string, `''` | címzett neve |
| `orderId?` | `order_id` | string, `''` | opcionális rendelés-hivatkozás |
| `orderLabel?` | `order_label` | string, `''` | rendelés-címke |
| `readAt` | `read_at` | string, `''` | olvasás ideje; üres = olvasatlan |
| `doneAt` | `done_at` | string, `''` | elvégzés ideje; üres = nincs kész |
| `createdAt`/`updatedAt` | | string | |

Index: `messages_to_idx(to_user_id, created_at)`.
- **SZABÁLY: `toUserId === 'all'` → mindenkinek** szól.
- **SZABÁLY: `readAt`/`doneAt` üres string = az esemény még nem történt meg.**

---

### 2.18 Quote (árajánlat) — `quotes` tabla

Nyilvántartási sor + a Quotation PDF fejléc-mezői.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `number` | `number` | string, `''` | ajánlatszám, `A<év><sorszám>` pl. `A202601` |
| `customerName` | `customer_name` | string, `''` | vevő neve |
| `customerId?` | `customer_id` | string, `''` | `customers.id` |
| `contactName?` | `contact_name` | string, `''` | kapcsolattartó |
| `rfqNumber?` | `rfq_number` | string, `''` | RFQ szám |
| `emailDate?` | `email_date` | string, `''` | megkeresés dátuma |
| `deadline?` | `deadline` | string, `''` | határidő |
| `quantityNote?` | `quantity_note` | string, `''` | mennyiségi megjegyzés |
| `notes?` | `notes` | string, `''` | megjegyzés |
| `doneAt?` | `done_at` | string, `''` | „Elkészült" dátum; üres = nincs pipálva |
| `sentAt?` | `sent_at` | string, `''` | „Kiküldve" dátum |
| `orderedAt?` | `ordered_at` | string, `''` | „Megrendelve" dátum |
| `material?` | `material` | string, `''` | anyag |
| `yearlyAmount?` | `yearly_amount` | string, `''` | éves mennyiség |
| `moq?` | `moq` | string, `''` | minimális rendelési mennyiség |
| `mouldLeadtimeWeeks?` | `mould_leadtime_weeks` | string, `''` | szerszám átfutás (hét) |
| `mpb?` | `mpb` | string, `''` | anyag-alapár (bázis) |
| `paymentTerms?` | `payment_terms` | string, `''` | fizetési feltételek |
| `incoterms?` | `incoterms` | string, `''` | incoterms |
| `additionalNotes?` | `additional_notes` | string, `''` | további megjegyzés |
| `validityDays?` | `validity_days` | integer, **default `30`** | érvényesség (nap) |
| `items` | `items` | **JSON** `QuoteItem[]`, `'[]'` | tételsorok |
| `calc?` | `calc` | **JSON** (unknown), `''` | kalkulátor mentett bemenetei (újranyitáshoz) |
| `pdfFileName?` | `pdf_file_name` | string, `''` | generált PDF fájlnév |
| `createdAt`/`updatedAt` | | string | |

**`QuoteItem`** (beágyazott, JSON): `drawingNumber: string` · `cavityCount?: number|null` · `weightG?: number|null` · `dieCastingFeeEur?: number|null` · `materialCostEur?: number|null` · `totalPieceEur?: number|null` · `mouldPriceEur?: number|null`.

---

### 2.19 PriceList (árlista) — `price_lists` tabla

Vevőnkénti mozgó anyagáras árlista (Ela/Seidel/Systec Excelek kiváltása).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `customerName` | `customer_name` | string, `''` | vevő neve |
| `customerId?` | `customer_id` | string, `''` | `customers.id` |
| `burnRate` | `burn_rate` | **real**, default `0.06` | anyagár-átterhelési ráta |
| `mpbEurPerKg` | `mpb_eur_per_kg` | **real**, `0` | bázis anyagár (EUR/kg) |
| `currentMpEurPerKg` | `current_mp_eur_per_kg` | **real**, `0` | aktuális anyagár (EUR/kg) |
| `mpHistory` | `mp_history` | **JSON** `MpHistoryEntry[]`, `'[]'` | MP-előzmény |
| `items` | `items` | **JSON** `PriceListItem[]`, `'[]'` | tételsorok |
| `notes?` | `notes` | string, `''` | megjegyzés |
| `createdAt`/`updatedAt` | | string | |

**`MpHistoryEntry`** (beágyazott): `label: string` · `mp: number` · `setAt: string`.
**`PriceListItem`** (beágyazott): `partNumber: string` · `name: string` · `lotSize?: string` · `weightG?: number|null` · `basePricePer100Eur?: number|null` (bázisár 100 db-re, EUR).

---

### 2.20 Foglalkoztatás — `employees`, `attendance_entries`, `leave_requests`

**`employees` (HASZNÁLATON KÍVÜL)** — a jelenlét a `users` táblához kötött; a tábla csak a 0020-as migráció miatt marad. Mezők: `id` · `name` (`''`) · `active` (integer, `1`) · `createdAt`/`updatedAt`. Zod `employeeCreateSchema`: `name` min 1, `active: number` def 1.

**`AttendanceEntry` / `attendance_entries`** — napi jelenlét, dolgozónként naponta egy sor (app-szinten biztosítva). Az `employeeId` a **`users.id`-t** tárolja.

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `employeeId` | `employee_id` | string, `''` (Zod min 1) | `users.id` |
| `date` | `date` | string, `''` (Zod min 1) | nap |
| `inTime` | `in_time` | string, `''` | érkezés |
| `outTime` | `out_time` | string, `''` | távozás |
| `note?` | `note` | string, `''` | megjegyzés |
| `createdAt`/`updatedAt` | | string | |

Index: `attendance_emp_date_idx(employee_id, date)`.
- **SZABÁLY: dolgozónként + naponta egy jelenlét-sor** (app-szinten kikényszerítve, nem DB-unique).

**`LeaveRequest` / `leave_requests`** — szabadság-kérelmek. **Enum — `LeaveStatus`**: `'pending'` | `'approved'` | `'rejected'` (default `'pending'`).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `employeeId` | `employee_id` | string, `''` (min 1) | `users.id` |
| `fromDate` | `from_date` | string, `''` (min 1) | -tól |
| `toDate` | `to_date` | string, `''` (min 1) | -ig |
| `note?` | `note` | string, `''` | indok |
| `status` | `status` | enum, `'pending'` | elbírálás |
| `requestedAt` | `requested_at` | string, `''` | kérés ideje |
| `decidedAt?` | `decided_at` | string, `''` | döntés ideje |
| `createdAt`/`updatedAt` | | string | |

---

### 2.21 ProductDatasheet (termék információs adatlap) — `product_datasheets` tabla

Termékenként egy (app-szinten biztosítva).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `productId` | `product_id` | string, `''` (Zod min 1) | `products.id` |
| `docId` | `doc_id` | string, `''` | dokumentum-azonosító |
| `effectiveDate` | `effective_date` | string, `''` | érvényesség kezdete |
| `preparedBy` | `prepared_by` | string, `''` | készítette |
| `checkedBy` | `checked_by` | string, `''` | ellenőrizte |
| `approvedBy` | `approved_by` | string, `''` | jóváhagyta |
| `photoUrl` | `photo_url` | string, `''` | kép |
| `machineSettings` | `machine_settings` | **JSON** `{label,value}[]`, `'[]'` | gépbeállítások |
| `castingChecks` | `casting_checks` | **JSON** `{operation,responsible,tool}[]`, `'[]'` | öntési ellenőrzések |
| `postOperations` | `post_operations` | **JSON** `{operation,place,time}[]`, `'[]'` | utóműveletek |
| `finalInspection` | `final_inspection` | string, `''` | végellenőrzés |
| `packagingInstructions` | `packaging_instructions` | string, `''` | csomagolási utasítás |
| `createdAt`/`updatedAt` | | string | |

Index: `datasheet_product_idx(product_id)`.
- **SZABÁLY: termékenként egy adatlap** (egyediség app-szinten a `productId`-ra).

---

### 2.22 FilledForm (kitöltött űrlap) — `filled_forms` tabla

Dokumentum-kitöltő történet.

**Enum — `FilledFormType` / `formType`**: `'mohu'` (MOHU szállítólevél) | `'intermetal'` (Intermetal nyilatkozat).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `formType` | `form_type` | enum, `''` | űrlap típus |
| `title` | `title` | string, `''` | cím |
| `data` | `data` | **JSON** `Record<string,string>`, `'{}'` | az űrlap változó mezői |
| `createdAt`/`updatedAt` | | string | |

---

### 2.23 Tool (eszköz — Készlet → Eszközlista) — `tools` tabla

**Enum — `ToolUnit` / `unit`**: `'db'` | `'kg'` (default `'db'`). **Enum — `ToolCurrency` / `currency`**: `'HUF'` | `'EUR'` (default `'HUF'`).

| TS-mező | DB-oszlop | Típus | Jelentés |
|---|---|---|---|
| `id` | `id` | string PK | UUID |
| `partNumber` | `part_number` | string, `''` | cikkszám |
| `name` | `name` | string, `''` (**Zod min 1**) | megnevezés |
| `manufacturer` | `manufacturer` | string, `''` | gyártó |
| `size` | `size` | string, `''` | méret |
| `location` | `location` | string, `''` | tárolási hely |
| `stock` | `stock` | **real**, `0` | készlet |
| `unit` | `unit` | enum, `'db'` | mértékegység |
| `price` | `price` | **real**, `0` | ár |
| `currency` | `currency` | enum, `'HUF'` | pénznem |
| `purchasedAt` | `purchased_at` | string, `''` | beszerzés dátuma (YYYY-MM-DD) |
| `suppliers` | `suppliers` | **JSON** `ToolSupplier[]`, `'[]'` | beszerzési helyek |
| `createdAt`/`updatedAt` | | string | |

**`ToolSupplier`** (beágyazott): `name` · `website` · `email` · `contact`.
- **SZABÁLY: a `name` azonosít** (audit-log, lomtár neve), ezért kötelező — a materials/machines mintája szerint.

---

### 2.24 Kiszolgáló / infrastruktúra-táblák

**`appSettings` / `app_settings`** — kulcs-érték alkalmazás-szintű beállítások (shared config, mindenki ugyanazt látja). PK: `key: text`. Mezők: `value: text` JSON-szerializált, default `'{}'` · `updatedAt`. Upsert Zod: `appSettingUpsertSchema = { value: unknown }`. Példa kulcsok: `cmr-layout-settings`, `delivery-html-styles`, `delivery-settings`.

**`labelTemplates` / `label_templates`** — címkenyomtatás sablonjai. Mezők: `id` PK · `name` (`''`, Zod min 1) · `type` (`'label'`) · `html` (`''`) · `css` (`''`) · `timestamp` (`''`) · `description?` · `margins` (**JSON** `{top,right,bottom,left}`, `'{}'`) · `labelsPerPage?` (integer) · `labelsPerRow?` (integer) · `labelsPerColumn?` (integer) · `cellSettings?` (**JSON**) · `fontSettings?` (**JSON**) · `alignmentSettings?` (**JSON**) · `printSettings?` (**JSON**) · `paddingSettings?` (**JSON**) · `createdAt`/`updatedAt`.

**`savedTemplates` / `saved_templates`** — mentett dokumentum-sablonok (szállítólevél + CMR HTML/CSS). Mezők: `id` PK · `name` (`''`, min 1) · `type` (`'delivery'`) · `data` (**JSON** teljes sablonadat: html, css, margins…, `'{}'`) · `timestamp` (`''`) · `size` (integer, `0`) · `createdAt`/`updatedAt`. Ezekre hivatkozik a `customers.deliveryTemplateId`/`cmrTemplateId`/`labelTemplateId` és a `products.labelTemplateId`.

**`customerSequences` / `customer_sequences`** — szállítólevél-sorszámok vevőnként. PK: `customerId: text`. Mezők: `sequence` (integer, `0`) · `updatedAt`. Upsert Zod: `{ sequence: int >=0 }`.
Frontend-oldali típus **`CustomerSequenceCounter`** = `{ [customerId: string]: number }` (index-signature map, a teljes számlálótábla objektum-alakja).
- **SZABÁLY: a szállítólevél `sequenceNumber` vevőnkénti monoton számlálóból** jön (`customer_sequences.sequence`).

**`trash` / `trash` (Lomtár — soft delete)** — a törölt entitások teljes payloadja, hogy visszaállítható legyen. Mezők: `id` PK · `entityType` (text) · `entityId` (text) · `entityLabel` (`''`) · `entityName` (`''`) · `payload` (**JSON**, notNull — a törölt rekord JSON-je, a JSON-mezők már szerializált stringként) · `deletedBy` (`''`) · `deletedByName` (`''`) · `deletedAt` (notNull). Indexek: `trash_deleted_at_idx(deleted_at)`, `trash_entity_idx(entity_type, entity_id)`.
- **SZABÁLY: soft delete 30 napos visszaállítási ablakkal** — a törölt rekord teljes payloadja a `trash`-be kerül; 30 napig visszaállítható.

---

### 2.25 Kizárólag frontend-oldali (nem perzisztált) típusok

Ezeknek nincs saját táblájuk; kliens-oldali szűréshez/számoláshoz.

- **`ColumnFilter`** (mentett oszlop-nézet): `id: string` · `name: string` · `columns: string[]` · `createdAt: string`.
- **`DashboardMetrics`** (aggregátum): `totalOrders` · `pendingOrders` · `inProductionOrders` · `readyForDeliveryOrders` · `deliveredOrders` · `invoicedOrders` — mind `number`.
- **`DailyProductionData`**: `date: string` · `label: string` · `produced: number` · `defects: number`.
- **`ProductionKPIs`**: `todayProduced: number` · `weekProduced: number` · `weekDefects: number` · `defectRate: number` · `dailyData: DailyProductionData[]`.

---

### 2.26 Kapcsolati térkép (összefoglaló)

Logikai hivatkozások (a többség nem deklarált FK, csak id-mező; név-alapú kapcsolatok külön jelölve):

- `orders.productId → products.id` (opcionális; fallback: `orders.customer` **név** + `productName`/`designation`).
- `orders.customer` / `products.customer` / `inventory_items.customer` → **vevő neve string**-ként (nem `customers.id`).
- `delivery_notes.orderIds[] → orders.id` (JSON-tömb, több rendelés egy jegyen); `shippedQuantities` kulcsai szintén `orders.id`.
- `inventory_items.productId → products.id`; `inventory_transactions.inventoryItemId → inventory_items.id`, `.orderId → orders.id`, `.shiftId → production_shifts.id`.
- `production_shifts.orderId → orders.id`, `.machineId → machines.id` (opc.); `production_defects.orderId → orders.id`, `.shiftId → production_shifts.id` (opc.); `production_logs.orderId → orders.id`, `.productId → products.id` (opc.).
- `machine_maintenance.machineId`, `machine_planning_assignments.machineId`/`orderId`, `machine_planning_log.machineId`/`orderId`/`fromMachineId` → `machines.id` / `orders.id`.
- `customers.deliveryTemplateId`/`cmrTemplateId`/`labelTemplateId` és `products.labelTemplateId` → `saved_templates.id` / `label_templates.id`.
- `product_datasheets.productId → products.id`; `attendance_entries.employeeId` / `leave_requests.employeeId` → **`users.id`** (nem `employees.id`).
- `quotes.customerId` / `price_lists.customerId` → `customers.id` (opc., `customerName` string mellett).
- `messages.toUserId`/`fromUserId` → `users.id`, kivéve `toUserId === 'all'`; `.orderId → orders.id` (opc.).
- Minden entitás minden művelete → `audit_log` sor; törlés → `trash` sor.

---

## 3. Adatbázis és migrációs rendszer

### 3.1 Adatbázis-motor és kapcsolat

A perzisztencia SQLite fájlon, `better-sqlite3` (szinkron, natív) drivert használva, `drizzle-orm/better-sqlite3` ORM-mel. A kapcsolatkezelő: `apps/api/src/db/connection.ts`.

**DB-fájl helye:** a `config.databaseFile` mező adja meg (`apps/api/src/config.ts` → `requireEnv('DATABASE_FILE', './data/produktivpro.sqlite')`). Docker/Unraid alatt az env alapértéke `DATABASE_FILE=/data/produktivpro.sqlite` (Dockerfile), tehát élesben a fájl a `/data` volume-on van: **`/data/produktivpro.sqlite`** (+ WAL mellékfájlok: `-wal`, `-shm`).

**Singleton kapcsolat.** Két modul-szintű privát változó: `_sqlite` (nyers `Database.Database`) és `_db` (Drizzle wrapper). Exportált függvények:
- `getSqlite(): Database.Database` — ha már van, visszaadja; különben `mkdirSync(path.dirname(config.databaseFile), { recursive: true })` (a volume-mappa biztosítása), majd `new Database(config.databaseFile)`, azután a pragmák **ebben a sorrendben**:
  - `journal_mode = WAL`
  - `synchronous = NORMAL` (WAL alatt biztonságos, gyorsabb mint FULL)
  - `foreign_keys = ON` (SQLite-ban alapból OFF, itt konzisztencia miatt bekapcsolva)
  - `busy_timeout = 5000` (5 mp várakozás `SQLITE_BUSY` előtt, ha másik tranzakció ír)
- `getDb(): BetterSQLite3Database<typeof schema>` — `drizzle(getSqlite(), { schema, logger: false })`, szintén memoizált.
- `closeDb(): void` — `_sqlite.close()`, mindkét singleton `null`-ra.
- `AppDb` típus = `ReturnType<typeof getDb>`.

**SZABÁLY:** a WAL mód **kötelező**, mert a szerver SSE-broadcastot ad ki — több olvasó-kapcsolat lehet egyszerre egy író mellett; FULL/rollback-journal itt írás-blokkolást okozna.

**Graceful shutdown.** `process.once('SIGTERM', closeDb)` és `process.once('SIGINT', closeDb)` — leálláskor lezárja a fájlt, hogy a WAL-checkpoint lefusson és ne maradjon `-wal`/`-shm` szennyeződés.

**SZABÁLY:** a `schema` objektumot a `connection.ts` szándékosan nem re-exportálja a route-oknak közvetlenül (circular import elkerülése) — a route-ok a `db`-t és a `schema`-t külön kapják.

### 3.2 Migrációgeneráló konfiguráció (drizzle-kit)

`apps/api/drizzle.config.ts` — **kizárólag** a `npm run db:generate` (drizzle-kit) használja új migráció generálásához, futásidőben NEM játszik szerepet:
- `schema: './src/db/schema.ts'`
- `out: './src/db/migrations'`
- `dialect: 'sqlite'`
- `dbCredentials.url` = `path.resolve(process.env.DATABASE_FILE || './data/produktivpro.sqlite')`
- `strict: true`, `verbose: true`

`package.json` szkriptek: `db:generate` = `drizzle-kit generate`, `db:migrate` = `tsx src/db/migrate.ts` (fejlesztői), `db:studio` = `drizzle-kit studio`. Éles konténerben a **fordított** JS fut: `node dist/db/migrate.js`.

### 3.3 A journal (tag-alapú, `meta/_journal.json`)

`apps/api/src/db/migrations/meta/_journal.json` a migrációk kanonikus sorrendjének forrása:
- `version: "7"`, `dialect: "sqlite"`
- `entries: JournalEntry[]`, ahol `JournalEntry = { idx: number; tag: string; when: number; breakpoints?: boolean }`
- Jelenleg **29 bejegyzés**, `idx` 0..28, mindegyiknél `version: "6"`, `breakpoints: true`. A `tag` a migrációs fájl neve kiterjesztés nélkül (pl. `0023_order_label_flags`), és a hozzá tartozó SQL a `migrations/<tag>.sql`.

### 3.4 A migrációfuttató (`migrate.ts`) — reziliens, saját runner

`apps/api/src/db/migrate.ts` **nem** a Drizzle beépített `migrate()`-jét használja, hanem saját, idempotens, hibatűrő futtatót. Lépések (a `run()` függvényben):

1. `db = getSqlite()`; a migrációs mappa: `path.resolve(__dirname, 'migrations')`.
2. **Tracking tábla biztosítása** (idempotens):
   ```
   CREATE TABLE IF NOT EXISTS __drizzle_migrations (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     hash       TEXT    NOT NULL UNIQUE,
     created_at NUMERIC
   )
   ```
3. Journal beolvasása (`meta/_journal.json`), `JSON.parse`.
4. `applied` = `Set<string>` a `SELECT hash FROM __drizzle_migrations` eredményéből. **Fontos:** a `hash` oszlopba a runner a **tag-nevet** írja (nem Drizzle-SHA), de a régi, Drizzle által generált SHA-hasheket érintetlenül hagyja — így a korábban már alkalmazott migrációk biztonságban maradnak.
5. Végigmegy `journal.entries`-en **sorban**:
   - Ha `applied.has(entry.tag)` → **kihagyás** (már futott).
   - Ha a `<tag>.sql` fájl nem létezik → `console.warn` + kihagyás (nem fatális).
   - Beolvassa az SQL-t, felbontja a Drizzle-konvenció szerint: `sql.split('--> statement-breakpoint')`, majd `.map(trim).filter(Boolean)` — így kapja az egyes utasításokat.
   - Minden utasítást **külön** `db.prepare(stmt).run()` — **nincs** egy nagy körbezáró tranzakció.
   - Hibakezelés utasításonként: ha `isAlreadyApplied(msg)` igaz → csak naplóz (`~ kihagyás (már alkalmazva kézzel)`) és **folytatja a következő utasítást**; egyébként `throw new Error('Migráció hiba (' + tag + '): ' + msg)`.
   - Sikeres migráció után: `INSERT OR IGNORE INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)` a `(entry.tag, Date.now())` értékekkel; `newCount++`.
6. Záró napló (hány új migráció futott) + `closeDb()`.
7. `run().catch(...)` → `console.error` + `process.exit(1)`.

`isAlreadyApplied(msg: string): boolean` — igaz, ha az üzenet tartalmazza: `'duplicate column name'` **vagy** `'already exists'` **vagy** `'table already exists'`.

**SZABÁLY (idempotencia):** ha egy oszlopot/táblát korábban kézzel vagy részlegesen hoztak létre, az „already exists"/„duplicate column name" hiba **nem** fatális — a migráció mégis alkalmazottnak jelölődik, a többi utasítás fut tovább. Ezért kellhet ártalmatlan „dupla" migráció is (lásd 0007, amely megismétli a `machines.photo_url` oszlopot a 0006-ból).

**SZABÁLY:** a migráció csak akkor jelölődik alkalmazottnak, ha minden utasítása lefutott vagy „már alkalmazva" hibával elnyelődött; valódi (nem „already exists") hiba esetén a folyamat **leáll** és a szerver nem indul el.

### 3.5 Migrációs invariánsok (üzleti szabályok)

- **SZABÁLY:** Már deployolt migrációt **SOHA** nem szerkesztünk vissza — az `applied` set a tag alapján kihagyja, tehát a módosítás sosem futna le az élő adatbázison, viszont szétcsúsztatná a friss telepítéseket.
- **SZABÁLY:** Minden migráció **additív / nem-destruktív** — `CREATE TABLE`, `ADD COLUMN`, index. **SOHA** nem `DROP`-ol táblát/oszlopot és nem töröl sort. (Az egyetlen adatot módosító migráció a 0002, de az is csak `UPDATE`-tel engedélyez egy flaget, adatot nem semmisít meg.)
- **SZABÁLY:** Új séma-változás = **új sorszám** (`NNNN_leiro_nev.sql`) + **új journal-bejegyzés** (`idx`, `tag`, `when`). Meglévő fájlba nem toldunk bele.
- **SZABÁLY:** Az `orders.status`-nak **nincs** SQL `CHECK`-constraintje (sima `TEXT DEFAULT 'Felvéve' NOT NULL`) — ezért **új rendelés-státusz bevezetéséhez NEM kell migráció**, elég a `packages/shared` Zod-enumot bővíteni. Ugyanez igaz minden más szabad-szöveges enum-jellegű mezőre (pl. `type`, `role`, `kind`) — a validáció a Zod-rétegben él, nem a DB-ben.

### 3.6 A 29 migráció (1-1 soros jelentés)

| Tag | Mit ad hozzá |
|-----|--------------|
| `0000_redundant_lady_deathstrike` | **Kezdő séma:** `audit_log`, `customers`, `delivery_notes` (szállítólevél), `inventory_items`, `inventory_transactions`, `machines`, `materials`, `orders` (`status DEFAULT 'Felvéve'`), `production_defects` (hulladék/selejt), `production_logs`, `production_shifts` (műszak), `products`, `users` + minden hozzájuk tartozó index. |
| `0001_add_order_product_id` | `orders.product_id TEXT` + `orders_product_id_idx` (rendelés → termék kapcsolat). |
| `0002_fix_auto_update_inventory_default` | **Adatjavítás:** `UPDATE products SET auto_update_inventory = 1 WHERE = 0 OR IS NULL` — a korábbi hibás `false` default miatt letiltott automatikus készletfrissítés visszaengedélyezése (non-destruktív). |
| `0003_add_order_pos` | `orders.pos INTEGER` (opcionális pozíció/prioritás, `NULL` = nincs megadva). |
| `0004_machines_materials_server` | `machines.oils`/`accessories`/`repairs` (`TEXT NOT NULL DEFAULT '[]'`, JSON-tömbök) + `machines.created_by`, `materials.created_by`. |
| `0005_settings_labels_sequences` | `app_settings` (kulcs-érték), `label_templates` (címke-sablonok), `customer_sequences` (ügyfélenkénti sorszám-számláló), `saved_templates` táblák. |
| `0006_machine_planning` | Gyártástervező: `machine_planning_assignments` (aktív gép-rendelés hozzárendelés, **UNIQUE index `order_id`-ra** → egy rendelés egyszerre egy gépen) + `machine_planning_log` (append-only gépalap-audit) + `machines.photo_url`. |
| `0007_machines_photo_url_fix` | `machines.photo_url` **újbóli** hozzáadása (ártalmatlan duplikátum a 0006-ból; a runner „duplicate column" hibáját elnyeli — biztonsági újrajátszás olyan DB-khez, ahol a 0006 részlegesen futott). |
| `0008_shift_end_shots_absolute` | `production_shifts.end_shots_absolute INTEGER` (abszolút vég-lövésszám a következő műszak auto-kitöltéséhez). |
| `0009_product_label_template` | `products.label_template_id TEXT` (termékhez rendelt címke-sablon). |
| `0010_delivery_issue_date` | `delivery_notes.issue_date TEXT` (szállítólevél kiállítási dátuma). |
| `0011_customer_email` | `customers.email TEXT NOT NULL DEFAULT ''`. |
| `0012_shift_machine_id` | `production_shifts.machine_id TEXT` (műszak → gép hozzárendelés). |
| `0013_trash_and_maintenance` | `trash` (lomtár, soft-delete `payload`-dal + `deleted_by`/`deleted_at`) + `machine_maintenance` (gép-karbantartás: `type`, `performed_at`, `next_due_at`, `cost`). |
| `0014_messages` | `messages` tábla (belső üzenetek: `kind DEFAULT 'uzenet'`, feladó/címzett, `read_at`, `done_at`). |
| `0015_inventory_item_type` | `inventory_items.item_type TEXT NOT NULL DEFAULT 'termek'` (készlettétel típusa). |
| `0016_delivery_extra_items` | `delivery_notes.extra_items TEXT NOT NULL DEFAULT '[]'` (szállítólevél extra tételek, JSON). |
| `0017_message_order_link` | `messages.order_id` + `messages.order_label` (üzenet → rendelés hivatkozás). |
| `0018_quotes` | `quotes` tábla (árajánlatok: RFQ-adatok, incoterms, MOQ, `items` JSON, `calc`, `validity_days DEFAULT 30`). |
| `0019_price_lists` | `price_lists` tábla (ügyfél-árlisták: `burn_rate DEFAULT 0.06`, `mpb_eur_per_kg`, `mp_history` JSON, `items` JSON). |
| `0020_attendance` | Jelenléti rendszer: `employees`, `attendance_entries` (`employee_id`+`date` index), `leave_requests` (`status DEFAULT 'pending'`). |
| `0021_product_datasheets` | `product_datasheets` tábla (termék-adatlap: `machine_settings`/`casting_checks`/`post_operations` JSON, jóváhagyói mezők). |
| `0022_filled_forms` | `filled_forms` tábla (kitöltött űrlapok: `form_type`, `title`, `data JSON`). |
| `0023_order_label_flags` | `orders.label_done_at` + `orders.pallet_label_done_at` (`TEXT NOT NULL DEFAULT ''`, címke/raklapcímke elkészülés jelölő). |
| `0024_delivery_recipient` | `delivery_notes.recipient TEXT` (szállítólevél címzettje). |
| `0025_user_skin` | `users.skin TEXT NOT NULL DEFAULT ''` (felhasználói téma/skin). |
| `0026_tools` | `tools` tábla (szerszámok: `part_number`, `stock REAL`, `price`/`purchase_price REAL`, `suppliers` JSON). |
| `0027_tools_currency` | `tools.currency TEXT NOT NULL DEFAULT 'HUF'`. |
| `0028_delivery_shipped` | `delivery_notes.shipped_quantities TEXT` (szállítólevélhez szállított mennyiségek). |

### 3.7 Indítási sorrend és mentés a migráció előtt

Éles konténerben a `deploy/unraid/startup.sh` fut (`CMD ["/startup.sh"]`), rögzített sorrendben:
1. `/data` volume ellenőrzése (írhatóság, `.volume_ok` marker — első indítás figyelmeztetés a perzisztencia-veszélyről).
2. `JWT_SECRET` biztosítása (env → `/data/.jwt_secret` fájl → auto-generálás `crypto.randomBytes(48)`).
3. **SQLite biztonsági mentés a migráció ELŐTT:** ha létezik a DB-fájl, `cp "$DB_FILE" "$BACKUP_DIR/produktivpro_<TIMESTAMP>.sqlite"` a `/data/backups`-ba; **max 14 mentés** megőrizve (a régiek `ls -1t | tail -n +15 | xargs rm -f`).
4. **Migrációk:** `cd /app/apps/api && node dist/db/migrate.js`. **SZABÁLY:** ha a migráció hibára fut (nem-nulla kilépés), a **szerver NEM indul el** (`exit 1`).
5. `crond` indítása — időszakos mentés (`deploy/unraid/backup.sh`) 06:00 és 18:00, szintén `cp` + max 14 megőrzés, napló `/data/backup.log`.
6. `exec node dist/index.js` — a Node szerver.

**Kiegészítő, alkalmazáson belüli mentés.** `apps/api/src/lib/scheduledBackup.ts` (`startScheduledBackups`, hívva az `index.ts`-ből): a `better-sqlite3` `.backup()` metódusával **online, konzisztens** másolatot készít (WAL mellett is biztonságos) a `/data/backups` mappába — induláskor egyszer, majd **24 óránként**; megőrzés alapból **30 nap** (`BACKUP_RETENTION_DAYS`), csak az `produktivpro_auto_*` prefixűeket takarítja. Ugyanez a ciklus hívja a `purgeExpiredTrash(RETENTION_DAYS)`-t (lejárt lomtár-tételek végleges törlése). A `GET /api/v1/backup/download` route ugyanezt a mappát szolgálja ki.

---

## 4. Backend API réteg (Fastify)

A backend egyetlen Fastify-példány (`apps/api/src/index.ts` → `buildApp()`). Ugyanez a folyamat szolgálja ki a REST API-t (`/api/v1`), az SSE-folyamot (`/api/v1/events`), és — ha a `STATIC_DIR` env be van állítva — a React SPA statikus fájljait is (all-in-one Docker, nincs külön nginx a statikushoz). Fejlesztéskor `STATIC_DIR` nincs, a Vite dev-server szolgálja a frontendet.

### 4.1 Alkalmazás-bootstrap (`buildApp`)

A `buildApp(): Promise<FastifyInstance>` a teljes szervert felépíti (tesztből is indítható tetszőleges porton — a modul csak akkor `listen`-el, ha ő a belépési pont; ESM „fő modul" detektálás `import.meta.url === pathToFileURL(process.argv[1]).href` alapon, `%20`-szóköz-kvirk miatt `pathToFileURL`-lel).

Fastify-példány opciók:
- **logger**: `level` = `config.logLevel`; `transport` = `pino-pretty` (colorize, `translateTime: SYS:HH:MM:ss`) **csak dev-ben és csak ha a csomag telepítve van** — production-ben (`NODE_ENV=production`) vagy hiányzó csomagnál nyers JSON-log a stdout-ra (`resolvePinoPrettyTransport()`). A hiányzó dev-tooling nem törheti meg az indulást.
- **trustProxy: true** — a binhex-nginx revproxy mögött a kliens IP-t az `X-Forwarded-For`-ból olvassa (1 hop).
- **bodyLimit**: `MAX_BODY_BYTES` env vagy default **5 MB** (`5*1024*1024`). Excel-import/DeliveryNote-export belefér, de egyetlen kérés nem OOM-olhat.
- **connectionTimeout: 60_000** (60 mp) — csak idle-időt mér; az SSE keepalive (25 mp) ezért életben tartja a stream-et.

Regisztráció sorrendben:
1. `@fastify/cors` — `{ origin: config.corsOrigin, credentials: true }`. **SZABÁLY:** a `credentials: true` miatt a frontend `credentials: 'include'`-szel küld; a cookie-alapú JWT csak így megy át.
2. `@fastify/sensible` — a `reply.badRequest()`, `reply.notFound()` stb. helper-ekhez.
3. `registerAuthPlugins(app)` — `@fastify/cookie` + `@fastify/jwt` (ld. 4.4).
4. `registerRequestLogger(app)` — technikai HTTP-log (ld. 4.9).
5. `bootstrapAdmin(app.log)` — idempotens admin-létrehozás (ld. 4.4).
6. `startScheduledBackups(app.log)` — napi DB-mentés (ld. 4.7).
7. `startMaterialConsolidation(app.log)` — napi anyagfogyás-könyvelés (ld. 4.10).
8. Ha `STATIC_DIR`: `@fastify/static` (`root` = resolved STATIC_DIR, `wildcard: false` hogy ne fogja el az API-t, `index: false`, `prefix: '/'`).

Nem-prefixelt végpontok (a `/api/v1`-en kívül):
- **`GET /health`** → `{ status:'ok', service:'produktivpro-api', version:'0.1.0', time: ISO }` (Docker healthcheck).

**404-kezelő** (`setNotFoundHandler`): ha `req.url` `/api/`-val kezdődik → JSON `{ statusCode:404, error:'Not Found', message:'Az erőforrás nem található: METHOD URL' }`; egyébként ha `STATIC_DIR` be van állítva → `index.html` visszaadása (React Router kliens-oldali routing, SPA fallback); különben JSON 404.

### 4.2 Közös `/api/v1` prefix és a route-modulok

Az összes REST + auth route egy közös encapsulated pluginban regisztrálódik `{ prefix: '/api/v1' }` alatt. Regisztrációs sorrend (mind `async (app) => registerCrudRoutes(...)` vagy egyedi handler-ek):

`authRoutes, ordersRoutes, customersRoutes, productsRoutes, inventoryRoutes, productionRoutes, deliveryRoutes, masterDataRoutes, quotesRoutes, priceListsRoutes, attendanceRoutes, datasheetsRoutes, filledFormsRoutes, toolsRoutes, auditLogRoutes, eventsRoutes, backupRoutes, settingsRoutes, customerSequencesRoutes, templatesRoutes, planningRoutes, pdfRoutes, trashRoutes, maintenanceRoutes, messagesRoutes`.

### 4.3 A CRUD-gyár: `registerCrudRoutes(app, opts)` (`lib/crudFactory.ts`)

Az entitások túlnyomó része ezen a generikus gyáron keresztül kapja a végpontjait. Egy hívás egy `resource`-hoz az alábbi 6 végpontot regisztrálja (a `base = '/'+resource` prefix alatt, tehát a teljes út `/api/v1/{resource}`).

**Opciók (`CrudOptions`):**
- `resource: string` — URL-szegmens (pl. `'orders'`).
- `table: SQLiteTable` — a kezelt Drizzle-tábla.
- `insertSchema: ZodTypeAny` — POST-body Zod-séma (a `@produktivpro/shared`-ból).
- `updateSchema: ZodTypeAny` — PUT/PATCH-body séma (jellemzően az insert `.partial()`-ja).
- `jsonFields?: readonly string[]` — a DB-ben TEXT-ként tárolt, de kifelé objektum/tömbként szerializált mezők (default `[]`).
- `auditEntity: AuditEntityType` — audit-log entitás-típus + SSE-esemény `type`-ja + lomtár-registry kulcs.
- `auditLabel: string` — magyar felirat (pl. `"Rendelés"`); a 404-üzenetekben és a lomtárban jelenik meg.
- `nameField?: string` — a humán-olvasható azonosító mezője az audit-loghoz. Fallback prioritás (`pickName`): `nameField` → `orderNumber` → `productName` → `name` → `id`.
- `permissions?: { read?, create?, update?, delete?: UserRole[] }` — szerep-mátrix (ld. 4.11).
- `requireAuthForMutations?: boolean` (default `false`) — ha `true` és nincs `permissions` az adott műveletre, a mutációkhoz kötelező a bejelentkezés (`requireAuth`).
- `transformInput?: (input, ctx?: { op:'create'|'update'; id? }) => input` — a Zod-validáció **után**, az insert/update **előtt** módosíthatja a payloadot (pl. PIN→bcrypt, sorszám-ütközés feloldás).
- `redactOutput?: (row) => row` — a DB-ből visszaolvasott rekordot a kliens előtt szűri (pl. `pinHash` eltávolítás); a list-handler minden elemre alkalmazza (default identitás).

**preHandler-választó (`handlersFor(op)`):** ha van `permissions[op]` és nem üres → `[requireRole(...allowed)]`; különben ha `requireAuthForMutations` és `op !== 'read'` → `[requireAuth]`; egyébként → `[tryAuth]` (soft-auth: beolvassa `req.user`-t az audit-hoz, de nem utasít el). **SZABÁLY:** `tryAuth` mindig fut minden végponton, hogy a `req.user` (userId/userName) az audit-logba kerülhessen.

Regisztráláskor a gyár meghívja `registerTrashable(auditEntity, table, auditLabel)`-t, hogy a törölt rekord később visszaállítható legyen (lomtár-registry: `entityType → { table, label }`).

**Generált végpontok:**

1. **`GET /{resource}` (LIST)** — querystring `?limit&offset` (`z.coerce.number().int()`, `limit` 1–1000, `offset` ≥0, mindkettő opcionális; érvénytelennél `{ error, issues }`). `db.select().from(table)` opcionális limit/offset-tel; minden soron `deserializeJsonFields` + `redactOutput`. Tömböt ad vissza.
2. **`GET /{resource}/:id` (GET ONE)** — `where(eq(table.id, :id))`; ha nincs → `404 { error: '{auditLabel} nem található' }`; egyébként deszerializált + redaktált rekord.
3. **`POST /{resource}` (CREATE)** — `insertSchema.safeParse(body)`; hiba → `400 { error:'Érvénytelen kérés-test', issues }`. `transformInput(op:'create')` opcionális. A rekord: `id` = beküldött nem-üres string vagy `uuidv4()`; `createdAt` = beküldött vagy `now`; `updatedAt = now`. JSON-mezők szerializálva, `db.insert().run()`. DB-hiba → `500 { error:'DB insert sikertelen: …' }`. Sikeres: `recordAudit(action:'create')` (audit-hiba nem buktatja a választ, csak logol), `broadcast({ type:auditEntity, action:'create', id })`, majd **`201`** a létrehozott (redaktált) rekorddal.
4. **`PUT /{resource}/:id` és `PATCH /{resource}/:id` (UPDATE)** — közös `handleUpdate`. `updateSchema.safeParse` → hiba `400`. Ha a rekord nincs → `404`. **Optimista konkurencia-ellenőrzés:** ha a kliens küld `x-if-unmodified-since` fejlécet (= az általa ismert `updatedAt`), és az az aktuális szerver-`updatedAt`-tól eltér → **`409` `{ error:'A rekordot időközben más módosította', current: <aktuális rekord> }`**. `transformInput(op:'update', id)` opcionális; `updatedAt = now`; **az `id` mezőt sosem írja felül** (`delete update.id`). Update után visszaolvas, `recordAudit(action:'update', changes: diffShallow(before, after))`, `broadcast(action:'update')`, majd a friss rekordot adja vissza. **SZABÁLY:** update-nél ha nincs tényleges mező-eltérés (`diffShallow` üres), az audit-log **nem** ír bejegyzést (a `createdAt`/`updatedAt` a diffből kihagyva).
5. **`DELETE /{resource}/:id` (DELETE, soft)** — ha nincs → `404`. Egy **tranzakcióban**: `moveToTrash(...)` a nyers rekordot (szerializált JSON-mezőkkel) a lomtárba menti, majd `db.delete()`. Utána `recordAudit(action:'delete')`, `broadcast(action:'delete')`, majd **`204`** (üres). **SZABÁLY:** a törlés soft-delete — a rekord a lomtárba kerül, 30 napig visszaállítható; nem kemény delete.

Segéd-viselkedések:
- **JSON-mezők**: `serializeJsonFields` a nem-string értékeket `JSON.stringify`-olja beíráskor; `deserializeJsonFields` visszaolvasáskor `JSON.parse`-ol. **SZABÁLY:** sérült JSB a DB-ben nem dönti be a listanézetet — a hibás mező logolódik, és a várt üres alakot kapja (`{}` ha `{`-kal kezdődött, különben `[]`).
- **`diffShallow(before, after)`**: top-level kulcs-diff; `createdAt`/`updatedAt` kihagyva; objektumokat/tömböket `JSON.stringify`-összehasonlítással.

### 4.4 Autentikáció (JWT + cookie)

**Plugin-regisztráció (`lib/authPlugin.ts`):**
- `@fastify/cookie` (secret = `config.jwtSecret`).
- `@fastify/jwt`: `secret = config.jwtSecret`; a token a **`pp_session`** nevű cookie-ból (`COOKIE_NAME`), `signed:false`; `sign.expiresIn = config.sessionTtlSeconds`; `formatUser(payload) → { id: payload.sub, name, role }`.
- JWT payload alakja: `{ sub: userId, name, role }`. `request.user` = `{ id, name, role }` (**nincs `sub` a `req.user`-en** — a friss skin/DB-lekérdezéshez `req.user.id`-t kell használni).
- Ha `config.jwtSecretFromEnv === false` → warning a logba (ephemeral kulcs, minden restart kijelentkeztet).

A cookie httpOnly + SameSite=Lax, `secure = config.cookieSecure`, `path:'/'`, `maxAge = sessionTtlSeconds`.

**Auth-guard-ok (`lib/authGuards.ts`):**
- `requireAuth` — `jwtVerify()`, hiba esetén `401 { error:'Bejelentkezés szükséges' }`.
- `requireRole(...allowed)` — előbb `jwtVerify` (`401`), majd ha `req.user.role` nincs az `allowed` listában → **`403` `{ error:'Nincs jogosultságod…', required: allowed, actual: role }`**.
- `tryAuth` — soft-auth: `jwtVerify`-t próbál, hiba esetén csendben tovább (`req.user` marad `undefined`).
- **`DISABLE_AUTH` dev-kapcsoló:** ha `config.disableAuth === true`, mindhárom guard `applyDevBypass`-t hív, amely `req.user`-t `{ sub:'dev-admin', name:'Dev Admin', role:'admin' }`-ra állítja (az audit-log ne legyen üres). **SZABÁLY:** ez sosem production — minden auth-ellenőrzés átugorható vele.

**Auth-route-ok (`routes/auth.ts`, mind `/api/v1/auth/...`):**
- **`POST /auth/login`** — body `{ userId, pin }` (`loginInputSchema`). Brute-force védelem IP-nként (in-memory `Map`): `MAX_FAILED_ATTEMPTS = 5`, `LOCKOUT_MS = 60_000`; zárolt IP → **`429`**. Konstans-idejű PIN-ellenőrzés (nem létező usernél is fut egy dummy `bcrypt.compare`, hogy időzítés ne áruljon el usert). Csak **aktív** user (`user.active`) léphet be. Hibás/nem létező/inaktív → `recordLoginFailure` + `401 { error:'Hibás felhasználó vagy PIN' }`. Siker: `failedLogins.delete(ip)`, `users.lastLoginAt = now`, `reply.jwtSign({sub,name,role})`, `setCookie('pp_session', token, COOKIE_OPTIONS)`, válasz `{ id, name, role, skin }`. **SZABÁLY:** PIN sosem tárolódik cleartextben — bcrypt-hash (`pinHash`), és a válaszban sosem megy vissza.
- **`POST /auth/logout`** — `clearCookie('pp_session')`, `{ ok:true }`.
- **`GET /auth/me`** — `disableAuth` → `{ id:'dev-admin', name:'Dev Admin', role:'admin', skin:'' }`. Egyébként `jwtVerify` (`401`), majd a friss rekordot `req.user.id`-ból olvassa; ha nincs sor → `401`. Válasz `{ id, name, role, skin }`. (Kritikus fix: korábban `.sub`-ot olvasott, amitől minden reload kiléptetett.)
- **`POST /auth/me/skin`** — bármely bejelentkezett user a **saját** megjelenését állíthatja (nem admin-only); body `skinUpdateSchema`; `users.skin` frissül, `{ skin }`.
- **`GET /auth/users-public`** — **autentikáció nélkül** hívható (login-képernyő). Csak az aktív userek `{ id, name, role }`-ja megy ki, PIN/email nélkül.

**Bootstrap admin (`lib/bootstrap.ts`, `bootstrapAdmin`):** minden induláskor fut, idempotens. Ha nincs `role='admin'` user és van `DEFAULT_ADMIN_PIN` (regex **`^\d{4,8}$`**), létrehoz egy admin usert `DEFAULT_ADMIN_NAME` névvel, bcrypt-elt PIN-nel, `active:true`. Ha nincs PIN → csak warning (admin-funkciók elérhetetlenek). Érvénytelen PIN → error + kihagyás. Minden hiba log-only (az app akkor is indul). **SZABÁLY:** a default PIN-t első belépés után cserélni kell (jelenleg csak warning).

**PIN-hash (`lib/passwords.ts`):** `bcryptjs` (tiszta JS, nincs natív build), `SALT_ROUNDS = 10`; `hashPin(pin)` szinkron; `verifyPin(pin, hash)` → `false` ha nincs hash vagy hiba.

### 4.5 SSE / valós idejű frissítés (`routes/events.ts` + `lib/sseBroadcaster.ts`)

- **`GET /api/v1/events`** — `text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, **`X-Accel-Buffering: no`** (nginx ne pufferelje). Belépéskor komment-sor (`: connected at …`). Feliratkozik a broadcasterre; minden esemény `event: {type}\ndata: {JSON}\n\n` formában megy ki. **Keepalive** `: ping {ts}\n\n` `KEEPALIVE_INTERVAL_MS = 25_000` percenként (nginx 60s timeout ellen). `req.raw.on('close')` → `clearInterval` + `unsubscribe`. A handler `reply`-t ad vissza, hogy a kapcsolat nyitva maradjon.
- **Broadcaster**: `node:events` `EventEmitter`, `setMaxListeners(0)` (sok egyidejű SSE-kapcsolat). `broadcast(partial)` → `{ ...partial, ts: ISO }` `emit('event')`. `subscribe(listener)` → visszaad egy `unsubscribe` függvényt.
- **`BroadcastEvent`**: `{ type: AuditEntityType | 'auditLog', action: 'create'|'update'|'delete'|'in'|'out'|'adjustment'|'status', id: string, ts: string }`. A CRUD-gyár minden mutáció után broadcastol; a `recordAudit` külön `type:'auditLog'` eseményt is generál (real-time Activity Log több gépen).

### 4.6 Lomtár / soft-delete (`routes/trash.ts` + `lib/trashService.ts`)

**Registry:** `registerTrashable(entityType, table, label)` — a gyár minden resource-nál hívja. `moveToTrash` a rekordot a `trash` táblába teszi (`payload = JSON.stringify(row)`, `deletedBy/deletedByName`, `deletedAt = now`).

Route-ok, **mind `requireRole('admin')`**:
- **`GET /trash`** — `listTrash()` (payload nélkül, `deletedAt` szerint desc).
- **`POST /trash/:id/restore`** — `restoreFromTrash(id)`: visszaírja az eredeti táblába (registry-ből a cél-tábla), majd törli a lomtárból (tranzakcióban). Hibák: `not-found` → `404`, `conflict` (az id már létezik) → `409`, `unknown-type` → `400`. Siker esetén `broadcast(action:'create')`, `{ ok:true }`.
- **`DELETE /trash/:id`** — `purgeTrashItem` (végleges); nincs → `404`, van → `204`.
- **`DELETE /trash`** — teljes ürítés = `purgeExpiredTrash(0)` (0 napos megőrzés), `{ deleted }`.

Automatikus lejárat: `purgeExpiredTrash(retentionDays=30)` — a napi backup-futás hívja (ld. 4.7). **SZABÁLY:** a törölt tétel default 30 napig őrződik, utána véglegesen törlődik.

### 4.7 Backup (`routes/backup.ts` + `lib/scheduledBackup.ts`)

`DB_FILE = DATABASE_FILE` (default `/data/produktivpro.sqlite`), `BACKUP_DIR = dirname(DB_FILE)/backups`.

Route-ok, **mind `requireRole('admin')`**:
- **`POST /backup/create`** — `runBackupOnce()` (azonnali mentés), `{ ok:true }`.
- **`GET /backup/download`** — az élő SQLite fájl stream-elve; hiányzik → `404`; `Content-Disposition: attachment; filename="produktivpro_backup_{ISO}.sqlite"`, `application/octet-stream`.
- **`GET /backup/list`** — a `backups/` `.sqlite` fájljai `{ filename, sizeBytes, createdAt }`-ként (fordított névsor).
- **`GET /backup/:filename`** — egy konkrét backup letöltése. **SZABÁLY (path-traversal védelem):** csak `.sqlite` végű, `/` és `..` nélküli fájlnév fogadható el (különben `400`); nem létező → `404`.

**Ütemezett mentés (`startScheduledBackups`):** `DISABLE_SCHEDULED_BACKUP=true` kikapcsolja. Induláskor 60 mp múlva az első mentés, utána 24 óránként (`setInterval`, nem cron). `runBackupOnce`: `better-sqlite3 .backup()` online, WAL-biztos konzisztens másolat `produktivpro_auto_{ISO}.sqlite` néven; `pruneOldBackups` a `RETENTION_DAYS`-nél (`BACKUP_RETENTION_DAYS` env vagy 30) régebbi **automatikus** mentéseket törli (a kéziket nem); végül `purgeExpiredTrash(RETENTION_DAYS)`.

### 4.8 PDF-generálás (`routes/pdf.ts`)

- **`POST /generate-pdf`** — `preHandler: [tryAuth]`; body `{ html, filename }` (Fastify JSON-schema is validál). `puppeteer-core` headless Chromium (`PUPPETEER_EXECUTABLE_PATH` vagy `/usr/bin/chromium-browser`), argok `--no-sandbox --disable-setuid-sandbox --disable-dev-shm-usage --disable-gpu`. `emulateMediaType('screen')`, `setContent(html, waitUntil:'networkidle0', timeout:30000)`, `page.pdf({ format:'A4', printBackground:true, margin: mind 0 })` (a sablon saját CSS-e kezeli a margókat). **SZABÁLY (path-traversal):** a fájlnév `path.basename` + `[^a-zA-Z0-9_\-. ]→_` szűrve, `.pdf` kiterjesztéssel. Ha `PDF_OUTPUT_DIR` env be van állítva, a PDF oda is mentődik (`→ /pdf-output` a Dockerben), de a mentés hibája nem fatális. Válasz mindig a PDF binari (`application/pdf`, attachment). Chromium-hiba → `500 { error, detail }`.
- **`GET /pdf-file/:filename`** — `preHandler:[tryAuth]`; a korábban `PDF_OUTPUT_DIR`-be mentett PDF kiszolgálása (tartalék, ha az újragenerálás nem menne). Nincs mappa → `404`; a fájlnév ugyanúgy szanitálva; nincs fájl → `404`.

### 4.9 Request-logger (`lib/requestLogger.ts`)

Technikai (nem audit) HTTP-log. `onRequest` hook a kezdőidőt (`process.hrtime.bigint()`) menti; `onResponse` hook egy soros pino-logot ír: `{ method, url, status, durationMs, ip }`. **SZABÁLY (log-szint):** `status ≥ 500` → `error`, `≥ 400` → `warn`, egyébként `info`. Nem ír DB-be.

### 4.10 Egyedi (nem-CRUD) route-ok

**Kulcs-érték settings (`routes/settings.ts`):** nincs lista-endpoint.
- **`GET /settings/:key`** → `{ key, value, updatedAt }`; nincs kulcs → `{ key, value:{}, updatedAt:null }`. A `value` JSON-ként tárolt TEXT, parsed objektumként megy vissza.
- **`PUT /settings/:key`** — body `appSettingUpsertSchema` (`{ value:any }`); `JSON.stringify(value ?? {})`; `onConflictDoUpdate(target: key)` upsert; visszaadja `{ key, value, updatedAt }`.

**Vevőnkénti szállítólevél-sorszámok (`routes/customerSequences.ts`):**
- **`GET /customer-sequences`** → teljes `Record<customerId, sequence>` térkép.
- **`PUT /customer-sequences/:id`** — body `customerSequenceUpsertSchema` (`{ sequence:number }`); `onConflictDoUpdate(target: customerId)` upsert; `{ customerId, sequence, updatedAt }`.

**Audit-log (`routes/auditLog.ts`) — csak olvasás:**
- **`GET /audit-log`** — query `auditLogQuerySchema` (`entityType, entityId, action, limit, offset, since`); a `since` ISO-string `≥ createdAt` szűrő. Feltételek `and(...)`-dal, `createdAt` desc, limit/offset. A `changes` mezőt parse-olva adja vissza. **SZABÁLY:** az audit-logot csak a `recordAudit()` írja (a gyárból), a kliens sosem.
- **`POST /audit-log/prune`** — body `{ keepLast?: number }` (clamp 1–100000, default 10000); a legrégebbi bejegyzéseket törli, hogy `keepLast` maradjon; `{ deleted, total }`. Idempotens.

**Gyártástervező (`routes/planning.ts`) — egyedi, tranzakciós, mind `tryAuth`:**
- **`GET /machine-planning`** — összes hozzárendelés.
- **`POST /machine-planning`** — rendelés géphez rendelése (`machinePlanningAssignmentCreateSchema`). **SZABÁLY:** ha a rendelés már másik gépen van, egy tranzakcióban törli a régi hozzárendelést, beszúrja az újat, és `machinePlanningLog` bejegyzést ír (`action='moved'` ha volt előző gép, különben `'assigned'`). `broadcast(type:'order', action:'update', id:orderId)`, `201`.
- **`PUT /machine-planning/reorder`** — `{ orderedIds }` (`machinePlanningReorderSchema`); tranzakcióban a `position`-öket 0..n-re állítja (mind vagy semmi). `{ ok:true }`.
- **`PUT /machine-planning/:id`** — hozzárendelés frissítése (pl. másik gépre), `updatedAt=now`, broadcast.
- **`DELETE /machine-planning/order/:orderId`** — egy rendelés **összes** hozzárendelésének törlése (pl. „Elkészült" státusznál) + `machinePlanningLog action='removed'`. Nincs hozzárendelés → `204`.
- **`DELETE /machine-planning/:id`** — egy hozzárendelés törlése + `removed` log; nincs → `404`.
- **`GET /machine-planning-log`** és **`GET /machine-planning-log/:machineId`** — gépalap-log (timestamp desc).
- **`POST /machine-planning-log`** — manuális log-bejegyzés (`machinePlanningLogCreateSchema`), `201`.

**Napi anyagfogyás-könyvelés (`lib/materialConsolidation.ts`, A3 hibrid modell):** `startMaterialConsolidation` — `DISABLE_MATERIAL_CONSOLIDATION=true` kikapcsolja; boot után 90 mp, majd 24 óránként. Minden `itemType='alapanyag'` készlettételre a `material-booked-through` settings-kulcsból olvassa a legutóbbi könyvelt dátumot, és a **lezárt** napok (a mai nap NEM beleértve) gépi fogyását `computeConsumptionKg` (`@produktivpro/shared`, kliens-szerver közös képlet) szerint egyetlen összesítő `out` `inventoryTransaction`-ként könyveli (tranzakcióban a készlet is csökken; `> 0.05 kg` küszöb). **SZABÁLY:** új anyag első futáskor csak viszonyítási pontot kap (tegnap), a múltbeli műszakokat nem terheli visszamenőleg. `recordAudit(action:'out')` + broadcast.

### 4.11 Route-onkénti CRUD-konfiguráció (resource / tábla / jsonFields / permissions)

A `requireAuthForMutations` alább **RAM**-mel jelölve. Ahol nincs `permissions`, ott minden (soft-auth alatt akár anonim) hozzáférhet (`tryAuth`).

| Route-modul | resource | tábla | auditEntity / auditLabel | nameField | jsonFields | permissions (read / create / update / delete) | egyéb |
|---|---|---|---|---|---|---|---|
| orders | `orders` | orders | order / Rendelés | orderNumber | — | admin,operator / admin / admin,operator / admin | `transformInput`: saját rendelésszám (`M\d{2}1\d+`) ütközés-feloldás → `nextFreeOwnOrderNumber` |
| customers | `customers` | customers | customer / Vevő | name | — | admin,operator / admin / admin / admin | |
| products | `products` | products | product / Termék | productName | — | admin,operator / admin / admin / admin | |
| inventory | `inventory-items` | inventoryItems | inventory / Készlet tétel | productName | — | admin,operator / admin,operator / admin,operator / admin | operátor módosíthat (auto-inventory műszak-mentéskor) |
| inventory | `inventory-transactions` | inventoryTransactions | inventoryTransaction / Készletmozgás | — | — | admin,operator / admin,operator / admin / admin | |
| production | `shifts` | productionShifts | shift / Műszak | — | — | admin,operator / admin,operator / admin,operator / admin | |
| production | `defects` | productionDefects | defect / Selejt | — | — | admin,operator / admin,operator / admin / admin | |
| production | `production-logs` | productionLogs | shift / Gyártási napló | — | — | admin,operator / admin,operator / admin / admin | audit `shift` alá |
| delivery | `delivery-notes` | deliveryNotes | order / Szállítólevél | sequenceNumber | orderIds, exportData, extraItems, recipient, shippedQuantities | admin / admin / admin / admin | delivery-note-nak nincs saját audit-enum → `order` |
| masterData | `machines` | machines | machine / Gép | name | oils, accessories, repairs | (nincs — bárki) | |
| masterData | `users` | users | user / Felhasználó | name | — | admin,operator,viewer / admin / admin / admin — **RAM** | `transformInput`: `pin`→`pinHash` (bcrypt), `pin` törlése; `redactOutput`: `pinHash` eltávolítás |
| masterData | `materials` | materials | material / Anyag | name | — | (nincs — bárki) | |
| quotes | `quotes` | quotes | quote / Árajánlat | number | items, calc | admin / admin / admin / admin — **RAM** | |
| priceLists | `price-lists` | priceLists | priceList / Árlista | customerName | items, mpHistory | admin / admin / admin / admin — **RAM** | mozgó anyagáras árlisták |
| attendance | `attendance-entries` | attendanceEntries | attendance / Jelenlét | date | — | admin,operator / admin,operator / admin,operator / admin — **RAM** | |
| attendance | `leave-requests` | leaveRequests | leave / Szabadság | fromDate | — | admin,operator / admin,operator / admin / admin — **RAM** | |
| datasheets | `product-datasheets` | productDatasheets | datasheet / Termék adatlap | docId | machineSettings, castingChecks, postOperations | admin / admin / admin / admin — **RAM** | |
| filledForms | `filled-forms` | filledForms | filledForm / Kitöltött űrlap | title | data | admin / admin / admin / admin — **RAM** | MOHU/Intermetal űrlapok |
| tools | `tools` | tools | tool / Eszköz | name | suppliers | admin,operator / admin,operator / admin,operator / admin — **RAM** | |
| templates | `label-templates` | labelTemplates | order / Cimkesablon | name | margins, cellSettings, fontSettings, alignmentSettings, printSettings, paddingSettings | (nincs — bárki) | audit `order` alá |
| templates | `saved-templates` | savedTemplates | order / Dokumentumsablon | name | data | (nincs — bárki) | szállítólevél/CMR HTML/CSS sablon |
| maintenance | `machine-maintenance` | machineMaintenance | maintenance / Karbantartás | description | — | admin,operator / admin,operator / admin,operator / admin | |
| messages | `messages` | messages | message / Üzenet | body | — | admin,operator,viewer / admin,operator,viewer / admin,operator,viewer / admin | minden szerep küld/olvas, kliens szűri a sajátjait |

**SZABÁLY (szerep-alapú hozzáférés):** a `UserRole` értékkészlet `admin | operator | viewer`. A **törlés (delete) szinte mindenhol csak `admin`**. Az operátor a gyártáshoz szükséges olvasásokat (rendelés, vevő, termék, készlet) és a saját műveleteit (műszak/selejt/készlet írás, rendelés-státusz váltás) végezheti, de nem hozhat létre/törölhet rendelést, vevőt, terméket. A `viewer` gyakorlatilag csak üzenetet és user-listát olvashat. A pénzügyi/érzékeny entitások (árajánlat, árlista, adatlap, kitöltött űrlap, szállítólevél) **admin-only**.

### 4.12 Konfiguráció / env-változók (`config.ts`)

Az env-et egy helyen olvassa (`config` objektum, `dotenv/config`). `requireEnv(key, fallback?)` — hiányzó kötelezőnél dob.

| env | típus / parse | default | jelentés |
|---|---|---|---|
| `PORT` | `parsePort` (1–65535) | `5050` | Fastify-port |
| `HOST` | string | `0.0.0.0` | bind-cím |
| `DATABASE_FILE` | `path.resolve` | `./data/produktivpro.sqlite` | SQLite fájl |
| `CORS_ORIGIN` | `parseOrigins` (`*`/`true` → `true`, egyébként vesszős lista) | `*` | engedélyezett origin-ek |
| `LOG_LEVEL` | string | `info` | pino szint |
| `DEFAULT_AUDIT_USER` | string | `system` | audit-userName ha nincs hitelesített user |
| `JWT_SECRET` | `resolveJwtSecret` | — | JWT aláíró kulcs. **SZABÁLY:** production-ben (`NODE_ENV=production`) kötelező és ≥32 karakter, különben az app induláskor **leáll** (fail-fast). Dev-ben hiány/rövid → ephemeral kulcs (`randomBytes(48).hex`, minden restart kijelentkeztet) + warning. `jwtSecretFromEnv` = igaz, ha env-ből jött és ≥32. |
| `SESSION_TTL_SECONDS` | `parseTtl` (1 .. 30 nap) | `28800` (8 óra) | JWT/cookie élettartam |
| `COOKIE_SECURE` | `parseBool` (`true`/`1`/`yes`) | `false` | cookie Secure flag (éles HTTPS → true) |
| `DEFAULT_ADMIN_NAME` | string | `Admin` | bootstrap admin neve |
| `DEFAULT_ADMIN_PIN` | string (nyers) | `''` | bootstrap admin PIN (4–8 számjegy); ha üres, nincs bootstrap |
| `DISABLE_AUTH` | `parseBool` | `false` | **dev-only** teljes auth-bypass (dev-admin). **SZABÁLY:** sosem production. |
| `MAX_BODY_BYTES` | int | `5*1024*1024` | body-limit (index.ts) |
| `STATIC_DIR` | string | — | ha van, a Fastify szolgálja a SPA-t (all-in-one Docker) |
| `NODE_ENV` | string | — | `production` → JWT_SECRET kötelező, nincs pino-pretty |
| `PUPPETEER_EXECUTABLE_PATH` | string | `/usr/bin/chromium-browser` | Chromium a PDF-hez |
| `PDF_OUTPUT_DIR` | string | `''` | ha van, ide is menti a PDF-et (`→ /pdf-output`) |
| `BACKUP_RETENTION_DAYS` | int | `30` | auto-backup + lomtár megőrzés |
| `DISABLE_SCHEDULED_BACKUP` | `=== 'true'` | — | ütemezett mentés kikapcsolása |
| `DISABLE_MATERIAL_CONSOLIDATION` | `=== 'true'` | — | napi anyagkönyvelés kikapcsolása |

### 4.13 Perzisztencia-jellemzők (API-relevánsan)

`better-sqlite3` — **szinkron**, egyetlen kapcsolat. **SZABÁLY:** a `recordAudit` és minden mutáció ugyanabban az event-loop tickben, atomikusan fut; a SELECT+INSERT egy kérésen belül nem fésülődhet össze másik kéréssel (ezért atomi pl. a rendelésszám-kiosztás). A több-mezős/több-táblás műveletek (soft-delete, planning move/reorder, anyagkönyvelés, lomtár-restore) `db.transaction(...)`-ben futnak (mind vagy semmi). A ütemezett háttérfeladatok (backup, anyagkönyvelés) egyetlen konténer-példányra vannak tervezve (`setInterval`); több API-node esetén elosztott lock kellene.

---

## 5. Frontend architektúra és adatáramlás

### 5.1 Belépési pont és provider-lánc (`src/main.tsx`)

A React 19 alkalmazás egyetlen `createRoot(document.getElementById('root')!)` hívással renderel. A provider-lánc kívülről befelé, **kötelező** sorrendben:

```
<ErrorBoundary FallbackComponent={ErrorFallback}>      // react-error-boundary
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>  // next-themes
    <BrowserRouter>                                     // react-router-dom
      <AuthProvider>                                    // src/lib/auth
        <AuthGate>                                      // src/components/AuthGate — login-fal
          <App />
```

CSS import-sorrend: `main.css`, `styles/theme.css`, `index.css`, `styles/skins.css`.

**SZABÁLY:** a mentett skin még az **első render előtt** felkerül a `<html>`-re: `applySavedSkin()` (a `SkinSelect`-ből) az `createRoot` előtt fut le szinkron módon — így nincs téma-villanás (FOUC).

Az `AuthGate` a `useAuth()` státusza alapján dönt: amíg nincs hitelesített munkamenet (vagy bypass), login-képernyőt mutat; csak `authenticated`/`bypass` státuszban engedi az `<App />`-et. Az `AuthProvider` adja a `useAuth()` értéket. A `UserRole` típus: `'admin' | 'operator' | 'viewer'`. Az `auth.status` lehetséges értékei (a kódból visszafejtve): `'authenticated'`, `'unauthenticated'`, `'bypass'` (nincs backend — dev/offline, minden szabad), `'backend-unavailable'`.

### 5.2 Navigációs igazságforrás (`src/lib/navigation.ts`)

Egyetlen igazságforrás a menüről, útvonalakról és szerepkör-jogosultságokról. A sidebar, a route-őrök és a régi tab-hívók is innen dolgoznak.

Típusok:
```ts
interface NavItem  { path: string; label: string; roles: UserRole[] }
interface NavGroup { key: string; label: string; icon: Icon; roles: UserRole[]; path?: string; items?: NavItem[] }
```
Szerepkör-rövidítések: `ALL = ['admin','operator','viewer']`, `AO = ['admin','operator']`, `AV = ['admin','viewer']`, `A = ['admin']`.

Ikonok: `@phosphor-icons/react` — `SquaresFour, Factory, IdentificationBadge, ClipboardText, Package, Truck, Files, CurrencyEur, Tag, Gear`.

**A teljes `NAV` fa** (key · label · ikon · csoport-roles → almenük):

| key | label | ikon | csoport roles | path / almenük (path · label · roles) |
|---|---|---|---|---|
| `attekintes` | Áttekintés | SquaresFour | AV | path `/` |
| `gyartas` | Gyártás | Factory | ALL | `/gyartas` Élő gyártás ALL · `/gyartas/tervezes` Gyártástervezés ALL · `/gyartas/elozmenyek` Gyártás előzmények AO · `/gyartas/gepek` Gépek AO · `/gyartas/karbantartas` Karbantartás AO |
| `jelenlet` | Jelenlét | IdentificationBadge | AO | `/jelenlet` Kioszk AO · `/jelenlet/havi-iv` Havi ív A · `/jelenlet/szabadsagok` Szabadságok AO |
| `rendelesek` | Rendelések | ClipboardText | AV | `/rendelesek` Rendelések AV · `/rendelesek/vevok` Vevők A · `/rendelesek/termekek` Termékek A |
| `keszlet` | Készlet | Package | ALL | `/keszlet` Készlet ALL · `/keszlet/anyaglista` Anyaglista AO · `/keszlet/eszkozlista` Eszközlista AO |
| `szallitas` | Szállítás | Truck | ALL | path `/szallitas` |
| `dokumentumok` | Dokumentumok | Files | AO | `/dokumentumok/szallitolevel` Szállítólevél / CMR A · `/dokumentumok/etikett` Etikett AO · `/dokumentumok/urlapok` Kitöltendő űrlapok A |
| `arajanlat` | Árajánlat | CurrencyEur | A | `/arajanlat` Ajánlatok A · `/arajanlat/kalkulator` Kalkulátor A · `/arajanlat/anyagarak` Anyagárak A |
| `aktualis-arak` | Aktuális árak | Tag | A | path `/aktualis-arak` |
| `beallitasok` | Beállítások | Gear | A | `/beallitasok/felhasznalok` Felhasználók A · `/beallitasok/sablonok` Sablonok A · `/beallitasok/munkanaptar` Munkanaptár A · `/beallitasok/riportok` Riportok A · `/beallitasok/mentett` Mentett fájlok A · `/beallitasok/lomtar` Lomtár A |

`TAB_TO_PATH` (régi `currentTab` string → új útvonal híd, a `setCurrentTab`-hívóknak): `dashboard`→`/`, `production`→`/gyartas`, `planning`→`/gyartas/tervezes`, `production-history`→`/gyartas/elozmenyek`, `machines`→`/gyartas/gepek`, `maintenance`→`/gyartas/karbantartas`, `orders`→`/rendelesek`, `customers`→`/rendelesek/vevok`, `products`→`/rendelesek/termekek`, `inventory`→`/keszlet`, `materials`→`/keszlet/anyaglista`, `deliveries`→`/szallitas`, `documents`→`/dokumentumok/szallitolevel`, `saves`→`/beallitasok/mentett`, `users`→`/beallitasok/felhasznalok`, `github-editor`→`/beallitasok/sablonok?tab=szerkeszto`, `template-saves`→`/beallitasok/sablonok?tab=mentesek`, `label-templates`→`/beallitasok/sablonok?tab=cimkek`, `reports`→`/beallitasok/riportok`, `trash`→`/beallitasok/lomtar`.

Exportált segédfüggvények:
- `pathForTab(tab)` → `TAB_TO_PATH[tab] ?? '/'`.
- `tabForPath(pathname, search='')` → először teljes (`pathname+search`) egyezés (a három Sablonok-fül csak a `?tab=` query-ben tér el), majd query nélküli egyezés; különben `null`.
- `flatItems()` (belső) → minden csoportot ellaposít `NavItem`-ekre (path-nélküli fő elem is item lesz).
- `canAccess(role, pathname)` → **`role === null` (bypass) esetén `true` (mindent szabad)**; ha az útvonal nincs a NAV-ban, `true` (a `*` route kezeli); egyébként `item.roles.includes(role)`.
- `isKnownPath(pathname)` → benne van-e a NAV-ban.
- `defaultPathFor(role)` → **`operator` esetén `/gyartas`, minden más (admin/viewer/null) esetén `/`**.
- `visibleNav(role)` → `null`-nál a teljes NAV; egyébként a csoportokat `roles.includes(role)`-ra szűri, és az `items`-et is szűri elemenként.
- `titleForPath(pathname)` → az egyező item `label`-je vagy `''`.

### 5.3 API-réteg (`src/lib/api/apiFetch.ts`, `usersApi.ts`)

**`apiUrl(path)` — URL-feloldás:**
- `API_BASE = import.meta.env.VITE_API_BASE_URL || ''`.
- `path.startsWith('http')` → változatlan (abszolút URL).
- `path.startsWith('/api/')` → `${API_BASE}${path}` (pl. `/health`-szerű előtagolt hívások).
- egyébként → `${API_BASE}/api/v1${'/' előtaggal}` — ez az egységes REST-prefix.

**`apiFetch<T>(path, init={})`:** `Headers`-t épít az `init.headers`-ből; ha van `body` és nincs `Content-Type`, ráteszi az `application/json`-t. **Minden hívás `credentials:'include'`** (a JWT httpOnly cookie miatt kötelező). A választ content-type szerint JSON-ként vagy szövegként parse-olja. Non-2xx esetén `ApiError`-t dob: `message = body.error (ha string) || 'API hiba (${status})'`, plusz `err.status` és `err.body`. A 401 (lejárt munkamenet) kezelése **nem** itt van — a globális `sessionWatch` végzi.

**`usersApi.ts`** — külön kliens a `/api/v1/users`-hez (nem `useServerCrud`, mert a login-fal is használja). Saját `url(path)=${API_BASE}/api/v1${path}`, `safeFetch` (hálózati hibát `BackendUnavailableError`-ré csomagolja), `handleResponse<T>` (a Hungarian `error` mezőt olvassa; 200-as nem-JSON válaszra — pl. Vite SPA-fallback HTML — `BackendUnavailableError`).
- Interfészek: `UserCreateInput { name; email?; role?; notes?; pin?; active? }`, `UserUpdateInput { name?; email?; role?; notes?; pin?; active? }` (`pin`: 4–8 számjegy).
- `listUsers(): User[]`, `createUser(input): User` (POST), `updateUser(id,input): User` (PATCH, `encodeURIComponent(id)`), `deleteUser(id): void` (DELETE; 204-nél némán visszatér).

**SZABÁLY:** a PIN-t a frontend **soha nem hash-eli**. A backend `transformUserInput` fogadja a cleartext `pin`-t, bcrypt-eli, `pinHash`-be teszi, és a `redactUserOutput` a `pinHash`-t **soha nem küldi vissza** a kliensnek.

### 5.4 Szerver-CRUD providerek (`useServerCrud.ts`, `createCrudHook.ts`)

**`CrudApi<T extends {id:string}>` közös felület** (a `createCrudHook.ts`-ből): `items:T[]`, `byId(id)`, `add(item)`, `addMany(items)`, `update(id, patch:Partial<T>)`, `replace(item)`, `remove(id)`, `removeMany(ids)`, `setAll(next | updater)`. A `useCrudKV(storageKey, default)` a localStorage-alapú megvalósítás (`useKV` fölött, Map-lookup `byId`-hoz) — a régi, kliens-only entitásoké.

**`useServerCrud<T>(resource, sseEventTypes[]): ServerCrudApi<T>`** — a szerver-szinkronizált megfelelő. `ServerCrudApi = CrudApi<T> & { loading; error; reload }`. Belső URL: `${API_BASE}/api/v1/${resource}${id?}`. Belső `apiFetch` `credentials:'include'`, 204-nél `undefined`, non-2xx-nél `ApiError { status; current }` (a `current` a 409-nél a szerver aktuális verziója).

State és refek: `items`, `loading`, `error`; `itemsRef` (mindig friss items — az optimista konkurencia-ellenőrzés innen olvassa a `updatedAt`-ot); `pendingIds:Set<string>` (folyamatban lévő optimista POST-ok id-jei); `inFlightCount` (folyamatban lévő írások száma).

- **`reload()`** — GET `${resource}`; a szerver-listát összefésüli a `pendingIds`-ben lévő, még vissza nem igazolt elemekkel, hogy azok ne tűnjenek el. `[...(data), ...pending]`.
- **Kezdeti betöltés** `useEffect(reload, [reload])`.
- **SSE-feliratkozás** `useEffect([sseKey])`: `subscribeSSE(types, handler)`; a `handler` **kihagyja a reload-ot, ha `inFlightCount.current > 0`** (nehogy felülírja az optimista UI-t). `reloadRef` tartja a friss `reload`-ot.

**Optimista mutációk (mind `[resource]`-re memoizált):**
- `add(item)`: `pendingIds.add(id)`, `inFlightCount++`, azonnal beszúrja az UI-ba, POST; siker → a szerver-verzióra cseréli; hiba → hálózati hibánál `enqueue({resource, entityId, method:'POST', body})` (offline sor) + `toast.warning`, egyébként **visszavonja az optimista sort** (`filter`) + `toast.error`.
- `addMany(incoming)`: batch POST `Promise.all`-lal; net-fails → offline sor; hard-fails → az UI-ból kiszedi + toast.
- `update(id, patch)`: **ha `pendingIds.has(id)` → kihagyja** (a POST-ban lévő elemre a PATCH 404-et adna → reload → eltűnne). Optimista merge; `x-if-unmodified-since` fejléc a base `updatedAt`-ből; siker → a szerver friss rekordját visszaolvasztja; **409 → `toast.warning('Valaki más időközben módosította…')` + reload**; net-hiba → offline sor; egyéb → reload.
- `replace(item)`: ugyanaz a védekezés + `x-if-unmodified-since`; PUT; siker → a szerver válaszát visszaolvasztja. **SZABÁLY:** a szerver friss `updatedAt`-ját vissza KELL olvasztani, különben a következő mentés `x-if-unmodified-since`-e sosem egyezne → hamis 409 → a módosítás visszaáll és nem jut el a többi géphez.
- `remove(id)`: optimista törlés; net-hiba → offline sor `method:'DELETE'`; egyéb → reload.
- `removeMany(ids)`: optimista batch törlés; hibánál reload.

**SZABÁLY (optimista konkurencia):** minden PATCH/PUT az utoljára ismert `updatedAt`-ot `x-if-unmodified-since` fejlécként küldi; a szerver ezzel jelez ütközést (409). A 409-et a hook némán feloldja (reload + figyelmeztető toast), nem dob a UI-nak.

**SZABÁLY (offline sor):** hálózati hiba (`TypeError: Failed to fetch`/`NetworkError`, vagy `!navigator.onLine`) esetén a mutáció `enqueue`-val az offline sorba kerül és később visszajátszódik; csak a valódi szerver-elutasítás vonja vissza az optimista UI-t.

### 5.5 SSE-kliens (`src/lib/providers/sseClient.ts`)

**SZABÁLY (egyetlen kapcsolat):** az egész app **egyetlen megosztott `EventSource`**-ot használ (`${API_BASE}/api/v1/events`, `withCredentials:true`). A böngésző HTTP/1.1 per-host limitje 6; az app 9 `useServerCrud`-hookja külön-külön 6 fölé tolná — ekkor sem az SSE-frissítések, sem a logout POST nem futna le.

Belső állapot: `listeners: Map<eventType, Set<Handler>>`, `es`, `reconnectTimer`. `activeTypes()` a nem-üres set-ű típusok. `dispatch(type)` az adott típus összes handlerét meghívja (try/catch-elve).

`connect()`: teardown, majd az `activeTypes()`-ra `addEventListener`. `es.onopen` → **csak sikeres újracsatlakozás után** (ha `wasDisconnected`) dispatch-el minden típust (a kimaradt események pótlására). `es.onerror` → `wasDisconnected=true`, teardown, majd **5000 ms után** újracsatlakozás.

`subscribeSSE(types, handler): unsubscribe` — feliratkoztat; ha új típus jelent meg vagy nincs kapcsolat, `connect()`; az unsubscribe leveszi a handlert, üres típust töröl, és ha nincs több aktív típus, `teardown()`.

### 5.6 `useLiveQuery` (`src/hooks/useLiveQuery.ts`) — legacy Dexie

Paraméteres Dexie `liveQuery` hook a **kliens-oldali IndexedDB (Dexie repos)** entitásaihoz (szűrt/join listákhoz, ahol az `useEntityList`/`useEntity` nem elég). `useLiveQuery<T>(querier, deps=[]) → [T|undefined, {loading, error}]`. A `deps` a `useEffect`-hez hasonlóan írja le a függőségeket (a `querier` closure szándékosan kimarad). Az App a szerver-alapú entitásoknál már a `useServerCrud`-ot használja; a Dexie-repók (pl. `auditLogRepo` `useEntityKV`-n át) a lokális/kliens-only adatoké maradnak.

### 5.7 `App.tsx` — a fő orchestrátor

Egyetlen nagy `App()` komponens; nincs saját router-provider (a `BrowserRouter` a main.tsx-ben). Felelősségei: az összes entitás-állapot birtoklása, a handler-családok, majd ezek leadása a shellnek és a route-oknak.

**Entitás-állapotok — szerver-alapú (`useServerCrud(resource, sseEvents)`):**
`orders` (`'orders'`,`['order']`), `customers` (`'customers'`,`['customer']`), `products` (`'products'`,`['product']`), `quotes` (`['quote']`), `price-lists` (`['priceList']`), `attendance-entries` (`['attendance']`), `leave-requests` (`['leave']`), `product-datasheets` (`['datasheet']`), `filled-forms` (`['filledForm']`), `delivery-notes` (`['order']`), `inventory-items` (`['inventory']`), `inventory-transactions` (`['inventoryTransaction']`), `shifts` (`['shift']`), `production-logs` (`['shift']`), `defects` (`['defect']`), `machines` (`['machine']`), `machine-maintenance` (`['maintenance']`), `messages` (`['message']`), `materials` (`['material']`), `tools` (`['tool']`), `saved-templates` (`['order']`), `label-templates` (`['order']`).

**Kliens-alapú/egyéb:** `auditLog` (`useEntityKV(auditLogRepo)` — Dexie/localStorage), `users` (sima `useState` + `usersApi`, mert bcrypt-PIN miatt backend a forrás), `customerSequences` (`useCustomerSequences`), számos `useAppSetting` (`cmr-layout-settings`, `work-calendar`, `delivery-html-styles`, `active-templates`, `email-body-template`, `MATERIAL_BOOKED_THROUGH_KEY`), `useKV` szűrők (`document-filters`, `order-column-filters`, `active-label-template`), és sok `useState` a dialógusokhoz/szűrőkhöz.

**`makeSyncSetter<T>(api)` / `setInventory` / `setInventoryTransactions`** — kompatibilitási híd: a régi funkcionális `setX(prev => next)` mintát diff-eli és `useServerCrud` `add/remove/replace` hívásokra képezi le (`JSON.stringify` összehasonlítással). Így a régi kódutak (`applyProductionShiftToInventory`, `applyDefectToInventory`) szinkron setternek látják a szervert. `setOrders`, `setCustomers`, `setProducts`, `setLabelTemplates` ugyanígy. `setInventoryTransactions` csak **hozzáfűz** (a tranzakciók immutábilisek).

**Navigáció:** `roleForNav = auth.status==='bypass' ? null : (auth.user?.role ?? null)`. `setCurrentTab(tab) = navigate(pathForTab(tab))` — a régi fül-azonosítós hívók (fejléc-csempék, GlobalSearch, OrdersPanel) adaptere.

**Az `useMigrations` / `useDefaultTemplates` / `useOfflineSync`** a betöltéskori adat-migrációkat, alap-sablonokat és az offline sor visszajátszását kötik (utóbbi `reload`-olja az orders/products/customers/inventory-t online-ra váltáskor).

#### Handler-családok

**Rendelés-CRUD:** `handleSaveOrder` (új: `computeAutoFieldsForOrder` + `generateId`; szerkesztés: merge + `diffObjects` audit), `handleEditOrder`, `handleDeleteOrder`, `handleDuplicateOrder` (státusz → `'Felvéve'`, sorszámok/CMR/szállítólevél ürül), `handleDeleteSelectedOrders` (összevont `bulkDelete` audit), `handleStatusChange`→`handleBatchStatusChange`, `handleUpdateOrderNotes`, `handleSetOrderLabelFlag` (`labelDoneAt`/`palletLabelDoneAt` YYYY-MM-DD), `handleUndoLastAction`, `handleOrderBulkImport` (természetes kulcs `customer|orderNumber(vagy ownOrderNumber)|productName`, `stripDiacritics`-szel duplaszűr). `LastAction = {type:'delete',orders} | {type:'edit',orderId,before} | null` — egyszintű visszavonás.

**SZABÁLY (cégnév-átgyűrűztetés):** `handleSaveCustomer`-ben a vevő átnevezésekor az új nevet át kell vinni minden hivatkozó `orders`/`products`/`inventory` rekordra (`customer` mező névvel kapcsol) — különben a rendelés „árván" marad a régi néven.

**SZABÁLY (termékadat-átgyűrűztetés):** `handleSaveProduct`-ban a termék változott mezői átíródnak a `productId`-vel kötött rendelésekre: `order.productName←product.drawingNumber`, `order.designation←product.productName`, `order.material←product.material`; ha doboz/raklap/súly/ciklusidő/fészek/felület forrás-mező változott, újraszámolódnak a rendelés kalkulált mezői (`computeBoxesCount`, `computePalletsCount`, `computeRequiredMaterialKg`, `computeGrossWeightKg`, `computePlannedProductionHours`), és a készlet neve/rajzszáma is követi. A kézzel felülírt értékek nem törlődnek (csak a valóban változott mezőket viszi át).

**Műszak + készletlevonás (Gyártás):** `handleSaveShift` — `findProductForOrder` (**SZABÁLY:** elsődlegesen `order.productId` erős hivatkozás; hiánynál `customer` + helyes mezőpárosítás `productName↔drawingNumber` / `designation↔productName`, cross-field illesztés tilos). Túltermelés-szétosztás `splitOverProduction` a következő azonos termékű rendelésre (`nextSameProductOrder`), `qtyDelta = shift.producedQuantity - existing?.producedQuantity`. Automatikus státusz `autoStatusForShift` (vég-lövésszám→`Folyamatban`, kért mennyiség elérve→`Elkészült`). `ProductionLog` + audit.

`applyProductionShiftToInventory(shift, order, product, delta, isDelete=false)` — **SZABÁLY (háromszintű tétel-keresés, szigorú sorrend, üres-string false positive nélkül):** 1) `productId` egyezés; 2) `customer`+`drawingNumber` (csak ha rajzszám nem üres); 3) `customer`+`productName` (csak ha nincs rajzszám). A `quantity` és `totalShots` `Math.round`-olt (a backend integer mezőt vár; float 400-at okozna) és `Math.max(0, …)`. Ha nincs tétel és `delta<=0`, nem hoz létre újat. Minden változás `InventoryTransaction`-t generál (`type: delta>=0 ? 'in' : 'out'`).

**Selejt (`ProductionDefect`):** `applyDefectToInventory(defect, order, product, delta, note)` — a `delta` **darabban** értendő (nincs lövés×fészek átszámítás): rögzítés `-quantity`, törlés `+quantity`, szerkesztés `old-new`. Ugyanaz a háromszintű keresés. `handleSaveDefect` / `handleDeleteDefect` naplóz és auditál.

`useEffect` **auto-Szünetel:** ha egy `Folyamatban` rendelésnél 2+ teljes munkanap nincs műszakbeírás (`ordersToAutoPause` + `workCalendar`), `handleBatchStatusChange(toPause, 'Szünetel')`.

**Készletlevonás-lánc (`handleBatchStatusChange`):** ha a cél státusz `isDelivered`, `ordersToDeductNow(ordersToUpdate.filter(!isDelivered), null)` a MÉG le nem vont hátralékot választja ki, `deductInventoryForOrders` számol. Ha van levonandó vagy hiányos tétel → megnyílik az `InventoryDeductionDialog` (`pendingDeductionResult`, `pendingStatusChange`, `deductionContext`). Megerősítésre `handleConfirmInventoryDeduction`: `commitInventoryDeduction` (funkcionális setterrel, atomikus), majd `executeStatusChange` és/vagy `pendingPostDeduction` callback. **SZABÁLY:** ugyanarra az `orderId`-re szállítás-alapú készletet csak egyszer vonunk le — `hasExistingShipmentDeduction(orderId)` = van-e `type:'out'`, `orderId` egyezés, `!shiftId` tranzakció. Kiszállított→nem-kiszállított váltásnál `restoreInventoryForOrders` + `commitInventoryRestore` (idempotens visszatöltés). `executeStatusChange` `'Elkészült'`-nél DELETE `/api/v1/machine-planning/order/:id` (gyártástervező hozzárendelés auto-eltávolítása).

**Rész-szállítás:** tiszta matek a `partialShipment.ts`-ben (`shippedForOrder`, `backlogForOrder`, `withShippedOverride`, `ordersToDeductNow`, `statusAfterShipping`), az App csak a React-state-hez köti. `pendingShippedRef` (ref, mert a lánc több ponton újra belép).

**Szállítás-export (szállítólevél / CMR):** `handleExportDelivery(idsOverride?)` / `handleExportCmr(idsOverride?)` → `IssueDateDialog` (kiállítási dátum + rész-szállítási mennyiségek). `handleIssueDateConfirm(issueDate, shipped?)`: egyéni jegynél `executeCustomDeliveryExport`; egyébként `validateDeliveryExport`/`validateCmrExport` → hiba/warning esetén `ValidationDialog` (`handleValidationContinue` folytat) → `executeDeliveryExport`/`executeCmrExport`. A delivery-export `exportDeliveryAsHtml`-lel renderel, a callback `deliveryNotesApi.add`-del rögzíti a jegyet (`shippedQuantities`-szel) és **egyetlen `setOrders`-ben** frissíti `deliveryNote`+`status`+audit. **SZABÁLY (CMR):** a CMR automatikusan létrehoz egy szállítólevél-rekordot is (`autoCreateDeliveryNoteRecord`, saját sorszám), és a `cmr`+`deliveryNote`+`status` mezőket **egyetlen `setOrders` (`commitOrderFields`)** commitolja a levonás UTÁN — különben a párhuzamos PATCH-ek last-write-wins alapon felülírnák egymást. `handlePreviewNote`/`handleDownloadPdf` (`generateAndSavePdf`, `/api/v1/pdf-file/:name` fallback), `handleEmailNote` (`mailto:` sablonnal, `{{sorszam}}`/`{{tipus}}`/`{{vevo}}` behelyettesítés).

**Audit (változásnapló):** `appendAudit(entityType, entityLabel, entityId, entityName, action, opts?)` → `buildAuditEntry` + `setAuditLog` (`pruneAuditLog(next, AUDIT_LOG_MAX_ENTRIES)` — auto-nyesés). `diffObjects(before, after)` adja a mező-szintű `AuditFieldChange[]`-t. `AuditAction` értékek a kódból: `create`, `update`, `delete`, `status`, `bulkDelete`, `bulkImport`, plusz tranzakció-típusok (`in`/`out`). Minden entitás handlere ide naplóz.

**Egyszerű lista-handlerek** (`add/replace/remove` + audit): gépek, anyagok (`materials`), eszközök (`tools`), árajánlatok (`quotes`), árlisták (`priceLists`), jelenlét (`attendance`), szabadságok (`leaves`), adatlapok (`datasheets`), kitöltött űrlapok (`filledForms`). **Felhasználó-handlerek** (`handleSaveUser`/`handleDeleteUser`) a `usersApi`-n át, admin-ellenőrzéssel — **SZABÁLY:** csak `authenticated` + `admin` hozhat létre/módosíthat/törölhet felhasználót, és **saját magát senki nem törölheti** (`auth.user?.id===id` → tiltva). Az `active` string→boolean (`'Igen'/'true'/'1'`), a `skin==='alap'` sentinel üres skinné normalizálódik, a `pin` csak nem-üresen küldődik. Siker után `refreshUsers()` + `auth.refreshPublicUsers()`.

**Származtatott memók:** `activeOrders` (`hideDelivered`/`hideInvoiced`/év-szűrő), `filteredOrders` (keresés + `statusFilter`), `filteredCustomers`, `filteredProducts`, `dashboardFilteredOrders`, `metrics` (`calculateDashboardMetrics`), `productionKPIs` (`calculateProductionKPIs`), `overdueOrders` (`isOverdue`, legrégebben lejárt elöl), `lowStockItems` (`quantity < product.lowStockThreshold`), `materialEstimateKg` (`computeMaterialStatuses`+`totalEstimatedMaterialKg`), `activeWorkCount` (`ACTIVE_WORK_STATUSES`). A keresések `stripDiacritics`-szel ékezet-érzéketlenek.

### 5.8 `AppShellContext` és `shellTypes` (`src/components/layout/`)

`AppShellContext = createContext<AppShellValue | null>(null)`; `useAppShell()` a Provider alatt kötelező (különben dob). Az `AppShellValue` (`shellTypes.ts`) a shell→oldalak teljes adat- és handler-felülete. **SZABÁLY (típus-szinkron):** a panel-specifikus mezők típusa a panelek exportált prop-interfészéből `Pick`-elődik (`OrdersPanelProps`, `CustomersPanelProps`, `DocumentsPanelProps`, `InventoryPanelProps`, `LabelTemplatesPanelProps`, `ProductsPanelProps`), így a shell és a panel nem tud elcsúszni.

Az `AppShellValue` tartalma (kiemelt csoportok): nyers adatlisták (`orders`, `customers`, `products`, `productionShifts`, `productionDefects`, `machines`, `maintenance`, `inventory`, `inventoryTransactions`, `materials`, `tools`, `deliveryNotes`, `quotes`, `priceLists`, `attendanceEntries`, `leaveRequests`, `datasheets`, `filledForms`, `users`), memók (`metrics`, `productionKPIs`, `lowStockItems`, `overdueOrders`, `materialEstimateKg`), szűrő-state + setterek, a fenti összes `handle*`/`set*` handler, `auth`, `isMobile`, `appendAudit`, `auditLog`, és a `goToTab(tab)` (a `setCurrentTab` adapter). Az App az egészet egyetlen `shell` objektumba állítja össze és `<AppShellContext.Provider value={shell}>`-ben adja le a `<Routes>`-nak. Az oldalak (`src/pages/*`) `useAppShell()`-lel olvasnak/írnak — nem kapnak propokat.

### 5.9 Shell-elrendezés, route-tábla és szerep-gating

**Elrendezés:** `<SidebarProvider defaultOpen={sidebarDefaultOpen()}>` → `<AppSidebar role lowStockCount brandAlert>` + `<SidebarInset>` (`<TopBar>` a csempékkel/kereséssel + a Provider-be ágyazott `<Routes>`). `sidebarDefaultOpen()` a `sidebar_state` cookie-ból olvas; első látogatáskor `≥1025px`-en nyitva. A modális dialógusok (`IssueDateDialog`, `GlobalSearch`, `ExtraItemsDialog`, `CreateDeliveryNoteDialog`, és a gyűjtő `AppDialogs`) a `SidebarProvider`-en belül, de a `<Routes>`-on kívül élnek.

**`AppSidebar`** — `visibleNav(role)`-ból építi a menüt (`role` = `roleForNav`, bypass=`null`→teljes menü). Almenűs csoport kibontva `Collapsible`, összecsukott (icon) módban lebegő `DropdownMenu` (asztali); a `/keszlet` elemen `lowStockCount>0` esetén piros `SidebarMenuBadge` (`9+` cap). A márkanév (`ProduktívPro`) `brandAlert` (olvasatlan üzenet) esetén `pp-brand-alert` osztállyal villog. Navigáció `useNavigate`; mobilon választás után `setOpenMobile(false)`.

**`RequireRole({ allowed, children })`** route-őr:
```ts
if (auth.status !== 'bypass' && auth.user && !allowed.includes(auth.user.role))
  return <Navigate to={defaultPathFor(auth.user.role)} replace />
return children
```

**SZABÁLY (szerep-alapú útvonal-védés — KEMÉNY invariáns):** minden nem-`ALL` útvonalat `RequireRole`-lal kell körbevenni; a jogosulatlan szerep a saját kezdőoldalára (`defaultPathFor`) redirektál (`replace`), nem lát tiltott adatot. Bypass módban (nincs backend) minden oldal elérhető. A védelem **két rétegű**: a `RequireRole` a route-elemen (kényszerítés) és a `visibleNav`/`canAccess` a menün (láthatóság) — a NAV `roles` és a route-guard `allowed` egyeznie kell.

**A teljes route-tábla** (`<Routes>`, `element` = guard + oldal):

| path | guard `allowed` | oldal |
|---|---|---|
| `/` | admin, viewer | `AttekintesPage` |
| `/arajanlat` | admin | `AjanlatokPage` |
| `/arajanlat/kalkulator` | admin | `KalkulatorPage` |
| `/arajanlat/anyagarak` | admin | `AnyagarakPage` |
| `/aktualis-arak` | admin | `AktualisArakPage` |
| `/gyartas` | — (nincs guard → ALL) | `GyartasPage` |
| `/gyartas/tervezes` | — (ALL) | `TervezesPage` |
| `/gyartas/elozmenyek` | admin, operator | `ElozmenyekPage` |
| `/gyartas/gepek` | admin, operator | `GepekPage` |
| `/gyartas/karbantartas` | admin, operator | `KarbantartasPage` |
| `/jelenlet` | admin, operator | `KioszkPage` |
| `/jelenlet/havi-iv` | admin | `HaviIvPage` |
| `/jelenlet/szabadsagok` | admin, operator | `SzabadsagokPage` |
| `/rendelesek` | admin, viewer | `RendelesekPage` |
| `/rendelesek/vevok` | admin | `VevokPage` |
| `/rendelesek/termekek` | admin | `TermekekPage` |
| `/rendelesek/termekek/adatlap/:productId` | admin | `AdatlapPage` (nincs a NAV-ban — részletoldal) |
| `/keszlet` | — (ALL) | `KeszletPage` |
| `/keszlet/anyaglista` | admin, operator | `AnyaglistaPage` |
| `/keszlet/eszkozlista` | admin, operator | `EszkozlistaPage` |
| `/szallitas` | — (ALL) | `SzallitasPage` |
| `/dokumentumok/szallitolevel` | admin | `SzallitolevelPage` |
| `/dokumentumok/etikett` | admin, operator | `EtikettPage` |
| `/beallitasok/mentett` | admin | `MentettPage` |
| `/dokumentumok/urlapok` | admin | `UrlapokPage` |
| `/beallitasok/felhasznalok` | admin | `FelhasznalokPage` |
| `/beallitasok/sablonok` | admin | `SablonokPage` |
| `/beallitasok/munkanaptar` | admin | `MunkanaptarPage` |
| `/beallitasok/riportok` | admin | `RiportokPage` |
| `/beallitasok/lomtar` | admin | `LomtarPage` |
| `*` | — | `<Navigate to={defaultPathFor(roleForNav)} replace />` |

**Megjegyzés (rekonstrukcióhoz):** a `/gyartas`, `/gyartas/tervezes`, `/keszlet`, `/szallitas` route-oknak nincs `RequireRole` burka (NAV-roles=`ALL`, tehát minden szerepnek jár); a NAV-ban `AO`-ként jelölt almenűk (`elozmenyek`, `gepek`, `karbantartas`, `anyaglista`, `eszkozlista`) route-guardja is `['admin','operator']` — a NAV és a guard konzisztens. Ismeretlen útvonal a szerep kezdőoldalára esik vissza (`operator`→`/gyartas`, egyébként `/`).

---

## 6. Rendelések alrendszer

A Rendelések alrendszer a `/rendelesek` útvonal fő panele (`RendelesekPage` → `OrdersPanel` → `OrdersTable`), plusz a három aloldala: `/rendelesek/vevok`, `/rendelesek/termekek`, `/rendelesek/termekek/adatlap/:productId`. Az egész alrendszer **prop-alapú**: sem az `OrdersPanel`, sem az `OrdersTable` nem ér közvetlenül DB-hez — minden adat és minden mutáció-handler propként érkezik (a `RendelesekPage` az `useAppShell()` context-ből köti be őket, a valódi mutációk az `App.tsx`-ben élnek).

### 6.1 Adatmodell — `Order` (`src/lib/types.ts`)

A rendelés-rekord mezői (a VALÓDI TypeScript-mezőnevekkel és típusokkal):

| Mező | Típus | Megjegyzés |
|---|---|---|
| `id` | `string` | egyedi azonosító |
| `customer` | `string` | vevő neve (szabad szöveg, nem FK) |
| `productId` | `string?` | opcionális Product.id hivatkozás; régi rendeléseknél hiányzik. Ha van, ez a párosítás alapja (`findProductForOrder`), különben fallback: `customer + productName/designation` egyezés |
| `productName` | `string` | termék neve |
| `designation` | `string` | megnevezés |
| `notes` | `string` | megjegyzés |
| `ownOrderNumber` | `string` | saját rendelési szám |
| `material` | `string` | anyag |
| `orderNumber` | `string` | vevő rendelési száma |
| `amountPc` | `number` | mennyiség (db) |
| `orderDate` | `string` | rendelés dátuma (szöveg) |
| `requiredDate` | `string` | szükséges szállítási dátum |
| `pickupDate` | `string` | CMR / szállítólevél dátuma |
| `invoiced` | `string` | számlázva jelölés (szöveg, jellemzően „x") |
| `ready` | `string` | szállításra kész |
| `surfaceTreatment` | `string` | felületkezelés |
| `boxesCount` | `number \| null` | dobozok száma |
| `palletsCount` | `number \| null` | össz raklapok száma |
| `grossWeightKg` | `string` | össz bruttó súly (szabad szöveg, szám+egység) |
| `requiredMaterialKg` | `string` | szükséges anyagmennyiség (szabad szöveg) |
| `plannedProductionHours` | `string` | tervezett gyártási idő (fallback; a tábla inkább `getPlannedHoursForOrder`-t számol) |
| `deliveryNote` | `string` | szállítólevél-jelölés |
| `cmr` | `string` | CMR-jelölés |
| `labelDoneAt` | `string?` | etikett (termékcímke) elkészültének dátuma; üres = még nincs |
| `palletLabelDoneAt` | `string?` | raklapcímke elkészültének dátuma; üres = még nincs |
| `status` | `OrderStatus` | lásd 6.2 |
| `pos` | `number \| null (opcionális)` | pozíció / prioritás szám |
| `createdAt`, `updatedAt` | `string` | ISO időbélyegek |

### 6.2 Státusz-életciklus és színek (`src/lib/constants/orderStatus.ts`, `OrdersTable.tsx`)

`OrderStatus` union — pontosan 10 érték (a konstans-objektum kulcsaival):

- `FELVEVE` = `'Felvéve'`
- `SZUNETEL` = `'Szünetel'`
- `KISZALLITVA` = `'Kiszállítva'`
- `KISZALLITVA_SZAMLAZVA` = `'Kiszállítva/Számlázva'`
- `CSOMAGOLAS_ALATT` = `'Csomagolás alatt'`
- `FOLYAMATBAN` = `'Folyamatban'`
- `ELOKESZITVE` = `'Előkészítve'`
- `JAVITAS_ALATT` = `'Javítás alatt'`
- `ELKESZULT` = `'Elkészült'`
- `RESZBEN_SZALLITVA` = `'Részben szállítva'`

A konstans `as const satisfies Record<string, OrderStatus>` — így elgépelés fordítási hibát ad.

`ACTIVE_WORK_STATUSES` (az „aktív munka" számláláshoz, folyamatban lévő gyártás): `['Folyamatban', 'Előkészítve', 'Csomagolás alatt']`.

**`STATUS_COLORS`** (oklch háttérszín minden státuszhoz — a soronkénti combobox `SelectTrigger` háttere):

| Státusz | oklch szín |
|---|---|
| Felvéve | `oklch(0.95 0.05 85)` |
| Szünetel | `oklch(0.95 0.05 85)` |
| Kiszállítva | `oklch(0.92 0.08 145)` |
| Kiszállítva/Számlázva | `oklch(0.88 0.12 145)` |
| Csomagolás alatt | `oklch(0.93 0.08 55)` |
| Folyamatban | `oklch(0.90 0.08 155)` |
| Előkészítve | `oklch(0.91 0.08 230)` |
| Javítás alatt | `oklch(0.93 0.08 350)` |
| Elkészült | `oklch(0.88 0.10 145)` |
| **Részben szállítva** | `oklch(0.90 0.10 195)` |

**SZABÁLY:** A státuszháttér a `STATUS_COLORS[order.status] || '#ffffff'` (ismeretlen státusznál fehér). A háttér világos marad sötét módban is, ezért a trigger szövegszíne fixen sötétre kényszerített (`color: oklch(0.22 0.02 265)`), kerete `1px solid oklch(0.88 0.005 250)` — különben a dark-mód világos betűszíne olvashatatlan lenne a világos háttéren.

A `STATUS_OPTIONS` (a soronkénti combobox lenyíló sorrendje) az `OrdersTable`-ben: `Felvéve, Szünetel, Kiszállítva, Kiszállítva/Számlázva, Csomagolás alatt, Folyamatban, Előkészítve, Javítás alatt, Elkészült, Részben szállítva`.

### 6.3 `OrdersTable` — oszlopok

Props: `orders, products?, onEdit(id), onDelete(id), onDuplicate(id), onStatusChange(id, status), selectedIds, onSelectionChange(ids), visibleColumns?, priceLists?, materialEstimateKg?`. `React.memo`-val csomagolva (`OrdersTableImpl` → `OrdersTable`), mert az `App.tsx`-ben a `filteredOrders/products/selectedIds/visibleColumns` mind `useMemo`-zott — így egy másik tab state-frissítése nem rajzolja újra a táblát.

A `COLUMNS` tömb megjelenítési sorrendben (fejléc-név / `id` / rendezhető?). Az első fejléc-cella a „mind kijelölése" checkbox (`w-[50px]`), az utolsó a „Műveletek" (`w-[120px]`). A tényleges 26 adat-oszlop, sorrendben:

| # | Fejléc | `id` | Rendezhető | Cella-tartalom |
|---|---|---|---|---|
| 1 | Vevő | `customer` | igen | `order.customer` (`font-medium`) |
| 2 | Termék neve | `productName` | igen | **élő** `liveProduct?.drawingNumber` (rajzszám!), fallback `order.productName` |
| 3 | Megnevezése | `designation` | igen | **élő** `liveProduct?.productName`, fallback `order.designation` |
| 4 | Megjegyzés | `notes` | **nem** | `order.notes` (truncate, `max-w-[200px]`, `title`) |
| 5 | Pos | `pos` | igen | `order.pos ?? ''` (`text-center font-mono`) |
| 6 | Saját rendelési szám | `ownOrderNumber` | igen | `order.ownOrderNumber` |
| 7 | Anyag | `material` | igen | `order.material` |
| 8 | Vevő rendelési száma | `orderNumber` | igen | `order.orderNumber` (`font-mono text-sm`) |
| 9 | Mennyiség (db) | `amountPc` | igen | `order.amountPc.toLocaleString('hu-HU')` |
| 10 | Aktuális ár (€/db) | `currentUnitPrice` | **nem** | árlistából számolt `currentPerPiece`, 4 tizedes; `title` „Aktuális darabár a vevői árlistából (élő anyagárral)" |
| 11 | Rendelt érték (€) | `currentValue` | **nem** | `currentPerPiece × amountPc`, 2 tizedes; `title` „Aktuális ár × rendelt mennyiség" |
| 12 | Rendelt munkadíj (€) | `currentLaborValue` | **nem** | `laborPerPiece × amountPc`, 2 tizedes, `text-destructive`; `title` „Munkadíj (anyagár nélkül) × rendelt mennyiség" |
| 13 | Rendelés dátuma | `orderDate` | igen | `order.orderDate` |
| 14 | Szükséges szállítási dátum | `requiredDate` | igen | `order.requiredDate` |
| 15 | CMR / Szállítólevél dátuma | `pickupDate` | igen | `order.pickupDate` |
| 16 | Számlázva | `invoiced` | igen | `order.invoiced` |
| 17 | Szállításra kész | `ready` | igen | `order.ready` |
| 18 | Felületkezelés | `surfaceTreatment` | igen | `order.surfaceTreatment` |
| 19 | Dobozok száma | `boxesCount` | igen | `order.boxesCount` |
| 20 | Össz raklapok száma | `palletsCount` | igen | `order.palletsCount` |
| 21 | Össz bruttó súly | `grossWeightKg` | igen | `order.grossWeightKg` |
| 22 | Szükséges anyagmennyiség | `requiredMaterialKg` | igen | `order.requiredMaterialKg` |
| 23 | Tervezett gyártási idő | `plannedProductionHours` | igen | `getPlannedHoursForOrder(order, products)` (számolt) |
| 24 | Szállítólevél | `deliveryNote` | igen | `order.deliveryNote` |
| 25 | CMR | `cmr` | igen | `order.cmr` |
| 26 | Státusz | `status` | **nem** | státusz-combobox (`headClass: min-w-[200px]`) |

**SZABÁLY (élő termékadat):** a Termék neve / Megnevezése oszlop az ÉLŐ termékből (`productById` Map a `products` propból, `order.productId` alapján) olvas, nem a rendelésbe régen bemásolt értékből — így a termék szerkesztése azonnal helyesen látszik a táblában is. Figyelendő a szemantika-csere: a „Termék neve" oszlop valójában a `drawingNumber`-t, a „Megnevezése" a `productName`-et mutatja.

**Oszlop-láthatóság:** `isColumnVisible(id)` → `true`, ha nincs `visibleColumns` prop vagy üres; különben `visibleColumns.includes(id)`. A fejléc és minden cella `isColumnVisible`-lel van körülvéve.

**Rendezés:** fejléc-kattintás → `handleSort(field)`. Ugyanarra a mezőre kattintva `asc`↔`desc` vált, új mezőnél `asc`. String összehasonlítás `localeCompare(_, 'hu')`, szám a különbséggel. A `sortable !== false` fejlécek `cursor-pointer`-ek és kattintásra rendeznek.

### 6.4 Oszlop-rögzítés (pin görgetéskor)

`useKV<string[]>('orders-pinned-columns', ...)` — perzisztens, gépenként. Migráció: első futáskor a régi egy-oszlopos `'orders-pinned-product-column'` (boolean) → ha igaz, `['productName']`.

- Minden fejléc-cellán egy `PushPin` gomb (rögzítetlenül csak hover/fókusz-kor látszik, `opacity-0 group-hover:opacity-100`); kattintás `togglePin(id)` (stopPropagation, hogy ne rendezzen). Rögzített ikon `weight="fill"`, `text-accent`.
- `pinnedVisible` = a rögzített ÉS látható oszlopok megjelenítési sorrendben; `lastPinnedId` az utolsó (kap `pinned-col-last` osztályt, a többi `pinned-col`).
- **Bal-offszet halmozás:** `useLayoutEffect` a rögzített `th[data-col=…]` elemek szélességét méri, és `--pin-l-{id}` CSS-változóként a táblázat-wrapper-re teszi (`acc` összegzés). A cellák `style={{ left: 'var(--pin-l-{id}, 0px)' }}`-t kapnak. `ResizeObserver` követi a szélesség-változást; függőségek: `pinnedVisible.join('|')`, `visibleColumns`, `visibleOrders`. Vízszintes görgetésnél a rögzített oszlopok a bal szélre tapadnak (CSS `.pinned-col`), több oszlop egymás mellé.

### 6.5 Kijelölés, pagináció, összesítő sáv

- **Kijelölés:** fejléc-checkbox `toggleSelectAll()` — ha minden kijelölt, üríti, különben az összes szűrt sort kijelöli. Soronként `toggleSelection(id)`.
- **Soft pagináció:** ha `sortedOrders.length > ORDERS_TABLE_PAGE_SIZE`, elsőre csak az első N sor renderel; alul „Mind mutatása ({db})" gomb (`hasMoreRows`), plusz szöveg „Az első **N** sor látszik a(z) M szűrt rendelésből". `showAll` automatikusan visszaáll `false`-ra, ha a szűrt sorszám a küszöb alá esik. Soronként `VIRTUAL_ROW_STYLE` (`content-visibility: auto`) a gyors festéshez. Zebra: `even:bg-[var(--row-stripe)]`, hover `var(--row-hover)`.
- **Üres állapot:** ha nincs sor → `Package` ikon + „Nincs rendelés" / „Hozzon létre rendeléseket…".
- **Lebegő összesítő sáv** (fixed, alul, `bottom-0`, `z-10`, backdrop-blur): mindig látszik. A `summary` a kijelölt sorokat összesíti (ha van kijelölés), különben a teljes szűrt listát. Fejléc: „`{count} kijelölt`" vagy „`{count} szűrt`". Mezők: `totalAmount` db, `totalBoxes` doboz, `totalPallets` raklap, `totalGrossWeight` bruttó (`toFixed(1) + ' kg'`), `totalRequiredMaterial` anyag, `totalPlannedHours` (`Math.round + ' óra'`), és ha van áras rendelés: `totalValueEur` € rendelt érték (`(x/y áras)` jelöléssel, ha `pricedCount < count`) + `totalLaborEur` € rendelt munkadíj (`text-destructive`).
  - `parseKg`/`parseHours`: az első `[\d.,]+` illesztést veszi, `,`→`.` cserével `parseFloat`. Ezért a `grossWeightKg`/`requiredMaterialKg` szabad-szöveges mezőkből is számol.
  - **Anyag-fedezet SZABÁLY:** ha `materialEstimateKg` szám, kiírja „`/ ~{X} kg készleten ✓/✗`"; zöld (`text-success`) ha `parseFloat(totalRequiredMaterial) <= materialEstimateKg`, különben piros (`text-destructive`). Az árakat `priceByOrderId` Map adja (`pricesForOrder(o, priceLists, buildProductIndex(products))`, élő termék-súllyal).

### 6.6 Soronkénti műveletek

Az utolsó „Műveletek" oszlopban három ghost-gomb: **Szerkesztés** (`Pencil` → `onEdit(id)`), **Duplikálás** (`CopySimple` → `onDuplicate(id)`), **Törlés** (`Trash` → `onDelete(id)`). A státusz-oszlop comboboxa `onValueChange` → `onStatusChange(id, value)`.

### 6.7 `OrdersPanel` — szűrők, tömeges műveletek, dokumentáció

Az `OrdersPanel` (`src/components/panels/OrdersPanel.tsx`) csak prezentációs; minden mutáció a `handle*` propokon át.

**Rendelésállomány összesítő** (`Collapsible`, alapból zárva): fejléc `{total.count} rendelés · {total.totalPc} db`. Kinyitva táblázat státuszonként — a `STATUS_ORDER` sorrend: `Felvéve, Előkészítve, Folyamatban, Szünetel, Javítás alatt, Csomagolás alatt, Elkészült, Részben szállítva, Kiszállítva, Kiszállítva/Számlázva` (a 0-darabos csoportok kiszűrve). Oszlopok: Státusz / Rendelések / Mennyiség (db), lábléc „Összesen".

**Szűrő-sáv** (kártyán):

- **Kapcsolók (`Switch`):** „Kiszállítva elrejtése" (`hideDelivered`), „Kiszállítva/Számlázva elrejtése" (`hideInvoiced`), „Évszám szűrés" (`yearFilterEnabled`). Ha az évszűrés aktív és van `yearOptions`, kiválasztható év-`Badge`-ek (`toggleYear`, aktív = `default` variáns, inaktív = `outline`).
- **Számláló:** jobb oldalt `{filteredOrders.length} / {orders.length} rendelés`.
- **Kereső:** `Input`, placeholder „Keresés (csak aktív sorokban)" → `orderSearchQuery`. **SZABÁLY:** a keresés csak az aktív (nem elrejtett) sorokban keres.
- **Státusz-szűrő `Select`** (`Funnel` ikon), a teljes `SelectItem`-lista: `all` = „Összes státusz", majd `Felvéve, Szünetel, Kiszállítva, Kiszállítva/Számlázva, Csomagolás alatt, Folyamatban, Előkészítve, Javítás alatt, Elkészült, Részben szállítva`.

**SZABÁLY (szűrés — a tényleges `filteredOrders` az `App.tsx`-ben áll össze):** a „Kiszállítva elrejtése" kikapcsolja a `Kiszállítva` státuszú sorokat, a „Kiszállítva/Számlázva elrejtése" a `Kiszállítva/Számlázva` sorokat; ezekkel együtt hat az évszűrés (`orderDate`/`requiredDate` évből) és a `statusFilter`. A szöveges keresés csak a látszó (nem elrejtett) sorokra fut.

**Bal gomb-csoport:**
- „Új rendelés" (`handleNewOrder`).
- **„Expo-Impo" lenyíló** (`DropdownMenu`): „Tömeges Import (.xlsx)" (→ `setOrderBulkImportDialogOpen(true)`); „Import sablon letöltése (.xlsx)" (`downloadOrderImportTemplate`); „Összes rendelés exportálása" (`exportOrdersToExcel(filteredOrders)`); „Kijelölt rendelések exportálása" (csak ha van kijelölés; fájlnév `rendeles_export_kivalasztott_{YYYY-MM-DD}.xlsx`). Minden ág `toast` visszajelzéssel.
- **„Oszlop szűrő" lenyíló:** „Összes oszlop (alapértelmezett)" (→ `setActiveOrderFilterId(null)`) + a mentett `orderColumnFilters` nevei (→ `setActiveOrderFilterId(id)`). A gomb felirata az aktív szűrő neve vagy „Oszlop szűrő".
- „Új szűrő" (`setNewOrderFilterDialogOpen(true)`).
- Ha van aktív szűrő: „Szűrő szerkesztése" (megnyitja az `OrderColumnFilterDialog`-ot `editingFilter`-rel, mentéskor felülírja) és „Szűrő törlése" (`destructive`, kiveszi a listából, `activeOrderFilterId=null`).

**Jobb gomb-csoport (csak ha `selectedOrderIds.length > 0`):**

- **„Dokumentáció készítés" lenyíló** (`DropdownMenu`, `FileText`), tagolt szekciókkal:
  - fejléc (disabled item): „Szállítási dokumentumok"
    - „Szállítólevél készítés" (`Truck`) → `handleExportDelivery()`
    - „CMR (HTML)" (`FileText`) → `handleExportCmr()`
  - fejléc: „Raklap cimke"
    - „Raklap cimke nyomtatás" (`Package`) → `generatePalletLabels(selectedOrders, customers, products, templates)` — a sablonok az `activeTemplates.pallet` szerint előre rendezve
  - fejléc: „Etiketta"
    - „Etiketta nyomtatás" (`Tag`) → `generateBoxLabels(selectedOrders, customers, products, templates)` — az `activeTemplates['box-label']` szerint rendezve
- **„Undo"** (`handleUndoLastAction`) — csak ha van `lastAction` (`LastOrderAction`: `{type:'delete', orders}` vagy `{type:'edit', orderId, before}` vagy `null`).
- **„Státusz váltása ({N})" lenyíló:** minden ág `handleBatchStatusChange(selectedOrderIds, status)` + `toast`. Elérhető célok (ebben a sorrendben, 8 db — figyelendő, hogy hiányzik az `Elkészült` és a `Részben szállítva`): `Felvéve, Folyamatban, Előkészítve, Csomagolás alatt, Kiszállítva, Kiszállítva/Számlázva, Szünetel, Javítás alatt`.
- „Kijelölés törlése" (`setSelectedOrderIds([])`).
- „Kijelölt szerkesztése" — csak ha pontosan 1 kijelölt (`handleEditOrder(selectedOrderIds[0])`).
- „Kijelölt duplikálása" — csak ha pontosan 1 kijelölt (`handleDuplicateOrder`).
- „Kijelöltek törlése ({N})" (`destructive`) → megerősítő `AlertDialog`.

**Törlés-megerősítés (`AlertDialog`):** „Törlés megerősítése" / „Biztos törölni akarod a kijelölt {N} tételt? Ez a művelet nem vonható vissza." (egyes szám külön szöveg). Az `Escape` letiltva (`onEscapeKeyDown preventDefault`). Gombok: „Mégsem" / „Törlés" (`handleDeleteSelectedOrders`).

Az `OrdersTable` bekötése: `orders={filteredOrders}`, `visibleColumns` = az aktív oszlopszűrő `columns`-a (vagy `undefined` = minden oszlop).

### 6.8 Oszlopszűrő-dialógus — `OrderColumnFilterDialog`

Ez az „Oszlopok" választó (látható/összes számláló) a rendelésekhez (megkülönböztetendő a 6.9-beli, dokumentumokra vonatkozó `ColumnFilterManager`-től).

- `AVAILABLE_COLUMNS` (23 elem, `id`/label): `customer` „Customer", `productName` „Termék neve", `designation` „Megnevezése", `notes` „Megjegyzés", `pos` „Pos (pozíció)", `ownOrderNumber` „Saját rendelési szám", `material` „Anyag", `orderNumber` „Vevő rendelési száma", `amountPc` „Amount/pc", `orderDate` „Order date", `requiredDate` „Required delivery date", `pickupDate` „CMR / Szállítólevél dátuma", `invoiced` „Számlázva (x)", `ready` „Szállításra kész", `surfaceTreatment` „Felületkezelés", `boxesCount` „Dobozok száma", `palletsCount` „Össz raklapok száma", `grossWeightKg` „Össz bruttó súly", `requiredMaterialKg` „Szükséges anyagmennyiség", `plannedProductionHours` „Tervezett gyártási idő", `deliveryNote` „Szállítólevél", `cmr` „CMR", `status` „Státusz". (A currentUnitPrice/currentValue/currentLaborValue ár-oszlopok NEM választhatók külön — mindig látszanak.)
- Alapállapot: minden oszlop kijelölve. „Összes kijelölése"/„Összes törlése" kapcsoló (`toggleSelectAll`). Alul számláló: „**{kijelölt} / {összes}** oszlop kiválasztva".
- Cím: „Új Oszlop Szűrő Létrehozása" vagy szerkesztésnél „Oszlop szűrő szerkesztése". Mentés csak nem üres névvel ÉS ≥1 kijelölt oszloppal (`disabled={!filterName.trim() || selectedColumns.length === 0}`). Mentés: `onSave({name, columns})` → az `OrdersPanel` az `orderColumnFilters` KV-listába illeszti (új) vagy felülírja (szerkesztés).
- Az `OrderColumnFilter` alak: `{ id, name, columns: string[] }`.

### 6.9 `ColumnFilterManager` (dokumentum-oszlopok, külön a rendelésektől)

`useKV<ColumnFilter[]>('document-column-filters', [])` — a Dokumentumok listájának oszlopszűrője (nem a rendelés-táblához). `AVAILABLE_COLUMNS` (8, `id`/label): `sequenceNumber` „Sorszám", `type` „Típus", `customer` „Vevő", `orderNumbers` „Rendelések", `orderCount` „Darab", `fileName` „Fájl név", `createdAt` „Export dátum", `actions` „Műveletek". Új szűrőnél név + oszlop-választás kötelező (`toast`-hibák üres névnél / 0 oszlopnál); `ColumnFilter` = `{id: Date.now().toString(), name, columns, createdAt: ISO}`. Lenyílóban „Új szűrő", mentett szűrők listája (hover-törlés `Trash`), aktív szűrőnél „Minden oszlop" visszaállító. Alul „{N} oszlop kiválasztva".

### 6.10 Tömeges import — `OrderBulkImportDialog`

`.xlsx/.xls` beolvasás `XLSX.read` → első munkalap → `sheet_to_json`. Soronként `normalizeRow` + `getField(...)` (több lehetséges fejléc-alias közül az elsőt találja). Fejléc-aliasok mezőnként:

- `customer` ← „Customer" / „Ügyfél" / „Vevő" / „Vevő név"
- `productName` ← „Megnevezése" / „Termék megnevezés" / „Megnevezés" / „Termék név"
- `ownOrderNumber` ← „Saját rendelési szám" / „Saját rendelés" / „Saját rend. szám"
- `orderNumber` ← „Rendelési szám" / „Rendelés szám" / „Rend. szám" / „Order number"
- `orderDate` ← „Order date (year/month/day)" / „Order date" / „Rendelés dátuma" / „Rendelési dátum"
- `pickupDate` ← „Actual pickup date (year/month/day)" / „Actual pickup date" / „Tényleges átvétel" / „Átvétel dátuma" / „Pickup date"
- `ready` ← „Szállításra kész" / „Szállítás kész" / „Ready for shipping" / „Ready"
- `designation` ← „Megjelölés" / „Designation"
- `material` ← „Anyag" / „Alapanyag" / „Material"
- `amountPc` ← „Mennyiség db" / „Mennyiség" / „Amount" / „Darabszám" / „Db" → `parseIntSafe(_, 0, {allowNegative:false})`
- `surfaceTreatment` ← „Felületkezelés" / „Felület kezelés" / „Surface treatment"
- `palletsCount` ← „Össz raklapok száma" / „Raklapok száma" / „Raklap" / „Pallets" → `parseIntSafe`
- `requiredMaterialKg` ← „Szükséges anyag kg" / „Anyag kg" / „Szükséges anyag" / „Required material" → `parseFloatSafe` majd `String(...)` (üresnél `''`)
- `grossWeightKg` ← „Bruttó súly kg" / „Bruttó súly" / „Gross weight" → `parseFloatSafe` → `String` (üresnél `''`)
- `deliveryNote` ← „Szállítólevél" / „Delivery note"
- `status` ← „Status" / „Státusz" / „Állapot" — **SZABÁLY:** hiányzó/üres státusz esetén `'Felvéve'` a default
- `notes` ← „Notes" / „Megjegyzés" / „Megjegyzések" / „Jegyzet"

Minden importált sor `id: generateId()`, `createdAt`/`updatedAt` = most. Eredmény `Partial<Order>[]` → `onImport(orders)`, `toast` „{N} rendelés importálva". A dialógus listázza az elvárt oszlopokat és „Sablon letöltése" gombot ad (`downloadOrderImportTemplate`).

### 6.11 Aloldalak

**Vevők (`VevokPage` → `CustomersPanel`):** vevőtörzs. Props a shellből: `filteredCustomers, orders, customerSearchQuery/setCustomerSearchQuery, setBulkImportDialogOpen, handleNewCustomer, handleEditCustomer, handleDeleteCustomer`. `Customer` mezők: `id, name, language, city, postalCode, street, country, fullAddress, taxNumber, email?, deliveryTemplateId?, cmrTemplateId?, labelTemplateId?, createdAt, updatedAt` — vagyis vevőnként külön dokumentum-sablon köthető (szállítólevél/CMR/etikett).

**Termékek (`TermekekPage` → `ProductsPanel`):** terméktörzs. Kiszámol egy `datasheetProductIds` Set-et (mely termékhez van adatlap). `onOpenDatasheet(id)` → navigál `/rendelesek/termekek/adatlap/{id}`-re. Props: `filteredProducts, orders, productSearchQuery, setProductBulkImportDialogOpen, handleNewProduct/Edit/Delete, handleBulkDeleteProducts, savedTemplates` (etikett-sablonok). `Product` fő mezők: `drawingNumber, productName, material, nestCount, weightPerPiece, cycleTime, postProcessingTime, boxSize, piecesPerBox, boxesPerPallet, articleNumber, warehouse, spruWeight, autoUpdateInventory?, lowStockThreshold?, labelTemplateId?`.

**Adatlap (`AdatlapPage`) — „TERMÉK INFORMÁCIÓS ADATLAP":** egy termékhez (`:productId`) tartozó gyártási adatlap (`ProductDatasheet`). Ha nincs még, a `draft` egy default `ProductDatasheet`-tel indul: `effectiveDate` = ma (`YYYY-MM-DD`), és három előre feltöltött szakasz-tábla.

- Fejléc: cím, alcím `{drawingNumber || productName} — {customer} · {material}`; szerkeszthető `docId` (Azonosító, pl. „MU-7-00-0") és `effectiveDate` (`type=date`, Érvénybelépés); `preparedBy`/`checkedBy`/`approvedBy` (Készítette/Ellenőrizte/Jóváhagyta); **Fotó** feltöltés — `resizeImageToBase64(file, 480)` (arányos átméretezés max 480px, JPEG 0.82, base64 data-URL a `photoUrl`-be).
- **„Gépbeállítási adatok"** (`machineSettings`, oszlopok Paraméter/Érték) — default sorok: Anyaghőmérséklet (°C), Nyomás-alapbeállítás, Dűzni méret, Öntőgép méret, Ellenőrzés = „Óránként".
- **„Öntésellenőrzés"** (`castingChecks`, oszlopok Művelet/Felelős/Mérőeszköz (helye)) — default: „Állandó felügyelet mellett öntés" / „Öntő, gyártásközi ellenőr".
- **„Öntés utáni műveletek"** (`postOperations`, oszlopok Művelet/Helye/Idő) — default sorok: Öntés–Öntöde, Enguszletörés–Válogató dob–„Öntés közben", Koptatás–Mosó, Mosás–Mosó, Szárítás–Szárító.
- **„Végellenőrzés"** (`finalInspection`, textarea) és **„Csomagolási útmutató"** (`packagingInstructions`, textarea).
- A `RowsEditor<T>` egy általános soros szerkesztő (dinamikus oszlopok, sor törlése `Trash`, „Sor" hozzáadás). Mentés `handleSaveDatasheet(draft)` + `toast` „Adatlap mentve." **Nyomtatás** `window.print()` — beépített `@media print` szabályok: A4 portré 12mm margó, minden sidebar/`.no-print` elrejtve, input/textarea keret nélkül 10pt, szakaszok `break-inside: avoid`. Ha a termék nem található: „A termék nem található." + „Vissza a termékekhez".

---

## 7. Szállítólevél / CMR / RÉSZLEGES SZÁLLÍTÁS

Ez az alrendszer a kiválasztott rendelésekből (vagy egyéni címzettnek, rendelés nélkül) **szállítólevelet (SZL)** és **CMR nemzetközi fuvarlevelet** állít elő, kezeli a **részleges szállítást** (db-alapú hátralék + kumulatív státusz), levonja a készletet, majd HTML-t nyit / PDF-et generál a szerveren és `DeliveryNote` rekordot ment.

### 7.1 Adatszerkezetek (`src/lib/types.ts`)

**`ShippedLine`** — egy rendelés rész-szállítmánya EGY jegyen (a MOST elvitt mennyiségek):
```
qtyPc: number            // ezen a jegyen szállított darab
boxes: number | null
pallets: number | null
grossWeightKg: string
```

**`ShippedOverride = Map<string, ShippedLine>`** — `Order.id → rakomány`; ha egy rendeléshez nincs bejegyzés, a rendelés teljes mennyisége kerül a dokumentumra (régi, teljes-szállítás viselkedés).

**`ExtraDeliveryItem`** — kiegészítő / szabad tétel (szerszám/anyag/szabad sor): `{ name: string; quantity: number; unit: 'db' | 'kg'; notes?: string }`.

**`DeliveryRecipient`** — egyéni (vevőtörzsön kívüli) címzett; csak `name` kötelező: `{ name: string; address?: string; city?: string; postalCode?: string; country?: string; taxNumber?: string }`.

**`DeliveryNote`** (a mentett jegy):
```
id: string
type: 'delivery' | 'cmr'
sequenceNumber: string          // SZL0001 / CMR0001
customer: string
orderIds: string[]              // egyéni jegynél []
fileName: string
exportDate: string              // ISO
issueDate?: string              // YYYY-MM-DD, kiállítási dátum
exportData?: Record<string, string|number|null|undefined>[]
extraItems?: ExtraDeliveryItem[]
recipient?: DeliveryRecipient   // egyéni jegynél
shippedQuantities?: Record<string, ShippedLine>  // rész-szállítás: Order.id → ezen a jegyen mennyi ment
createdAt: string
updatedAt: string
```
> **SZABÁLY:** a rendelés hátraléka = `amountPc − Σ(az összes jegy shippedQuantities-e)`. Ha egy jegynek nincs `shippedQuantities`-e, az a jegy a teljes rendelést szállította.

### 7.2 Sorszám-generálás (`helpers.generateDeliveryNoteSequenceNumber(notes, type)`)

Prefix `type==='delivery' ? 'SZL' : 'CMR'`. Csak az **azonos típusú** jegyeket nézi, mindegyik `sequenceNumber`-jét a `/^(SZL|CMR)(\d+)$/` regexszel parse-olja, veszi a max számot, +1, `padStart(4,'0')`. Üres listán `SZL0001` / `CMR0001`.
> **SZABÁLY:** az SZL és CMR sorszám-számláló FÜGGETLEN (külön futó szám típusonként).

### 7.3 Rész-szállítás tiszta matematikája (`src/lib/partialShipment.ts` — unit-tesztelt)

Az App.tsx vékony closure-ökön hívja (a `deliveryNotes` / `orders` / `inventoryTransactions` state-et adva paraméterként). Alias-ok App.tsx-ben: `psShippedForOrder`, `psBacklogForOrder`, `psWithShippedOverride`, `psOrdersToDeductNow`, `psStatusAfterShipping`.

**`shippedForOrder(orderId, notes, orders): number`** — eddig szállított db az ÖSSZES jegyen:
- `n.type === 'cmr'` jegyet KIHAGYJA; `!n.orderIds?.includes(orderId)` jegyet kihagyja.
- ha `n.shippedQuantities?.[orderId]` létezik → `+= sq.qtyPc`; különben (régi jegy) `+= orders.find(id).amountPc || 0`.

> **SZABÁLY:** a **db (qtyPc) a mérvadó egység** a hátralék-számításban (nem a raklap/doboz).
> **SZABÁLY:** `shippedForOrder` = az összes **NEM-cmr** jegy `qtyPc`-jének összege; `shippedQuantities` nélküli (régi) jegy a **teljes `amountPc`**-t jelenti.
> **SZABÁLY:** a **CMR-jegyet KIHAGYJA**, mert minden CMR-export egy szállítólevél-rekordot is létrehoz (`autoCreateDeliveryNoteRecord`), és AZ viszi a valós szállított mennyiséget; a CMR-jegynek nincs `shippedQuantities`-e, így beszámítva teljes szállításként **duplázna** és hamis „Kiszállítva"-t okozna.

**`deductedForOrder(orderId, txns): number`** — készletből eddig levont nettó db (a levonás felső korlátja): a rendeléshez tartozó, **`shiftId` nélküli** tranzakciók közül `out += quantity`, `in −= quantity`, végül `Math.max(0, net)`.
> **SZABÁLY:** a műszakos (`shiftId`-vel bíró) tranzakciókat kihagyja; a kézzel (jegy nélkül) kiszállítottat is helyesen kezeli.

**`backlogForOrder(o, notes, orders): number`** = `Math.max(0, (amountPc||0) − shippedForOrder(o.id))`.
> **SZABÁLY:** túlszállítás esetén sem megy negatívba (0-ra vág).

**`withShippedOverride(ords, shipped): Order[]`** — efemer rendelés-másolatok a dokumentumhoz, ahol a mennyiség-mezők a MOST szállított értékek:
- `shipped == null` → ugyanaz a tömb-referencia (nincs másolás).
- különben minden `o`-ra: ha van `shipped[o.id] = s`, akkor `{ ...o, amountPc: s.qtyPc, boxesCount: s.boxes, palletsCount: s.pallets, grossWeightKg: s.grossWeightKg }`; érintetlen rendelést változatlanul hagy.
> **SZABÁLY:** a dokumentum-sablon így a **részmennyiséget** írja ki (`amountPc`-t olvas), a sablont nem kell módosítani. A VALÓS rendelés `amountPc`-je változatlan marad.

**`ordersToDeductNow(ords, shipped, notes, orders, txns): Order[]`** — a készlet-levonáshoz, `amountPc = a MOST levonandó db`:
- `shipNow = shipped?.[o.id]?.qtyPc ?? backlogForOrder(o)` (ha nincs explicit érték, a teljes hátralék).
- `cap = Math.max(0, (amountPc||0) − deductedForOrder(o.id, txns))`.
- eredmény `amountPc = Math.min(shipNow, cap)`, a `> 0` sorok maradnak.
> **SZABÁLY:** a MOST szállítandót a **készlet-nettó (out−in, műszak nélkül) hátralékára** vágja — nem von le kétszer, sem a rendeltnél többet; a 0 db-osokat kihagyja (nincs duplavonás).

**`statusAfterShipping(o, shipped, notes, orders): OrderStatus`** (jegy-alapú, kumulatív):
- `shipNow = shipped?.[o.id]?.qtyPc ?? backlogForOrder(o)`; `total = shippedForOrder(o.id) + shipNow`.
- `amountPc>0 && total >= amountPc` → `'Kiszállítva'`; `total > 0` → `'Részben szállítva'`; különben `o.status` (változatlan).
> **SZABÁLY:** `o` a VALÓS rendelés (teljes `amountPc`), a `notes` pedig MÉG nem tartalmazza az épp mentett jegyet — ezért `shippedForOrder + shipNow` nem duplázódik. 0 db → státusz változatlan; túlszállítás → `'Kiszállítva'`.

### 7.4 Kiállítás előtti dátum + mennyiség dialógus (`IssueDateDialog.tsx`)

Props: `open`, `type: 'delivery'|'cmr'`, `orders?: Order[]` (üres → egyéni, csak-dátum), `shippedForOrder?: (orderId)=>number`, `onConfirm: (issueDate: string, shipped?: Record<string,ShippedLine>)=>void`, `onClose`.

Viselkedés:
- `issueDate` alap = `todayIso()` (`new Date().toISOString().slice(0,10)`), `<input type="date">`.
- Nyitáskor (`useEffect [open]`) minden rendeléshez `Row` előtöltés: `qty = Math.max(0, (amountPc||0) − shippedForOrder(id))` (**a hátralék**), `pallets/boxes/weight` = a rendelés `palletsCount / boxesCount / grossWeightKg` értéke stringként (null → '').
- Per-rendelés mezők: **Szállított (db)**, **Raklap**, **Doboz**, **Bruttó súly**. Cím: „rendelt: X db · hátralék: Y db".
- Szám-parse: `num()` a `,`-t `.`-ra cseréli; `qty → Math.max(0, Math.round(num))`; `pallets/boxes → intOrNull` (üres → null, egyébként kerekített int); `weight → r.weight.trim()` (string).
- **Túligénylés:** ha `entered > backlog`, a mező `border-warning` + figyelmeztető szöveg („Több, mint a hátralék (Y db) — túlszállítás."), de a **Generálás gomb NEM tiltott**.
- Csak `hasOrders` esetén ad át `shipped`-et (`buildShipped()`), egyéni módban `undefined`.
> **SZABÁLY:** a túligénylés csak **figyelmeztet, de engedi** (a szállítás mehet a hátraléknál nagyobb mennyiséggel is).

### 7.5 Fő folyamat-orkesztráció (`App.tsx`)

Belépési pontok (mind a dátum-dialógust nyitják meg): `handleExportDelivery(idsOverride?)`, `handleExportCmr(idsOverride?)`, a Dokumentumok fülről `handleCreateNoteFromDocuments(type, orderIds)` és egyéni `handleCreateCustomDeliveryNote(recipient, items)`. Kulcs-state: `selectedOrderIds`, `issueDateDialogType`, `pendingCustomNote`, `pendingIssueDate`, `pendingExportType`, és `pendingShippedRef` (`useRef<Record<string,ShippedLine>|null>`).
> A MOST szállítandó mennyiségeket **ref-ben** tartja (`pendingShippedRef`), mert a lánc több ponton (validáció, készlet-dialógus) újra belép, és a `setState` aszinkron lenne.

**`handleIssueDateConfirm(issueDate, shipped?)`**:
1. `pendingShippedRef.current = shipped ?? null`; `setPendingIssueDate(issueDate)`; dialógus zár.
2. Ha `pendingCustomNote` → `executeCustomDeliveryExport(issueDate)` (nincs validáció/készlet).
3. Rendelés-alapon: `validateDeliveryExport` / `validateCmrExport` a kijelölt rendeléseken. Ha `!isValid || warnings.length>0` → `ValidationDialog` nyílik (`pendingExportType` beállítva) és megáll. Continue → `handleValidationContinue` a `pendingExportType` szerint hív `executeCmrExport` / `executeDeliveryExport`-ot a `pendingIssueDate`-tel.
4. Egyébként azonnal `executeDeliveryExport(issueDate)` vagy `executeCmrExport(issueDate)`.

**`executeDeliveryExport(issueDate?)`**:
- `shipped = pendingShippedRef.current`; `selectedOrders` a kijelöltek.
- `effOrders = withShippedOverride(selectedOrders, shipped)` (dokumentumhoz, MOST szállított mennyiségekkel).
- `ordersForDeduction = ordersToDeductNow(selectedOrders, shipped)`.
- Ha nincs levonandó → egyből `actuallyRunDeliveryExport(effOrders, issueDate, shipped)`.
- Különben `deductInventoryForOrders(...)`; ha `failedItems>0 || bármely deductedItem.shortage>0` → készlet-dialógus (`deductionContext='szállítólevél'`), a `pendingPostDeduction` a megerősítés után futtatja `actuallyRunDeliveryExport`-ot. Teljes fedezetnél `commitInventoryDeduction` (csendben), majd export.

**`actuallyRunDeliveryExport(effOrders, issueDate?, shipped?)`** → `exportDeliveryAsHtml(effOrders, …)` `onExportSaved` callbackkel:
- `deliveryNotesApi.add({...deliveryNote, id, sequenceNumber, shippedQuantities: shipped ?? undefined, createdAt, updatedAt})` — **a jegy shippedQuantities-e perzisztálódik**.
- Ha van sorszám, EGY `setOrders`-ben minden érintett rendelésre: `status = statusAfterShipping(o, shipped ?? null)` (a VALÓS `o`-val, teljes amountPc-vel!), `deliveryNote = sequenceNumber`; a státuszváltásról audit (`appendAudit('order', … 'status', {before, after})`).

**`executeCmrExport(issueDate?)`** (a CMR mindig szállítólevelet is szül):
1. `shipped`, `selectedOrders`, `effOrders = withShippedOverride(...)`, `iso = issueDate ?? today`.
2. **`autoCreateDeliveryNoteRecord(effOrders, iso, shipped)`** → új `type:'delivery'` jegy saját `SZL` sorszámmal (`shippedQuantities: shipped`), `getDeliveryHtml(...)` majd `generateAndSavePdf(html, fileName, false)` (letöltés nélkül, csak szerver-mentés). Visszaadja a szállítólevél sorszámát.
3. `exportCmrAsHtml(effOrders, …)` → CMR nyomtatás-ablak + `deliveryNotesApi.add` a CMR-jegyre (`cmrSeq`).
4. `commitOrderFields()` — EGY `setOrders`-ben minden rendelésre: `cmr = cmrSeq`, `deliveryNote = deliveryNoteSeq`, `status = statusAfterShipping(o, shipped)`, + audit.
5. Készletlevonás a szállítólevéllel AZONOS módon (`ordersToDeductNow` → `deductInventoryForOrders`; hiánynál dialógus, a `pendingPostDeduction = commitOrderFields`).
> **SZABÁLY:** az order-mezőket egyetlen `setOrders`-ben commitolja (cmr + deliveryNote + status együtt), mert több párhuzamos PATCH last-write-wins alapon felülírná egymást (versenyhelyzet).
> **SZABÁLY:** `hasExistingShipmentDeduction(orderId)` = van-e már `out` típusú, `shiftId` nélküli tranzakció a rendelésre — hogy ugyanarra a rendelésre egyszer vonjon le készletet.

**`executeCustomDeliveryExport(issueDate)`** (egyéni, rendelés nélkül): `seq = generate…('delivery')`; `getDeliveryHtml([], …, issueDate, items, recipient)` → új ablak + `win.print()` (400 ms késleltetés); `deliveryNotesApi.add` `orderIds:[]`, `recipient`, `extraItems`, `exportData` (a tételekből). Nincs készletlevonás, nincs státuszváltás.

### 7.6 Előnézet / letöltés a Dokumentumok listáról

**`handlePreviewNote(note)`**: `noteOrders = withShippedOverride(orders∈note.orderIds, note.shippedQuantities ?? null)` → CMR-nél `exportCmrAsHtml`, egyéni (`recipient || orderIds.length===0`) esetben `getDeliveryHtml([], …, note.extraItems, note.recipient)` új ablakban, egyébként `exportDeliveryAsHtml`. A `note.sequenceNumber` és `note.issueDate` megőrzött.
> **SZABÁLY:** az előnézet/PDF a jegyen tárolt `shippedQuantities`-t használja, tehát **a dokumentum csak az adott jegy aktuális rakományát mutatja**, nem a teljes rendelést.

**`handleDownloadPdf(note)`**: `noteOrders` ugyanígy override-olva; `getCmrHtml` vagy `getDeliveryHtml` a sablonból; `filename = {CMR|Szallitolevel}_{seq}_{customer-safe}.pdf`. (1) `generateAndSavePdf(html, filename, true)` — a szerver a `PDF_OUTPUT_DIR`-be is menti + letölti. (2) Ha az újragenerálás bukik: `GET /api/v1/pdf-file/{filename}` a **korábban mentett** fájlt tölti le. Mindkettő bukásán toast-hiba.

**`handleEmailNote(note, cc?)`**: `mailto:` az `emailTemplate`-tel; `{{sorszam}}/{{tipus}}/{{Tipus}}/{{vevo}}` behelyettesítés. A `DeliveryNotesTable` sor-ikonja külön szintén `mailto:` linket ad, `disabled`, ha a vevőnek nincs `email`-je.

### 7.7 Dokumentum-sablonok (HTML + Excel)

**`deliveryHtmlTemplate.ts`** — `generateDeliveryHtmlTemplate(orders, customers, products, deliveryNotes, customStyles?, overrideSequenceNumber?, extraItems?, recipient?)`. A4 portré, `@page margin:10mm`, `TemplateStyles` tokenek (primary `#2c5aa0` stb.). Blokkok: „Feladó / Sender" (fix **Magma Kft, H-1211 Budapest, Déli utca 13., HU10368152-2-43**, mai dátum), „Címzett / Consignee" (vevőtörzsből VAGY `recipientToCustomer(recipient)`). Táblázat oszlopok: Saját rendelési szám (`ownOrderNumber`), Vevő rendelési száma (`orderNumber`), Termék név, **Mennyiség (db) = `amountPc`**, Dobozok (`boxesCount`), Raklapok (`palletsCount`), Bruttó súly (`grossWeightKg`); az `extraItems` sorai a rendelés-sorok UTÁN, a rendelés-oszlopok kötőjellel. `tfoot` összegek. Minden szöveg `esc()`-elt (XSS).
- `applyDeliveryTemplateData(...)` a mentett sablon `{{#items}}…{{/items}}` ciklusát és statikus `{{...}}` helyőrzőit tölti (`{{quantity}}=amountPc`, `{{deliveryDate}}/{{issueDate}}` = `issueDate` `hu-HU` formátumban, stb.), CSS-t/margókat injektál.
- `exportDeliveryAsHtml(...)` sablon-választás: (1) vevőhöz rendelt (`customer.deliveryTemplateId`), (2) aktív (`active-templates.delivery`), (3) legelső mentett `type:'delivery'`, (4) beégetett; új ablakot nyit + (ha `!overrideSequenceNumber`) `onExportSaved({type:'delivery', orderIds, exportData, customer, fileName, exportDate, issueDate}, seq)`.
- `getDeliveryHtml(...)` — ablak/DB nélkül csak a HTML-t adja (PDF-hez). **`recipient` esetén mindig a beégetett sablonra megy**, mert a mentett sablon statikus `{{productName}}` helyőrzője (`{{#items}}` ciklus nélkül) elnyelné a szabad tételeket.

**`cmrHtmlTemplate.ts`** — `generateCmrHtmlTemplate(...)`, `applyTemplateData(...)`, `exportCmrAsHtml(...)`, `getCmrHtml(...)` ugyanezzel a 4-lépcsős sablon-választással (CMR-nél a legfrissebb mentett `type:'cmr'`-t `timestamp` szerint rendezi). `DEFAULT_CMR_SETTINGS` (`senderName='Magma Kft'`, `placeOfTakingOver='Budapest, Hungary'`, `senderCountry='Magyarország'`, stb.), a hiányzókat `userSettings: CmrLayoutSettings` felülírja. A klasszikus CMR-mezőrács (1. Feladó, 2. Átvevő, 3–4. átvétel/leadás helye, 16–17. fuvarozó, goods-table: Jel és szám / Vevő rendelési száma / Darabszám=`amountPc` / Csomagolás=„Raklap" / Áru megnevezése+`designation` / Bruttósúly, 13–25. mezők). CMR-nél az `extraItems`/`recipient` NEM támogatott (a nemzetközi fuvaradatok miatt a CMR mindig rendelésből készül).

**`cmrDirectExport.ts`** — `generateCmrDirectExport(...)` ExcelJS-sel programozottan rakja fel a hivatalos CMR-nyomtatvány `worksheet13` celláit (1–29. sor, 11 oszlop, `richText`, betűtípusok), a rendelés-sorok a 16. sortól (`productName`, `amountPc`, „Dobozban", `designation`, `grossWeightKg`), `columns` szélességekkel; `.xlsx` blobként letölt, `onExportSaved({type:'cmr', …}, seq)`.

### 7.8 Új jegy készítése a Dokumentumok fülről (`CreateDeliveryNoteDialog.tsx`)

Két mód. **Rendelésekből:** típus (SZL/CMR) + vevőszűrő + keresés (`stripDiacritics` az `ownOrderNumber/orderNumber/productName`-en) + „kiszállítottak is" kapcsoló (`isDelivered`); checkbox-kijelölés → `onCreate(type, [...selected])` = `handleCreateNoteFromDocuments`. **Egyéni:** `DeliveryRecipient` (csak `name` kötelező) + tétellista (készletből `addFromInventory` `unitOf(inv)` egységgel, vagy „Szabad sor"; mennyiség STRING a tizedesekhez, kiállításkor `parseFloatSafe(...,{allowNegative:false})`) → `onCreateCustom(recipient, items)` = `handleCreateCustomDeliveryNote`.
> **SZABÁLY:** egy szállítólevél egy vevőé — az első kijelölt rendelés rögzíti a vevőt; vegyes vevő (`mixedCustomers`) esetén a „Tovább" gomb tiltott.

### 7.9 Lista + PDF-szerver

`DeliveryNotesTable.tsx` (a `SzallitasPage` és `SzallitolevelPage`/`DocumentsPanel` használja): statisztika-kártyák, típus/dátum/szöveg szűrők, `orderById` Map az O(1) rendelésszám-feloldáshoz, soronként: Részletek, Előnézet+szerkesztés (`ExportEditDialog`), Kiegészítő tételek (`onEditExtraItems`, badge a darabszámmal), **PDF** (`onDownloadPdf`), Excel újra-letöltés (`handleReExport`, teljes mezőkészlet `type` szerint), Email (`mailto`), Törlés.

Szerver: `POST /api/v1/generate-pdf` (`{html, filename}`, `tryAuth`) — Chromium-mal PDF-et generál (`generatePdfBuffer`), path-traversal ellen `path.basename(...).replace(/[^a-zA-Z0-9_\-. ]/g,'_')` + `.pdf` kiterjesztés, ha `PDF_OUTPUT_DIR` env be van állítva, oda is `writeFileSync`-eli (nem fatális hibával), majd `application/pdf` attachmentként visszaadja. `GET /api/v1/pdf-file/:filename` a `PDF_OUTPUT_DIR`-ből szolgálja ki a korábban archivált fájlt (tartalék). A kliens `generateAndSavePdf(html, filename, download)` (`pdfService.ts`) a `pp_session` cookie-t Bearer tokenként is átadja; `download` esetén blobot tölt le.

---

## 8. Gyártás alrendszer

A Gyártás alrendszer az élő termelés rögzítését, a gépütemezést, a gépnyilvántartást, a karbantartást és a gyártás-előzményeket fedi le. Minden nézet prop-vezérelt (nincs közvetlen DB-elérés a komponensekben); az adat az `AppShell` context-ből (`useAppShell()`) érkezik, a mutációk az `App.tsx` handler-jein keresztül futnak, amelyek `useServerCrud` hookokkal perzisztálnak a REST `/api/v1` végpontokra és SSE-vel szinkronizálnak.

### 8.1 Komponens-hierarchia és route-ok

- `GyartasPage` (`/gyartas`) → `MaterialPanel` (compact, felül) + `ProductionPanel`. A `ProductionPanel` `isMobile` alapján `MobileProductionView` (érintő) vagy `ProductionView` (asztali) között vált. `isOperator = auth.user?.role === 'operator'`.
- `TervezesPage` (`/gyartas/tervezes`) → `ProductionPlanningView` (gépütemezés drag&drop).
- `ElozmenyekPage` (`/gyartas/elozmenyek`) → `ProductionHistoryView` (műszak-táblázat).
- `GepekPage` (`/gyartas/gepek`) → `MachinesPanel` (gépek listája + tervezett munkák).
- `KarbantartasPage` (`/gyartas/karbantartas`) → `MaintenanceView` (lazy-load).

`ProductionPanel` propjai: `isMobile`, `isOperator?`, `orders`, `products`, `productionShifts`, `productionDefects`, `machines?`, `materialSlot?: ReactNode`, és handlerek: `handleStatusChange(id, status)`, `handleEditOrder(id)`, `handleSaveShift(shift)`, `handleDeleteShift(id)`, `handleUpdateOrderNotes(orderId, notes)`, `handleSaveDefect(defect)`, `handleDeleteDefect(id)`. A null/undefined kollekciókat `|| []`-ra normalizálja átadás előtt.

### 8.2 Adatmodellek

**OrderStatus** (union): `'Felvéve' | 'Szünetel' | 'Kiszállítva' | 'Kiszállítva/Számlázva' | 'Csomagolás alatt' | 'Folyamatban' | 'Előkészítve' | 'Javítás alatt' | 'Elkészült' | 'Részben szállítva'`.

**Product** releváns mezői: `id`, `customer`, `drawingNumber` (rajzszám), `productName` (terméknév), `nestCount: string` (fészekszám), `cycleTime: string` (ciklusidő mp/db), `warehouse`, `autoUpdateInventory?: boolean` (leírás: „Automatikus készletfrissítés műszakrögzítéskor (lövésszám × fészekszám)"), `lowStockThreshold?: number`.

**ProductionShift** — egy nap–egy műszak–egy rendelés kombináció:
- `id: string`, `orderId: string`
- `date: string` (YYYY-MM-DD)
- `shift: 'de' | 'du'` (délelőtt / délután)
- `shotsCount: number` — a műszak lövéseinek száma (vég − kezdő számlálóállás)
- `producedQuantity: number` — kalkulált gyártott darab a rögzítés pillanatában: `shotsCount × nestCount`
- `notes: string`, `userId?: string`
- `endShotsAbsolute?: number` — abszolút vég lövésszám (a számláló állása a műszak végén); a következő műszak kezdő értékének auto-kitöltéséhez
- `machineId?: string`, `createdAt: string`, `updatedAt?: string`

**ProductionDefect** (selejt) — külön entitás a műszaktól:
- `id`, `orderId`, `shiftId?` (opcionális műszak-hivatkozás)
- `quantity: number` (selejt darabban), `reason: string` (indok), `date: string` (YYYY-MM-DD)
- `userId?`, `createdAt`, `updatedAt`

**ProductionLog** (naplóbejegyzés): `id`, `productId?`, `orderId`, `action: string`, `notes: string`, `userId?`, `createdAt`.

**Machine**: `id`, `name`, `serialNumber`, `type`, `capacity`, `notes`, `photoUrl?`, `oils?: MachineItem[]`, `accessories?: MachineItem[]`, `repairs?: MachineRepair[]`, `createdBy?` (jogosultsághoz), `createdAt`, `updatedAt`.
- `MachineItem`: `id`, `name`, `drawingNumber`, `quantity`, `unit`, `source`, `notes`, `createdAt`.
- `MachineRepair`: mint MachineItem + `date`, `status: 'tervezett' | 'elvégzett'`.

**MachineMaintenance** (ütemezett karbantartás, külön szerver-tábla): `id`, `machineId`, `type: 'scheduled' | 'repair' | 'inspection'`, `description`, `performedAt` (YYYY-MM-DD, üres=még nem), `nextDueAt` (YYYY-MM-DD, üres=nem ismétlődő), `cost: string`, `performedBy: string`, `createdAt`, `updatedAt`.

**MachinePlanningAssignment**: `id`, `machineId`, `orderId`, `position: number` (0-alapú sorrend a gépen belül), `plannedHoursOverride: string`, `assignedAt`, `createdAt`, `updatedAt`.

**MachinePlanningLogEntry**: `id`, `machineId`, `orderId`, `action: 'assigned' | 'removed' | 'moved'`, `productName`, `designation`, `ownOrderNumber`, `customer`, `userName`, `timestamp` (a UI `.timestamp.slice(0,16)`-ot használ).

### 8.3 Darabszám-képlet és a lövésszám kezelése

A gépkezelő nem darabot ír be, hanem a fröccsöntő gép abszolút **lövésszámláló**-jának állását a műszak elején (Kezdő) és végén (Vég).

- **Műszak lövései:** `shotsNum = Math.max(0, endNum − startNum)`.
- **Gyártott darab:** `producedQuantity = Math.max(0, Math.round(shotsNum × nestCount))`, ahol `nestCount = max(1, parseFloatSafe(product?.nestCount, 1, {allowNegative:false}))`. Ha nincs termék vagy nincs fészekszám → nestCount 1, a darab a lövésszámmal egyenlő.
- **SZABÁLY:** A műszak csak akkor menthető, ha `endShots` ki van töltve ÉS `shotsNum > 0` (a Vég lövésszámnak nagyobbnak kell lennie a Kezdőnél); egyébként toast-hiba, mentés blokkolva.
- **SZABÁLY (folytonos számláló):** új műszaknál a Kezdő lövésszám auto-kitöltése az adott (dátum, műszak) ELŐTTI kronológiailag legutolsó műszak `endShotsAbsolute` értéke (`previousShiftFor`); ha nincs korábbi műszak, üres/0. A gépkezelő átírhatja.
- **Vég lövésszám JAVASLAT:** `Kezdő + SUGGESTED_SHIFT_SHOTS` (konstans `SUGGESTED_SHIFT_SHOTS = 1440`). A javaslat a Kezdő változásait követi, amíg a kezelő kézzel bele nem ír (`endEdited` flag után nem írja felül); szerkesztésnél (`editingId`) sosem javasol.
- **SZABÁLY (abszolút shift-end):** mentéskor `endShotsAbsolute = round(endNum)` tárolódik. Szerkesztéskor a Kezdő visszaszámítása `endShotsAbsolute − shotsCount`; ha egy régi műszakon nincs `endShotsAbsolute`, a Kezdő 0-nak, a Vég `shotsCount`-nak vétetik.
- **SZABÁLY (duplikátum-tiltás):** ugyanarra a (rendelés, dátum, műszak) hármasra csak egy rögzítés lehet — ha már van (más id-vel), a mentés hibát dob, a meglévőt kell szerkeszteni/törölni.

`currentShiftNow(now)`: 14:00 előtt `'de'`, utána `'du'` — a gyorsrögzítő ezt tölti elő.

### 8.4 Élő gyártás nézet — `ProductionView`

Propjai: `orders`, `products`, `shifts`, `onStatusChange`, `onEdit`, `onSaveShift`, `onDeleteShift`, `defects?`, `onSaveDefect?`, `onDeleteDefect?`, `userId?`, `machines?`, `isOperator?`.

- **Szűrők perzisztálva:** `useKV('production-filters', {q, priority})` — keresés (termék/vevő/rendelésszám/saját szám, kisbetűsítve, `searchOrders`) és prioritás (`'all' | 'urgent' | 'normal'`, `filterByPriority`: `urgent` = ≤7 nap a határidőig). Rendezés `sortByDueDate` (növekvő határidő, üres a végére).
- Csak az aktív gyártási státuszú rendelések jelennek meg (`filterProductionOrders` → `ACTIVE_PRODUCTION_STATUSES = ['Felvéve','Folyamatban','Előkészítve','Javítás alatt','Szünetel','Elkészült']`). A kiszállítottak nem.
- **Szekciók** (`groupOrdersByStatus`): Folyamatban (inProgress), Felvéve (pending), Előkészítve (ready), Szünetel (paused), Javítás alatt (repair), Elkészült (done) — mindegyik saját accent-színnel és darabszám-badge-dzsel.

**`getStatusColor(status)` — pontos színleképzés:**
- `'Felvéve'` → `bg-muted text-muted-foreground`
- `'Folyamatban'` → `bg-accent text-accent-foreground`
- `'Előkészítve'` → `bg-success text-success-foreground`
- `'Szünetel'` → `bg-warning text-warning-foreground`
- `'Javítás alatt'` → `bg-destructive text-destructive-foreground`
- `'Elkészült'` → `bg-green-700 text-white`
- `'Részben szállítva'` → `bg-teal-600 text-white`
- default → `bg-muted text-muted-foreground`

`getStatusIcon`: Felvéve=Clock, Folyamatban=PlayCircle, Előkészítve=CheckCircle, Szünetel=PauseCircle, Javítás alatt=Wrench, Elkészült=CheckFat, egyéb=Package.

**Prioritás-badge** (`getPriorityBadge`): határidőig hátralévő nap = `ceil((requiredDate − ma)/nap)`. `<0` → Info-gomb (részletek); `≤3` → piros „Sürgős"; `≤7` → warning „Fontos"; egyébként semmi.

**Kártya bal-szegély szín** (`URGENCY_BORDER` a `deadlineUrgency` alapján): `late`/`urgent` (≤3 nap vagy késés) → `border-l-destructive`, `soon` (≤7 nap) → `border-l-warning`, `normal` → `border-l-success`.

**Rendelés-kártya tartalma:** terméknév (46px), vevő, rendelésszám, saját szám, mennyiség; **gyártási haladás** — `producedQty = Σ shift.producedQuantity`, `progress = min(100, round(producedQty/amountPc*100))`, progress-bar + „N műszak · M lövés"; határidő; tervezett óra (`getPlannedHoursForOrder`). Két gomb: „Munkafelvétel" (megnyitja a `QuickShiftEntryDialog`-ot mai dátum + `currentShiftNow`-val) és „Gyártás" (megnyitja a `ProductionDetailDialog`-ot). Hiányzó műszak esetén warning-badge a darabszámmal.

**Mai összesítő sáv** (csak ha `!isOperator`): mai lövések (`Σ shotsCount` a mai dátumú műszakokban), mai darab (`Σ producedQuantity`), mai selejt (`Σ defect.quantity`, ha >0 piros), aktív gépek ma (`new Set(machineId)` mérete). A mai szűrés `date === new Date().toISOString().slice(0,10)`.

**Rendelésállomány összesítő** (nyitható táblázat): termékenkénti aggregálás (`productId || productName` kulcs) — rendelt db, szükséges anyag (kg, `order.requiredMaterialKg`), kalkulált idő (`getPlannedHoursForOrder` óra→óra/perc). Rendezés db szerint csökkenő; összesen-sor ha >1 termék.

**Hiányzó műszak banner:** `ShiftValidationBanner` a `detectMissingShifts` eredményével; egy elemre kattintva `QuickShiftEntryDialog` nyílik előre kitöltött dátummal/műszakkal.

### 8.5 Gyártási műszakok ablak — `ProductionDetailDialog`

Egy rendelés összes műszakát listázza + új/meglévő műszak rögzítése/szerkesztése, selejt kezelése, gyártásvezérlés.

**Összesítő kártyák:** Összes lövés (`Σ shotsCount`), Gyártott darab (`Σ producedQuantity`), Fészekszám (`nestCountNum`), Selejt db (`Σ orderDefects.quantity`, >0 esetén destructive kiemelés).

**Műszak-szerkesztő form** (csak `editingId` esetén jelenik meg; új műszakot a kártya gyorsrögzítője vesz fel): Dátum (`max = ma`), Műszak (de/du select), Gép (a `machines` listából, `'none'` = nincs), Kezdő → Vég lövésszám (nagy `NumberStepper` mezők), kalkuláció-előnézet (`endNum − startNum = shotsNum lövés`; `shotsNum × nestCount = producedPreview db`), Megjegyzés. Tableten (`useIsTouch`) a lövésszám-mezők `inputMode='none'`, helyettük saját `TouchNumpad`.

**`handleSubmit`** felépíti a `ProductionShift`-et: `shotsCount = round(shotsNum)`, `producedQuantity = producedPreview`, `endShotsAbsolute = parseInt(endShots)`, `machineId = machineId || undefined`, `createdAt` megőrizve szerkesztéskor. Meghívja `onSaveShift`-et, majd resetel.
- **SZABÁLY (auto-completion popup):** ÚJ műszak mentése után, ha `order.amountPc > 0`, státusz nem `'Elkészült'`, és `totalProduced + producedPreview ≥ amountPc`, egy megerősítő popup ajánlja fel az Elkészült státuszra váltást (`onStatusChange(order.id, 'Elkészült')`).

**Rögzített műszakok táblázat:** dátum szerint csökkenő (egy napon belül de a du előtt), oszlopok: Dátum, Műszak (badge), Gép (`machines.find(...).name`), Lövés, Darab, Megjegyzés, Szerk./Törlés. Törlés `confirm`-mel.

**Gép auto-előtöltés:** `lastMachineIdForProduct(order, orders, shifts)` — a termék (`productId`) alapján az ÖSSZES rendelés műszakai közül a kronológiailag legutolsó `machineId`; ha nincs productId, csak az aktuális rendelés műszakait nézi.

**Selejt szekció** (ha `onSaveDefect` átadva): „Selejt rögzítése" gomb → `DefectEntryDialog`; a rendeléshez tartozó selejtek listája (dátum, mennyiség, indok, Szerk./Törlés). A dialógusnak átadott `maxQuantity = max(0, totalProduced − totalDefects + (editingDefect?.quantity ?? 0))`.

**Gyártásvezérlő gombok** (ha `onStatusChange` átadva) — három gomb, mindegyik státuszt állít:
- „Gyártás indítása" (zöld) → megnyitja a gép-kiválasztó dialógust; ha már Folyamatban, csak toast. Folyamatban állapotban a gomb helyén „Gyártás Elkészült" (kék) → `'Elkészült'`.
- „Szünetelés" (borostyán) → `'Szünetel'`.
- „Leállítás" (palaszürke) → ha `amountPc > 0 && totalProduced ≥ amountPc` akkor `'Elkészült'`, egyébként `'Előkészítve'`.
- **SZABÁLY:** ha a rendelés már a célstátuszban van, csak info-toast, nincs változtatás.

**Gyártás indítása / gépütemezés-egyeztetés:** kattintáskor `GET /api/v1/machine-planning`, kikeresi a rendeléshez tartozó `MachinePlanningAssignment`-et.
- Ha nincs hozzárendelés → figyelmeztetés (rendeld hozzá a Gyártástervezőben), majd sima „Indítás" → `'Folyamatban'`.
- Ha a rendelés `position > 0` (nem első a gépen) → két opció: „Indítás (sorrend marad)" vagy „Élre + Indítás". Utóbbi `PUT /api/v1/machine-planning/reorder` hívással az adott gép assignmentjeit úgy rendezi, hogy ez legyen elöl, majd `'Folyamatban'`-ra vált.

### 8.6 Gyors műszakrögzítő — `QuickShiftEntryDialog`

A kártya „Munkafelvétel" gombjáról és a hiányzó-műszak bannerből nyílik, adott dátum + műszak előre kitöltve (a dátum módosítható). Kezdő/Vég lövésszám + gép + megjegyzés; ugyanaz a `shotsNum`/`producedPreview` képlet és 1440-es javaslat. Ha a választott (dátum, műszak) párra MÁR van rögzítés → azt tölti be szerkesztésre (`editingId`). Ha még egy műszak sincs → Kezdő 0. Mentéskor `endShotsAbsolute = round(endNum)` mindig kitöltve. Érintőn saját numpad (kalkulátor-logika: első leütés felülír).

### 8.7 Selejt-dialógus — `DefectEntryDialog`

Bevitel: Dátum (`max = ma`, alap ma), Mennyiség (db), Indok/megjegyzés. Validáció:
- `qtyNum > 0` (különben hiba),
- **SZABÁLY:** ha `maxQuantity` megadva és `qtyNum > maxQuantity` → tiltva („a selejt nem haladhatja meg a gyártott mennyiséget"; a felső korlát = gyártott össz − többi selejt),
- indok kötelező.

Mentéskor `quantity = round(qtyNum)`, `reason = reason.trim()`; új id `generateId()`, szerkesztésnél megőrzi `id`/`shiftId`/`createdAt`/`userId`.

### 8.8 Műszak-mentés automatika — `App.tsx` `handleSaveShift`

A rögzítés pillanatában a következők futnak (sorrendben):

1. **Túltermelés szétosztás (`splitOverProduction`):** csak ÚJ műszaknál. `producedBefore = producedForOrder(orderId, allShifts kivéve ez)`. Ha a rendelés túltöltődik és van következő azonos termékű, nem-végleges, nem-kész rendelés (`nextSameProductOrder`), a felesleg-lövések oda kerülnek — a `cappedShift` a hiányig vágva, a `rolloverShift` a maradékkal, folytonos `endShotsAbsolute`-tal.
2. `shiftsApi.replace(shift)` (meglévő) vagy `shiftsApi.add(shift)`. `qtyDelta = shift.producedQuantity − (existing?.producedQuantity ?? 0)`.
3. **SZABÁLY (készlet-átvezetés):** ha van rendelés és `qtyDelta !== 0` → `applyProductionShiftToInventory(shift, order, product, qtyDelta)` a legyártott darabot **bevétként (type `'in'`)** átvezeti a készletbe. Megjegyzés a kódban: az átvezetés MINDIG fut, ha van rendelés és a mennyiség változott — a `Product.autoUpdateInventory` DB-mezőre a jelenlegi kód NEM támaszkodik (default false volt, ami minden meglévő terméknél letiltotta volna), a típus-szintű szerződés viszont továbbra is úgy szól, hogy az `autoUpdateInventory` bekapcsolt terméknél a legyártott db a készletbe bevételként átvezetődik.
4. Rollover műszak esetén ugyanígy `shiftsApi.add(rolloverShift)` + készlet-átvezetés a következő rendelésre.
5. **Auto-státusz** (`autoStatusForShift`): a rendelés `totalA = producedBefore + shift.producedQuantity` alapján — ld. 8.9. A rolloverre is (`totalB`).
6. `ProductionLog` + audit-bejegyzés (`appendAudit('shift', …)` a mezőnkénti diffel).

**`applyProductionShiftToInventory(shift, order, product, delta, isDelete=false)`** — készlet-delta átvezetés:
- Készlet-azonosítók: `productId = product?.id ?? "order-prod::<customer>::<productName>"`, `inventoryName = product?.productName || order.designation || order.productName`, `drawingNumber = product?.drawingNumber || order.productName || order.designation || ''`, `customer`, `warehouse`, `nestCount = product?.nestCount || '1'`.
- **Háromszintű tétel-keresés (szigorú sorrend, üres-string false-positive nélkül):** 1) `productId` egyezés; 2) rajzszám+vevő (csak ha rajzszám nem üres); 3) terméknév+vevő (csak ha nincs rajzszám).
- Meglévő tétel: `quantity = max(0, round(quantity + delta))`, `totalShots = max(0, round(totalShots + (isDelete ? −shotsCount : shotsCount)))`, hiányzó azonosítók feltöltése.
- **SZABÁLY:** ha nincs tétel és `delta ≤ 0` (törlés/visszavonás, nincs mihez) → nem hoz létre újat. `delta > 0`-nál új `InventoryItem` jön létre (`quantity = round(delta)`, `totalShots = round(shotsCount)`).
- Ha van érintett tétel → `InventoryTransaction` (`type: delta ≥ 0 ? 'in' : 'out'`, `quantity: abs(delta)`, `shiftId`, `orderId`, `notes: "Gyártás (…lövés)"` vagy törléskor „Műszak visszavonva").

**`handleDeleteShift`:** `qtyDelta = −producedQuantity` (fordított delta → visszavonás), `shiftsApi.remove`, majd `applyProductionShiftToInventory(existing, …, isDelete=true)` a készletet és a `totalShots`-ot csökkenti; napló + audit `'delete'`.

### 8.9 Státusz-automatika — `productionAutomation.ts`

- `FINAL_STATUSES = ['Kiszállítva', 'Kiszállítva/Számlázva', 'Javítás alatt']` — az automatika ezeket SOSEM írja felül.
- `producedForOrder(orderId, shifts)` = `Σ producedQuantity` az adott rendelésre.
- **`autoStatusForShift(order, producedTotal)`** (`producedTotal` = a mentés UTÁNI teljes gyártott db) — új státusz vagy null:
  - **SZABÁLY:** ha státusz FINAL → `null` (nincs változás).
  - **SZABÁLY:** ha `amountPc > 0 && producedTotal ≥ amountPc` → `'Elkészült'` (ha nem az már).
  - **SZABÁLY:** ha `producedTotal > 0` → `'Folyamatban'` (ha nem az már). (Azaz vég lövésszám beírása → Folyamatban.)
  - egyébként `null`.
- **`ordersToAutoPause(orders, shifts, todayISO, cal)`:** minden `'Folyamatban'` rendelésre, amelynek van műszaka, az utolsó műszak-dátum és ma KÖZÖTT `workdaysBetween ≥ 2` munkanap → átállítandó `'Szünetel'`-re. **SZABÁLY:** műszak nélküli rendelést nem érint. Az `App.tsx` egy `useEffect`-ben az `orders`/`productionShifts`/`workCalendar` változásakor `handleBatchStatusChange(toPause, 'Szünetel')`-t hív.
- `workdaysBetween(fromISO, toISO, cal)`: szigorúan a két dátum KÖZÖTT (végpontok nem számítanak), csak `isWorkday` napok (munkanaptár + magyar ünnepek).
- `nextSameProductOrder(current, orders)`: a következő azonos termékű (elsődlegesen `productId`, fallback `productName`), nem-végleges és nem `'Elkészült'` rendelés, határidő szerint növekvő rendezésben az első.
- **`splitOverProduction({shift, order, producedBefore, nest, nextOrder, newId, nowISO})`:**
  - Feltétel: van `nextOrder`, `shift.endShotsAbsolute != null`, `nest > 0`, `neededDb = amountPc − producedBefore > 0`, és `shift.producedQuantity > neededDb` (van túltermelés).
  - `shotsForA = min(shotsCount, ceil(neededDb / nest))`, `shotsForB = shotsCount − shotsForA` (ha ≤0 → null).
  - `cappedShift`: `shotsCount = shotsForA`, `producedQuantity = shotsForA × nest`, `endShotsAbsolute = startAbs + shotsForA` (folytonos vágás).
  - `rolloverShift`: új `id`, `orderId = nextOrder.id`, `shotsCount = shotsForB`, `producedQuantity = shotsForB × nest`, `endShotsAbsolute = endAbs` (a számláló folytonos marad), a jegyzetbe „Átvezetve: … felesleg".

### 8.10 Selejt-kezelés és selejt-arány

**`handleSaveDefect(defect)`** (`App.tsx`): `defectsApi.replace/add`; a készlet-delta `delta = −(newQty − oldQty)` (kivét → negatív; szerkesztésnél csak a különbség), `applyDefectToInventory(defect, order, product, delta, note)`.
- **SZABÁLY (selejt→készlet):** a selejt darabban van rögzítve (NINCS lövés×fészek átszámítás). Rögzítéskor a mennyiség kivétként (type `'out'`) levonódik a készletből; szerkesztésnél a különbség; törléskor (`handleDeleteDefect`) `+quantity` visszavétel (type `'in'`). Ugyanaz a háromszintű tétel-keresés, mint a gyártásnál; nem hoz létre tételt 0 készlettel kivétre.
- Napló + audit minden ágra (`'defect'` entitás, create/update/delete).

**Selejt-arány** (`calculateProductionKPIs`, `helpers.ts`): 7 napos ablak napi bontásban. `weekProduced = Σ napi produced`, `weekDefects = Σ napi defects`, `todayProduced`, és `defectRate = weekProduced > 0 ? round(weekDefects/weekProduced × 100 × 10)/10 : 0` (egy tizedesre kerekített százalék). A napi `produced` a műszakok `producedQuantity`-jából, a `defects` a `ProductionDefect.quantity`-ból aggregálódik dátum szerint.

### 8.11 Hiányzó műszak detektálás — `shiftValidation.ts`

`MissingShift = { orderId, customer, productName, date, shift }`. `detectMissingShifts(orders, shifts, {includeWeekends?, calendar?})`:
- **SZABÁLY:** csak `'Folyamatban'` rendeléseket vizsgál, az elmúlt `LOOKBACK_DAYS = 7` napra (a mai nap NEM számít), és csak `isWorkday` napokra (hétvége/ünnep nem álriaszt; `includeWeekends` visszamenőleges kapcsoló minden napot munkanapnak vesz).
- A rendelés gyártás-kezdete = a legkorábbi műszak-dátuma (`buildProductionStartDates`). **SZABÁLY:** ha egy rendeléshez még nincs egyetlen műszak sem, nincs hiányjelzés (a gyártás nem indult). A kezdődátum előtti napok kimaradnak.
- Minden nap MINDKÉT műszakára (de, du) néz; a hiányzókat gyűjti. Rendezés: legújabb dátum előre, azon belül de → du, majd vevő szerint.
- `countMissingShiftsForOrder(orderId, missing)`: a rendelés hiányzó műszakainak száma (kártya-badge). `shiftLabel(shift)`: `'de' → 'Délelőtt'`, `'du' → 'Délután'`.

### 8.12 Segédfüggvények — `productionHelpers.ts`

- `fmtInt(n)`: egész, hu-HU ezres elválasztóval (`useGrouping: true`).
- `findProductForOrder(order, products)`: 1) erős referencia `order.productId`; 2) fallback vevő + (rajzszám↔`productName` / terméknév↔`designation` / régi név-név) egyezésre. (Adatmodell: `order.productName` = rajzszám, `order.designation` = terméknév.)
- `filterProductionOrders`, `searchOrders`, `filterByPriority`, `sortByDueDate`, `buildShiftsByOrder` (Map orderId→shifts[]), `groupOrdersByStatus`, `deadlineUrgency`/`URGENCY_BORDER`, `currentShiftNow`, `SUGGESTED_SHIFT_SHOTS = 1440`, `previousShiftFor`, `lastMachineIdForProduct`.
- `getPlannedHoursForOrder(order, products)` (`orderService.ts`): dinamikusan a termék ciklusidejéből/fészekszámából, `computePlannedProductionHours(amountPc, undefined, cycleTime, nestCount)` = `((rendelt × ciklus)/fészek + beállítás×60)/3600` óra; termék hiányában az `order.plannedProductionHours`.

### 8.13 Gyártástervezés — `ProductionPlanningView`

Gépütemezés drag&drop kártyákkal. Propok: `machines`, `orders`. Szerkesztés csak `admin` szereppel (`useHasRole('admin')`); egyébként „Megfigyelő mód".
- A nézetben megjelenő gépek halmaza `useAppSetting('planningSelectedMachines', [])`-ben perzisztálva; `MachineSelector` ad hozzá/vesz el.
- Minden gépkártya (`MachineCard`) a hozzárendelt rendeléseket `position` szerint sorrendben mutatja (sorszám, vevő, termék/megnevezés, mennyiség, határidő, óra→műszakszám = `ceil(óra/8)`), összes óra (`totalHours` = `plannedHoursOverride || order.plannedProductionHours`).
- **SZABÁLY (megjelenítési szűrő):** `'Elkészült'`, `'Kiszállítva'`, `'Kiszállítva/Számlázva'` státuszú rendelések nem jelennek meg sem a gépeken (`activeAssignments`), sem a „Nem hozzárendelt" táblázatban.
- Drag&drop: nem hozzárendelt táblázatból gépre; gépen belüli átrendezés (`reorder` → `PUT /machine-planning/reorder {orderedIds}`); gépről a táblázatra visszahúzva eltávolít. Optimista UI (temp id), majd `POST /machine-planning` a valódi id-vel. SSE `subscribeSSE(['order'])` frissíti a hozzárendeléseket státuszváltáskor.
- „Nem hozzárendelt rendelések" táblázat: keresés + rendezés (`ownOrderNumber`/`customer`/`productName`/`amountPc`/`requiredDate`/`status`).
- Gépenkénti `LogPanel`: `GET /machine-planning-log/:machineId` — assigned/removed/moved bejegyzések.

**Backend route-ok** (`apps/api/src/routes/planning.ts`, mind `/api/v1` alatt, mutációk `preHandler: [tryAuth]`): `GET /machine-planning`, `POST /machine-planning`, `PUT /machine-planning/reorder`, `PUT /machine-planning/:id`, `DELETE /machine-planning/order/:orderId`, `DELETE /machine-planning/:id`, `GET /machine-planning-log`, `GET /machine-planning-log/:machineId`, `POST /machine-planning-log`. Az `App.tsx` `'Elkészült'` státuszra váltáskor automatikusan `DELETE /machine-planning/order/:id`-t hív (leveszi a tervezőből).

### 8.14 Gépek — `MachinesPanel`

Két tab: „Gépek listája" (`SimpleListView<Machine>`) és „Tervezett munkák" (`MachinePlanningListView`). Gép-oszlopok: Név (kötelező), Gyári szám, Típus, Befogókapacitás, Megjegyzés. `extraActions`: Fotó (Camera → `MachineDetailDialog` `photo` tab) és Olajok/Kiegészítések/Javítások (Wrench → `oils` tab). **SZABÁLY (törlési jog):** `canDelete = auth.user?.role === 'admin' || !m.createdBy || m.createdBy === auth.user?.id`. A `MachineDetailDialog` kezeli a `photoUrl` feltöltést és a `MachineItem`/`MachineRepair` allistákat, `onSave(machine)`-en át.

### 8.15 Karbantartás — `MaintenanceView`

`MachineMaintenance` táblázat, gépenként. Rendezés `nextDueAt` szerint növekvő (esedékes elöl). „Közelgő/lejárt" számláló: `daysUntil(nextDueAt) ≤ 14`. `dueBadge`: `<0` → piros „N napja lejárt"; `≤14` → warning „N nap múlva"; egyébként a dátum. Új bejegyzés dialógus: Gép (kötelező), Típus (`scheduled`/`repair`/`inspection`, magyar címke Tervezett/Javítás/Ellenőrzés), Leírás (kötelező), Elvégezve (alap ma), Következő esedékesség, Költség, Végezte. Mentés `onSave` (`maintenanceAdd`), törlés `onDelete` (`maintenanceRemove`).

### 8.16 Gyártás-előzmények — `ProductionHistoryView`

Az összes rögzített műszak táblázata. Szűrők: dátumtól/dátumig (`s.date >= / <=`), gép, vevő (rendelésen át), szabadszöveg (termék/vevő/rendelésszám/megnevezés/megjegyzés/gépnév). Rendezés: `date` (`date+shift`), `shotsCount`, `producedQuantity` (alap: dátum csökkenő). Összesítő: összes műszak, összes lövés, gyártott db, átlag lövés/műszak. Oszlopok: Dátum, Műszak (badge), Gép, Vevő, Termék (+ rajzszám), Rend. szám, Lövés, Darab, Megjegyzés.

### 8.17 Perzisztencia és API-bekötés

`App.tsx` `useServerCrud` hookok (mindegyik SSE-entitáscímkével, `/api/v1` REST + optimista state):
- `shiftsApi = useServerCrud<ProductionShift>('shifts', ['shift'])` → `productionShifts`
- `defectsApi = useServerCrud<ProductionDefect>('defects', ['defect'])` → `productionDefects`
- `logsApi = useServerCrud<ProductionLog>('production-logs', ['shift'])`
- `machinesApi = useServerCrud<Machine>('machines', ['machine'])`
- `maintenanceApi = useServerCrud<MachineMaintenance>('machine-maintenance', ['maintenance'])`

A `handleSaveShift`/`handleDeleteShift`/`handleSaveDefect`/`handleDeleteDefect` a shift/defect mutáció mellett mindig karbantartja a készletet (`inventory` + `inventoryTransactions`), a `ProductionLog`-ot és az audit-naplót. A gépütemezés (`machine-planning`, `machine-planning-log`) külön REST-táblákban él, a `ProductionPlanningView`/`ProductionDetailDialog` közvetlen `fetch`-csel éri el.

---

## 9. Készlet, anyagok, eszközök

Ez az alrendszer három egymással összefüggő nyilvántartást fed le, három külön menüpont/oldal alatt: **Készlet** (`KeszletPage` → `InventoryPanel`), **Anyaglista** (`AnyaglistaPage` → `MaterialsPanel`) és **Eszközlista** (`EszkozlistaPage` → `ToolsPanel`). Az oldalak (`src/pages/keszlet/*`) vékony wrapperek: a `useAppShell()` context-ből húzzák az adatokat és handlereket, és lecsupaszított prop-listával adják tovább a paneleknek. Minden domain-logika a paneleken kívül, szolgáltatás-modulokban (`inventoryService`, `materialService`) és a `App.tsx` handlereiben él.

### 9.1 Adatmodell

**`InventoryItem`** (`src/lib/types.ts`) — egy készlet-tétel (kész termék / szerszám / alapanyag):
- `id: string`
- `productId: string` — erős hivatkozás a termékre
- `productName: string`, `drawingNumber: string`, `customer: string` — cache-elt termékadatok a kereséshez/megjelenítéshez
- `quantity: number` — a **könyvelt** (raktárkönyvi) mennyiség; darabnál db, alapanyagnál kg
- `totalShots?: number` — a termék teljes élettartama alatt rögzített összes lövés (gyártási kumulatív)
- `nestCount?: string` — fészekszám cache-elve (üres, ha a termékről nem jött adat)
- `itemType?: 'termek' | 'szerszam' | 'alapanyag'` — a polc-nézet színkódjához és a mértékegység-választáshoz. **SZABÁLY:** a mértékegység nincs külön mezőben; `unitOf(item)` = `'kg'` ha `itemType === 'alapanyag'`, egyébként `'db'` (`materialService.unitOf`).
- `location: string` — raktárhely/helykód
- `notes: string`, `lastUpdated: string` (ISO), `createdAt: string` (ISO)

**`InventoryTransaction`** — készlet-mozgás:
- `id: string`
- `inventoryItemId: string`
- `type: 'in' | 'out' | 'adjustment'` — bevét / kivét / korrekció
- `quantity: number` — mindig pozitív; az irányt a `type` adja
- `orderId?: string` — ha rendeléshez (szállításhoz/visszatöltéshez) kötött
- `shiftId?: string` — ha a bevét műszakrögzítésből származik, ide kerül a `ProductionShift.id`
- `notes: string`, `userId?: string`, `createdAt: string` (ISO)

**`Material`** (Anyaglista) — mind string mezők a `SimpleListView` lapos `Record<string,string>` form-state-je miatt:
- `id`, `name`, `type`, `supplier`, `unitPrice`, `unit`, `notes`
- `createdBy?: string` — a létrehozó user ID-ja jogosultság-ellenőrzéshez
- `createdAt`, `updatedAt`

**`Tool`** (Eszközlista):
- `id: string`
- `partNumber: string` — cikkszám
- `name: string` — termék megnevezése (KÖTELEZŐ)
- `manufacturer: string` — gyártó
- `size: string` — méret
- `location: string` — elhelyezés
- `stock: number`, `unit: ToolUnit`
- `price: number`, `currency: ToolCurrency`
- `purchasedAt: string` — beszerzés ideje, ISO `YYYY-MM-DD` vagy üres
- `suppliers: ToolSupplier[]` — beszerzési helyek (több is)
- `createdAt`, `updatedAt`

**`ToolSupplier`** = `{ name: string; website: string; email: string; contact: string }`
**`ToolUnit`** = `'db' | 'kg'`
**`ToolCurrency`** = `'HUF' | 'EUR'`

### 9.2 Készlet panel (`InventoryPanel`)

Csak prop-okból dolgozik, közvetlen DB-hozzáférés nélkül; az audit-naplózást a hívó `appendAudit(entityType, entityLabel, entityId, entityName, action, opts?)` callback végzi.

**Fejléc gombjai (jobbról):**
- Nézetváltó szegmens: **Lista** (`ListBullets` ikon) / **Polc nézet** (`SquaresFour` ikon). A `viewMode` state `'list' | 'shelf'`, default `'list'`.
- **Raktári bevét** (outline, `Plus`) — `setWarehouseAddPrefillProductId(undefined)` + `setWarehouseAddDialogOpen(true)`.
- **Új tétel** (`Plus`) — `setSelectedInventoryItem(null)` + `setInventoryDialogOpen(true)`.

**Alacsony készlet banner** (csak ha `lowStockItems.length > 0`): piros `destructive` keret, `Warning` ikon, szöveg „{n} termék készlete a küszöb alatt van", majd az első **5** tétel listája formátumban `{productName} ({drawingNumber}) — {quantity} db`, és ha több van: „… és még {n−5} tétel".

**Lista nézet:** kliens oldali kereső (`Input`, „Keresés rajzszám, termék név vagy vevő szerint…") → az `InventoryTable`-nek átadott lista a `drawingNumber`/`productName`/`customer` mezők `toLowerCase().includes(query)` szűrésével. Az `InventoryTable` oszlopai: Rajzszám (monospace), Termék neve (+ `szerszám`/`alapanyag` színes badge az `itemType` szerint), Vevő, Mennyiség (`toLocaleString('hu-HU')` + `unitOf` egység), Státusz badge, Raktár hely, Megjegyzés, Utolsó frissítés, Műveletek. Sor-műveletek: Raktári bevét (`BoxArrowDown`), Készlet korrekció (`Package`), Mozgásnapló (`Clock`), Szerkesztés (`Pencil`), Törlés (`Trash`). Lábléc: „Összesen ({n} tétel · {k} alacsony)", külön db- és kg-összeg.

**Státusz-küszöbök** (`InventoryTable.getStockStatus`, csak db-tételekre értelmes): `quantity === 0` → „Nincs készleten" (destructive); `< 50` → „Alacsony" (outline); `< 200` → „Közepes" (secondary); egyébként „Megfelelő" (default). A lábléc `lowCount` = `db`-tételek száma `quantity < 50` alatt. **Ez a fix 50-es küszöb független a termék-szintű `lowStockThreshold`-tól** (lásd 9.5).

**Polc nézet** (`WarehouseShelfView`): helykód szerkesztés → `handleUpdateLocation(item, newLocation)`: ha `before === newLocation`, no-op; egyébként frissíti a `location`-t + `lastUpdated`-et, auditál (`'update'`, mező `location`/„Raktár hely"), és tósztol („Elhelyezve: {hely}" vagy „Hely törölve").

**Törlés** (`onDelete`): a tételt kiszűri a listából, auditál `'delete'` action-nel (notes: `{customer} · {quantity} db`), tószt „Készlet tétel törölve".

A panel alján mindig ott az **`Alapanyag-tároló`** blokk (`MaterialPanel`, `title="Alapanyag-tároló"`).

### 9.3 Raktári bevét (`WarehouseAddDialog`)

Termék-választáshoz kötött manuális bevét. Ha a kiválasztott termékhez már **létezik** `InventoryItem` (`productId` egyezés), a meglévő tétel `quantity`-jét növeli és a `location`-t frissíti; ha nincs, **új** tételt hoz létre (`totalShots: 0`, `nestCount` a termékből, `location` = megadott vagy `product.warehouse`). A megjegyzés összeáll: `Beszállító: {supplier}` · `{notes}`, üresen „Raktári bevét". Validáció: termék kötelező, `quantity > 0`.

### 9.4 Alapanyag-tároló és élő becslés (`MaterialPanel` + `materialService`)

A `MaterialPanel` az `itemType === 'alapanyag'` tételekre ad **élő fogyás-becslést** és három műveletet. Három helyen jelenik meg (D csomag): Gyártás fül (`compact`), Rendelések összesítő sáv, Készlet fül „Alapanyag-tároló".

**Becslés (`computeMaterialStatuses`)** — `MaterialStatus`-ok listája alapanyagonként:
- `bookedKg` = `round1(item.quantity)` — a könyvelt mennyiség
- `unbookedConsumptionKg` = `computeConsumptionKg(item.productName, shifts, orders, products, { afterDate })` a `@produktivpro/shared` közös számítóból; `afterDate` = a `MaterialBookedThroughMap` (`'material-booked-through'` app-setting) szerinti „eddig könyvelve" dátum, VAGY ha nincs, a **mai nap**.
- `estimatedKg` = `round1(bookedKg − unbookedConsumptionKg)`
- `lastStocktakeAt` = az adott tételhez tartozó, `notes` `[leltár]`-ral kezdődő tranzakciók legkésőbbi `createdAt`-ja (vagy `null`)
- `matchedProductCount` = ahány termék `material` mezője diakritika-mentesen kölcsönösen tartalmazza a tétel `productName`-jét

**SZABÁLY:** ha egy alapanyaghoz még nincs „könyvelt-eddig" dátum (új tétel vagy a napi könyvelés még nem futott rá), a becslés a **MAI naptól** számol — így a múltbeli műszakok nem húzzák azonnal mínuszba az újonnan felvett készletet.

`round1(n)` = egy tizedesre kerekít; a fogyás-képlet (lövésszám → kg) a szerverrel közös. `estimatedKg <= 0` → a kártya `destructive` kerettel, piros számmal. Ha nincs alapanyag, kompakt módban `null`, egyébként rövid felvételi útmutató jelenik meg.

**Műveletek (`buildMaterialAction(item, kind, kg, userId)`)** — visszaad `{ updatedItem, transaction, diffKg? }`-et, a hívó menti (`handleMaterialAction`):
- `MaterialActionKind = 'bevet' | 'visszaolvasztas' | 'leltar'`, feliratok: Bevételezés / Visszaolvasztás / Leltár (realizálás).
- **Bevét** (`'bevet'`): `type: 'in'`, `quantity += kg`, notes `[bevét] Anyag bevételezés: {kg} kg`.
- **Visszaolvasztás** (`'visszaolvasztas'`): `type: 'in'`, `quantity += kg`, notes `[visszaolvasztás] Visszaolvasztás bevét: {kg} kg` (beömlők, selejt).
- **Leltár** (`'leltar'`): **ABSZOLÚT** — a mért kg lesz az új `quantity`; `type: 'adjustment'`, `diffKg = round1(kg − item.quantity)`, notes `[leltár] Mért készlet: {kg} kg (eltérés a könyvelthez: {±diff} kg)`. A leltár után a panel a `bookedThrough[itemId]`-t a **mai** ISO-dátumra állítja → a becslés innentől tiszta lappal indul. **SZABÁLY:** a leltár az új viszonyítási pont, a mai napig mindent „könyveltnek" tekintünk.

Dialógus validációja: leltárnál `value` nem üres és `kg >= 0`; bevét/visszaolvasztás esetén `kg > 0`. `handleMaterialAction` a tételt és a mozgást a state-be írja és auditál (`transaction.type` az action).

### 9.5 Alacsony készlet jelző (termék-szintű)

Az `InventoryPanel` bannere és a Dashboard is a `lowStockItems`-et használja (`App.tsx`): egy tétel akkor „alacsony", ha a hozzá `productId`-vel párosuló `Product.lowStockThreshold` **be van állítva** és `item.quantity < product.lowStockThreshold`. **SZABÁLY:** küszöb nélküli terméknél nincs figyelmeztetés (a fix 50-es tábla-státusz ettől független, lásd 9.2).

### 9.6 Készlet-levonás és -visszatöltés szállításnál (`inventoryService`)

A készlet két forrásból csökken: **műszakrögzítésből jövő bevét** (`type: 'in'`, `shiftId`-vel — gyártott darab hozzáadása) és **szállításból jövő kivét** (`type: 'out'`, `orderId`-val). A szállítási levonás:

`deductInventoryForOrders(orders, inventory, products)` → `InventoryDeductionResult`:
- Termék-párosítás `findProductForOrder`-rel (először `productId`, utána mező-egyezés), készlet-párosítás `productId` → (vevő+rajzszám) → (vevő + productName/designation).
- Egy `remaining` map követi a fogyó készletet, hogy több rendelés ugyanarra a tételre ne vonjon le duplán.
- `deductQty = Math.min(available, requiredQuantity)`; `shortage = Math.max(0, requiredQuantity − deductQty)`. Részleges fedezet is levonható (a felhasználó megerősítésével), figyelmeztetéssel. `deductQty === 0` → `failedItems` (teljes hiány). Nincs termék/nincs `InventoryItem` → `failedItems`.
- `success` = nincs `failedItem` és minden `shortage === 0`.
- Tranzakció notes: `Szállító {ownOrderNumber|orderNumber} — levonás` vagy `— részleges levonás (hiány: {shortage} db)`.

`applyInventoryDeduction` a levonásokat tételenként összegzi és `Math.max(0, quantity − toDeduct)`-tal frissít. `commitInventoryDeduction` **funkcionális setter**-rel (`prev => …`) írja az `inventory`-t és fűzi hozzá a tranzakciókat egy lépésben — hogy párhuzamos mentés ne mossa el a friss adatot, és N rendelés ne N re-rendert okozzon.

**Visszatöltés** státusz-visszavonáskor (kiszállított → nem-kiszállított), `restoreInventoryForOrders(orders, transactions)`:
- Rendelésenként és készlettételenként kiszámol egy **nettó kint lévő** mennyiséget: az `orderId`-hoz kötött `out` mozgások összege **mínusz** a korábbi visszatöltő `in` mozgások összege.
- **SZABÁLY:** a `shiftId`-vel jelölt (műszakból származó) mozgások **nem** számítanak bele a nettóba — csak a valódi szállítási `out`/`in` párok. Ez a nettó (out − in, műszak nélkül) a visszatölthető, azaz a szállítási levonás visszavonásának **felső korlátja**: `qty <= 0` esetén nincs visszatöltés. Így a művelet idempotens (kétszeri visszavonás sem tölt vissza duplán), és részleges levonásnál is pontosan a ténylegesen levont mennyiség kerül vissza.
- Visszatöltő tranzakció: `type: 'in'`, `orderId`-val, notes `Készlet visszatöltés — {ownOrderNumber|orderNumber} státusz visszavonva`. `commitInventoryRestore` a `commitInventoryDeduction` tükörképe.

**Atomicitás (`inventoryRepo`, Dexie/IndexedDB réteg):** `deductTx` egyetlen `rw` tranzakcióban olvas–ellenőriz–ír; ha a tétel nincs meg vagy `current.quantity < input.quantity`, az egész tranzakció abortál (semmi nem mentődik). **SZABÁLY:** túllévonás nem keletkezhet — párhuzamos hívásokat az IDB sorba állítja. `addTx` a bevét párja (növel, opcionális `shiftId`/`type`). Mindkettő pozitív `quantity`-t követel.

### 9.7 Anyaglista (`MaterialsPanel`)

A generikus `SimpleListView<Material>` fölötti vékony réteg (inline szerkeszthető táblázat + add/edit dialógus). Cím „Anyaglista", leírás „Alapanyagok és granulátumok nyilvántartása", `Package` ikon, „Új anyag" gomb.

Oszlopok (`materialColumns`, `SimpleColumnDef`):
- `name` — „Anyag neve" (kötelező, minWidth 200, placeholder „Pl. PA66 GF30")
- `type` — „Típus" (placeholder „Pl. granulátum")
- `supplier` — „Beszállító" (placeholder „Pl. BASF")
- `unitPrice` — „Egységár" (type `number`, placeholder „Pl. 1250")
- `unit` — „Egység" (type `select`, opciók: `kg`, `g`, `db`, `l`, `m`)
- `notes` — „Megjegyzés" (type `textarea`, `truncate`)

**SZABÁLY (törlési jogosultság, `canDelete`):** egy anyag törölhető, ha a user **admin**, VAGY a rekordnak nincs `createdBy`-ja, VAGY a `createdBy === user.id` (a saját maga által felvett tételt bárki törölheti).

Mentés (`handleSaveMaterial`, `App.tsx`): új anyagnál a `createdBy`-t a jelenlegi user ID-jára állítja; meglévőnél `diffObjects`-szal képzett mező-változásokkal auditál (`'material'`/`'update'`), újnál `'create'` (notes: `type`). Törlésnél `'delete'` (notes: `type`).

### 9.8 Eszközlista (`ToolsPanel`)

**Nem** `SimpleListView` — mert az eszközhöz több, egyenként webcímes/emailes/elérhetőségű beszerzési hely tartozhat, amit a lapos form-state nem kezel; ezért önálló panel, de vizuálisan a `SimpleListView`-t követi. Segéd: `supOf(t)` a `suppliers`-t MINDIG tömbként adja vissza (`Array.isArray` guard — a backend sérült JSON-nál `{}`-t is adhat, ami `.map()` közben fehér képernyőt okozna).

**Fejléc-gombok:** kereső (`Input`, diakritika-mentes `stripDiacritics` illesztés a `partNumber`/`name`/`manufacturer`/`size`/`location` + minden supplier mező összefűzött szövegére); **Új eszköz** (`Plus`); **Eszköz másolása** (`CopySimple`, outline) — csak akkor aktív, ha van kijelölt sor; **Oszlopok** (`Columns`) dropdown.

**Oszlopok** (`COLUMNS`, egyetlen forrás fejléchez/cellához/kapcsolóhoz; a „Műveletek" oszlop szándékosan nincs benne, mindig látszik):
- `partNumber` „Cikkszám" (monospace, — ha üres)
- `name` „Termék megnevezése" (félkövér)
- `manufacturer` „Gyártó"
- `size` „Méret"
- `location` „Elhelyezés"
- `stock` „Készlet" (jobbra, `fmtNum(stock)` + egység, pl. `db`)
- `price` „Ár" (jobbra, `fmtPrice`)
- `purchasedAt` „Beszerzés ideje"
- `suppliers` „Beszerzési helyek" (`SuppliersCell`)

**Oszlop-választó:** a rejtett oszlopok gépenként megjegyezve `useKV<string[]>('tools-hidden-columns', [])`-ben (nézet-beállítás, nem közös adat). A gombon `{látható}/{összes}` számláló; a menüpont `onSelect`-je `preventDefault`-ol, hogy több oszlop is kapcsolható legyen egymás után; aktív oszlop mellett kék `Check`.

**Sor-kijelölés:** sorra kattintva `selectedId` beáll (`bg-accent/15` háttér). Az „Eszköz másolása" ezt a rekordot nyitja meg új rekordként (`editingId = null`), a nevet `„{name} (másolat)"`-ra jelölve, hogy ne legyen két azonos nevű sor. Törléskor, ha a törölt sor volt kijelölve, `selectedId` nullázódik.

**Ár megjelenítése (`fmtPrice`):** `CURRENCIES = ['HUF','EUR']`, `CURRENCY_SUFFIX = { HUF: 'Ft', EUR: '€' }`. Ha `price` hamis (0/üres), semmi nem íródik ki (`—`); egyébként `{fmtNum(price)} {suffix}`. Ismeretlen pénznemnél fallback `Ft`.

**Beszerzési helyek cellája (`SuppliersCell`):** üres lista → `—`. Soronként CSAK a kitöltött részek jelennek meg ` · ` elválasztóval, lógó szeparátor nélkül: cégnév (félkövér), **`www`** link (`text-blue-600`/dark `blue-400`, aláhúzott; href `webHref` = a URL vagy `https://` prefix; `title` a teljes cím, `target=_blank rel=noreferrer`), **`e-mail`** link (kék, `mailto:`, `title` a cím), majd `contact` (elérhetőség, opcionális, sima szöveg). Ha egy sor minden mezője üres, kimarad.

**Szerkesztő dialógus** (`Draft` state, kétoszlopos grid): Cikkszám, Termék megnevezése* (kötelező, csillaggal), Gyártó, Méret, Elhelyezés (teljes szélesség), Készlet (`number`, min 0), Egység (`Select`, `UNITS = ['db','kg']`), Ár (`number`, min 0), Pénznem (`Select`, opciók `HUF (Ft)` / `EUR (€)`), Beszerzés ideje (`<input type="date">`). Alul „Beszerzési helyek" szekció: „Beszerzési hely hozzáadása" (`emptySupplier()`), kártyánként „{n}. beszerzési hely" fejléc + törlés, mezők: Cég (teljes szél.), Webcím, Email cím (`type=email`), Elérhetőség (teljes szél.). A supplierek másolással kerülnek a draftba (`{...s}`), hogy a dialógusbeli szerkesztés ne írja a listát mentés előtt.

**Számformázás:** `parseNum(raw)` „12,5"/„12.5"-öt is elfogad (vessző→pont), üres/NaN → 0; `fmtNum` = `toLocaleString('hu-HU', { maximumFractionDigits: 2 })`.

**Mentés (`handleSave`):** ha `name` üres → tószt „A »Termék megnevezése« kitöltése kötelező" (nem ment). A rekord: `id` = `editingId ?? generateId()`; trimmelt szövegmezők; `stock`/`price` = `parseNum`; `createdAt` = meglévőé vagy `now`; `updatedAt` = `now`. A **teljesen üres supplier sorokat nem menti** (trim után minden mező üres → kiszűrve). Az `onSave` `Promise`-ként várható; siker → tószt „Eszköz módosítva"/„Eszköz hozzáadva" + dialógus zár; hiba → a dialógus nyitva marad (bevitel megmarad), a hívó tósztol.

**Törlés:** `AlertDialog` megerősítéssel, szövege „A művelet a lomtárba helyezi a tételt." **SZABÁLY (`canDelete` prop):** az `EszkozlistaPage` csak akkor adja `true`-nak, ha `auth.user?.role === 'admin'` — operátornak nincs törlés gomb (a backend is csak adminnak enged törölni).

Mentés/törlés handlerek (`handleSaveTool`/`handleDeleteTool`, `App.tsx`): a `toolsApi` (server-szinkronizált) `add`/`replace`/`remove`-ját hívják, és auditálnak: új → `'tool'`/`'create'` (notes `size`); módosítás → `diffObjects` változásokkal `'update'`; törlés → `'delete'` (notes `size`).

---

## 10. Árajánlat, árlisták, kalkulátor, aktuális árak

Az árazási alrendszer négy oldalból és három tiszta (React-mentes) számító-modulból áll. A négy oldal: **Árajánlatok** (`src/pages/arajanlat/AjanlatokPage.tsx`), **Anyagárak** (`src/pages/arajanlat/AnyagarakPage.tsx`), **Darabár-kalkulátor** (`src/pages/arajanlat/KalkulatorPage.tsx`), **Aktuális árak** (`src/pages/AktualisArakPage.tsx`, útvonal `/aktualis-arak`, navigációs kulcs `aktualis-arak`, `Tag` ikon). A számító-magok: `src/lib/quoteCalc.ts`, `src/lib/materialPriceCalc.ts`, `src/lib/quoteHtmlTemplate.ts` (+ export: `src/lib/priceListExcelExport.ts`).

Két külön entitás létezik, ne keverjük:
- **Árajánlat (`Quote`)** — egy Quotation-PDF nyilvántartási sora + fejadatai (szerver-CRUD kollekció `quotes`).
- **Vevői árlista (`PriceList`)** — mozgó anyagáras darabár-tábla vevőnként (szerver-CRUD kollekció `priceLists`).

A darabár-kalkulátor és a zamak-árfolyam saját, kliens-oldali app-setting kulcsokban él (`useAppSetting`), NEM szerver-kollekcióban.

---

### 10.1 Adatalakok

**`Quote`** (`src/lib/types.ts`)
- `id: string`, `number: string` (formátum `A<év><sorszám>`, pl. `A202601`), `customerName: string`, `customerId?`, `contactName?`, `rfqNumber?`, `emailDate?` (date), `deadline?` (date), `quantityNote?`, `notes?`.
- Állapot-pipák (üres string = nincs pipálva, egyébként `YYYY-MM-DD`): `doneAt?` (Elkészült), `sentAt?` (Kiküldve), `orderedAt?` (Megrendelve).
- Quotation-PDF fejmezők: `material?`, `yearlyAmount?`, `moq?`, `mouldLeadtimeWeeks?`, `mpb?` (mind szabadszöveges string), `paymentTerms?`, `incoterms?`, `additionalNotes?`, `validityDays?: number` (default 30).
- `items: QuoteItem[]`.
- `calc?: unknown` — a kalkulátor mentett bemenetei újranyitáshoz (lásd 10.4).
- `pdfFileName?`, `createdAt`, `updatedAt`.

**`QuoteItem`**: `drawingNumber: string`, `cavityCount?: number|null`, `weightG?: number|null`, `dieCastingFeeEur?: number|null` (öntési díj = munkadíj), `materialCostEur?: number|null` (anyagköltség), `totalPieceEur?: number|null` (össz. darabár), `mouldPriceEur?: number|null` (szerszámár).

**`PriceList`**: `id`, `customerName`, `customerId?`, `burnRate: number` (leégés/Abbrand tört alakban, pl. 0.06 = 6%), `mpbEurPerKg: number` (szerződéses anyagár-bázis €/kg), `currentMpEurPerKg: number` (aktuális/élő anyagár €/kg), `mpHistory: MpHistoryEntry[]`, `items: PriceListItem[]`, `notes?`, `createdAt`, `updatedAt`.

**`PriceListItem`**: `partNumber: string` (cikkszám = rajzszám), `name: string`, `lotSize?: string` (tételnagyság/Losgröße), `weightG?: number|null`, `basePricePer100Eur?: number|null` (alapár €/100 db, a szerződéses MPB-n).

**`MpHistoryEntry`**: `label: string` (pl. „2026 Q1"), `mp: number` (€/kg), `setAt: string` (`YYYY-MM-DD`).

**`ZamakEntry`** (`materialPriceCalc.ts`, app-setting `zamak-price-entries`): `date: string` (`YYYY-MM-DD`), `eurPerKg: number`, `note?: string`.

---

### 10.2 Árajánlatok oldal (`AjanlatokPage`)

Lista táblázat oszlopai: Szám (mono), Megrendelő, Mennyiség (`quantityNote`), majd három középre igazított pipa-oszlop (Elkészült/Kiküldve/Megrendelve), RFQ-szám, Határidő, Megjegyzés, Műveletek.

- **Rendezés:** `number` szerint csökkenő (string-összehasonlítás fordítva). **Keresés:** ékezet-független (`stripDiacritics`) a `number + customerName + rfqNumber + notes` összefűzésén; a mező helyőrzője „Keresés szám, vevő, RFQ vagy megjegyzés szerint...".
- **Pipa-toggle** (`toggleFlag`): a pipa értéke `new Date().toISOString().slice(0,10)` ha be lett kapcsolva, `''` ha ki; a dátum a pipa alatt `[10px]` mono kis szövegként jelenik meg.
- **Határidő-sürgősség:** a sor bal szegélye `border-l-4` a `URGENCY_BORDER[urgency]` osztállyal. `urgency = (orderedAt || sentAt) ? 'normal' : deadlineUrgency(deadline)` — **SZABÁLY: ha az ajánlat már kiküldve vagy megrendelve, a határidő nem sürget (mindig `normal`).** Ha `urgency === 'late'` és nincs `sentAt`, „Lejárt" destructive Badge jelenik meg.
- **Új ajánlat:** `QuoteDialog` nyílik `quote={null}`-lal, `prefill={{ number: generateQuoteNumber(quotes) }}`.
- **Duplikálás** (`Copy`): teljes másolat új `id`-vel (`generateId()`) és új `number`-rel (`generateQuoteNumber`), a `doneAt/sentAt/orderedAt/pdfFileName` mezők ürítve.
- **Törlés:** `window.confirm` megerősítés után `handleDeleteQuote` — **SZABÁLY: az ajánlat törlése lomtárba kerül, visszaállítható (soft delete).**
- **PDF letöltés** (`FilePdf`): `generateAndSavePdf(quoteToHtml(q, quotationSettings), quotePdfFileName(q), true)`. Siker esetén, ha a `pdfFileName` változott, elmenti a Quote-ra (`handleSaveQuote({ id, pdfFileName })`) és toastol. Gombonkénti `pdfBusyId` tiltja az újrakattintást.

---

### 10.3 Ajánlat-sorszám generálás (`generateQuoteNumber`)

Szignatúra: `generateQuoteNumber(quotes: Array<{number?: string|null}>, today = new Date()): string`.
- Prefix = `A${today.getFullYear()}` (pl. `A2026`).
- Végigmegy az összes ajánlaton, csak a prefixszel kezdődőket nézi, a prefix utáni részt `parseInt(…, 10)`-zel számmá alakítja, veszi a maximumot.
- Eredmény: `` `${prefix}${String(max+1).padStart(2,'0')}` ``.
- **SZABÁLY: évenként újrainduló sorszám, minimum 2 jegyű** (`A202601` … `A202699`, utána `A2026100`).

---

### 10.4 Darabár-kalkulátor (`KalkulatorPage` + `quoteCalc.ts`)

Kétoszlopos elrendezés: bal = bemenetek, jobb = élő eredmény. Beállítások az app-setting `quote-calculator-settings` kulcsban (`DEFAULT_QUOTE_CALC_SETTINGS`).

**`QuoteCalcSettings` + defaultok:**
- `eurHuf: 370` (HUF/EUR árfolyam).
- `machines: QuoteMachine[]` — default három gép: `{Műanyag, 130 HUF/lövés, 250 g}`, `{Idra, 90, 1000}`, `{Agrati, 110, 1000}`. `QuoteMachine = { name, shotFeeHuf, maxShotWeightG }`.
- `burnRate: 0.06` (leégés/Abbrand, Excel ×1,06), `sprueRate: 0.25` (engusz, Excel ×1,25), `workHoursPerDay: 16`, `workdaysPerMonth: 21`, `defaultMpbEurPerKg: 3`.

**Bemenetek** (mind string-state, vesszőt is elfogadó `num()` parse-szal): Rajzszám, 1 db súlya (g)*, Éves mennyiség (db), Fészekszám*, Ciklusidő (s)*, Öntőgép (select — label `„<név> (<shotFeeHuf> HUF/lövés)"`, default `machines[0]?.name ?? 'Idra'`), MPB anyagár (€/kg, helyőrző `defaultMpbEurPerKg`), Szerszámár (€). A `*` kötelezők; `ready = weightG>0 && cavityCount>0 && cycleTimeS>0`. A `cavityCount` és `cycleTimeS` minimum 1-re csíptetve (`Math.max(1, …)`), MPB fallback = `settings.defaultMpbEurPerKg`.

**`calcQuote(input, settings) → QuoteCalcResult`** — az Excel-képletek (a `quoteCalc.test.ts` az eredeti „Árajánlat KALKULÁTOR MINTA.xlsx" ellen ellenőriz):
- Gép: `machines.find(name===machineName) ?? machines[0]`. `burn = 1 + burnRate`.
- **Anyagár/100 db** (Excel H2): `materialPer100Eur = weightG * mpbEurPerKg * burn / 10`. Darab: `/100`.
- **Munkadíj/100 db** (Excel C23): `laborPer100Eur = (shotFeeHuf / cavityCount / eurHuf) * 100`. Darab: `/100`.
- `totalPer100Eur = material + labor`; `totalPerPieceEur = azok /100`.
- `shotsPerHour = 3600 / cycleTimeS`; `piecesPerHour = shotsPerHour * cavityCount`; `piecesPerDay = piecesPerHour * workHoursPerDay`.
- **Lövés súlya engusszal** (Excel C12): `shotWeightG = cavityCount * weightG * (1 + sprueRate)`.
- **SZABÁLY: `shotWeightExceedsMachine = shotWeightG > machine.maxShotWeightG`** — ha igaz, piros figyelmeztetés az eredmény tetején („A lövés súlya … meghaladja a gép kapacitását!").
- `machineHourlyHuf = shotFeeHuf * shotsPerHour`; `machineHourlyEur = /eurHuf`.
- `daysForYearlyQty = yearlyQty / piecesPerDay`; `hoursForYearlyQty = yearlyQty / piecesPerHour`; **éves anyagigény leégéssel** (Excel D3): `yearlyMaterialKg = yearlyQty * weightG * burn / 1000`.

**Utómunka + fix költség (kliens-oldalon, a magon kívül):**
- `postRows: {name, cycleTimeS, hourlyRateHuf}[]` — soronként `postProcessPieceEur({cycleTimeS, hourlyRateHuf}, eurHuf)` = `hourlyRateHuf / (3600/cycleTimeS) / eurHuf` (csak `cycleTimeS>0` sorok számítanak). Összeg = `postPerPiece`.
- `fixedPerPiece = num(fixedPerPieceEur)` (Egyéb fix költség €/db).
- **`grandTotalPerPiece = r.totalPerPieceEur + postPerPiece + fixedPerPiece`.**

**Eredmény-kártyák:** Anyagár/100 db, Munkadíj/100 db, (ha van) Utómunka+fix/db, és kiemelt „Össz darabár" = `grandTotalPerPiece` 5 tizedessel, mellette `×100`/100 db. Részletsor: lövéssúly, gép óradíja (HUF=EUR), kapacitás db/óra·db/nap, és `yearlyQty>0` esetén éves leöntési nap/óra + éves anyagigény kg.

**Beállítások panel** (Collapsible): árfolyam (fallback 370), leégés %, engusz % (a % a tört ×100/÷100 konverzióval megy: kijelzés `Math.round(rate*1000)/10`), munkaóra/nap (fallback 16), és gépenként szerkeszthető `shotFeeHuf` + `maxShotWeightG` (`setMachineField`).

**„Ajánlatba emelés"** — `QuoteDialog`-ot nyit `prefill`-lel: `number` = új sorszám, `mpb` = MPB string, `yearlyAmount` = `"<qty> pcs"`, egyetlen `items[0]`: `drawingNumber`, `cavityCount`, `weightG`, `dieCastingFeeEur = laborPerPieceEur` (6 tizedes), `materialCostEur = materialPerPieceEur`, `totalPieceEur = grandTotalPerPiece`, `mouldPriceEur = toolPriceEur>0 ? toolPriceEur : null`. Plusz `calc: { input, postRows, fixedPerPieceEur, toolPriceEur }` a későbbi újranyitáshoz.

---

### 10.5 QuoteDialog (`src/components/QuoteDialog.tsx`)

- Props: `open, onClose, onSave, quote (null=új), prefill?, customers`.
- Init: base = `quote ?? { validityDays: 30, incoterms: 'EXW', ...prefill }`. A tételsorok `quote.items` vagy `prefill.items` → `ItemDraft` (szám-mezők stringként); ha üres, egy üres sor. „Piszkos" állapot figyelése `initialRef`-fel; bezáráskor `window.confirm('Elveted a módosításokat?')`.
- Fejmezők: Ajánlatszám* (kötelező, üresnél `„Az ajánlatszám kötelező!"`), Megrendelő (datalist a `customers` nevekből), Kontakt (To), Árajánlatkérő szám (RFQ), E-mail dátuma, Ajánlatadás határideje, Termék mennyisége, Megjegyzés.
- „Quotation adatok (PDF)" blokk: Material, Yearly amount, MOQ, Mould leadtime (hét), MPB (€/kg); tétel-táblázat oszlopai (`ITEM_COLS`): Rajzszám, Fészek, Súly (g), Öntési díj (€), Anyagktg. (€), Darabár (€), Szerszámár (€); Payment terms, Additional notes, Incoterms, Érvényesség (nap, min 1, default 30).
- **Mentéskori tétel-szűrés (SZABÁLY):** csak azok a sorok maradnak meg, ahol `drawingNumber` **vagy** `totalPieceEur != null` **vagy** `mouldPriceEur != null` — teljesen üres sor eldobódik. Szám-parse: `parseFloat(replace(',','.'))`, érvénytelen → `null`.

---

### 10.6 Anyagárak oldal (`AnyagarakPage`) — zamak-árfolyam + vevői árlisták

**Zamak-árfolyam blokk** (app-setting `zamak-price-entries`):
- Új jegyzés: Dátum (`type="date"`, default ma), Ár €/kg (decimal, Enter=hozzáad), Megjegyzés. **SZABÁLY: dátum kötelező és ár > 0**, különben toast-hiba; a lista `date` szerint növekvő rendezésben tárolódik.
- „Utolsó jegyzések": az utolsó 20 fordított sorrendben; €/kg 3 tizedessel; törölhető.
- **Átlagok** `periodAverages(entries, mode)`:
  - `mode='quarter'`: bucket index `Math.floor((month-1)/3)`, label `„<év> Q<idx+1>"`.
  - `mode='twoMonth'`: bucket index `Math.floor((month-1)/2)`, label `„<év> <TWO_MONTH_LABELS[idx]>"`, ahol `TWO_MONTH_LABELS = ['Jan–Feb','Már–Ápr','Máj–Jún','Júl–Aug','Szep–Okt','Nov–Dec']`.
  - Csak `^\d{4}-\d{2}-\d{2}$` formátumú, 1–12 hónapú dátumok; egyszerű számtani átlag (`sum/count`), időrendben (`order = year*10 + idx`). Kimenet `{label, avg, count}`.
- **„Alkalmaz" gomb** (`applyAvg`): a kiválasztott árlistára beállítja `currentMpEurPerKg = Number(avg.toFixed(4))` és `mpHistory`-hoz fűz `{label, mp, setAt: ma}`. Árlista nélkül toast-hiba.

**Vevői árlisták blokk:**
- Select a `priceLists`-ből + „Új árlista" (`newList`): default `{ customerName:'Új árlista', burnRate:0.06, mpbEurPerKg:0, currentMpEurPerKg:0, mpHistory:[], items:[] }`.
- Fejparaméterek (mind `setListField`-en át azonnal mentődik): Vevő neve (datalist a `customers`-ből), Leégés % (tört ↔ %: kijelzés `Math.round(burnRate*1000)/10`, mentés `/100`), MPB (€/kg), Aktuális MP (€/kg), XLSX-export gomb, Törlés gomb (`window.confirm` → `handleDeletePriceList`, lomtár).
- Tétel-táblázat oszlopai: Cikkszám, Megnevezés, Tételnagyság, Súly (g), Alapár /100 (€), és 3 **számolt** oszlop: Korrekció /100, Aktuális ár /100, Aktuális ár /db. „Tételsor" gomb új üres sort (`{partNumber:'', name:''}`) fűz; soronként törölhető.
- **A számolt oszlopok élő terméktörzs-súllyal mennek:** `src = resolveItemSource(item, customerName, productIndex)`, majd `calcPriceListItem({ weightG: src.weightG ?? 0, basePricePer100Eur }, selected)`. Korrekció színe: pozitív → `text-destructive` (drágult), negatív → `text-success` (olcsóbb), 0 → semleges (küszöb ±0.0001).
- MP-előzmények: `mpHistory` chip-lista (`label: mp € (setAt)`).
- Szám-kijelzés: `eur(v, digits=4)` = `toLocaleString('hu-HU', {min/maxFractionDigits: digits})`; darabár 6 tizedessel.

---

### 10.7 Mozgó anyagáras árszámítás (`materialPriceCalc.ts`)

**`calcPriceListItem(item: {weightG, basePricePer100Eur}, params: {burnRate, mpbEurPerKg, currentMpEurPerKg}) → PriceListItemResult`** (a `materialPriceCalc.test.ts` az „Ela árkalkulátor mozgó anyagárral.xlsx" ellen ellenőriz):
- `diffPerKg = currentMpEurPerKg - mpbEurPerKg` (aktuális − szerződéses anyagár).
- `diffWithBurnPerKg = diffPerKg * (1 + burnRate)`.
- **Árkorrekció/100 db:** `correctionPer100Eur = weightG * diffWithBurnPerKg / 10` (a `/10` a g→kg/100 db átváltás: ×100/1000).
- **Aktuális ár/100 db:** `currentPricePer100Eur = basePricePer100Eur + correctionPer100Eur`.
- `currentPricePerPieceEur = currentPricePer100Eur / 100`.

**SZABÁLY: az alapár (`basePricePer100Eur`) a szerződéses MPB-n értendő; az aktuális ár ettől a MPB→MP eltéréssel, leégéssel súlyozva, súlyarányosan tér el.** Következmények (tesztből ellenőrzött invariánsok, Ela 90ZA-B001-06: súly 14,85 g, MPB 2,33, MP 3,435, leégés 6%, alapár 20,89 €/100):
- **SZABÁLY: ha `currentMp == mpb`, akkor korrekció = 0 és aktuális ár = alapár.**
- **SZABÁLY: ha `currentMp < mpb`, a korrekció negatív, az ár csökken; ha `>`, nő.**
- Példa: `diffPerKg=1,105`, `diffWithBurn=1,1713`, `correction=1,73938 €/100`, `current=22,6294 €/100 = 0,226294 €/db`.

**SZABÁLY — Munkadíj = anyagár nélküli ár:** a tiszta munkadíjat ugyanezzel a képlettel, de `currentMpEurPerKg = 0`-val számoljuk (`calcPriceListItem(input, {...pl, currentMpEurPerKg: 0})`). Ez az alapárból „kivonja" a benne lévő anyagköltséget (a MPB-n), így megkapjuk a 0 anyagárú, tiszta munkadíj-részt (Ela példa: `laborPerPiece ≈ 0,172223 €/db`).

**Terméktörzs-kapcsolat (élő megnevezés + súly):**
- `buildProductIndex(products)` → `Map<normKey(drawingNumber), ProductLike[]>`. `normKey(v) = (v||'').toUpperCase().replace(/\s+/g,'')` (nagybetűs, whitespace-mentes kulcs).
- `resolveItemSource(item, customerName, productIndex) → { name, weightG, linked, productId? }`:
  - Jelöltek a `normKey(item.partNumber)` kulcsra. Nincs jelölt → fallback `{ name: item.name||'', weightG: item.weightG??null, linked:false }`.
  - Egy jelölt → az; több jelöltnél **a vevő-név egyezés dönt:** `candidates.find(c => normKey(c.customer).includes(normKey(customerName))) ?? candidates[0]` (rövid árlista-név ⊂ hosszú törzs-név, pl. „Ela" ↔ „Ela Solutions Kft."; ugyanaz az M66 rajzszám Seidel vs. Systec).
  - Súly a termékből (`weightPerPiece`, szám vagy vesszős string parse); ha nincs érvényes (>0) súly, a tárolt `item.weightG` marad. `name` a termék `productName`-je (ha van), különben a tárolt név. `linked=true` ha volt találat.
- **SZABÁLY: cikkszám-egyezésnél a megnevezés és súly ÉLŐBEN a terméktörzsből jön — a termék módosítása azonnal átvezet minden árlistára, az Aktuális árak oldalra és a rendelés-ároszlopokra.**

---

### 10.8 Aktuális árak oldal (`AktualisArakPage`)

Az összes árlista-tétel egyetlen lapos táblában, élő újraszámolással.

- **Sorképzés (`rows: FlatRow[]`):** minden `priceLists`-en és annak `items`-én végigmegy (`customerFilter` = `'mind'` vagy egy `pl.id`). Minden tételre `src = resolveItemSource(...)`, `weightG = src.weightG ?? 0`. **SZABÁLY: kihagyja a sort, ha nincs súly (`!weightG`) vagy `basePricePer100Eur == null`** (nem számolható). Két hívás: `r = calcPriceListItem({weightG, basePricePer100Eur}, pl)` és `labor = calcPriceListItem(..., {...pl, currentMpEurPerKg: 0})`.
- `FlatRow`: `customer, partNumber, name (src.name), weightG, linked, basePricePer100, laborPer100 (=labor.currentPricePer100Eur), correctionPer100, currentPer100, currentPerPiece`.
- Keresés ékezet-függetlenül a `customer + partNumber + name`-en.
- **Vevőnkénti paraméter-sáv:** kártyánként megjeleníti MPB, leégés %, tételszám; és van egy szerkeszthető „Akt. MP €/kg" input, amely `onBlur`/Enter → `setMp` → `handleSavePriceList({ id, currentMpEurPerKg })` (csak ha változott). Minden sor azonnal újraszámol.
- Táblázat oszlopok: Vevő, Cikkszám (+zöld pont ha `linked`, szürke ha nem — tooltipek: „Megnevezés és súly élőben a terméktörzsből" / „Nincs egyező rajzszámú termék…"), Megnevezés, Súly (g), Alapár /100, Munkadíj /100 (tooltip „Anyagár nélküli ár (a képlet MP=0-val)"), Korrekció /100 (pozitív `+` prefix + destructive, negatív success), Aktuális ár /100 (félkövér), Aktuális ár /db (6 tizedes).
- Üres állapot: ha nincs árlista → „Még nincs árlista — az Árajánlat → Anyagárak oldalon hozhatod létre."

---

### 10.9 Kapcsolat a rendelések ár-oszlopaival (`pricesForOrder` + `OrdersTable`)

**`pricesForOrder(order: {customer?, productName?}, priceLists, productIndex) → OrderPiecePrices | null`**:
- `orderCust = normKey(order.customer)`, `drawing = normKey(order.productName)`. Ha nincs rajzszám → `null`.
- Végigmegy az árlistákon: **SZABÁLY — árlista-párosítás:** a rendelés vevő-neve tartalmazza az árlista rövid nevét (`orderCust.includes(normKey(pl.customerName))`). **Tétel-párosítás:** a rendelés `productName` (rajzszám) `normKey`-e egyezik egy tétel `partNumber`-jével. A tétel `basePricePer100Eur != null` kell legyen; a súly élőben `resolveItemSource`-ból, `weightG>0` kell.
- Eredmény: `currentPerPiece = calcPriceListItem(input, pl).currentPricePerPieceEur`, `laborPerPiece = calcPriceListItem(input, {...pl, currentMpEurPerKg:0}).currentPricePerPieceEur`. Egyezés hiánya → `null`.

**`OrdersTable` oszlopai** (élő anyagárral, `priceByOrderId` Map, `buildProductIndex(products)` egyszer épül):
- **„Aktuális ár (€/db)"** (`currentUnitPrice`) = `pricesForOrder(...).currentPerPiece`, 4 tizedes, tooltip „Aktuális darabár a vevői árlistából (élő anyagárral)". Vagyis a vevői árlistából, az aktuális MP-vel, leégéssel, a terméktörzs élő súlyával.
- **„Rendelt érték (€)"** (`currentValue`) = `currentPerPiece × order.amountPc`, 2 tizedes, félkövér, tooltip „Aktuális ár × rendelt mennyiség".
- **„Rendelt munkadíj (€)"** (`currentLaborValue`) = `laborPerPiece × order.amountPc`, 2 tizedes, destructive, tooltip „Munkadíj (anyagár nélkül) × rendelt mennyiség".
- Ha a rendeléshez nincs áregyezés (nincs a Map-ben) vagy nincs `amountPc`, a cella üres.
- Összesítő (`summary`): a (kijelölt vagy összes) rendelésre `totalValueEur += currentPerPiece*amountPc`, `totalLaborEur += laborPerPiece*amountPc`, `pricedCount++` — csak az áras rendelésekre.

---

### 10.10 Pénznem, kijelzés, perzisztencia

- **SZABÁLY: az árlista-/kalkulátor-számítás alap pénzneme EUR (€/kg, €/100 db, €/db);** a gépi lövésár, óradíj és utómunka-óradíj HUF-ban van megadva és `eurHuf` (default 370) árfolyammal váltódik EUR-ra. Nincs valós idejű árfolyam-lekérés, a `eurHuf` kézi beállítás.
- Kijelzés-helpers oldalanként lokálisan: `eur(v, digits=4)` = `hu-HU` locale, fix tizedesek; a darabár rendszerint 6 tizedes; a Quotation-PDF `en-US` locale-lal formáz (`num(v, digits)`), fészekszám 0, súly/díjak 4, szerszámár 0 tizedes.
- **Mentés útja:** `Quote`/`PriceList` szerver-CRUD (`useServerCrud('quotes')` / `('priceLists')`), `handleSaveQuote`/`handleSavePriceList` merge-el a meglévővel, `updatedAt`-et frissít, új rekordnál default mezőket ad (`createdAt`, üres `items`, ill. `burnRate:0.06, mpbEurPerKg:0, currentMpEurPerKg:0, mpHistory:[], items:[]`), és audit-naplót ír (`appendAudit('quote'|'priceList', …, 'create'|'update'|'delete', {changes})` a `diffObjects` alapján). Törlés soft-delete (lomtár).
- **Kliens-oldali beállítások** (`useAppSetting`, nem szerver-kollekció): `quote-calculator-settings` (kalkulátor), `zamak-price-entries` (zamak-jegyzések), `quotation-settings` (PDF „From" blokk + default szövegek).

---

### 10.11 Quotation-PDF sablon (`quoteHtmlTemplate.ts`)

- `QuotationSettings` (app-setting `quotation-settings`): `fromName, fromCompany, fromAddress, fromVat, signerName, placeIssued, defaultPaymentTerms, defaultIncoterms, defaultAdditionalNotes`. Defaultok: From = „Olga Vegvari / Magma Kft / Budapest, Déli u. 13, Hungary / VAT HU10368152", aláíró „Végvári Olga", hely „Budapest"; default payment terms 30%/40%/30% (order/first samples/tool clearance), incoterms „EXW", additional notes „Tool lifetime: 1,000,000 shots / Die-casting fee incl. washing / MPB: changes as LME changes".
- `quoteToHtml(q, settings, today=new Date())`: angol nyelvű A4 HTML (inline CSS, `@page A4 18mm 16mm`). Fejléc From/To (To = `contactName` + `customerName`), meta (csak a kitöltött Material/Yearly amount/MOQ/Mould leadtime/MPB sorok), tétel-tábla (Drawing nr., Nr of tool cavity, Weight, Die-casting fee, Material cost, **Total piece price** félkövér, Mould price), Payment terms / Incoterms / Additional notes (a Quote-mező vagy a default), „Offer valid for `validityDays` days", aláírás + „placeIssued, <ma>". Minden érték `esc()`-elve (`htmlSafe`), többsoros mezők `\n`→`<div>`.
- `quotePdfFileName(q)` = `Quotation_<number>_<customerName biztonságos>.pdf` (nem-alfanumerikus → `_`).

---

### 10.12 Vevői árlista XLSX-export (`priceListExcelExport.ts`)

`downloadPriceListXlsx(pl, products)`: `exceljs` dinamikus import, munkalap „Aktuelle Preise <év>", német fejléc: `Teile Nr., Artikel Bezeichnung, Losgröße, Gewicht / g, Abbrand <%>, MPB kg €, aktueller MP kg €, Grundpreis 100 St €, Diff. durch MP per kg, Diff+Abbrand / kg, Preis-Diff. / 100 St, Aktueller Preis / 100 St €`. Soronként `resolveItemSource` + `calcPriceListItem`; „Abbrand" oszlop = `diffPerKg * burnRate` (csak `weightG>0` esetén). Fájlnév `Aktuelle_Preise_<vevő>_<YYYY-MM-DD>.xlsx`.

---

## 11. Jelenlét, dokumentumok/űrlapok, beállítások

Ez a szekció három menücsoportot fed le: **Jelenlét** (kiosk, havi ív, szabadságok), **Dokumentumok** (etikett-áttekintő, kitöltendő űrlapok, mentett/backup) és **Beállítások** (felhasználók, sablonok, munkanaptár, riportok, lomtár). A számítási mag (`attendanceCalc.ts`, órabreakdown/pótlék/összesítő) a Bér/jelenlét-számítás szekció tárgya; itt csak a hivatkozott szignatúrákat és konstansokat idézzük, amennyire e nézetek rekonstruálásához kellenek.

### 11.0 Közös adatmodellek

**AttendanceEntry** (napi jelenlét, operátoronként naponta egy):
```
id, employeeId (a User.id-ja), date (YYYY-MM-DD),
inTime (HH:MM), outTime (HH:MM), note?, createdAt, updatedAt
```

**LeaveStatus** = `'pending' | 'approved' | 'rejected'`.
**LeaveRequest** (szabadság-kérelem):
```
id, employeeId, fromDate (YYYY-MM-DD), toDate, note?,
status: LeaveStatus, requestedAt (ISO), decidedAt? (YYYY-MM-DD),
createdAt, updatedAt
```

**FilledFormType** = `'mohu' | 'intermetal'`.
**FilledForm** (kitöltött-űrlap történet):
```
id, formType: FilledFormType, title, data: Record<string,string>,
createdAt, updatedAt
```

**User** releváns mezői: `role: string` az enum-értékekkel `'admin' | 'operator' | 'viewer'`, `active?` (default true, false = zárolt belépés), `pinHash?` (csak backend), `skin?`.

**Mentő-handlerek szerződése** (App.tsx; mindegyik `Partial<T> & { id: string }`-t fogad, id-alapú upsert):
- `handleSaveAttendance(a)` — ha van azonos id-jú rekord, azt `replace`-eli (beérkező mezők felülírják), különben `add`; hiányzó bázis default `{ inTime:'', outTime:'', createdAt: now }`. **SZABÁLY:** részleges mentés (pl. csak `{ id, outTime }`) megőrzi a korábbi `inTime`-ot — a merge a meglévő rekordra épül.
- `handleDeleteAttendance(id)` — `attendanceApi.remove(id)`.
- `handleSaveLeave(l)` — upsert; új rekord default `{ status:'pending', requestedAt: now, createdAt: now }`; audit-naplóba `'leave' / 'Szabadság'` create/update bejegyzés (`fromDate–toDate`).
- `handleDeleteLeave(id)`, `handleSaveFilledForm(f)` (új default `{ data:{}, createdAt: now }`, audit `'filledForm' / 'Kitöltött űrlap'`), `handleDeleteFilledForm(id)` (audit delete).
- `handleSetOrderLabelFlag(orderId, field, done)` — `field ∈ {'labelDoneAt','palletLabelDoneAt'}`; `value = done ? new Date().toISOString().slice(0,10) : ''`; a rendelés adott mezőjét állítja + `updatedAt`.

### 11.1 Jelenlét

Mindhárom jelenléti nézet **alanya kizárólag az `operator` szerepű felhasználó**: `operators = s.auth.publicUsers.filter(u => u.role === 'operator')`. Ha nincs operátor, mindegyik nézet üzenetet mutat: „Nincs operátor szerepű felhasználó — a Beállítások → Felhasználók oldalon vegyél fel."

#### 11.1.1 Kiosk (`KioszkPage.tsx`) — be/kijelentkezés

- Fejléc: mai dátum hosszú magyar formában (`Intl.DateTimeFormat('hu-HU', {year, month:'long', day, weekday:'long'})`).
- Segédek: `todayISO()` = `new Date().toISOString().slice(0,10)`; `nowHHMM()` = lokális `HH:MM` (getHours/getMinutes 2 jegyre paddelve).
- Operátoronként egy kártya rács (`grid` 1/2/3/4 oszlop reszponzívan). A kártya állapotát két lekérdezés dönti el:
  - `entryOf(empId)` = a mai `AttendanceEntry`, ahol `employeeId === empId && date === today`.
  - `onLeave(empId)` = van-e `approved` státuszú `LeaveRequest`, amire `fromDate <= today <= toDate`.
- Megjelenítési logika (prioritási sorrend):
  1. **Szabadságon** — ha `onLeave` igaz → csak „Szabadságon" badge (secondary), nincs gomb.
  2. **Még nem érkezett** — ha nincs mai bejegyzés → warning badge + nagy „Érkezés rögzítése" gomb (`SignIn`). Gomb: `handleSaveAttendance({ id: generateId(), employeeId, date: today, inTime: nowHHMM() })`.
  3. **Bent van** — ha van bejegyzés `inTime`-mal, de nincs `outTime` → „Bent van" (success) + „Érkezett: {inTime}" + „Távozás rögzítése" gomb (`SignOut`). Gomb: `handleSaveAttendance({ id: entry.id, outTime: nowHHMM() })` (részleges merge, inTime marad).
  4. **Végzett** — ha van `outTime` → „Végzett" badge + `{inTime} – {outTime}`.

**SZABÁLY:** a be/kijelentkezés az aznapi rekord (`employeeId+date`) upsertje; nincs külön „több műszak/nap" — naponta egy nyitó és egy záró idő.

#### 11.1.2 Havi ív (`HaviIvPage.tsx`)

Egy operátor egy havi jelenléti íve, papír/Excel-analógia, nyomtatható álló A4.

- Állapot: `month` (default `toISOString().slice(0,7)` = `YYYY-MM`), `selectedId` (operátor). `operator = operators.find(id===selectedId) ?? operators[0] ?? null`.
- Beállítás-hookok: `useAppSetting<WorkCalendarSettings>('work-calendar', DEFAULT_WORK_CALENDAR)` és `useAppSetting<AttendanceSettings>('attendance-settings', DEFAULT_ATTENDANCE_SETTINGS)`.
- Napok: `[y,m] = month.split('-')`, `dayCount = new Date(y, m, 0).getDate()`, `dates = ['{month}-01' … '{month}-{dayCount}']`. `workday(d) = isWorkday(d, workCal)`.
- Fejléc vezérlők (`no-print`): operátor-választó, hó léptető (`shiftMonth(±1)` → `new Date(y, m-1+delta, 1)` alapján állít `YYYY-MM`-et), `<input type="month">`, „Nyomtatás" (`window.print()`).
- Táblázat oszlopok: **Nap** (`NN. hétköznap`, WEEKDAYS = ['Vasárnap'…'Szombat']), **Érkezés**, **Távozás** (mindkettő `TimeInput24` inline szerkesztő), **Óra**, **Egyenért.** (pótlékolt), **Megjegyzés**.
- Soronkénti számítás: `att = entryOf(ds)`, `approved/pending = leaveOn(ds, status)`. Ha `att.inTime && att.outTime` → `b = dayBreakdown(inTime, outTime, workday, attSettings)` (mezők: `normal`, `afternoon`, `weekend`). **Óra** = `b.normal + b.afternoon + b.weekend`, **Egyenért.** = `weightedHours(b, attSettings)`.
- Sor-háttér: nem-munkanap → `bg-muted/50`; jóváhagyott szabadság → `bg-success/10`; függő → `bg-warning/10`.
- **SZABÁLY:** ha a nap **jóváhagyott szabadság ÉS munkanap**, az Érkezés+Távozás cella egyetlen `colSpan=2` „SZABADSÁG" cellává olvad (nem lehet időt írni). Egyébként szerkeszthető idők; `saveTime(date, field, value)` upsertel `{ id: entry?.id ?? generateId(), employeeId, date, inTime, outTime }`-ot.
- Megjegyzés-cella jelölései: `SZ?` badge függő kérelemre (munkanapon); „hétvégi/ünnepi", ha `b.weekend>0`; „délutáni: {óra} ó", ha `b.afternoon>0 && b.weekend===0`. Ha van rögzített idő, `X` gomb a nap törlésére (`handleDeleteAttendance(att.id)`).
- Lábléc összegzés: `sum = monthlySummary(monthEntries, workday, attSettings)` (mezők `normal/afternoon/weekend/weighted/daysWorked`); külön `leaveDaysInMonth` = jóváhagyott szabadság-munkanapok száma a hónapban. Kiírás: „normál … · délutáni … · hétvégi … ó", össz-óra, súlyozott össz, „szabadság: N nap · ledolgozott: N nap".
- Fejjegyzet: „SZ = jóváhagyott szabadság, SZ? = függő kérelem. Pótlék: délutáni ({afternoonStartHour}:00-tól) ×{afternoonMultiplier}, hétvégi/ünnep ×{weekendMultiplier}."
- **Nyomtatás:** `@media print` blokk — csak az ív látszik (`sidebar-inset`-en kívül minden `display:none`), A4 portrait 10 mm margó, 9pt, vékony cellakeretek, az input-keretek eltűnnek (14 mm szélesség); aláírás-sor („munkavállaló"/„munkáltató") csak nyomtatáskor jelenik meg (`.sign-line` képernyőn rejtett).

`DEFAULT_ATTENDANCE_SETTINGS` (hivatkozott értékek): `afternoonStartHour: 14`, `afternoonMultiplier: 1.15`, `weekendMultiplier: 1.5`, `yearlyLeaveDays: 25`. `dayBreakdown` **SZABÁLY:** nem-munkanapon minden óra `weekend`; munkanapon a délutáni határ (14:00) előtti rész `normal`, minden más (a határ után és az éjfélen túlnyúló rész is) `afternoon`. Hiányos nap (in vagy out nélkül) kimarad az összesítőből.

#### 11.1.3 Szabadságok (`SzabadsagokPage.tsx`)

Kérelem-beadás + jóváhagyási lista.

- `isAdmin = auth.status === 'bypass' || auth.user?.role === 'admin'`.
- **SZABÁLY (hozzáférés):** `selfOnly = !isAdmin && auth.user?.role === 'operator'` — operátorként **csak saját magadnak** adhatsz be kérelmet (`selectable` egyetlen sorra szűkül, `effectiveEmpId = auth.user.id`); adminként bárkinek (`selectable = operators`). Nem-operátor/nem-admin: `selectable` üres, a „Beadás" gomb tiltott.
- Éves keret: `year = new Date().getFullYear()`, keret = `attSettings.yearlyLeaveDays` munkanap/dolgozó. Felhasznált: `usedOf(id) = usedLeaveWorkdays(leaveRequests szűrve id-re, year, workday)` — csak `approved` kérelmek munkanapjai, évhatárnál vágva.
- Előnézet: `previewDays = workdaysBetween(from, to, workday)`.
- `submit()` validáció:
  1. `!effectiveEmpId || !from || !to` → hiba „Válassz dolgozót és add meg az időszakot!".
  2. `from > to` → hiba „Az első nap nem lehet később, mint az utolsó.".
  3. **SZABÁLY:** ha `used + previewDays > yearlyLeaveDays` → csak **figyelmeztetés** (warning toast), a kérelem ettől még beadható és jóváhagyható — a keret NEM kemény korlát.
  4. `handleSaveLeave({ id: generateId(), employeeId: effectiveEmpId, fromDate: from, toDate: to, note: note.trim(), status: 'pending', requestedAt: new Date().toISOString() })`, majd űrlap-reset.
- Lista: `requestedAt` szerint csökkenő. Oszlopok: Dolgozó (`empName(id)`, törölt userre „(törölt felhasználó)"), Időszak (`from – to`), Munkanap (`workdaysBetween`), Megjegyzés (truncate), Állapot (badge). `STATUS_BADGE`: pending „Függőben" (warning), approved „Jóváhagyva" (success), rejected „Elutasítva" (destructive).
- **SZABÁLY:** a jóváhagyás/elutasítás **adminjog**. Admin + pending soron: „Jóváhagy" / „Elutasít" → `decide(id, status)` = `handleSaveLeave({ id, status, decidedAt: today (YYYY-MM-DD) })`. Admin + nem-pending soron: „Töröl" (confirm után `handleDeleteLeave`).

### 11.2 Dokumentumok

#### 11.2.1 Etikett-áttekintő (`EtikettPage.tsx`)

A rendelt tételek **dokumentum-készültsége** táblázatban; egyben generáló-felület.

- `isAdmin` mint fent. **SZABÁLY:** nem-admin csak megtekint — a generálás és a kézi jelölés adminjog.
- Négy dokumentumtípus, `DocKey = 'label' | 'pallet' | 'delivery' | 'cmr'`, `DOC_COLS` sorrend/címke: Etikett, Raklapcímke, Szállítólevél, CMR.
- **Készültség forrása:** `isDone(o,key)`: `label → !!o.labelDoneAt`, `pallet → !!o.palletLabelDoneAt`, `delivery → !!o.deliveryNote`, `cmr → !!o.cmr`. `doneDate` ugyanezekből a mezőkből ad megjelenítendő értéket (a label/pallet ISO-dátum, a delivery/cmr a szállítólevél-/CMR-szám). **SZABÁLY:** az etikett/raklap állapota a rendelés dátum-mezőjében él, a szállítólevél/CMR állapot a dokumentum-szám meglétéből származik.
- Szűrők (a Rendelésekével azonosak, de saját, nem osztott állapot): keresés (`stripDiacritics` a `customer productName designation orderNumber` mezőkön), „Kiszállítva elrejtése" (default be, `!isDelivered(status)`), „Kiszállítva/Számlázva elrejtése" (default be, `!isInvoiced(status)`), státusz-select (`ORDER_STATUSES` teljes lista), évszám-szűrés (kapcsolóval, `parseYear(orderDate)`-ből képzett badge-halmaz, több év kijelölhető). Rendezés `orderDate` szerint csökkenő.
- Táblázat: Vevő, Termék (`productName — designation`), Menny. (db, `amountPc`), majd a négy dokumentum-oszlop. Cellánként: pipa-gomb (`CheckCircle` fill/success vs üres `Circle`), alatta a `doneDate`, admin esetén nyomtató-gomb.
- **SZABÁLY (kézi jelölés):** `toggleable = isAdmin && (key === 'label' || key === 'pallet')` — csak az etikett és raklapcímke pipája váltható kézzel (`handleSetOrderLabelFlag(o.id, field, !done)`); a szállítólevél/CMR pipa csak jelző (a dokumentum-rekord állítja), nem kattintható.
- Generálás (`generate[key]`):
  - `genLabel(o)`: `generateBoxLabels([o], customers, products, templatesFor('box-label'))` — **SZABÁLY:** a `labelDoneAt` pipa CSAK akkor kerül ki (`handleSetOrderLabelFlag(...,true)`), ha a generátor igazat ad vissza (nyílt ablak, volt egyező sablon/termék); különben hamis „kész" maradna.
  - `genPallet(o)`: `generatePalletLabels(...)` ugyanígy `palletLabelDoneAt`-ra.
  - `genDelivery(o)`: `handleExportDelivery([o.id])`; `genCmr(o)`: `handleExportCmr([o.id])`.
- **SZABÁLY (aktív sablon):** `templatesFor(kind)` a `savedDeliveryTemplates` listát úgy rendezi át, hogy a `activeTemplates[kind]` id-jú sablon **legelöl** legyen — különben a generátor a tömb első egyező sablonját (akár rosszat) venné.

#### 11.2.2 Címke-/etikett-generálás (`labelTemplate.ts`)

HTML-alapú A4 címkelap-generátor (a `generateBoxLabels`/`generatePalletLabels` sibling-modulokat az Etikett-oldal hívja; ez a modul a szabad címke-sablon rendszer).

**`LabelData`** (egy címke belső alakja): `productName, ownOrderNumber, orderNumber, requiredDate, drawingNumber, piecesPerBox, customerName, orderNotes, productNotes, boxesCount` (mind string).

**`LabelTemplate`** interface:
```
id, name, type:'label', html, css, timestamp, description?
margins: { top, right, bottom, left }   // string, mm-számok
labelsPerPage?, labelsPerRow?, labelsPerColumn?
cellSettings?: { width, height, borderWidth, borderColor, padding, fontSize, verticalGap, horizontalGap }
fontSettings?: { fontFamily, productFontSize, productFontWeight, productColor,
                 orderFontSize, orderColor, dateFontSize, dateColor }
alignmentSettings?: { textAlign, verticalAlign, productAlign, orderAlign, dateAlign, notesAlign }  // 'left'|'center'|'right' ill. 'top'|'middle'|'bottom'
printSettings?: { copiesPerLabel, skipEmptyLabels, startFrom, endAt }
paddingSettings?: { contentPaddingTop/Right/Bottom/Left }
```

**Termék-párosítás (közös minden generátorban):** rendelésenként a `products`-ban keres olyat, ahol
`p.customer == order.customer` (trim + lowercase), ÉS (`p.drawingNumber == order.productName` VAGY `p.productName == order.productName`), mind trim+lowercase. **SZABÁLY:** a rendelés `productName` mezője valójában a termék **rajzszámával vagy nevével** egyezik (kis/nagybetű nem számít). Nincs találat → a címke a fallback értékekkel készül.

**`labelData` fallback-lánc:**
`productName ← product.productName || order.designation || order.productName || ''`;
`drawingNumber ← product.drawingNumber || order.productName || ''`;
`piecesPerBox ← product.piecesPerBox || ''`; `customerName ← customer.name || order.customer`; `boxesCount ← order.boxesCount?.toString()`.

**Címkeszám-logika:** rendelésenként `boxCount = order.boxesCount || 1` darab azonos címke. **SZABÁLY:** a lista feltöltése 40 többszörösére üres címkékkel: `targetLabelCount = Math.max(40, Math.ceil(labels.length/40)*40)` — mindig teljes A4 lapok (40 címke/oldal).

**Sablon-választás sorrendje (`generateLabels`):** `customTemplate` paraméter → különben az első rendelés vevőjének `customer.labelTemplateId`-ja alapján `labelTemplatesOverride ?? kvStore.get('label-templates')` listából. **SZABÁLY:** ha `labelTemplatesOverride` átadva, NEM olvas localStorage-ból (szerver-alapú sablonlista).

**Kimenet:** teljes önálló HTML dokumentum Blobként letöltve `cimkek_{YYYY-MM-DD}.html` néven; nyomtató-gombbal (`window.print()`) nyomtatható/PDF-elhető.

**`generateLabelHTML(labels)` (alap sablon, template nélkül):** 40 címke/oldal, 5 oszlop × 8 sor `<table>` rács; cellaméret **42 mm × 37.125 mm**, A4 (210×297 mm), 8pt Arial. Cellatartalom osztályokkal: `.label-product` (9pt bold), `.label-drawing` („Rajzszám: …", ha van), `.label-order` („Saját rendelési szám: …"), `.label-date` („Határidő: …"), `.label-pieces` („Doboz/db: …"), `.label-boxes` („Dobozok száma: …"), `.label-notes` (rendelés/termék megjegyzés), `.label-from-to` (`From: MAGMA` / `To: {customerName}`). Toast: „… teljes oldal (40 címke/oldal, 52.5×29.7mm méret)".

**`generateCustomLabelHTML(labels, template)`:** `template.html` sablonszöveg placeholder-cseréivel. **Támogatott placeholderek** (mind `escapeHtml`-elve, globális csere): `{{productName}}`, `{{ownOrderNumber}}`, `{{orderNumber}}`, `{{requiredDate}}`, `{{drawingNumber}}`, `{{piecesPerBox}}`, `{{customerName}}`, `{{orderNotes}}`, `{{productNotes}}`, `{{boxesCount}}`. `labelsPerPage/Row/Column` default 40/5/8. `printSettings` feldolgozás sorrendje: `copiesPerLabel>1` → minden címke ×N; `startFrom>1` → elé `startFrom-1` üres címke; `endAt` → `slice(0, endAt)`; `skipEmptyLabels` → csak a nem-üres (productName||ownOrderNumber||requiredDate) címkék. Lapokra `labelsPerPage`-enként vág. `@page A4 margin 0`, a `.page` padding a `margins`-ból (default top/left 1 mm, right/bottom 0 mm). CSS-override blokk a cell/font/padding beállításokból (`!important`).

**`generateLabelsWithPrintSettings(...)`:** `PrintSettings = { copies, printerName, pageOrientation:'portrait'|'landscape', colorMode:'color'|'grayscale', paperSize:'A4'|'Letter', fitToPage, showPrintDialog }`. Címkeszám `boxCount*copies`. Kimenet `window.open('','_blank')`-be írva; `showPrintDialog` esetén 500 ms múlva `win.print()`. A print-stílus a `</head>` elé injektálódik (`@page size: paperSize; print-color-adjust: exact`).

**`generateLabelsByCustomer(...)`:** a rendeléseket vevőnként `Map`-be csoportosítja, vevőnként külön HTML-fájlt tölt le (`cimkek_{safeCustomerName}_{date}.html`), vevő saját `labelTemplateId`-ja szerint vagy alap sablonnal.

**Sablon-I/O:** `exportLabelTemplate` (egy JSON), `exportMultipleLabelTemplates` (wrapper `{ version:'1.0', exportDate, templatesCount, templates }`), `importLabelTemplate`/`importMultipleLabelTemplates` (FileReader; importkor **új id** `label-template-{Date.now()}[-rand]` és friss `timestamp`; egyszeres import validál: `id && name && type==='label'`).

**`validateLabelTemplate`** (ValidationError = `{ field, message, severity:'error'|'warning' }`): kötelező mezők `name/html/css` nem üres; **kötelező** placeholderek `productName, ownOrderNumber, customerName` (hiány → error); **ajánlott** `drawingNumber, requiredDate, piecesPerBox, boxesCount` (hiány → warning); `labelsPer*` pozitív; ha `labelsPerRow*labelsPerColumn != labelsPerPage` → warning.

`escapeHtml`: `& < > " '` → entitások.

#### 11.2.3 Kitöltendő űrlapok (`UrlapokPage.tsx` + `formFill.ts`)

**Cél:** az **eredeti hivatalos dokumentumokat** tölti ki a beírt adatokkal, majd letölti a kész fájlt nyomtatásra — nem újraépítés. Kétféle: **MOHU** (eredeti Excel kitöltése ExcelJS-szel) és **INTERMETAL** (eredeti PDF fölé rajzolás pdf-lib-bel). Minden kitöltés a `FilledForm` történetbe mentődik.

**UI-váz (UrlapokPage):**
- `formType` select (mohu/intermetal); „Új kitöltés" gomb; „Kitöltés és letöltés" gomb (busy-védett). `FORM_LABEL`: mohu = „MOHU gyűjtőhelyi szállítólevél", intermetal = „Intermetal fémleadó nyilatkozat".
- `EMPTY_MOHU()`: `{ date: ma, transportMode:'Begyűjtés', orderNumber:'', vehiclePlate:'', trailerPlate:'', netQuantity:'', wasteName:'' }`.
- `EMPTY_INTERMETAL()`: `{ date: ma, docNumber:'', signerName:'', category: DEFAULT_INTERMETAL_CATEGORY }`.
- `titleOf()`: mohu → `MOHU {date}[ — {orderNumber}]`; intermetal → `Intermetal {date}[ — {docNumber}]`.
- `fillAndDownload()`: `formType` szerint `fillAndDownloadMohu(data)` vagy `fillAndDownloadIntermetal(data)`, majd `handleSaveFilledForm({ id: generateId(), formType, title: titleOf(), data })`; siker-toast; hiba esetén a dobott `Error.message`.
- Történet: `filledForms` `createdAt` szerint csökkenő; sorok: típus-címke, cím, mentés-idő (`createdAt.slice(0,16)` `T`→szóköz). Műveletek: **Megnyitás** (`reopen` = `startNew(f.formType, {...f.data})` — betölti az adatokat másolat-alapnak), **Törlés** (confirm után `handleDeleteFilledForm` → lomtárba).

**MOHU űrlapmezők:** Teljesítés kelte (date), Szállítás módja (`Begyűjtés`/`Áttárolás`), Megrendelés száma, Nettó mennyiség (kg, numeric), Jármű rendszáma, Pótkocsi rendszáma, Hulladék megnevezés (ha eltér az alapértelmezettől). A fix adatok (telephely, HAK, átvevő, göngyöleg) az eredeti sablonban vannak.

**INTERMETAL űrlapmezők:** Szállítólevél/okmány száma (datalist), Kelt (date), Aláíró neve, Hulladék-kategória (X) select az `INTERMETAL_CATEGORIES`-ból.

**SZABÁLY (okmányszám datalist):** az „okmány száma" mező `<datalist>`-je az **elmúlt 10 nap** szállítóleveleiből töltődik, de szabadon is beírható. Számítás (`recentDeliveryNotes`): `cutoff = Date.now() - 10*24*60*60*1000`; szűrés `n.type === 'delivery' && n.sequenceNumber`; `when = n.issueDate || n.createdAt`; `when` idő ≥ cutoff; rendezés `when` szerint csökkenő. Az option értéke `sequenceNumber`, felirata `{customer}[ · {when YYYY-MM-DD}]`. A mező alatt: „Az elmúlt 10 nap szállítóleveleiből választhatsz ({N} db)."

**SZABÁLY (default kategória):** `DEFAULT_INTERMETAL_CATEGORY = INTERMETAL_CATEGORIES.find(c => c.label.startsWith('Kiterjesztett gyártói'))?.label ?? INTERMETAL_CATEGORIES[0].label` — alapból a „Kiterjesztett gyártói felelősségi rendszeren kívüli gyártásközi hulladék" (a leggyakoribb eset) van kiválasztva.

**`formFill.ts` — segédek:**
- `toWinAnsi(s)`: `ő→ö, ű→ü, Ő→Ö, Ű→Ü` — a WinAnsi (pdf-lib szabvány font) nem ismeri a kettős ékezeteket, ezért lefokozzuk, hogy a PDF-ráírás ne dobjon hibát.
- `download(blob, fileName)`: object-URL + rejtett `<a download>` klikk + 1 mp múlva `revokeObjectURL`.

**MOHU kitöltés — `fillMohuXlsx(d: MohuFillData)`:**
`MohuFillData = { date (YYYY-MM-DD), transportMode:'Begyűjtés'|'Áttárolás', orderNumber?, vehiclePlate?, trailerPlate?, netQuantity? (kg), wasteName? }`.
- Dinamikus `import('exceljs')`, `fetch('/templates/mohu.xlsx')` (hiány → „MOHU sablon nem található…"), `wb.xlsx.load(buf)`, munkalap `getWorksheet('Szállítólevél')` (hiány → „…hiányzik a »Szállítólevél« munkalap.").
- **Cella-térkép** (minden érték a változó cellákba; a formázás/képlet/összevonás/„Specifikáció segédlet" lap megmarad):
  - `C5` ← dátum, **UTC dél** időpontként (`new Date(Date.UTC(y, m-1, dd, 12))`) — hogy az időzóna ne csússzon egy napot vissza.
  - `C33` ← orderNumber (Megrendelés száma)
  - `N23` ← vehiclePlate (Jármű rendszám), `N24` ← trailerPlate (Pótkocsi rendszám)
  - `T33` ← netQuantity: `Number(netQuantity) || netQuantity` (számként, különben stringként)
  - `J33` ← wasteName (Hulladék megnevezés; csak ha megadva)
  - `H27` ← szállítási mód mint jelölőnégyzet-szöveg: `"{☒|☐} Begyűjtés    {☒|☐} Áttárolás"`, ahol `box(on) = on ? '☒' : '☐'`. **SZABÁLY:** a törékeny Wingdings-glyph helyett egyértelmű Unicode ballot-boxszal írjuk felül a cellát.
- Kimenet: `application/vnd.openxmlformats-…-sheet` Blob, `fileName = MOHU_szallitolevel_{date|'kitoltes'}.xlsx`. `fillAndDownloadMohu` = kitölt + `download`.

**INTERMETAL kategóriák — `INTERMETAL_CATEGORIES`** (label + PDF „top" koordináta; pdfplumber-„top", A4 = 841.9 pt magas):
| label | top |
|---|---|
| Építési-bontási hulladék | 418 |
| Kiterjesztett gyártói felelősségi rendszeren kívüli gyártásközi hulladék | 429 |
| Elektromos, elektronikus berendezések hulladéka | 454 |
| Elem, akkumulátor hulladék | 468 |
| Gépjármű (M1/N1 kategória, háromkerekű) | 480 |
| Egyéb, gépjárműbontásból származó hulladék | 548 |
| Csomagolási hulladék | 559 |
| Elkülönítetten gyűjtött intézményi hulladék | 571 |
| Egyéb, a fentiek alá nem sorolható hulladék | 584 |

**INTERMETAL kitöltés — `fillIntermetalPdf(d: IntermetalFillData)`:**
`IntermetalFillData = { docNumber? (okmány száma), signerName? (aláíró), date? (YYYY-MM-DD), category (a kiválasztott label) }`.
- Dinamikus `import('pdf-lib')`, `fetch('/templates/intermetal.pdf')` (hiány → hibaüzenet), `PDFDocument.load`, első oldal (`getPages()[0]`), oldalmagasság `H`, `embedFont(StandardFonts.Helvetica)`.
- **Rajzoló:** `draw(text, x, top, size=11)` → `page.drawText(toWinAnsi(text), { x, y: H - top - size + 1, size, font })`. (A pdf-lib y a bal-alsó origótól; a `top` a pdfplumber tetejétől mért érték, ezért `y = H - top - size + 1`.)
- **Rajzolt pozíciók:**
  - okmány száma: `draw(docNumber, 345, 174)` — **SZABÁLY:** a pontsor **FÖLÉ** kerül, hogy ne mosódjon rá.
  - aláíró neve („Alulírott …"): `draw(signerName, 112, 221)` — szintén a pontsor fölé.
  - dátum: `draw("Kelt: {date}", 64, 690, 10)` — az aláírás-sor mellett balra.
  - kategória-jelölés: a `category`-hoz tartozó `cat.top`-ra `draw('X', 89, cat.top, 11)` — a felsorolás „o" golyója mellé (x≈89).
- Kimenet: `application/pdf` Blob (`bytes.slice()`), `fileName = Intermetal_nyilatkozat_{date|'kitoltes'}.pdf`. `fillAndDownloadIntermetal` = kitölt + `download`. (A dokumentum a 309/2023. (VII.14.) Korm. rendelet szerinti nyilatkozat.)

#### 11.2.4 Mentett (`MentettPage.tsx`)

Egyetlen delegáló nézet: `<BackupRestore />` (teljes adatbázis mentés/visszatöltés komponens; részletei a backup-szekcióban).

### 11.3 Beállítások

#### 11.3.1 Felhasználók (`FelhasznalokPage.tsx`)

`<UsersPanel users usersLoading auth onSave={handleSaveUser} onDelete={handleDeleteUser} />`. A felhasználó-kezelés a **backenden** megy: a form `pin` cleartextet ad (a backend **bcrypt**-eli, sosem tároljuk hasheletlenül), az `active` `'Igen'/'Nem'` stringből booleanná konvertálódik; sikeres írás után újratöltjük a listát és a login-képernyő publikus user-listáját. **Szerepek** (`User.role`, backend Zod-enum): `'admin' | 'operator' | 'viewer'`. A `role` vezérli a hozzáférést (pl. a jelenlét-nézetek alanya csak `operator`; a szabadság jóváhagyás és etikett-generálás `admin`).

#### 11.3.2 Sablonok (`SablonokPage.tsx`)

Három belső fül, az aktív fül a `?tab=` URL-paraméterben (linkelhető), default `szerkeszto`:
- **`szerkeszto`** — `GithubStyleTemplateEditor` (lazy) — szállítólevél/dokumentum-sablon szerkesztő.
- **`mentesek`** — `TemplateBackupRestore` (lazy), propok `activeTemplates` és `setActiveTemplates` — a mentett sablonok kezelése és az **aktív sablon** kijelölése típusonként (pl. `pallet`, `box-label`). Ezt az aktív-jelölést használja az Etikett-oldal `templatesFor()`-ja.
- **`cimkek`** — `LabelTemplatesPanel`, propok: `labelTemplates`, `setLabelTemplates`, `activeLabelTemplateId`, `setActiveLabelTemplateId`, `setSelectedLabelTemplate`, `setLabelTemplateDialogOpen`, `orders`, `customers`, `products`, `importInputRef` — a 11.2.2 `LabelTemplate` rendszer kezelője.

#### 11.3.3 Munkanaptár (`MunkanaptarPage.tsx` + `workCalendar.ts`)

A gyártás-nézet műszakadat-hiány ellenőrzése és a jelenlét/szabadság-számítás közös alapja: mely napok munkanapok.

**`WorkCalendarSettings`:** `{ workdays: number[] (0=vasárnap…6=szombat), observeHolidays: boolean, extraWorkdays: string[] (ISO YYYY-MM-DD), extraOffdays: string[] }`. `DEFAULT_WORK_CALENDAR = { workdays:[1,2,3,4,5], observeHolidays:true, extraWorkdays:[], extraOffdays:[] }`. A beállítás a `useAppSetting<WorkCalendarSettings>('work-calendar', DEFAULT_WORK_CALENDAR)` kulcson él.

**Ünnepnap-számítás (`hungarianHolidays(year): Set<string>`):**
- Fix: 01-01 (Újév), 03-15, 05-01, 08-20, 10-23, 11-01, 12-25, 12-26.
- Mozgó (húsvéthoz kötve): `easterSunday(year)` (anonymous Gregorian / Meeus–Jones–Butcher algoritmus) alapján **nagypéntek** (−2 nap), **húsvéthétfő** (+1), **pünkösdhétfő** (+50).

**`isWorkday(date, cal=DEFAULT): boolean`** — döntési sorrend (**SZABÁLY:** a kézi kivételek elsőbbséget élveznek):
1. érvénytelen dátum → false;
2. ha `iso ∈ extraOffdays` → **false** (céges leállás);
3. ha `iso ∈ extraWorkdays` → **true** (ledolgozott szombat);
4. ha a hét-nap (`d.getDay()`) nincs a `workdays`-ben → false;
5. ha `observeHolidays && hungarianHolidays(év).has(iso)` → false;
6. különben true.

**UI:** hét napjai kapcsolók (H, K, Sze, Cs, P, Szo, V), `observeHolidays` kapcsoló, bekapcsolt ünnepfigyelésnél a következő max 5 közelgő ünnepnap előnézete (idei + jövő évi, mai naptól). Draft-alapú szerkesztés (`useState` + `useEffect` `saved`-ből), „Mentés" gomb (`setSetting(draft)`, siker/hiba toast); **SZABÁLY:** a mentés tiltott, ha nincs egyetlen munkanap sem (`workdays.length === 0`). Az `extraWorkdays`/`extraOffdays` az évente kormányrendelet-függő áthelyezett munkanapok kézi felülbírálására szolgál (nem számítható automatikusan).

#### 11.3.4 Riportok (`RiportokPage.tsx`)

Lazy `ReportsView`, propok: `orders`, `shifts (productionShifts)`, `defects (productionDefects)`, `machines`, `products`, `inventory`. (A riport-tartalom a riport-szekció tárgya.)

#### 11.3.5 Lomtár (`LomtarPage.tsx`)

Lazy `TrashView` — a soft-delete-elt rekordok visszaállítása. A rendszer törlései lomtárba kerülnek (pl. `handleDeleteFilledForm`, `handleDeleteLeave` és társaik), innen állíthatók vissza. (A soft-delete/visszaállítás mechanizmus részletei a törlés/lomtár-szekcióban.)

---

## 12. Keresztmetsző szabályok — RBAC, audit, sorszámozás, soft-delete

Ez a szekció azokat a mechanizmusokat írja le, amelyek nem egy funkcionális modulhoz tartoznak, hanem az egész rendszeren átívelnek: szerep-alapú hozzáférés, változásnapló (audit), dokumentum-sorszámozás, soft-delete (lomtár), mentés/visszaállítás és a kulcs-érték beállítástár.

---

### 12.1 Szerep-alapú hozzáférés (RBAC)

#### 12.1.1 Szerepkör-típus

`UserRole` (két helyen deklarált, tükrözött — a frontend-csomag ne függjön a backend-buildtől): `src/lib/auth/types.ts` és `@produktivpro/shared`.

```
type UserRole = 'admin' | 'operator' | 'viewer'
```

Magyar megfeleltetés a domainben: **admin** = Iroda/adminisztrátor (teljes hozzáférés), **operator** = Műhely (gyártás-fókusz), **viewer** = megtekintő/olvasó. A UI és a régi memória „muhely/műhely, iroda" fogalmakat ezekre a technikai kulcsokra képezi.

`CurrentUser`: `{ id: string; name: string; role: UserRole; skin?: string }` — a `skin` a felhasználónkénti megjelenés ('' = alap).
`PublicUser`: `{ id: string; name: string; role: UserRole }` — PIN/email SOHA nem kerül bele.
`AuthStatus`: `'unknown' | 'unauthenticated' | 'authenticated' | 'backend-unavailable' | 'bypass'`.

#### 12.1.2 Szerep-mátrix a navigációban (az egyetlen igazságforrás)

`src/lib/navigation.ts` — a menü, az útvonalak és a jogosultságok EGYETLEN forrása. Rövidítés-konstansok (fel kell oldani őket a rekonstrukcióhoz):

| Rövidítés | Feloldás | Jelentés |
|-----------|----------|----------|
| `ALL` | `['admin', 'operator', 'viewer']` | mindenki |
| `AO` | `['admin', 'operator']` | admin + műhely |
| `AV` | `['admin', 'viewer']` | admin + megtekintő |
| `A` | `['admin']` | csak admin |

A `NAV: NavGroup[]` tömb minden csoportja `{ key, label, icon, roles }`, opcionálisan `path` (almenü nélküli) vagy `items: NavItem[]` (almenüs). `NavItem = { path; label; roles }`. Teljes mátrix (útvonal → engedélyezett szerepek):

- `attekintes` „Áttekintés" `/` — **AV**
- `gyartas` „Gyártás" — **ALL**: `/gyartas` (Élő gyártás, ALL), `/gyartas/tervezes` (Gyártástervezés, ALL), `/gyartas/elozmenyek` (AO), `/gyartas/gepek` (Gépek, AO), `/gyartas/karbantartas` (Karbantartás, AO)
- `jelenlet` „Jelenlét" — **AO**: `/jelenlet` (Kioszk, AO), `/jelenlet/havi-iv` (Havi ív, **A**), `/jelenlet/szabadsagok` (AO)
- `rendelesek` „Rendelések" — **AV**: `/rendelesek` (AV), `/rendelesek/vevok` (Vevők, **A**), `/rendelesek/termekek` (Termékek, **A**)
- `keszlet` „Készlet" — **ALL**: `/keszlet` (ALL), `/keszlet/anyaglista` (AO), `/keszlet/eszkozlista` (AO)
- `szallitas` „Szállítás" `/szallitas` — **ALL**
- `dokumentumok` „Dokumentumok" — **AO**: `/dokumentumok/szallitolevel` (Szállítólevél / CMR, **A**), `/dokumentumok/etikett` (Etikett, AO), `/dokumentumok/urlapok` (Kitöltendő űrlapok, **A**)
- `arajanlat` „Árajánlat" — **A**: `/arajanlat` (Ajánlatok), `/arajanlat/kalkulator`, `/arajanlat/anyagarak`
- `aktualis-arak` „Aktuális árak" `/aktualis-arak` — **A**
- `beallitasok` „Beállítások" — **A**: `/beallitasok/felhasznalok` (Felhasználók), `/beallitasok/sablonok` (Sablonok), `/beallitasok/munkanaptar` (Munkanaptár), `/beallitasok/riportok` (Riportok), `/beallitasok/mentett` (Mentett fájlok), `/beallitasok/lomtar` (Lomtár) — mind **A**

**SZABÁLY (KEMÉNY, access-control invariáns):** a szerep szerint korlátozott adathozzáférés — jogosulatlan szerep NE lásson bizalmas adatot. A Vevők/Termékek/Árajánlat/Aktuális árak/Beállítások/Lomtár/Havi ív kizárólag **admin**. A Műhely (operator) és a megtekintő (viewer) nem láthatja ezeket. Access-control (roles-halmaz) módosítása előtt jelezni kell, változásnál pedig fel kell hívni rá a figyelmet — ez tervezett viselkedés, nem véletlen szigorítás/lazítás.

#### 12.1.3 Navigációs segédfüggvények (`navigation.ts`)

- `flatItems(): NavItem[]` — csoportokat lapítja (path nélküli csoport → egyetlen item a group path/label/roles alapján).
- `canAccess(role: UserRole | null, pathname): boolean` — `role === null` (bypass) → `true`; ismeretlen (nem-nav) útvonal → `true`; egyébként `item.roles.includes(role)`.
- `isKnownPath(pathname): boolean` — létezik-e a NAV-ban.
- `defaultPathFor(role): string` — **SZABÁLY:** `operator` kezdőoldala `/gyartas`, minden más (admin/viewer/null) `/`.
- `visibleNav(role): NavGroup[]` — `null` → teljes NAV; egyébként szűri a csoportokat ÉS az almenü-itemeket a szerepre.
- `titleForPath`, `pathForTab`, `tabForPath` — a régi `currentTab` értékek hídja új útvonalakhoz a `TAB_TO_PATH` táblán át (query-s egyezés előbb, majd path-only; a három Sablonok-fül csak `?tab=` query-ben tér el: `?tab=szerkeszto|mentesek|cimkek`).

#### 12.1.4 Útvonal-védés (frontend)

`src/components/layout/RequireRole.tsx` — `RequireRole({ allowed: UserRole[], children })`:
- **SZABÁLY:** ha `auth.status !== 'bypass'` ÉS van `auth.user` ÉS `!allowed.includes(auth.user.role)` → `<Navigate to={defaultPathFor(auth.user.role)} replace />` (a szerepkör kezdőoldalára irányít, nem hibalapra).
- Bypass módban (nincs backend) minden oldal elérhető.

#### 12.1.5 Auth API kliens és session-figyelés (frontend)

`src/lib/auth/authApi.ts` — minden hívás `credentials: 'include'` (a JWT httpOnly cookie-ban él). `API_BASE = import.meta.env.VITE_API_BASE_URL || ''`, útvonal `${API_BASE}/api/v1${path}`. Végpontok:
- `login(userId, pin): Promise<CurrentUser>` — POST `/auth/login`.
- `logout(): Promise<void>` — POST `/auth/logout` (401-et NEM tekinti hibának).
- `me(): Promise<CurrentUser | null>` — GET `/auth/me`; 401 → `null` (induláskor login-screen vs. app eldöntése).
- `updateMySkin(skin): Promise<string>` — POST `/auth/me/skin`.
- `getPublicUsers(): Promise<PublicUser[]>` — GET `/auth/users-public` (auth nélkül).
- `BackendUnavailableError` — a hálózati hibát (TypeError: Failed to fetch) és a nem-JSON választ (Vite SPA-fallback HTML) megkülönbözteti a 401-től; a `parseJsonOrThrow` a hibatestből az `error` mezőt húzza ki, és `status`+`body`-t tesz az Error-ra.

`src/lib/auth/sessionWatch.ts` — globális 401-figyelő:
- `installSessionWatch()` idempotensen becsomagolja a `window.fetch`-et. **SZABÁLY:** ha egy válasz `status === 401` ÉS az URL tartalmaz `/api/v1/`-t ÉS NEM `/api/v1/auth/login` (rossz PIN kizárva), kibocsát egy `auth:session-expired` (`SESSION_EXPIRED_EVENT`) window-eseményt → az AuthProvider `unauthenticated`-re vált → azonnal login-képernyő. A figyelő SOHA nem dobhat el érvényes választ (try/catch elnyeli a saját hibáit).

#### 12.1.6 Backend permission-ek

`apps/api/src/lib/authGuards.ts` — Fastify preHandler-ek:
- `requireAuth` — `req.jwtVerify()`; hiba → `401 { error: 'Bejelentkezés szükséges' }`.
- `requireRole(...allowed: UserRole[])` — jwtVerify után `req.user.role`; ha hiányzik vagy nincs a listában → `403 { error: 'Nincs jogosultságod ...', required: allowed, actual: role }`.
- `tryAuth` (soft auth) — beolvassa `req.user`-t ha van cookie, hiba esetén csendben tovább (a `req.user` undefined marad). A CRUD-factory ezt használja, hogy az audit-logba kerülhessen a userId/userName gradual rollout alatt is.
- **Dev-bypass:** ha `config.disableAuth` (env `DISABLE_AUTH=true`), mindhárom guard beállít egy fake admin usert (`{ sub:'dev-admin', name:'Dev Admin', role:'admin' }`), hogy az audit-log ne legyen üres.

`apps/api/src/lib/crudFactory.ts` — a `permissions?: { read?, create?, update?, delete?: UserRole[] }` opcióból építi a preHandler-eket (`handlersFor`): ha van `allowed` és nem üres → `[requireRole(...allowed)]`; különben ha `requireAuthForMutations` és nem read → `[requireAuth]`; egyébként `[tryAuth]`. A `trash` és `backup` route-ok fix `requireRole('admin')`-t használnak.

**Auth infrastruktúra (backend):** JWT cookie neve `pp_session` (`COOKIE_NAME`, `authPlugin.ts`), `signed: false`, `formatUser: payload → { id: payload.sub, name, role }` (a `req.user`-en NINCS `sub`, csak `id`). Cookie-opciók (`auth.ts`): `httpOnly:true, secure: config.cookieSecure, sameSite:'lax', path:'/', maxAge: sessionTtlSeconds`. Config: `SESSION_TTL_SECONDS` alap `28800` (8 óra), `JWT_SECRET` production-ben kötelező (≥32 char), `DEFAULT_AUDIT_USER` alap `'system'`. Login brute-force védelem (in-memory, IP-nként): `MAX_FAILED_ATTEMPTS=5`, `LOCKOUT_MS=60_000` (5 hibás próba után 60 mp zárolás, sikeres belépés nullázza, >10 000 bejegyzésnél a Map ürül), zárolt IP → `429`. A login konstans-idejű (dummy bcrypt-ellenőrzés, ha nincs user); csak `user.active && verifyPin` esetén sikeres. `users-public` csak `active === true` usereket ad vissza (id+name+role).

---

### 12.2 Változásnapló (audit-log)

Az audit-log tulajdonosa a **backend** (a `recordAudit` szolgáltatás a CRUD-factory-ból ír); a frontend csak olvassa (Activity Log panel). A `src/lib/auditLog.ts` és a frontendes `appendAudit` a Phase 0-ból örökölt, localStorage-alapú út — párhuzamosan létezik.

#### 12.2.1 Adatalakok

`AuditFieldChange` = `{ field: string; label?: string; before: unknown; after: unknown }`.

`AuditEntityType` (union). A frontend `src/lib/types.ts` és a `@produktivpro/shared` verziók ELTÉRNEK: a shared tartalmaz `maintenance` és `message` értékeket is. Teljes shared-halmaz: `order | customer | product | machine | user | material | shift | defect | inventory | inventoryTransaction | maintenance | message | quote | priceList | employee | attendance | leave | datasheet | filledForm | tool`.

`AuditAction` = `create | update | delete | status | in | out | adjustment | bulkDelete | bulkImport`.

`AuditLogEntry`:
```
{ id: string
  entityType: AuditEntityType
  entityLabel: string      // magyar entitásnév, pl. "Rendelés"
  entityId: string
  entityName: string       // olvasható azonosító (rendelésszám/vevő/név)
  action: AuditAction
  changes?: AuditFieldChange[]   // 'update'-nél elvárt, egyébként opcionális
  notes?: string
  userId?: string
  userName?: string
  createdAt: string        // ISO
}
```

#### 12.2.2 A frontend `appendAudit` (App.tsx)

Szignatúra:
```
appendAudit(
  entityType: AuditEntityType,
  entityLabel: string,
  entityId: string,
  entityName: string,
  action: AuditAction,
  opts?: { changes?: AuditFieldChange[]; notes?: string; userId?: string; userName?: string }
): void
```
`buildAuditEntry`-vel készíti a sort (`id = audit-${Date.now()}-${rand(0..99999)}`, `createdAt = new Date().toISOString()`), majd `setAuditLog(current => pruneAuditLog([...current, entry], AUDIT_LOG_MAX_ENTRIES))` — a `useKV<AuditLogEntry[]>('audit-log', [])` tárolja. Tényleges hívások mintája (App.tsx): pl. `appendAudit('order','Rendelés', id, orderNumber||productName||id, 'update', { changes })`; `'create'`/`'delete'`/`'status'`/`'bulkImport'`/`'bulkDelete'` variánsok entitásonként (order, shift „Műszak", defect „Selejt", customer „Vevő", product „Termék", machine „Gép", quote „Árajánlat", priceList „Árlista").

#### 12.2.3 Mező-diff (`diffObjects`, `auditLog.ts`)

`diffObjects(before, after, ignore = ['updatedAt']): AuditFieldChange[]` — top-level kulcsokat hasonlít, `ignore`-t kihagyja. `isEqualValue` szabályai:
- `a === b` vagy mindkettő null/undefined → egyenlő.
- **SZABÁLY (fuzzy):** szám↔szöveg keresztösszehasonlításnál `String(a) === String(b)` (pl. `0` és `"0"` a felhasználónak azonos).
- objektum/tömb: `JSON.stringify` egyezés.
Az eltéréseket `{ field, before: va, after: vb }` alakban gyűjti.

#### 12.2.4 Magyar címkék (`auditLog.ts`)

- `entityLabelFor(type)` — order→„Rendelés", customer→„Vevő", product→„Termék", machine→„Gép", user→„Felhasználó", material→„Anyag", tool→„Eszköz", shift→„Műszak", defect→„Selejt", inventory→„Készlet", inventoryTransaction→„Készletmozgás".
- `actionLabelFor(action)` — create→„Létrehozás", update→„Módosítás", delete→„Törlés", status→„Státusz-váltás", in→„Készlet bevét", out→„Készlet kivét", adjustment→„Készlet korrekció", bulkDelete→„Csoportos törlés", bulkImport→„Tömeges import".
- `fieldLabelFor(entityType, field)` — a `FIELD_LABELS` beágyazott map (entitás→mező→magyar felirat), best-effort fallback maga a mezőnév. Kiemelt domain-mezők: `tool` (Cikkszám, Gyártó, Elhelyezés…), `order` (Vevő, Termék/rajzszám, Rendelési szám, Készre jelentve, Szállítólevél, CMR, Státusz…), `customer` (Adószám, Teljes cím…), `product` (Fészekszám, Súly/db, Ciklusidő, `spruWeight`→„Fröccsöntési hulladék (g)", `autoUpdateInventory`→„Automatikus készlet", `lowStockThreshold`→„Alacsony készlet küszöb"…), `shift` (Lövésszám, Gyártott db…), `defect` (Mennyiség, Indok), `machine`, `user`, `material`, `inventory`.
- `displayValue(v)` — táblázatos rövidítés: null/''/undefined → „—", boolean → „Igen"/„Nem", number → `toLocaleString('hu-HU')`, string >80 kar. → 77+„…", objektum → JSON rövidítve.

#### 12.2.5 Méret-korlát / pruning

**SZABÁLY:** `AUDIT_LOG_MAX_ENTRIES = 10000` (localStorage ~5 MB miatt). `pruneAuditLog(entries, keepLast = 10000)` — ha `length <= keepLast` az EREDETI tömböt adja vissza (referencia-azonos, React re-render kerülés); egyébként `createdAt` szerint csökkenőbe rendez, `slice(0, keepLast)`, majd `.reverse()` (visszaáll a tárolási ascending sorrend).

#### 12.2.6 Backend audit-írás (`auditService.ts`)

`recordAudit(input: RecordAuditInput): void` — szinkron (better-sqlite3 szinkron; mutáció + audit ugyanabban a tickben). **SZABÁLY:** `action === 'update'` és nincs tényleges `changes` (üres) → NEM logol (konzisztens a frontend „csak valódi változás" viselkedésével). `id = uuidv4()`, `changes` JSON-stringként vagy `null`, `userName ||= config.defaultAuditUser` ('system'). Írás után `broadcast({ type: 'auditLog', action: 'create', id })` (SSE → Activity Log real-time frissül több gépen).

A `crudFactory` minden create/update/delete-nél hívja `recordAudit`-ot; az `entityName`-et a `pickName(row, nameField)` adja (prioritás: `nameField` → `orderNumber` → `productName` → `name` → `id`); a userId/userName a `userOf(req)`-ből (`req.user`). Update-nél a `diffShallow(before, after)` adja a `changes`-t (a `createdAt`/`updatedAt` kihagyva; tömb/objektum deep-string-compare). Az audit-írás hibája NEM akadályozza a sikeres választ (csak console.error).

#### 12.2.7 Audit-olvasó API (`routes/auditLog.ts`) és repo

- GET `/api/v1/audit-log` — csak olvasás. Querystring `auditLogQuerySchema`-val validálva: `{ entityType?, entityId?, action?, limit(1..1000, def 100), offset(≥0, def 0), since? }` (`since` ISO/`YYYY-MM-DD`). Feltételek `and(...)`-dal, `orderBy(desc(createdAt))`, `limit`/`offset`. A `changes` JSON parse-olva (`safeParse`, hibánál a nyers string).
- POST `/api/v1/audit-log/prune` — szerver-oldali rotáció, `keepLast` clamp `1..100000` (def 10000). Ha `$count <= keepLast` → `{ deleted:0, total }`; egyébként a `keepLast-1` offszetű sor `createdAt`-ja a cutoff, és `delete where createdAt < cutoff`. Idempotens.

`src/lib/db/repos/auditLog.ts` (Dexie/IndexedDB oldali repo — párhuzamos kliens-tár): indexek `entityType`, `entityId`, `action`, `createdAt`, összetett `[entityType+entityId]`. Metódusok: `list`, `getById`, `listPaged({limit=50, offset=0, entityType?, action?})` (createdAt desc), `byEntity`, `byEntityType`, `byAction`, `save`/`saveMany` (put/bulkPut), `delete`/`deleteMany`, `count`, `pruneOlderThan(isoDate)` (irreverzibilis), `live()` (Dexie liveQuery, createdAt desc).

DB-séma (`audit_log`): `id` PK, `entity_type` (enum, notNull), `entity_label` (def ''), `entity_id` (notNull), `entity_name` (def ''), `action` (enum, notNull), `changes` (TEXT JSON, nullable), `notes`, `user_id`, `user_name`, `created_at` (notNull, default now). Indexek: `audit_entity_idx (entity_type, entity_id)`, `audit_created_idx (created_at)`.

---

### 12.3 Dokumentum-sorszámozás

#### 12.3.1 Szállítólevél / CMR sorszám (`generateDeliveryNoteSequenceNumber`, `src/lib/helpers.ts`)

```
generateDeliveryNoteSequenceNumber(
  deliveryNotes: { sequenceNumber: string; type: string }[],
  type: 'delivery' | 'cmr'
): string
```
**SZABÁLY:** prefix `type === 'delivery' ? 'SZL' : 'CMR'`. A megegyező típusú jegyzékekből a `sequenceNumber` `^(SZL|CMR)(\d+)$` mintával parse-olt számának maximumát veszi, +1, és `padStart(4, '0')`-val formáz → `SZL0001`, `CMR0042` stb. (négy számjegy, prefixhez ragasztva, elválasztó nélkül). Hívás: `generateDeliveryNoteSequenceNumber(deliveryNotes || [], 'delivery')` szállítólevélnél és `'cmr'` CMR-nél (App.tsx). A generált érték a `DeliveryNote.sequenceNumber` mezőbe kerül, és megjelenik a fájlnévben (`${type}_${sequenceNumber}_${customer}.pdf`), e-mail tárgyban, sablon-tokenben (`{{sorszam}}` / `{{sequenceNumber}}`).

Megjegyzés: a `DeliverySettingsDialog` egy KÜLÖN, prefix-alapú formátumot is kínál (`deliveryPrefix: 'SZL'`, pl. „SZL-2025-0001") — ez a beállítási dialógus mintája, míg a fenti `generateDeliveryNoteSequenceNumber` a tényleges, kötőjel nélküli `SZL####` generátor.

#### 12.3.2 Vevőnkénti sorszám-számlálók (`CustomerSequenceCounter`)

Külön, vevőnként tárolt egész számlálók (nem a globális SZL/CMR-hez, hanem vevő-specifikus szállítólevél-sorszámhoz).

DB-séma `customer_sequences`: `customer_id` PK (TEXT — a kulcs a vevő azonosítója/neve), `sequence` (INTEGER, notNull, def 0), `updated_at` (notNull, def now).

Route (`routes/customerSequences.ts`):
- GET `/api/v1/customer-sequences` → `Record<string, number>` (teljes `{ [customerId]: sequence }` térkép).
- PUT `/api/v1/customer-sequences/:id` — body `customerSequenceUpsertSchema` = `{ sequence: z.number().int().min(0) }`; üres `id` → `badRequest('Érvénytelen customerId')`; upsert (`onConflictDoUpdate` a `customerId`-re), válasz `{ customerId, sequence, updatedAt }`.

Frontend hozzáférés: `useCustomerSequences()` hook; backup-ba is bekerül (`customerSequences?: Record<string, number>`).

---

### 12.4 Soft-delete / Lomtár (trash)

**SZABÁLY:** a törlés SOHA nem kemény-töröl azonnal — a CRUD-factory DELETE-je egy tranzakcióban a teljes rekord-payloadot a `trash` táblába menti (`moveToTrash`), majd törli a fő táblából. A törölt tétel **30 napig** visszaállítható; a lejárt tételeket a napi ütemezett job véglegesen törli.

DB-séma `trash`: `id` PK (uuid), `entity_type` (notNull), `entity_id` (notNull), `entity_label` (def ''), `entity_name` (def ''), `payload` (TEXT, notNull — a nyers, JSON-mezőkkel szerializált rekord), `deleted_by` (def ''), `deleted_by_name` (def ''), `deleted_at` (notNull, ISO). Indexek: `trash_deleted_at_idx`, `trash_entity_idx (entity_type, entity_id)`.

Szolgáltatás (`trashService.ts`):
- `registerTrashable(entityType, table, label)` — entityType → cél-tábla + felirat registry (a `crudFactory` minden resource-nál hívja, `registerCrudRoutes` elején).
- `moveToTrash({ entityType, entityId, entityLabel, entityName, row, deletedBy?, deletedByName? })` — beszúr a `trash`-be (`payload = JSON.stringify(row)`, `deletedAt = now`).
- `listTrash(): TrashRow[]` — payload NÉLKÜL (könnyű lista), `deletedAt` desc.
- `restoreFromTrash(trashId): RestoreResult` — **SZABÁLY:** tétel nincs → `{ok:false, reason:'not-found'}`; ismeretlen entity-típus (nincs a registry-ben) → `'unknown-type'`; **ha az eredeti id már létezik a cél-táblában (időközben újra létrehozták) → `'conflict'`**; egyébként tranzakcióban visszaszúrja a payloadot ÉS törli a lomtárból → `{ok:true, entityType, entityId}`.
- `purgeTrashItem(trashId): boolean` — egy tétel végleges (kemény) törlése.
- `purgeExpiredTrash(retentionDays = 30): number` — `deletedAt < (now - retentionDays nap)` sorok kemény törlése, visszaadja a törölt darabszámot.

Route (`routes/trash.ts`) — **mind csak admin** (`preHandler: requireRole('admin')`):
- GET `/api/v1/trash` → `listTrash()`.
- POST `/api/v1/trash/:id/restore` → hibakódok: not-found→404, conflict→409, unknown-type→400 (magyar üzenettel); sikernél `broadcast({ type: entityType, action: 'create', id })` (SSE) és `{ ok:true }`.
- DELETE `/api/v1/trash/:id` → `purgeTrashItem`; nincs → 404; siker → 204.
- DELETE `/api/v1/trash` → teljes ürítés = `purgeExpiredTrash(0)` (0 napos megőrzés = minden lejárt), válasz `{ deleted }`.

---

### 12.5 Mentés / visszaállítás (backup/restore)

#### 12.5.1 Kliens-oldali JSON export/import (`src/components/BackupRestore.tsx`)

`BackupData` alak: `{ version: string; timestamp: string; orders: Order[]; customers: Customer[]; products: Product[]; deliveryNotes: DeliveryNote[]; customerSequences?: Record<string, number>; cmrSettings?: CmrLayoutSettings }`. Aktuális verzió `'1.0'`.

- `createBackup()` — a szerverről (useServerCrud) olvasott orders/customers/products/deliveryNotes + customerSequences + cmrSettings JSON-be szerializálva, letöltés `produktivpro-backup-${yyyy-MM-dd-HHmm}.json` néven; a mentés metaadata `useKV<SavedBackup[]>('backups', [])`-be is bekerül (id, name, timestamp, size, darabszámok, teljes `data`).
- `handleFileImport()` → `handleRestoreData(data)` — a fájlt először `JSON.parse`, majd **strukturális Zod-validáció** `validateBackup` (`src/lib/backupSchema.ts`); hibás shape → elutasítás toast-tal. **SZABÁLY (verzió-eltérés):** ha `data.version !== '1.0'`, kiemelt (destruktív színű) figyelmeztetés, hogy a visszaállítás hiányos adatokat eredményezhet — de átmehet.
- **Restore = diff-alapú szerver-szinkron** (`syncToServer<T extends {id}>(api, next)`): a `nextMap`-ben nem szereplő meglévő elemeket `api.remove`; az újakat `api.add`; a megváltozottakat (`JSON.stringify` eltérés) `api.replace`. (Nem törli/ír felül vakon — id-alapú diff.)

#### 12.5.2 Szerver-oldali SQLite-mentés (`scheduledBackup.ts` + `routes/backup.ts`)

- `runBackupOnce(log)` — better-sqlite3 `.backup(dest)` online, konzisztens másolat (WAL mellett is) a `backups/` mappába (`<db_dir>/backups`), fájlnév `produktivpro_auto_<ISO-timestamp>.sqlite`. Ezután `pruneOldBackups` (csak az `produktivpro_auto_*.sqlite`, `mtime` a cutoff alatt — a kézieket nem bántja) ÉS `purgeExpiredTrash(RETENTION_DAYS)`.
- `startScheduledBackups(log)` — idempotens; `DISABLE_SCHEDULED_BACKUP=true` esetén kikapcsolt; egyébként induláskor +60 mp után az első mentés, majd `setInterval` **24 óránként**. `RETENTION_DAYS = BACKUP_RETENTION_DAYS || 30`. (ponytail: egyszerű setInterval, egy konténer-példányra.)
- Route-ok (`routes/backup.ts`), **mind `requireRole('admin')`**: POST `/api/v1/backup/create` (azonnali mentés, „Mentés most" gomb → `{ok:true}`); GET `/backup/download` (élő DB stream, `Content-Disposition` attachment); GET `/backup/list` (`*.sqlite` fájlok, méret+mtime, reverse-sortolt); GET `/backup/:filename` (**path-traversal védelem:** csak `.sqlite`, `/` és `..` tiltva).

---

### 12.6 Kulcs-érték beállítástár (kvStore / app_settings)

Kétféle KV-tár létezik, eltérő hatókörrel:

**Kliens-lokális (`src/lib/kvStore.ts`)** — szinkron localStorage-wrapper, prefix `kv:`, a régi `spark.kv.*` helyettesítője. API: `get<T>(key)`, `set<T>(key, value)`, `delete(key)`, `keys()`, `subscribe(listener)`. Cross-tab szinkron `BroadcastChannel('produktivpro-kv')`-en (`KvBroadcastMessage = { type:'set'|'delete'; key; value?; ts }`) + natív `storage` esemény + `window` `kv:change` esemény. **Kvóta-figyelés:** `ESTIMATED_QUOTA_BYTES = 5MB`, `QUOTA_WARNING_THRESHOLD = 0.8`; `getQuotaUsage()` a `kv:` kulcsokra becsül; `set`-nél ≥80%-nál egyszer/session `kv:quota-warning`, QuotaExceededError-nál `kv:quota-exceeded` esemény (App.tsx toast-ol); hibát nem dob tovább (nem öli a rendert). Itt él az `audit-log` és a `backups` kulcs is (useKV-n át).

**Szerver-oldali, megosztott (`app_settings` tábla + `routes/settings.ts`)** — mindenki ugyanazt látja (shared config). Séma: `key` PK, `value` (TEXT JSON, def `'{}'`), `updated_at`. GET `/api/v1/settings/:key` → `{ key, value(parsed), updatedAt }` (nincs → `{ value:{}, updatedAt:null }`); PUT `/api/v1/settings/:key` body `appSettingUpsertSchema` = `{ value: z.unknown() }`, JSON-stringként upsert (`onConflictDoUpdate` a `key`-re). Frontend hook: `useAppSetting<T>(key, defaultValue): [value, setter, loading]`.

**Sablon-beállítás kulcsok (a szállítólevél/CMR/etikett generáláshoz):**
- `active-templates` — `useAppSetting<{ cmr?: string; delivery?: string; pallet?: string; 'box-label'?: string }>('active-templates', {})` (App.tsx): melyik mentett sablon aktív dokumentumtípusonként.
- `saved-templates` — `useServerCrud('saved-templates', ...)` a `SavedTemplate` (HTML/CSS szállítólevél + CMR sablonok) CRUD-hoz; a `savedTemplates` a mentett sablonok listája.
- A dokumentum-generátorok (`deliveryHtmlTemplate.ts`, `cmrHtmlTemplate.ts`) fallback-ként a kliens-lokális `kvStore.get('active-templates')` / `kvStore.get('saved-templates')` értékeket olvassák, ha nincs explicit override paraméter.

---

## 13. UI-komponenskönyvtár és dizájn-konvenciók

### 13.1 Alapelvek és forrás

A frontend UI-rétege egy **shadcn/ui** (Radix UI primitívek + Tailwind CSS) alapú, a repóba **bemásolt** (nem npm-csomagként telepített) komponenskönyvtár. A komponensek forrása a `src/components/ui/` mappa (50 fájl), a fejlesztő szabadon szerkesztheti őket.

**Konfiguráció — `components.json` (repo gyökér):**
```
$schema: https://ui.shadcn.com/schema.json
style: "new-york"          // a shadcn "new-york" preset
rsc: false                  // nincs React Server Components
tsx: true
tailwind.config: "tailwind.config.js"
tailwind.css: "src/main.css"
tailwind.baseColor: "neutral"
tailwind.cssVariables: true
tailwind.prefix: ""         // nincs osztály-prefix
aliases: components=@/components, utils=@/lib/utils, ui=@/components/ui, lib=@/lib, hooks=@/hooks
iconLibrary: "lucide"       // FIGYELEM: a shadcn-generátor lucide-ot ír, de az APP saját komponensei phosphor-t használnak (ld. 13.6)
```

**SZABÁLY: A `@/` alias mindig a `src/`-re mutat** (Vite `resolve.alias`, `tsconfig` paths). Minden UI-komponens `@/lib/utils`-ból importálja a `cn()`-t és `@/components/ui/*`-ból a testvér-komponenseket.

**A shadcn-minta három invariánsa (minden komponens követi):**
1. **SZABÁLY: minden gyökérelemen `data-slot="<komponensnév>"` attribútum van** (pl. `data-slot="button"`, `data-slot="select-trigger"`, `data-slot="table-cell"`, `data-slot="dialog-content"`). Ez a strukturális horgony a skin-rendszerhez és a globális CSS-hez — soha ne töröld.
2. **SZABÁLY: az osztályok összefűzése mindig `cn(...)`-nel történik.** `cn` = `twMerge(clsx(inputs))` (`src/lib/utils.ts`), csomagok: `clsx` + `tailwind-merge`. Ez oldja fel a Tailwind-osztály-ütközéseket, hogy a hívó `className` prop-ja felülírhassa az alapstílust.
3. **Variánsok `cva` (`class-variance-authority`)-val**, `VariantProps<typeof …Variants>` típussal, `defaultVariants`-szal. A komponensek nem `forwardRef`-esek, hanem sima `function`-ök `ComponentProps<"tag">` / `ComponentProps<typeof Primitive>` props-szal, spread `{...props}`-szal.

### 13.2 A teljes komponenslista (`src/components/ui/`, 50 fájl)

**Radix-alapú shadcn primitívek (44):** `accordion`, `alert-dialog`, `alert`, `aspect-ratio`, `avatar`, `badge`, `breadcrumb`, `button`, `calendar` (react-day-picker), `card`, `carousel` (embla-carousel-react), `chart` (recharts), `checkbox`, `collapsible`, `command` (cmdk), `context-menu`, `dialog`, `drawer` (vaul), `dropdown-menu`, `form` (react-hook-form + `@hookform/resolvers` mintára), `hover-card`, `input-otp` (input-otp), `input`, `label`, `menubar`, `navigation-menu`, `pagination`, `popover`, `progress`, `radio-group`, `resizable` (react-resizable-panels), `scroll-area`, `select`, `separator`, `sheet`, `sidebar`, `skeleton`, `slider`, `sonner`, `switch`, `table`, `tabs`, `textarea`, `toggle-group`, `toggle`, `tooltip`.

**App-specifikus (nem shadcn) egyedi komponensek (4), üzemi/érintős bevitelhez — ld. 13.7:** `number-stepper.tsx`, `touch-numpad.tsx`, `time-input-24.tsx`, `time-input-24.test.ts`.

Radix-csomagok mind `@radix-ui/react-*` `^1.x`/`^2.x` verziók (ld. `package.json`).

### 13.3 A fő komponensek pontos API-ja

#### Button (`button.tsx`)
- `buttonVariants = cva(base, { variants: { variant, size }, defaultVariants })`.
- **Alaposztályok (base):** `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all`, tiltott állapot `disabled:pointer-events-none disabled:opacity-50`, SVG-kezelés `[&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0`, fókusz `focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]`, érvénytelenség `aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive`.
- **`variant` értékek:** `default` (bg-primary), `destructive`, `outline`, `secondary`, `ghost`, `link`. Default: `default`.
- **`size` értékek:** `default` (`h-9 px-4 py-2 … coarse:h-11 coarse:px-5`), `sm` (`h-8 … coarse:h-10`), `lg` (`h-10 … coarse:h-12`), `icon` (`size-9 coarse:size-11`). Default: `default`.
- **SZABÁLY (érintő-célpont): minden méret `coarse:` variánssal nagyobbra vált érintőképernyőn** (pointer:coarse — tablet/telefon), egérrel (fine) marad a kompakt méret. Ez az egész könyvtár átfogó konvenciója (ld. 13.5 screens).
- Props: `ComponentProps<"button"> & VariantProps & { asChild?: boolean }`. `asChild` → `Slot` (Radix) helyettesíti a `<button>`-t.
- **Kettős data-attribútum: `data-slot="button"` ÉS `data-variant={variant ?? 'default'}`** — utóbbira a Prime-skin CSS-e horgonyoz (ld. 13.9).

#### Input (`input.tsx`)
- Sima `<input>`, `data-slot="input"`. Alap: `h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs md:text-sm`, sötét `dark:bg-input/30`, placeholder/selection tokenek, fájl-input stílus. **Érintő-felülbírálás: `coarse:h-11 coarse:px-3.5 coarse:text-base`** (36px→44px). Fókusz- és `aria-invalid`-gyűrű mint a Button-nél.

#### Select (`select.tsx`, Radix `@radix-ui/react-select`)
- Exportok: `Select, SelectGroup, SelectValue, SelectTrigger, SelectContent, SelectLabel, SelectItem, SelectSeparator, SelectScrollUpButton, SelectScrollDownButton`.
- `SelectTrigger` extra prop: `size?: "sm" | "default"` → `data-size` attribútum (`data-[size=default]:h-9 data-[size=sm]:h-8`). Jobb oldali `ChevronDownIcon` (lucide) `opacity-50`.
- `SelectContent` default `position="popper"`, `SelectPrimitive.Portal`-ba renderel, `data-slot="select-content"`, Radix animációs data-attribútumok (`data-[state=open]:animate-in` stb.), `max-h-(--radix-select-content-available-height)`, `min-w-[8rem]`.
- `SelectItem`: `data-slot="select-item"`, kiválasztás-jelző jobb oldalt `CheckIcon`, `SelectPrimitive.ItemText`.

#### Dialog (`dialog.tsx`, Radix `@radix-ui/react-dialog`)
- Exportok: `Dialog, DialogTrigger, DialogPortal, DialogClose, DialogOverlay, DialogContent, DialogHeader, DialogFooter, DialogTitle, DialogDescription`.
- `DialogOverlay`: `fixed inset-0 z-50 bg-black/50` + fade animáció.
- `DialogContent`: portálba renderel Overlay-jel, `data-slot="dialog-content"`, középre `top-[50%] left-[50%] translate-[-50%,-50%]`, `z-50 grid w-full max-w-[calc(100%-2rem)] gap-4 rounded-lg border p-6 shadow-lg`, zoom+fade animáció. Beépített jobb-felső záró gomb (`XIcon` + `sr-only "Close"`).
- `DialogHeader`: `flex flex-col gap-2 text-center sm:text-left`. `DialogFooter`: `flex flex-col-reverse gap-2 sm:flex-row sm:justify-end`. `DialogTitle`: `text-lg font-semibold`. `DialogDescription`: `text-muted-foreground text-sm`.

#### Table (`table.tsx`)
- **SZABÁLY: a `Table` a `<table>`-t egy `data-slot="table-container"` + `relative w-full overflow-x-auto` `<div>`-be csomagolja** — a vízszintes görgetés mindig a konténerben történik.
- Exportok: `Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption`. `TableRow`: `hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors`. `TableHead`/`TableCell`: checkbox-cellák speciális kezelése (`[&:has([role=checkbox])]:pr-0`).
- **SZABÁLY (rögzített oszlopok — Rendelések tábla):** a `th.pinned-col`/`td.pinned-col` osztály `position: sticky; z-index:5; background: var(--background)` (páros sor `--row-stripe`, hover `--row-hover` — dark-safe, nem hardcode). Az utolsó rögzített oszlop `.pinned-col-last` árnyékot kap. **Ha a tábla külső `ScrollArea`-ban görget**, a `.pin-scroll-host` szülőn a belső `[data-slot="table-container"]` `overflow: visible`-re állítódik, hogy a sticky a ScrollArea-hoz igazodjon (ld. `index.css`).

#### Card (`card.tsx`)
- Exportok: `Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter`. `Card`: `bg-card text-card-foreground flex flex-col gap-6 rounded-xl border py-6 shadow-sm`. `CardHeader` container-query-alapú grid (`@container/card-header`, `has-data-[slot=card-action]:grid-cols-[1fr_auto]`).

#### Sidebar (`sidebar.tsx`) — a legösszetettebb komponens
- **Konstansok:** `SIDEBAR_COOKIE_NAME="sidebar_state"`, `SIDEBAR_COOKIE_MAX_AGE=60*60*24*7` (7 nap), `SIDEBAR_WIDTH="16rem"`, `SIDEBAR_WIDTH_MOBILE="18rem"`, `SIDEBAR_WIDTH_ICON="3rem"`, `SIDEBAR_KEYBOARD_SHORTCUT="b"`.
- **Kontextus** `SidebarContext` (`useSidebar()` hook, hibát dob provider nélkül): `{ state: "expanded"|"collapsed", open, setOpen, openMobile, setOpenMobile, isMobile, toggleSidebar }`.
- `SidebarProvider`: kontrollálható (`open`/`onOpenChange`) vagy belső állapot (`defaultOpen=true`). **SZABÁLY: a nyitott/zárt állapot a `sidebar_state` cookie-ba mentődik** minden `setOpen`-nél. **SZABÁLY: `Cmd/Ctrl+B` globális gyorsbillentyű váltja a sidebart.** Mobilon (`useIsMobile`, `@/hooks/use-mobile`) `Sheet`-ként (vaul/Radix) jelenik meg, desktopon fix `Sidebar`. CSS-változókat ad: `--sidebar-width`, `--sidebar-width-icon`.
- `Sidebar` props: `side: "left"|"right"` (def left), `variant: "sidebar"|"floating"|"inset"` (def sidebar), `collapsible: "offcanvas"|"icon"|"none"` (def offcanvas). data-attribútumok vezérlik a stílust: `data-state`, `data-collapsible`, `data-variant`, `data-side`.
- Al-komponensek (mind `data-slot` + `data-sidebar`): `SidebarTrigger` (PanelLeftIcon), `SidebarRail`, `SidebarInset` (`<main>`), `SidebarInput`, `SidebarHeader/Footer/Separator/Content/Group/GroupLabel/GroupAction/GroupContent`, `SidebarMenu/MenuItem/MenuButton/MenuAction/MenuBadge/MenuSkeleton/MenuSub/MenuSubItem/MenuSubButton`.
- `sidebarMenuButtonVariants` (cva): `variant: default|outline`, `size: default(h-8)|sm(h-7)|lg(h-12)`. `SidebarMenuButton` prop `tooltip?: string | TooltipContentProps` — collapsed állapotban jobbra jelenik meg. Aktív állapot: `isActive` → `data-active` → `data-[active=true]:bg-sidebar-accent`.
- Az egész sidebar a `--sidebar*` szín-tokeneken fut (`bg-sidebar`, `text-sidebar-foreground`, `bg-sidebar-accent` stb.), amiket a téma és a skinek definiálnak.

### 13.4 Ikonok, Toast, nyelv

**Ikonok — `@phosphor-icons/react` (`^2.1.7`):** ez az APP fő ikonkészlete (78 fájl importál belőle). Named import, pl. `import { Factory, Warning, Package } from '@phosphor-icons/react'`. **`weight` prop konvenció (leggyakoribb→ritkább): `duotone` (96×), `fill` (53×), `bold` (33×)**; méret Tailwind `w-*/h-*` osztályokkal (pl. `w-5 h-5`). A `src/components/ui/*` shadcn-primitívek ezzel szemben **lucide-react** (`^0.484.0`) ikonokat használnak, mégpedig fa-shakelt al-útvonalról importálva: `import CheckIcon from "lucide-react/dist/esm/icons/check"` (bundle-méret miatt). **Konvenció: app-oldali UI → phosphor; belső shadcn-primitív dísz-ikon → lucide.**

**Toast — `sonner` (`^2.0.1`):** `src/components/ui/sonner.tsx` egy `Toaster` wrappert exportál, ami `next-themes`-ből olvassa a `theme`-et és a színeket CSS-változókra köti (`--normal-bg: var(--popover)`, `--normal-text: var(--popover-foreground)`, `--normal-border: var(--border)`). **A `toast` API-t közvetlenül `sonner`-ből importálják** (`import { toast } from 'sonner'`), a hívási minta app-szerte: `toast.success` (157×), `toast.error` (114×), `toast.warning` (16×), `toast.info` (11×). *Megjegyzés a rebuildhez:* egyetlen `<Toaster />` példányt a gyökérben (App/AuthGate szinten) kell mountolni.

**Nyelv: SZABÁLY: a teljes UI magyar** (`index.html` `<html lang="hu">`). A domain-kifejezések állandók: rendelés, szállítólevél, műszak, hulladék/selejt, vevő, termék, készlet, gép, karbantartás, jelenlét, árajánlat. A kód-kommentek és a felhasználónak szánt szövegek (toast, gombfelirat, `aria-label`, `title`) mind magyarul.

### 13.5 Tailwind v4 + `tailwind.config.js`

**Tailwind CSS v4** (`^4.1.11`, `@tailwindcss/vite` plugin + `@tailwindcss/postcss`). A CSS-belépő `@import 'tailwindcss'` (nem a v3-as `@tailwind` direktívák). Extra pluginek: `@tailwindcss/container-queries`, `tw-animate-css` (animációs utility-k a Radix data-state-ekhez).

**`tailwind.config.js` lényege** (a config opcionálisan mergel egy `./theme.json`-t, ha létezik):
- `content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"]`, `container: { center, padding: "2rem" }`.
- **Egyedi `screens` (raw media):** `coarse: (pointer: coarse)`, `fine: (pointer: fine)`, `pwa: (display-mode: standalone)`. A `coarse:` az érintő-célpont-nagyítás alapja az egész könyvtárban.
- **Színskálák CSS-változókra kötve:** `neutral` (1–12 + a1–a12 alpha + contrast), `accent` (1–12+contrast), `accent-secondary` (1–12+contrast), `fg`/`fg.secondary`, `bg`/`bg.inset`/`bg.overlay`, `focus-ring` — mind `var(--color-*)`. Ezek forrása a `theme.css` (Radix-színek).
- **`borderRadius`** `sm/md/lg/xl/2xl/full` → `var(--radius-*)`. **`spacing`** teljes skála (`px`…`96`) → `var(--size-*)` (skálázható a `--size-scale` szorzóval, ld. theme.css).
- **`darkMode: ["selector", '[data-appearance="dark"]']`** — *legacy* beállítás. A ténylegesen aktív sötét-mód-mechanizmus azonban a `next-themes` `.dark` osztálya (`main.css`-ben `@custom-variant dark (&:is(.dark *))`), ez a mérvadó a rebuildnél.

### 13.6 CSS-fájlrendszer és a téma (oklch tokenek)

**Betöltési sorrend (`src/main.tsx`):** `import "./main.css"` → `"./styles/theme.css"` → `"./index.css"` → `"./styles/skins.css"`.

1. **`src/main.css`** — a shadcn-alap réteg: `@import 'tailwindcss'`, importálja `theme.css`-t és `index.css`-t, `@custom-variant dark (&:is(.dark *))`, `@config '../tailwind.config.js'`. Tartalmaz egy alap shadcn `:root`/`.dark` token-készletet (semleges neutral, `--radius: 0.625rem`, `--chart-1..5`, `--sidebar*`) és egy `@theme inline` blokkot, ami a `--color-*` és `--radius-*` Tailwind-tokeneket a `--*` változókra köti; `@keyframes accordion-down/up`. `@layer base { body { @apply bg-background text-foreground } }`.
2. **`src/styles/theme.css`** — a Radix-színrendszer: `@import '@radix-ui/colors/*'` (kb. 30 színcsalád világos+sötét változata: sage, olive, sand, red, ruby, crimson, pink, plum, purple, violet, iris, indigo, blue, cyan, teal, jade, green, grass, bronze, gold, brown, orange, amber, yellow, lime, mint, sky, tomato, gray, mauve, slate). A `#spark-app` scope-on definiálja a `--size-*` spacing-skálát (`--size-scale` szorzóval), a `--radius-*`-t (`--radius-factor`), a `--color-neutral-*` = slate, `--color-accent-*` = blue, `--color-accent-secondary-*` = violet leképzéseket, `--color-fg/-bg/-focus-ring`, font-változókat. `#spark-app.dark-theme` felülírja a bg-tokeneket. (A `spark` prefix a Spark/GitHub template-örökség.)
3. **`src/index.css`** — **az APP mérvadó token-készlete** (ez tölt be utoljára, ez nyer). Itt vannak az app egyedi **oklch** színtokenjei `:root`-ban és a `.dark`-ban:
   - `:root` (világos, kék márka): `--background: oklch(0.99 0.003 250)`, `--foreground: oklch(0.25 0.02 250)`, `--primary: oklch(0.35 0.08 250)`, `--secondary: oklch(0.50 0.02 250)`, `--muted`, `--accent: oklch(0.68 0.18 45)` (narancs kiemelés), `--destructive: oklch(0.60 0.22 25)`, **app-egyedi `--success: oklch(0.65 0.15 145)` és `--warning: oklch(0.75 0.15 75)`** (+ `-foreground` párjaik), `--border`/`--input`/`--ring`, táblázat `--row-stripe`/`--row-hover`, `--radius: 0.5rem`.
   - `.dark` blokk: ugyanezen tokenek sötét értékei (`--background: oklch(0.20 0.02 250)` stb.). **SZABÁLY: a `.dark`-blokk az `index.css`-ben él (a legkésőbb betöltött fájlban), mert a `main.css` alap dark-blokkja nem tartalmazza az app egyedi `--success`/`--warning`/`--row-*` tokenjeit** — ezért itt kell felülírni, különben sötét módban hiányoznának.
   - `@theme { --color-*: var(--*) }` — a Tailwind-utility-k (`bg-background`, `text-primary`, `bg-success` stb.) ezekre a tokenekre kötve; `--radius-*` a `--radius`-ból számolva.
   - **`body { font-family: 'IBM Plex Sans', system-ui, sans-serif }`**; `.font-mono { font-family: 'JetBrains Mono', monospace; font-variant-numeric: tabular-nums }`.
   - Egyedi effektek: `@keyframes pp-brand-blink` + `.pp-brand-alert` (olvasatlan üzenetnél villogó piros márkanév a fejlécben; `prefers-reduced-motion` esetén álló piros); a `.pinned-col`/`.pin-scroll-host` sticky-oszlop szabályok (ld. 13.3 Table).

**Sötét mód:** `next-themes` `ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange` (`main.tsx`), a `<html>`-re `.dark` osztályt tesz. `ThemeToggle.tsx`: `useTheme()` → `resolvedTheme`, egyszerű világos↔sötét kapcsoló (Phosphor `Sun`/`Moon`), **hydration-mismatch ellen csak `mounted` után renderel ikont**.

### 13.7 App-specifikus üzemi UI-komponensek

- **`NumberStepper` (`number-stepper.tsx`):** szám-mező `−`/`+` léptető gombokkal, kesztyűs/érintő bevitelhez. Props: `value:string`, `onChange:(v)=>void`, `step=1`, `min=0`, `id`, `placeholder`, `autoFocus`, `onKeyDown`, `inputClassName`, `buttonClassName`, `inputRef:Ref<HTMLInputElement>`, `inputMode: 'numeric'|'decimal'|'none'` (`'none'` → nem jön fel a rendszer-billentyűzet, saját numpadhoz), `onInputFocus`. Phosphor `Minus`/`Plus`, a shadcn `Button`+`Input` fölé építve.
- **`TouchNumpad` (`touch-numpad.tsx`):** tableten a rendszer-billentyűzet helyett nagy gombos numpad, a szám-mező alatt (a mező `inputMode='none'`-nal nem hívja fel a rendszer-billentyűzetet). Exportál egy `useIsTouch()` hookot (`window.matchMedia('(pointer: coarse)').matches`). Props közt a szerkesztett mező neve fejlécként. Phosphor `CheckCircle` a nyugtázáshoz.
- **`TimeInput24` (`time-input-24.tsx` + `time-input-24.test.ts`):** 24 órás időbeviteli mező, saját unit-teszttel (a könyvtár egyetlen tesztelt komponense).

### 13.8 Skin-rendszer (felhasználónkénti megjelenés)

Az alap-témán túl négy alternatív „skin" választható; a mechanizmus a `<html data-skin="…">` attribútum + a `src/styles/skins.css`.

- **`SKINS` lista (`src/components/SkinSelect.tsx`):** `{ id:'', name:'Alap' }`, `{ id:'prime', name:'Prime' }` (primeng.dev — slate + smaragd, aláhúzásos fülek), `{ id:'ipari', name:'Ipari-modern' }` (sötét menü, világos munkaterület, kék), `{ id:'minimal', name:'Világos-minimál' }` (indigó), `{ id:'uzemi', name:'Üzemi-kontraszt' }` (fekete menü, borostyán, vastag kontúrok). Mindegyiknek `desc` mezője is van.
- **Alkalmazás:** `applyDataSkin(id)` a `document.documentElement.dataset.skin`-t állítja (üres id → törli). **`applySavedSkin()` a `main.tsx`-ben, még az első render ELŐTT fut** (nincs villanás/FOUC).
- **SZABÁLY: a skin FELHASZNÁLÓNKÉNT él.** Bejelentkezve a saját `user.skin` mezőbe mentődik a szerverre (`useAuth().setUserSkin(id)`) — más felhasználót nem érint, és eszközfüggetlenül követi a belépést. **Bypass/dev módban a tartalék a `localStorage['pp-skin']`.** A mentés hibájakor `toast.error('A megjelenés mentése nem sikerült')`.
- **DB-háttér — `0025_user_skin.sql` migráció:** `ALTER TABLE users ADD COLUMN skin text DEFAULT '' NOT NULL;`
- `SkinSelect` UI: fejléc-gomb (Phosphor `Palette`, `weight="bold"`) → `DropdownMenu`, minden skin egy `DropdownMenuItem` (név + halvány `desc`), az aktív mellett `Check` ikon.
- **A skinek szerkezete (`skins.css`):** minden skin két rétegű — (1) **szín-tokenek**: az `index.css` `--background`/`--primary`/… és `--sidebar*` változóinak felülírása `html[data-skin='…']` és `html.dark[data-skin='…']` blokkban (a sötét móddal szabadon kombinálható); (2) **kialakítás**: strukturális felülírások a shadcn `data-slot` attribútumaira. Pl. a `prime` skin a PrimeNG/Aura formavilágot hozza: `[data-slot='card']` lágy árnyék+hover-emelkedés, `[data-slot='tabs-trigger']` aláhúzásos aktív-jelző (`::after`), `[data-slot='table-head']` félkövér/tágas, `[data-slot='button'][data-variant='…']` „outlined" gombok szerep szerinti kontúrszínnel, `[data-slot='input']`/`[data-slot='select-trigger']` Aura fókuszgyűrű, `[data-slot='dialog-content']` nagy árnyék, egyedi görgetősáv, `.stat-tile` csempe-stílus. **A skin-CSS a `data-slot`/`data-variant` horgokra épül — ez a fő ok, amiért ezeket soha nem szabad eltávolítani a komponensekből.**

### 13.9 Dizájn-konvenciók összefoglaló (rebuild-checklist)

- **SZABÁLY: minden interaktív UI-elem `data-slot` (és a Button-nél `data-variant`) attribútumot visel** — a globális CSS és a skinek erre horgonyoznak.
- **SZABÁLY: színt/méretet mindig szemantikus tokenen keresztül** (`bg-primary`, `text-muted-foreground`, `border-input`, `--success`, `--warning`, `--row-stripe`) — soha ne hardcode-olj oklch/hex értéket komponensbe, hogy a téma és a skinek működjenek (a `.pinned-col` és a skin-CSS a token-alapú megközelítést szándékosan követi, dark-safe).
- **SZABÁLY: érintő-nagyítás `coarse:` variánssal** minden bevihető/kattintható elemen (min. 44px tap-target tableten).
- `cn()`-nel fűzd az osztályokat; a hívó `className`-je felülírhatja az alapot (tailwind-merge).
- Betűk: `IBM Plex Sans` (body), `JetBrains Mono` + `tabular-nums` a számoknak (`.font-mono`).
- Ikon: app-UI → Phosphor (`weight` prop), belső shadcn-dísz → tree-shakelt lucide al-import.
- Toast: `sonner`, `toast.success/error/warning/info`, egyetlen gyökér-`<Toaster/>`.
- Sötét mód: `next-themes` `.dark` osztály (nem a config `[data-appearance="dark"]` legacy szelektora).
- Nyelv: kizárólag magyar UI, megőrzött domain-kifejezésekkel.
- **SZABÁLY (memória-preferencia): ha a rebuild során bármilyen SZÍN-választó UI kerül a rendszerbe, azt a v1.3.0 színválasztó-sémával kell megvalósítani.** (A jelenlegi alrendszer nem tartalmaz szín-picker komponenst; a színválasztás itt a fix skin-palettákra és az oklch téma-tokenekre korlátozódik.)

---

## Függelék — a dokumentum eredete és karbantartása

- Ez a spec a **ProduktívPro v3.5.1** éles kódbázisából készült (repo: `~/Downloads/Magma Docker`), 13 párhuzamos kód-olvasó ügynök feltérképezésével, majd kézi összeszerkesztéssel.
- **SZABÁLY:** ha a rendszer változik, a spec is változzon — az „A. Globális szabályok" fejezet az elsődleges igazságforrás, a számozott fejezetek a részletek.
- A rekonstrukció sorrend-javaslata: (1) monorepo + Docker váz → (2) adatmodell + Zod-sémák → (3) migrációk + DB → (4) API/CRUD-gyár + auth + SSE → (5) frontend váz (router, shell, useServerCrud) → (6..13) modulok. A rész-szállítás (7.) és az RBAC/audit (12.) a legkényesebb — ezeket tesztekkel is fedd le.
