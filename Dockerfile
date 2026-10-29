# ProduktívPro v4 — konténer-képfájl
#
# Cél: Unraid (linux/amd64), a v3 MELLETT, külön porton és külön adatkönyvtárral.
# A fejlesztői gép ARM, ezért amd64-re a `--platform linux/amd64` kapcsolóval kell
# építeni (emulációval lassú) — részletek: docs/DOCKER.md.
#
# Négy lépcső, mert a futtató képfájlba se fordító, se dev-függőség, se forrás ne kerüljön:
#   deps      — TELJES npm ci (a buildhez a dev-függőségek is kellenek)
#   builder   — a forrás + `npm run build`
#   prod-deps — KÜLÖN, tiszta `npm ci --omit=dev` (a builder node_modules-ja dev-szeméttel teli)
#   runtime   — karcsú alap + Chromium + betűtípusok, NEM-root felhasználóval
#
# NODE-VERZIÓ — 24 LTS, és ez nem ízlés kérdése:
#   - a better-sqlite3 13 `engines` mezője >=22 (ellenőrizve a telepített csomagban),
#   - az apps/api/dist futásidőben a `@produktivpro/contracts` workspace-csomagot
#     importálja, ami NYERS .ts-t exportál (packages/contracts/src/index.ts) — ezt
#     csak az a Node futtatja kapcsoló nélkül, amiben a típus-lehántás alapból be van
#     kapcsolva (22.18+ / 24+). A 20 LTS-en a szerver el sem indulna.
#   - a 24 aktív LTS, hosszabb támogatással, mint a 22; a fejlesztői gép 25-öse ehhez
#     a legközelebbi LTS.
# A pontos javítás-verzió szándékosan nincs beégetve (a `24` címke a bookworm alapon
# belül biztonsági javításokat kap); ha rögzíteni akarod: NODE_IMAGE build-argumentum.
ARG NODE_IMAGE=node:24-bookworm-slim

# ------------------------------------------------------------------------------
# 1. lépcső — függőségek (teljes, a buildhez)
# ------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# Előbb CSAK a manifesztek: így a forrás minden változása után is cache-ből jön a
# telepítés. A workspace-ek package.json-ja is kell, különben az npm nem tudja
# felépíteni a node_modules/@produktivpro/* szimlinkeket.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
# --ignore-scripts: NEM optimalizálás, hanem KÖTELEZŐ — a szerveren MÉRVE.
# A better-sqlite3 (13.0.3) natív modul, de kész binárist hoz (`prebuilds/`,
# benne a linux-x64.node), install-szkriptje NINCS, és a package.json-jában
# `"gypfile": false` áll — ami pont azt mondja az npm-nek, hogy ne fordítson.
# A node:24-bookworm-slim-ben lévő npm 11.19.0 ezt FIGYELMEN KÍVÜL HAGYJA, és a
# `binding.gyp` puszta létéből `node-gyp rebuild`-et indít, ami Python és C++
# fordító nélkül elhasal (ez buktatta el az első építést). Fordító-láncot
# telepíteni fölösleges lenne: a kész bináris ott van a csomagban.
#
# A fa HÁROM csomagjának van valódi install-szkriptje, mind fejlesztői:
# fsevents (macOS-only, linuxon nem is telepszik), esbuild és @swc/core — ez a
# kettő a platform-binárisát kapcsolja be, és a Vite-build ezen áll, ezért utána
# CÉLZOTTAN újraépítjük őket. Így egyetlen idegen install-szkript sem fut le,
# és a build mégis megkapja, ami kell.
RUN npm ci --ignore-scripts \
 && npm rebuild esbuild @swc/core

# ------------------------------------------------------------------------------
# 2. lépcső — build
# ------------------------------------------------------------------------------
FROM deps AS builder
WORKDIR /app
# A .dockerignore szűr: se node_modules, se dist, se data, se .git, se teszt.
COPY . .
# apps/api → tsc (apps/api/dist), frontend → vite (dist). A betűtípusok a
# node_modules-ból a dist/assets-be másolódnak, futásidőben nincs hálózati kérés.
RUN npm run build

# ------------------------------------------------------------------------------
# 3. lépcső — csak a futtatáshoz kellő függőségek
# ------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
# --ignore-scripts: a fa egyetlen natív csomagja a better-sqlite3, ami kész .node
# fájlokat hoz a `prebuilds/` mappában (linux-x64 is), install-szkriptje pedig
# nincs. Fordító-lánc (python3, build-essential) ezért nem kell a képfájlba.
# ITT nincs `npm rebuild`: a három install-szkriptes csomag MIND fejlesztői,
# tehát ebbe a fába be sem kerül. A részletes indoklás a `deps` lépcsőnél.
RUN npm ci --omit=dev --ignore-scripts

# ------------------------------------------------------------------------------
# 4. lépcső — futtatás
# ------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

# Chromium + betűtípusok.
#
# MIÉRT A DISTRIBÚCIÓ CHROMIUM-JA, és nem a puppeteer letöltötte Chrome:
#   - a puppeteer-core (ezt használjuk) szándékosan NEM tölt le böngészőt,
#   - a csomagkezelős változat a disztribúció biztonsági javításait kapja,
#   - `/usr/bin/chromium` néven kerül a PATH-ra, és a config.ts `detectChromium`
#     PATH-keresője pont ezt a nevet is keresi ('chromium', 'chromium-browser',
#     'google-chrome', 'google-chrome-stable', 'chrome') — így PDF_CHROMIUM_PATH
#     nélkül is megtalálja. (Ha a disztribúció valaha elmozdítja: a compose-ban
#     egyetlen PDF_CHROMIUM_PATH sor a javítás.)
#
# MIÉRT EZEK A BETŰTÍPUSOK, és miért NEM az IBM Plex / JetBrains / Source Serif:
#   A PDF-et a szerver a sablon SAJÁT `styles` mezőjéből állítja össze
#   (templateRender.ts), és a teljes repóban egyetlen font-family sincs a sablon-úton
#   — a Chromium tehát a fontconfig alapértelmezésével rajzol. A felület három
#   betűtípusa a böngészőbe a dist/assets-ből jut el, a PDF-HTML-be sehogy: oda
#   telepíteni őket felesleges súly lenne. Ami VISZONT kell: legyen egyáltalán
#   értelmes alapértelmezett család, teljes magyar ékezettel (ő, ű is).
#     fonts-dejavu-core  — széles lefedettség, ez lesz a fontconfig sans/serif/mono
#                          alapértelmezése; enélkül ékezet-négyzetek jöhetnek
#     fonts-liberation   — metrikában Arial/Times/Courier-kompatibilis; ha egy sablon
#                          `styles`-ában valaha Arial szerepel, ne a semmire essen
#   tzdata: a TZ=Europe/Budapest feloldásához (a jelenlét és a cron-mentés helyi idő
#   szerint értelmezett), ez a slim alapban nincs garantálva.
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium \
      fonts-dejavu-core \
      fonts-liberation \
      tzdata \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# A mappaszerkezet SZÁNDÉKOSAN a repóét tükrözi: a config.ts a repo-gyökeret a saját
# fájlhelyéből számolja (apps/api/dist/config.js → ../../..), tehát /app lesz a gyökér.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/package.json /app/package-lock.json ./
COPY --from=builder   /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder   /app/apps/api/dist ./apps/api/dist
# A FORRÁSFÁBÓL is kell két mappa — ez nem elnézés, hanem a kód három kimondott döntése:
#   - config.ts:695  `migrationsDir` FIXEN az `apps/api/src/db/migrations`-ra mutat,
#     nincs hozzá környezeti változó; enélkül a szerver az induló migrációnál elhasal
#     („a migrációs mappa nem létezik") — helyben MÉRVE, nem feltételezve.
#   - a generált packages/contracts/src/generated/schema.ts a 8. sorában a NYERS
#     `../../../../apps/api/src/db/schema.ts` forrásfájlt importálja, és a contracts
#     futásidőben töltődik be (ld. lentebb). Ezért az EGÉSZ `src/db` mappa jön, nem
#     csak a `migrations`: enélkül a szerver ERR_MODULE_NOT_FOUND-dal el sem indul
#     — MÉRVE. A tesztfájlokat a .dockerignore már kiszűrte a kontextusból.
#   - routes/forms.ts:55 a hivatalos nyomtatványokat (mohu.xlsx, intermetal.pdf) az
#     `apps/api/assets/forms`-ból olvassa, futásidőben.
COPY --from=builder   /app/apps/api/src/db ./apps/api/src/db
COPY --from=builder   /app/apps/api/assets ./apps/api/assets
# A contracts NYERS .ts-ként fut (ld. a NODE_IMAGE-nél) — a node_modules-beli szimlink
# ide, a /app/packages/contracts-ba mutat. FIGYELEM: ez a sor NEM csak forrást hoz: a
# contracts saját (fészkelt) node_modules-a is itt jön át, és a drizzle-zod KIZÁRÓLAG
# ott van meg — a gyökér `npm ci --omit=dev` fájában NINCS (mérve). Ha valaki „kitakarítja"
# innen a node_modules-t, a szerver azonnal eltörik.
COPY --from=builder   /app/packages/contracts ./packages/contracts
COPY --from=builder   /app/dist ./dist

# Az adat helye. A képfájl ÜRESEN hagyja: minden perzisztens állomány (SQLite,
# mentések, .jwt_secret, PDF-archívum) a kötetre kerül.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]

# Alapértékek. Ami production-ben KÖTELEZŐ és titok (JWT_SECRET) vagy telepítésfüggő
# (CORS_ORIGIN), az SZÁNDÉKOSAN hiányzik innen — azt a compose adja.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5050 \
    DATA_DIR=/data \
    STATIC_DIR=/app/dist \
    TZ=Europe/Budapest \
    PDF_ENGINE=chromium
# PDF_ENGINE=chromium (nem auto): ebben a képfájlban a Chromium GARANTÁLTAN benne van,
# ezért a hiánya programhiba, nem üzemeltetési körülmény — essen el hangosan induláskor,
# ne csendben kapcsoljon 'off'-ra, hogy aztán a szállítólevél-nyomtatás adjon 503-at.

# A PORT a konténeren BELÜLI port; a gazdagépen nem ezt tesszük közzé (ld. compose).
EXPOSE 5050

# NEM-root. A Chromium sandboxa BEKAPCSOLVA marad (a pdfEngine.ts kimondja, miért:
# a nyomtatott HTML a kliens törzséből jön, tehát nem megbízható tartalom). A
# `--no-sandbox` nem megoldás, hanem a védelem kikapcsolása.
USER node

# Egészség-ellenőrzés a meglévő végpontra. Szándékosan `node -e` és nem curl: a fetch
# a Node 24-ben globális, így semmilyen extra csomagot nem kell a képfájlba tenni.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5050)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/dist/index.js"]
