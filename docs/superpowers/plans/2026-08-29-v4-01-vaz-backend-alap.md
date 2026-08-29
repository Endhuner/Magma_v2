# ProduktívPro v4 — 1. terv: váz, backend alap

> **Ágenseknek:** KÖTELEZŐ AL-KÉSZSÉG: a terv végrehajtásához használd a `superpowers:subagent-driven-development` (ajánlott) vagy a `superpowers:executing-plans` készséget, feladatonként haladva. A lépések jelölőnégyzetes (`- [ ]`) szintaxissal követhetők.

**Cél:** Futtatható API-alap — validált konfiguráció, migrált adatbázis, seedelt admin, működő PIN-belépés és őszinte készenléti jelentés, mindezt nulla konfigurációval egy friss gépen.

**Architektúra:** Egyetlen Fastify-folyamat szolgálja a `/api/v1`-et és (ha a `STATIC_DIR` be van állítva) a lebuildelt SPA-t. A teljes környezetet egy Zod-séma validálja a folyamat legelső lépéseként, és minden útvonal a `DATA_DIR` egyetlen gyökeréből származik. Az indulási sorrend (adatmappa → titok → mentés → migráció → első admin → önteszt) a Node-folyamatban él, nem shell-szkriptben — így fejlesztői gépen és bármely későbbi kiszolgálón ugyanaz fut.

**Tech-stack:** TypeScript (ESM, NodeNext) · Node 22+ · Fastify 5 · Drizzle ORM + better-sqlite3 · Zod · pino · bcryptjs · vitest

---

## Mielőtt bármihez hozzákezdesz

1. Olvasd el a [kötelező döntéseket](00-dontesek.md). Hét szerző írta meg a technikai magokat egymástól függetlenül; egy nyolcadik **16 ellentmondást** talált köztük. A döntések feloldják ezeket, és a terv erre az összeegyeztetett állapotra épül.
2. A [`blocks/`](blocks/README.md) mappában ott a referencia-implementáció minden fájlhoz. **Ezek vázlatok** — a terv minden lépésnél megmondja, melyik döntést kell rájuk alkalmazni.
3. A forrásdokumentumok: [váz + jelenlét terv](../specs/2026-08-29-produktivpro-v4-vaz-jelenlet-design.md) és [futtatás, konfiguráció, hibakiszűrés](../specs/2026-08-29-produktivpro-v4-futtatas-es-hibakiszures.md).

**A munka helye:** ez a repó (`~/Documents/Projects/Magma v2 - 2026.08.18`). Semmi nem kerül a `~/Downloads/Magma Docker` mappába — az a v3.5.1, csak olvasható referencia.

---

## Fájlszerkezet

Amit ez a terv létrehoz, és mi a felelőssége:

```
package.json                          npm workspaces gyökér + szkriptek
tsconfig.base.json                    közös TS-beállítás (ESM, NodeNext, strict)
eslint.config.js                      a három kikényszerített szabály (ld. 1. feladat)
.env.example                          minden változó dokumentálva
vite.config.ts                        a VITE_* változók EGYETLEN olvasási pontja

apps/api/
  package.json                        @produktivpro/api
  vitest.config.ts
  src/
    config.ts                         a teljes környezet egy Zod-sémában (fail-fast)
    version.ts                        APP_VERSION az apps/api/package.json-ból
    index.ts                          buildApp + listen; a bootstrap UTÁN
    scripts/doctor.ts                 konfig + DB állapot, szerver indítása nélkül
    lib/
      errors.ts                       hiba-taxonómia, boríték, SQLite-osztályozás
      requestContext.ts               requestId + naplógazdagítás
      errorHandler.ts                 az EGYETLEN setErrorHandler
      processGuards.ts                unhandledRejection / uncaughtException
      passwords.ts                    bcrypt PIN-hash és -ellenőrzés
      lockout.ts                      zárolás userId+IP kulcson + IP-elárasztás
      authPlugin.ts                   @fastify/jwt + cookie
      authGuards.ts                   requireAuth / requireRole / tryAuth
      staticSpa.ts                    STATIC_DIR kiszolgálás + SPA-fallback
    db/
      schema.ts                       a hét váz-tábla Drizzle-definíciója
      connection.ts                   better-sqlite3 singleton + pragmák
      migrate.ts                      háromirányú drift + mentés + futtatás
      bootstrap.ts                    az indulási sorrend egy helyen
      migrations/                     sorszámozott .sql + meta/_journal.json
    routes/
      health.ts                       /health (gyors) + /ready (mély)
      auth.ts                         login / logout / me / users-public
      clientError.ts                  a kliens kezeletlen hibái a szerver naplójába

packages/contracts/
  package.json                        @produktivpro/contracts
  src/index.ts                        a generált sémák újraexportálása
  src/generated/schema.ts             GENERÁLT — kézzel nem szerkesztjük

scripts/generate-contracts.ts         a séma → Zod generátor (--check móddal)
```

**Miért így.** A `config.ts` azért egyetlen fájl, mert a v3.5.1-ben nyolc változó megkerülte a központi konfigot, és ezért lehetett ugyanannak a fogalomnak két alapértéke. Az `errors.ts` azért egyetlen fájl, mert két borítékforrás garantáltan szétcsúszik. A `bootstrap.ts` azért létezik, mert a v3.5.1-ben ez a logika shell-szkriptben élt, és így lokálisan sosem futott le.

---

### 1. feladat: repo-váz és eszközlánc

Ez a feladat nem ad futó szoftvert, de nélküle a többi lépés ellenőrzései nem futnak. A három ESLint-szabály nem kényelmi kérdés: mindhárom egy-egy megerősített v3.5.1-hibát tesz lehetetlenné.

**Fájlok:**
- Létrehoz: `package.json`, `tsconfig.base.json`, `eslint.config.js`, `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/vitest.config.ts`, `packages/contracts/package.json`
- Teszt: nincs (az eszközlánc önmagát ellenőrzi)

- [ ] **1. lépés: npm workspaces gyökér**

`package.json`:

```json
{
  "name": "produktivpro",
  "private": true,
  "type": "module",
  "version": "4.0.0",
  "workspaces": ["apps/*", "packages/*"],
  "scripts": {
    "dev": "concurrently -k -n api,web -c cyan,magenta \"npm:dev:api\" \"npm:dev:web\"",
    "dev:api": "npm run dev -w @produktivpro/api",
    "dev:web": "vite",
    "build": "npm run build -w @produktivpro/api && vite build",
    "start": "node apps/api/dist/index.js",
    "test": "vitest run",
    "typecheck": "tsc -b --noEmit",
    "lint": "eslint .",
    "doctor": "tsx apps/api/src/scripts/doctor.ts",
    "contracts": "tsx scripts/generate-contracts.ts",
    "contracts:check": "tsx scripts/generate-contracts.ts --check"
  }
}
```

- [ ] **2. lépés: a három kikényszerített szabály**

`eslint.config.js` — a lényegi rész:

```js
export default [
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
```

- [ ] **3. lépés: az ellenőrzés fut**

Futtasd: `npm install && npm run lint`
Elvárt: lefut hibaüzenet nélkül (még nincs forráskód, amit vizsgáljon).

- [ ] **4. lépés: commit**

```bash
git add package.json tsconfig.base.json eslint.config.js apps packages
git commit -m "váz: npm workspaces, TypeScript és a három kikényszerített ESLint-szabály"
```

---

### 2. feladat: konfigurációs modul

A rendszer egyetlen `process.env`-olvasási pontja szerveroldalon. A teszt öt konkrét v3.5.1-hibát véd: a csendes `false`-t elgépeléskor, a `|| default` falsy-csapdát, a két útvonal-alapértéket, a production-ben hiányzó titkot, és a cwd-függő `.env`-betöltést.

**Fájlok:**
- Létrehoz: `apps/api/src/config.ts`, `apps/api/src/version.ts`, `.env.example`, `vite.config.ts`
- Teszt: `apps/api/src/config.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/config.test.ts`:

```ts
/**
 * A konfigurációs modul tesztjei — a v3.5.1 néma hibáit védik:
 * csendes false elgépeléskor, `|| default` falsy-csapda, két útvonal-alapérték,
 * production-ben hiányzó titok, és a cwd-függő .env-betöltés.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildConfig, isValidCron } from './config.js'

let root: string

/** Minden teszt saját, eldobható gyökeret kap — a valódi repo adatait nem érintjük. */
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'produktivpro-config-'))
})

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** Segéd: a hibaüzenetek egyben, hogy tartalom szerint kereshessünk. */
function errorsOf(result: ReturnType<typeof buildConfig>): string {
  if (result.ok) throw new Error('a konfiguráció hibásan érvényesnek bizonyult')
  return result.errors.join('\n')
}

describe('szigorú logikai érték', () => {
  it("elutasítja a 'True', '1', 'yes' alakokat", () => {
    for (const value of ['True', '1', 'yes', 'igen', 'TRUE']) {
      const result = buildConfig({ BACKUP_ENABLED: value }, root)
      expect(errorsOf(result)).toContain(`BACKUP_ENABLED érvénytelen: '${value}'`)
    }
  })

  it("elfogadja a 'true' és 'false' értéket", () => {
    const enabled = buildConfig({ BACKUP_ENABLED: 'true' }, root)
    expect(enabled.ok && enabled.config.backupEnabled).toBe(true)
    const disabled = buildConfig({ BACKUP_ENABLED: 'false' }, root)
    expect(disabled.ok && disabled.config.backupEnabled).toBe(false)
  })
})

describe('numerikus értékek — nincs falsy-csapda', () => {
  it('a 0 hibát ad, nem csendes alapértéket', () => {
    expect(errorsOf(buildConfig({ MAX_BODY_BYTES: '0' }, root))).toContain('MAX_BODY_BYTES tartományon kívül: 0')
    expect(errorsOf(buildConfig({ BACKUP_RETENTION_DAYS: '0' }, root))).toContain('BACKUP_RETENTION_DAYS')
  })

  it('a szemetet és a tartományon kívüli értéket elutasítja', () => {
    expect(errorsOf(buildConfig({ PORT: 'ötvenötven' }, root))).toContain('PORT nem egész szám')
    expect(errorsOf(buildConfig({ PORT: '70000' }, root))).toContain('PORT tartományon kívül')
    expect(errorsOf(buildConfig({ SESSION_TTL_SECONDS: '30' }, root))).toContain('SESSION_TTL_SECONDS')
  })
})

describe('az összes hiba egyszerre gyűlik össze', () => {
  it('nem az első hibánál áll meg', () => {
    const result = buildConfig(
      {
        NODE_ENV: 'prod',
        LOG_LEVEL: 'verbose',
        COOKIE_SECURE: 'True',
        CORS_ORIGIN: ' , ,',
        BACKUP_CRON: 'minden nap',
        SEED_ADMIN_PIN: '12',
      },
      root,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.length).toBeGreaterThanOrEqual(6)
    const joined = result.errors.join('\n')
    for (const key of ['NODE_ENV', 'LOG_LEVEL', 'COOKIE_SECURE', 'CORS_ORIGIN', 'BACKUP_CRON', 'SEED_ADMIN_PIN']) {
      expect(joined).toContain(key)
    }
  })
})

describe('production szigor', () => {
  it('a hiányzó titkot, adatgyökeret és CORS-listát egyszerre jelenti', () => {
    const joined = errorsOf(buildConfig({ NODE_ENV: 'production' }, root))
    expect(joined).toContain('JWT_SECRET hiányzik')
    expect(joined).toContain('openssl rand -hex 48')
    expect(joined).toContain('DATA_DIR hiányzik')
    expect(joined).toContain('CORS_ORIGIN hiányzik')
  })

  it('tiltja a dev-bypasst', () => {
    const joined = errorsOf(buildConfig({ NODE_ENV: 'production', DEV_AUTH_BYPASS: 'true' }, root))
    expect(joined).toContain('DEV_AUTH_BYPASS production-ben tilos')
  })

  it('elutasítja a rövid és a tiltólistás titkot', () => {
    expect(errorsOf(buildConfig({ JWT_SECRET: 'rovid' }, root))).toContain('JWT_SECRET hiányzik vagy <32 karakter')
    expect(errorsOf(buildConfig({ JWT_SECRET: 'changeme-changeme-changeme-changeme' }, root))).toContain(
      'tiltólistás',
    )
  })

  it('production-ben nincs alapértelmezett admin PIN', () => {
    const result = buildConfig(
      {
        NODE_ENV: 'production',
        DATA_DIR: path.join(root, 'prod'),
        CORS_ORIGIN: 'https://pp.example.com',
        JWT_SECRET: 'a'.repeat(64),
      },
      root,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.seedAdminPin).toBeNull()
    expect(result.config.jwtSecretSource).toBe('env')
    expect(result.config.logLevel).toBe('info')
    expect(result.config.logFormat).toBe('json')
  })
})

describe('CORS', () => {
  it("a '*' cookie-alapú auth mellett tilos", () => {
    expect(errorsOf(buildConfig({ CORS_ORIGIN: '*' }, root))).toContain("CORS_ORIGIN='*' nem engedhető meg")
  })

  it('az üres lista hiba, nem néma mindent-blokkolás', () => {
    expect(errorsOf(buildConfig({ CORS_ORIGIN: '   ' }, root))).toContain('CORS_ORIGIN üres lista')
  })

  it('az érvénytelen elemet megnevezi', () => {
    expect(errorsOf(buildConfig({ CORS_ORIGIN: 'http://a.hu,nemurl' }, root))).toContain("érvénytelen elem: 'nemurl'")
  })
})

describe('útvonalak — egyetlen gyökér', () => {
  it('minden útvonal a DATA_DIR-ból származik', () => {
    const dataDir = path.join(root, 'egyedi-adat')
    const result = buildConfig({ DATA_DIR: dataDir }, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.dataDir).toBe(dataDir)
    expect(result.config.databaseFile).toBe(path.join(dataDir, 'produktivpro.sqlite'))
    expect(result.config.backupDir).toBe(path.join(dataDir, 'backups'))
    expect(fs.existsSync(dataDir)).toBe(true)
  })

  it('a relatív útvonal a repo-gyökérhez képest oldódik fel, nem a cwd-hez', () => {
    const result = buildConfig({ DATA_DIR: './relativ-adat' }, root)
    expect(result.ok && result.config.dataDir).toBe(path.join(root, 'relativ-adat'))
  })

  it('a nem SQLite adatbázisfájlt elutasítja', () => {
    const fake = path.join(root, 'nem-sqlite.sqlite')
    fs.writeFileSync(fake, 'ez bizony egy szövegfájl, nem adatbázis')
    expect(errorsOf(buildConfig({ DATABASE_FILE: fake }, root))).toContain('nem SQLite adatbázis')
  })

  it('a STATIC_DIR-t csak index.html-lel fogadja el', () => {
    const dist = path.join(root, 'ures-dist')
    fs.mkdirSync(dist, { recursive: true })
    expect(errorsOf(buildConfig({ STATIC_DIR: dist }, root))).toContain('nem tartalmaz index.html-t')
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html>')
    expect(buildConfig({ STATIC_DIR: dist }, root).ok).toBe(true)
  })
})

describe('JWT-titok dev-ben', () => {
  it('fájlba menti, 600-as joggal, és újraindítás után ugyanaz', () => {
    const dataDir = path.join(root, 'titok')
    const first = buildConfig({ DATA_DIR: dataDir }, root)
    const second = buildConfig({ DATA_DIR: dataDir }, root)
    expect(first.ok && second.ok).toBe(true)
    if (!first.ok || !second.ok) return
    expect(first.config.jwtSecret).toHaveLength(96)
    expect(first.config.jwtSecretSource).toBe('fájl')
    expect(second.config.jwtSecret).toBe(first.config.jwtSecret)
    const mode = fs.statSync(path.join(dataDir, '.jwt_secret')).mode & 0o777
    expect(mode).toBe(0o600)
  })
})

describe('alapértékek', () => {
  it('egyetlen alapérték-készlet, dokumentáció szerint', () => {
    const result = buildConfig({}, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { config } = result
    expect(config.env).toBe('development')
    expect(config.host).toBe('127.0.0.1')
    expect(config.port).toBe(5050)
    expect(config.maxBodyBytes).toBe(5242880)
    expect(config.sessionTtlSeconds).toBe(28800)
    expect(config.loginMaxFailed).toBe(5)
    expect(config.loginLockoutSeconds).toBe(60)
    expect(config.backupCron).toBe('0 6,18 * * *')
    expect(config.backupRetentionDays).toBe(30)
    expect(config.trashRetentionDays).toBe(30)
    expect(config.timezone).toBe('Europe/Budapest')
    expect(config.logLevel).toBe('debug')
    expect(config.logFormat).toBe('pretty')
    expect(config.migrateOnStart).toBe(true)
    expect(config.startupSelftest).toBe(true)
    expect(config.seedAdminName).toBe('Admin')
    expect(config.seedAdminPin).toBe('1234')
    expect(config.defaultAuditUser).toBe('system')
    expect(config.corsOrigins).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173'])
  })
})

describe('időzóna és cron', () => {
  it('az érvénytelen zónát elutasítja', () => {
    expect(errorsOf(buildConfig({ TZ: 'Europe/Budapesty' }, root))).toContain('TZ érvénytelen időzóna')
  })

  it('az öt mezős cront ellenőrzi', () => {
    expect(isValidCron('0 6,18 * * *')).toBe(true)
    expect(isValidCron('*/15 2-5 1 1 0')).toBe(true)
    expect(isValidCron('0 6 * *')).toBe(false)
    expect(isValidCron('0 99 * * *')).toBe(false)
    expect(isValidCron('minden nap')).toBe(false)
  })
})

describe('nem-fatális hiányosságok láthatóak', () => {
  it('a PDF-motor hiánya degraded állapotot ad, nem indulási hibát', () => {
    const result = buildConfig({ PDF_CHROMIUM_PATH: '/nincs/ilyen/chrome' }, root)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.pdfEngineResolved).toBe('off')
    expect(Object.keys(result.config.degraded)).toContain('pdf')
  })

  it('a kifejezetten kért chromium hiánya viszont indulási hiba', () => {
    const joined = errorsOf(buildConfig({ PDF_ENGINE: 'chromium', PDF_CHROMIUM_PATH: '/nincs/ilyen/chrome' }, root))
    expect(joined).toContain('PDF_CHROMIUM_PATH nem futtatható')
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/config.test.ts`
Elvárt: BUKÁS — `Failed to resolve import "./config.js"`.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/config/apps/api/src/config.ts`](blocks/config/apps/api/src/config.ts) (31 KB, mind a 35 változóval).

**Alkalmazd rá ezeket a döntéseket** (részletek: [00-dontesek.md](00-dontesek.md)):

- **3. döntés — mezőnevek.** A config a névadó, DE a `pdfEngine` mező MINDIG a feloldott érték (`'chromium' | 'off'`). A nyers kérés `pdfEngineRequested` néven él külön; a `pdfEngineResolved` mezőt **töröld**. Indok: egy olyan nevű mező, ami feloldatlan `'auto'`-t is tartalmazhat, minden hívóban elágazást kényszerít.
- **4. döntés — JWT-titok.** A config oldja fel (nem a bootstrap): production-ben kizárólag env-ből, dev-ben a `${DATA_DIR}/.jwt_secret` fájlból töltve vagy generálva, `chmod 600`-zal. Marad a `jwtSecret` + `jwtSecretSource` mezőpáros.
- **6. döntés — `migrationsDir`.** A `config.migrationsDir` az EGYETLEN alapérték. Sem a `migrate.ts`, sem a doctor, sem az ETL nem tartalmazhat beírt relatív migrációs útvonalat.
- **8. döntés — a PDF degradál.** A hiányzó PDF-motor bekerül a `degraded` térképbe. Friss gépen a `/ready` tehát nem zöld, és ez szándékos.
- **9. döntés — PORT.** Az alapérték **5050**, egyetlen helyen. A `VITE_DEV_API_TARGET` alapértéke ugyanerre mutat.
- **13. döntés — verzió.** Az `apps/api/src/version.ts` és a `vite.config.ts` `VITE_APP_VERSION`-je is az `apps/api/package.json` `version` mezőjéből olvas. Két fájl, egy forrás.
- **22. rés — hiányzó mező.** A `MATERIAL_CONSOLIDATION_ENABLED`-hez tartozó `materialConsolidationEnabled` mező hiányzik az `AppConfig`-ból; pótold.
- **42. rés — a dev-bypass ne felejtődjön bekapcsolva.** Ha a `DEV_AUTH_BYPASS=true`, a szerver **30 másodpercenként** WARN sort ír a naplóba (`[auth] FIGYELEM: DEV_AUTH_BYPASS bekapcsolva — minden kérés adminként fut`). Production-ben a `true` érték eleve fail-fast. A kliensoldali párja (piros sáv a lap tetején) a 3. tervben készül.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/config.test.ts`
Elvárt: minden teszt ZÖLD.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/config.ts apps/api/src/config.test.ts apps/api/src/version.ts .env.example vite.config.ts
git commit -m "config: a teljes környezet egy Zod-sémában, összegyűjtött hibákkal és fail-fast indulással"
```

---
### 3. feladat: `doctor` — állapotjelentés a szerver indítása nélkül

Ez az a parancs, amit hiba esetén elsőként futtatsz. Kiírja a feloldott konfigot (a titkot redaktálva), az adatbázis állapotát, a migrációs driftet és az admin-számot — anélkül, hogy elindítaná a szervert.

**Fájlok:**
- Létrehoz: `apps/api/src/scripts/doctor.ts`
- Teszt: nincs önálló teszt (a kimenete a 8. és 10. feladat tesztjeivel együtt válik ellenőrizhetővé; addig kézzel nézzük)

- [ ] **1. lépés: valósítsd meg**

Vedd alapul: [`blocks/config/apps/api/src/scripts/doctor.ts`](blocks/config/apps/api/src/scripts/doctor.ts).

Alkalmazandó döntések:
- **5. döntés.** A migrációs állapotot az `inspectMigrations(sqlite, dir?)` adja (8. feladat), nem egy `getMigrationStatus()` nevű, paraméter nélküli függvény. A doctor a `getSqlite()`-tal nyit kapcsolatot, és azt adja át.
- **6. döntés.** A `--migraciok` és `--forras` alapértéke `config.migrationsDir` és `config.databaseFile` — beírt relatív út sehol.

A `--data` kapcsoló a v3-ból hozott adat gyanús értékeit írja ki (ez az ETL `--dry-run` motorja, 4. terv). Ebben a feladatban elég, ha a kapcsoló létezik és azt írja ki, hogy a részletes adat-ellenőrzés a 4. tervben készül el — **ne** hagyd némán működni.

- [ ] **2. lépés: futtasd**

Futtasd: `npm run doctor`
Elvárt: kiírja a `NODE_ENV`, `PORT`, `DATA_DIR`, `DATABASE_FILE`, `JWT_SECRET` (redaktálva, `set (96 char)` alakban), `CORS_ORIGIN`, `PDF_ENGINE` és `TZ` sorokat. Adatbázis még nincs — ezt is mondja ki, ne omoljon össze.

- [ ] **3. lépés: commit**

```bash
git add apps/api/src/scripts/doctor.ts
git commit -m "doctor: konfiguráció és adatbázis-állapot a szerver indítása nélkül"
```

---

### 4. feladat: hiba-taxonómia — az egyesített `errors.ts`

Itt oldjuk fel az illesztési vizsgálat **1. és 2. ellentmondását**. Két mag írta meg ugyanezt a fájlt, két ellentétes paradigmával; ez a feladat egyesíti őket.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/errors.ts`
- Teszt: `apps/api/src/lib/errors.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/errors.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import {
  AppError,
  ConflictError,
  RateLimitError,
  STATUS_BY_CODE,
  ValidationError,
  classifySqliteError,
  isZodLike,
  toEnvelope,
  withBusyRetry,
  zodIssuesToFields,
} from './errors.js'

/** A better-sqlite3 hibáinak utánzása: `code` + nyers `message`. */
function sqliteError(code: string, message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string }
  e.code = code
  return e
}

describe('hibaboríték', () => {
  it('csak a négy engedett mezőt tartalmazza', () => {
    const err = new ValidationError('Érvénytelen kérés.', {
      fields: { amountPc: 'pozitív egész szükséges' },
      context: { titok: 'ez soha nem mehet ki' },
    })

    const envelope = toEnvelope(err, 'req-1')

    expect(envelope).toEqual({
      error: {
        code: 'VALIDATION',
        message: 'Érvénytelen kérés.',
        fields: { amountPc: 'pozitív egész szükséges' },
        requestId: 'req-1',
      },
    })
    expect(JSON.stringify(envelope)).not.toContain('titok')
  })

  it('a retryAfterSec csak akkor kerül bele, ha van', () => {
    expect(toEnvelope(new RateLimitError('Sok kérés.', { retryAfterSec: 12 }), 'r').error.retryAfterSec).toBe(12)
    expect(toEnvelope(new ConflictError(), 'r').error.retryAfterSec).toBeUndefined()
  })

  it('minden kódhoz a saját státusz tartozik', () => {
    expect(new AppError('FORBIDDEN', 'nem szabad').statusCode).toBe(403)
    expect(new AppError('PRECONDITION', 'kell fejléc').statusCode).toBe(428)
    expect(STATUS_BY_CODE.UNAVAILABLE).toBe(503)
  })
})

describe('Zod → fields', () => {
  it('a hiányzó mezőből magyar üzenet lesz, az útvonal pontokkal', () => {
    const issues = [
      { path: ['amountPc'], code: 'invalid_type', received: 'undefined', expected: 'number', message: 'Required' },
      { path: ['customer', 'email'], code: 'invalid_string', message: 'Invalid email' },
    ]
    expect(isZodLike({ issues })).toBe(true)
    expect(zodIssuesToFields(issues)).toEqual({
      amountPc: 'Kötelező mező',
      'customer.email': 'Érvénytelen formátum',
    })
  })
})

describe('SQLite osztályozás', () => {
  it('UNIQUE ütközés → 409, a nyers üzenet nélkül', () => {
    const err = classifySqliteError(
      sqliteError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: products.drawing_no'),
    )
    expect(err?.statusCode).toBe(409)
    expect(err?.code).toBe('CONFLICT')
    expect(err?.fields).toEqual({ drawingNo: 'Ez az érték már foglalt' })

    const envelope = JSON.stringify(toEnvelope(err as AppError, 'r'))
    expect(envelope).not.toContain('UNIQUE constraint failed')
    expect(envelope).not.toContain('products.drawing_no')
  })

  it('NOT NULL → 400 kötelező mezővel', () => {
    const err = classifySqliteError(
      sqliteError('SQLITE_CONSTRAINT_NOTNULL', 'NOT NULL constraint failed: orders.customer_id'),
    )
    expect(err?.statusCode).toBe(400)
    expect(err?.fields).toEqual({ customerId: 'Kötelező mező' })
  })

  it('FOREIGN KEY → 409', () => {
    const err = classifySqliteError(sqliteError('SQLITE_CONSTRAINT_FOREIGNKEY', 'FOREIGN KEY constraint failed'))
    expect(err?.statusCode).toBe(409)
  })

  it('SQLITE_BUSY → 503 retryAfterSec-kel', () => {
    const err = classifySqliteError(sqliteError('SQLITE_BUSY', 'database is locked'))
    expect(err?.statusCode).toBe(503)
    expect(err?.retryAfterSec).toBe(1)
  })

  it('nem SQLite hibára null-t ad', () => {
    expect(classifySqliteError(new Error('sima hiba'))).toBeNull()
  })
})

describe('withBusyRetry', () => {
  it('a harmadik próbálkozásra sikerül', () => {
    let calls = 0
    const result = withBusyRetry(() => {
      calls += 1
      if (calls < 3) throw sqliteError('SQLITE_BUSY', 'database is locked')
      return 'kész'
    }, [1, 1, 1])
    expect(result).toBe('kész')
    expect(calls).toBe(3)
  })

  it('kifogyott próbálkozás után továbbdobja a hibát', () => {
    expect(() =>
      withBusyRetry(() => {
        throw sqliteError('SQLITE_BUSY', 'database is locked')
      }, [1]),
    ).toThrowError(/database is locked/)
  })

  it('nem-busy hibát azonnal továbbdob', () => {
    let calls = 0
    expect(() =>
      withBusyRetry(() => {
        calls += 1
        throw sqliteError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: t.c')
      }, [1, 1, 1]),
    ).toThrow()
    expect(calls).toBe(1)
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/errors.test.ts`
Elvárt: BUKÁS — nincs `./errors.js`.

- [ ] **3. lépés: valósítsd meg — az egyesítés**

Vedd alapul: [`blocks/hibakezeles/apps/api/src/lib/errors.ts`](blocks/hibakezeles/apps/api/src/lib/errors.ts). **Ez a győztes**: dobás-alapú taxonómia (`AppError` + leszármazottak, `toEnvelope`, `classifySqliteError`, `zodIssuesToFields`, `withBusyRetry`).

Ezt olvaszd bele: [`blocks/auth-pin/apps/api/src/lib/errors.ts`](blocks/auth-pin/apps/api/src/lib/errors.ts) — ebből **kizárólag** a `sendError(reply, code, message, opts)` függvény marad, öt soros burkolóként a `toEnvelope` fölött. Nem második borítékforrás.

**1. döntés — miért így.** A `sendError` azért kell, mert a preHandler-guardokban `return reply...` kötelező az életciklus megállításához. De ha ez lenne az elsődleges út, egy elfelejtett `return` pontosan azt a hibát hozná vissza, amit maga az auth-pin-mag dokumentál a v3-ból (a `requireAuth` return nélkül válaszolt). Ezért: dobás az alapértelmezett, `sendError` csak a guardokban.

Konkrétan:
- Töröld a `zodFields` nevet; a helyes név `zodIssuesToFields`.
- Az `ErrorCode` union és a kód→státusz tábla **egyszer** létezik, ebben a fájlban. Az `AppError` leszármazottak státusza ebből a táblából jön, nem külön `statusCode` opcióból.
- **2. döntés:** vedd fel a `PRECONDITION_REQUIRED → 428` kódot (hiányzó vagy érvénytelen verziófejléc — programozói hiba). A meglévő `PRECONDITION → 412` marad az üzleti előfeltételekre. E nélkül a „kötelező, nem opcionális verzióellenőrzés" szabály nem megvalósítható.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/errors.test.ts`
Elvárt: minden teszt ZÖLD. Ha a `PRECONDITION_REQUIRED`-re nincs eset a tesztben, írj hozzá egyet: `expect(statusFor('PRECONDITION_REQUIRED')).toBe(428)`.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/lib/errors.ts apps/api/src/lib/errors.test.ts
git commit -m "hibák: egyesített taxonómia egyetlen kód-státusz táblával és 428-as verzióellenőrzéssel"
```

---

### 5. feladat: kérés-kontextus, az egyetlen hibakezelő, folyamat-őrök

Ez a feladat javítja a 2., 3. és 9. megerősített v3.5.1-hibát: nincs `setErrorHandler` (ezért a valódi hibaüzenet mindig elveszik), nincs `unhandledRejection`-kezelő, és a nem-409 hibák némán reloadolnak.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/requestContext.ts`, `apps/api/src/lib/errorHandler.ts`, `apps/api/src/lib/processGuards.ts`
- Teszt: `apps/api/src/lib/errorHandler.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/errorHandler.test.ts`:

```ts
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { AuthError, ConflictError } from './errors.js'
import { apiNotFoundHandler, registerErrorHandler } from './errorHandler.js'
import { genReqId, registerRequestContext } from './requestContext.js'

function sqliteError(code: string, message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string }
  e.code = code
  return e
}

const app = Fastify({ logger: false, genReqId })

beforeAll(async () => {
  registerErrorHandler(app)
  registerRequestContext(app)
  app.setNotFoundHandler(apiNotFoundHandler)

  app.post('/zod', async (req) => {
    // Szándékosan a nyers Zod-hibát dobjuk: a kezelőnek kell normalizálnia.
    return z.object({ amountPc: z.number().int().positive() }).parse(req.body)
  })

  app.get('/unique', async () => {
    throw sqliteError('SQLITE_CONSTRAINT_UNIQUE', 'UNIQUE constraint failed: products.drawing_no')
  })

  app.get('/busy', async () => {
    throw sqliteError('SQLITE_BUSY', 'database is locked')
  })

  app.get('/boom', async () => {
    throw new Error('belső részlet, ami soha nem mehet ki')
  })

  app.get('/auth', async () => {
    throw new AuthError()
  })

  app.get('/conflict', async () => {
    throw new ConflictError('Valaki más időközben módosította.')
  })

  await app.ready()
})

afterAll(async () => {
  await app.close()
})

describe('setErrorHandler', () => {
  it('Zod-hiba → 400, fields térképpel', async () => {
    const res = await app.inject({ method: 'POST', url: '/zod', payload: {} })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields.amountPc).toBe('Kötelező mező')
  })

  it('a requestId megegyezik az x-request-id fejléccel', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth' })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.requestId).toBe(res.headers['x-request-id'])
  })

  it('UNIQUE ütközés → 409, nyers SQLite-üzenet nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/unique' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.message).toBe('Ez az érték már létezik.')
    expect(res.payload).not.toContain('UNIQUE constraint failed')
  })

  it('SQLITE_BUSY → 503 retry-after fejléccel', async () => {
    const res = await app.inject({ method: 'GET', url: '/busy' })
    expect(res.statusCode).toBe(503)
    expect(res.headers['retry-after']).toBe('1')
    expect(res.json().error.retryAfterSec).toBe(1)
  })

  it('kezeletlen kivétel → 500 generikus üzenet, stack nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/boom' })
    expect(res.statusCode).toBe(500)
    const body = res.json()
    expect(body).toEqual({
      error: { code: 'INTERNAL', message: 'Váratlan hiba történt.', requestId: body.error.requestId },
    })
    expect(res.payload).not.toContain('belső részlet')
    expect(res.payload).not.toContain('at Object')
  })

  it('a saját 4xx magyar üzenete megmarad', async () => {
    const res = await app.inject({ method: 'GET', url: '/conflict' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.message).toBe('Valaki más időközben módosította.')
  })

  it('ismeretlen végpont → 404 ugyanabban a borítékban', async () => {
    const res = await app.inject({ method: 'GET', url: '/nincs-ilyen' })
    expect(res.statusCode).toBe(404)
    const body = res.json()
    expect(body.error.code).toBe('NOT_FOUND')
    expect(typeof body.error.requestId).toBe('string')
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/errorHandler.test.ts`
Elvárt: BUKÁS — nincs `./errorHandler.js`.

- [ ] **3. lépés: valósítsd meg**

Másold be változtatás nélkül:
- [`blocks/hibakezeles/apps/api/src/lib/requestContext.ts`](blocks/hibakezeles/apps/api/src/lib/requestContext.ts)
- [`blocks/hibakezeles/apps/api/src/lib/errorHandler.ts`](blocks/hibakezeles/apps/api/src/lib/errorHandler.ts)
- [`blocks/hibakezeles/apps/api/src/lib/processGuards.ts`](blocks/hibakezeles/apps/api/src/lib/processGuards.ts)

Amire figyelj:
- A nyers SQLite-üzenet **soha** nem mehet ki a kliensnek — a v3.5.1 kiszivárogtatta. A logba megy, a válaszban csak a `requestId`.
- A `requestId` utolsó 8 karaktere jelenik meg a felhasználónak („hivatkozás: 3f9a1c02"), és ez alapján a naplósor megtalálható.
- Az `unhandledRejection` → ERROR log + **kontrollált leállás**, hogy a folyamatfelügyelet újraindítsa. Nem fut tovább meghatározatlan állapotban.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/errorHandler.test.ts`
Elvárt: minden teszt ZÖLD.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/lib/requestContext.ts apps/api/src/lib/errorHandler.ts apps/api/src/lib/processGuards.ts apps/api/src/lib/errorHandler.test.ts
git commit -m "hibakezelés: egyetlen setErrorHandler, requestId és folyamat-őrök"
```

---
### 6. feladat: séma és a `contracts` csomag

A hét váz-tábla Drizzle-definíciója, és a belőle **generált** Zod-sémák. Ez szünteti meg a v3.5.1 három párhuzamos típusforrását.

**Fájlok:**
- Létrehoz: `apps/api/src/db/schema.ts`, `scripts/generate-contracts.ts`, `packages/contracts/package.json`, `packages/contracts/src/index.ts`
- Generált: `packages/contracts/src/generated/schema.ts`
- Teszt: `apps/api/src/db/schema.test.ts`, `scripts/generate-contracts.test.ts`

- [ ] **1. lépés: írd meg a bukó teszteket**

`apps/api/src/db/schema.test.ts`:

```ts
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { CONTRACT_NAMES, attendancePunches, leaveRequests, users } from './schema.js'

describe('attendance_punches séma', () => {
  const cfg = getTableConfig(attendancePunches)

  it('dolgozónként legfeljebb egy nyitott sáv — részleges UNIQUE index', () => {
    const idx = cfg.indexes.find((i) => i.config.name === 'attendance_one_open_idx')

    expect(idx, 'hiányzik az attendance_one_open_idx').toBeDefined()
    expect(idx?.config.unique).toBe(true)
    expect(
      idx?.config.where,
      'a részleges index WHERE nélkül minden sávot egyedivé tenne'
    ).toBeDefined()
  })

  it('CHECK védi, hogy a kilépés ne legyen a belépés előtt', () => {
    expect(cfg.checks).toHaveLength(1)
  })

  it('a work_date és az in_at kötelező, az out_at nem (nyitott sáv)', () => {
    const byName = Object.fromEntries(cfg.columns.map((c) => [c.name, c]))

    expect(byName.work_date?.notNull).toBe(true)
    expect(byName.in_at?.notNull).toBe(true)
    expect(byName.out_at?.notNull).toBe(false)
  })

  it('a dolgozó a users táblához köt (nincs külön employees tábla)', () => {
    const refs = cfg.foreignKeys.map((f) => f.reference())

    expect(refs.some((r) => r.foreignTable === users)).toBe(true)
  })
})

describe('leave_requests séma', () => {
  it('CHECK zárja ki a fordított intervallumot', () => {
    expect(getTableConfig(leaveRequests).checks).toHaveLength(1)
  })
})

describe('CONTRACT_NAMES', () => {
  it('minden váz-táblához tartozik szerződés-név', () => {
    expect(Object.keys(CONTRACT_NAMES)).toEqual([
      'users',
      'auditLog',
      'trash',
      'appSettings',
      'documentSequences',
      'attendancePunches',
      'leaveRequests',
    ])
  })
})
```

`scripts/generate-contracts.test.ts`:

```ts
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OUTPUT_FILE, renderContracts } from './generate-contracts.js'

describe('packages/contracts generálás', () => {
  it('a becheckelt generált fájl megegyezik a sémából generálttal', () => {
    expect(readFileSync(OUTPUT_FILE, 'utf-8')).toBe(renderContracts())
  })

  it('minden táblához kiad select- és insert-sémát', () => {
    const rendered = renderContracts()

    expect(rendered).toContain('export const attendancePunchSelectSchema')
    expect(rendered).toContain('export const attendancePunchInsertSchema')
    expect(rendered).toContain('export type AttendancePunch =')
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy buknak**

Futtasd: `npx vitest run apps/api/src/db/schema.test.ts scripts/generate-contracts.test.ts`
Elvárt: BUKÁS — nincs `./schema.js`, nincs generátor.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/db-migracio/apps/api/src/db/schema.ts`](blocks/db-migracio/apps/api/src/db/schema.ts) — hét tábla: `users`, `audit_log`, `trash`, `app_settings`, `document_sequences`, `attendance_punches`, `leave_requests`.

Az `attendance_punches`-nél két dolog **kötelező**, és mindkettő adatbázis-szintű (nem alkalmazás-szintű):

```sql
CREATE UNIQUE INDEX attendance_one_open_idx
  ON attendance_punches (employee_id) WHERE out_at IS NULL;
```

— dolgozónként legfeljebb egy nyitott sáv, és

```sql
CHECK (out_at IS NULL OR out_at > in_at)
```

**11. döntés — a `source` négyértékű:** `kiosk | kiosk-offline | manual | import`. Az EGYETLEN forrás a `schema.ts` `PUNCH_SOURCES` konstansa; a jelenlét-számítómag `PunchSource` típusa ebből származtatott alias, nem önálló deklaráció.

**12. döntés — mi a „generált":** a „kézzel nem szerkesztjük" szabály **kizárólag** a `packages/contracts/src/generated/` mappára vonatkozik, és a `generate-contracts --check` is csak ezt diffeli. A csomag `index.ts`-e a generált sémák mellett kézzel írt modulokat is újraexportálhat (a 3. tervben a jelenlét-számítómagot).

- [ ] **4. lépés: generálj, majd futtasd a teszteket**

Futtasd: `npm run contracts && npx vitest run apps/api/src/db/schema.test.ts scripts/generate-contracts.test.ts`
Elvárt: a generátor kiírja a `packages/contracts/src/generated/schema.ts`-t, minden teszt ZÖLD.

- [ ] **5. lépés: ellenőrizd, hogy a `--check` észreveszi a kézi módosítást**

Futtasd:
```bash
echo "// kézi piszkálás" >> packages/contracts/src/generated/schema.ts && npm run contracts:check; echo "kilépési kód: $?"
```
Elvárt: NEM nulla kilépési kód, magyar hibaüzenettel. Ezután állítsd vissza: `npm run contracts`.

- [ ] **6. lépés: commit**

```bash
git add apps/api/src/db/schema.ts scripts/generate-contracts.ts packages/contracts apps/api/src/db/schema.test.ts scripts/generate-contracts.test.ts
git commit -m "séma: a hét váz-tábla és a belőle generált contracts csomag"
```

---

### 7. feladat: adatbázis-kapcsolat

**Fájlok:**
- Létrehoz: `apps/api/src/db/connection.ts`
- Teszt: `apps/api/src/db/connection.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/db/connection.test.ts`:

```ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino, { type Logger } from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DatabaseFileError, closeDatabase, getSqlite, openDatabase } from './connection.js'

let root: string
const lines: string[] = []

/** pino, ami a kiírt sorokat memóriába gyűjti — így a naplót is állíthatjuk. */
function captureLogger(): Logger {
  return pino(
    { level: 'info' },
    {
      write(chunk: string) {
        lines.push(chunk)
      },
    }
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-conn-'))
  lines.length = 0
})

afterEach(() => {
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('openDatabase', () => {
  it('új adatbázisnál jelzi, hogy ÚJ, üres fájl jön létre', () => {
    const result = openDatabase(path.join(root, 'uj.sqlite'), captureLogger())

    expect(result.created).toBe(true)
    expect(lines.join('')).toContain('ÚJ, üres adatbázis jön létre')
  })

  it('a kötött sorrendű pragmákat beállítja', () => {
    const { sqlite } = openDatabase(path.join(root, 'p.sqlite'), captureLogger())

    expect(String(sqlite.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal')
    expect(Number(sqlite.pragma('synchronous', { simple: true }))).toBe(1) // NORMAL
    expect(Number(sqlite.pragma('foreign_keys', { simple: true }))).toBe(1)
    expect(Number(sqlite.pragma('busy_timeout', { simple: true }))).toBe(5000)
  })

  it('nem SQLite fájlnál fail-fast, nem néma új adatbázis', () => {
    const file = path.join(root, 'nem-db.sqlite')
    writeFileSync(file, 'ez egy szövegfájl, nem adatbázis — véletlenül rossz DATABASE_FILE')

    expect(() => openDatabase(file, captureLogger())).toThrow(DatabaseFileError)
  })

  it('a 0 bájtos fájlt új adatbázisnak tekinti', () => {
    const file = path.join(root, 'ures.sqlite')
    writeFileSync(file, '')

    expect(openDatabase(file, captureLogger()).created).toBe(true)
  })

  it('a bootstrap előtti lekérdezés érthető hibát ad, nem undefined-ot', () => {
    expect(() => getSqlite()).toThrow(/nincs megnyitva/)
  })

  it('másik útvonal megnyitása nyitott kapcsolat mellett hibát ad', () => {
    openDatabase(path.join(root, 'egy.sqlite'), captureLogger())

    expect(() => openDatabase(path.join(root, 'ketto.sqlite'), captureLogger())).toThrow(
      DatabaseFileError
    )
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/db/connection.test.ts`
Elvárt: BUKÁS.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/db-migracio/apps/api/src/db/connection.ts`](blocks/db-migracio/apps/api/src/db/connection.ts).

A pragmák sorrendje kötött: `journal_mode = WAL` → `synchronous = NORMAL` → `foreign_keys = ON` → `busy_timeout = 5000`.

Két dolog, ami a v3.5.1-ből hiányzott:
- **SQLite-fejléc ellenőrzés.** Ha a fájl létezik, de nem `SQLite format 3`-mal kezdődik, az indulás fail-fast leáll — nem próbál meg egy JPEG-et adatbázisként megnyitni.
- **Új adatbázis jelzése.** Ha a fájl most jött létre, a napló kimondja: `[db] ÚJ, üres adatbázis jön létre: <útvonal>`. Ez az a sor, ami miatt soha nem keversz össze két DB-t.

A modul szándékosan **config-mentes**: az útvonalat paraméterként kapja (a bootstrap adja át). Így tesztelhető marad.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/db/connection.test.ts`
Elvárt: ZÖLD.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/db/connection.ts apps/api/src/db/connection.test.ts
git commit -m "db: better-sqlite3 kapcsolat WAL-lal, fejléc-ellenőrzéssel és új-DB jelzéssel"
```

---

### 8. feladat: migrációfuttató háromirányú drift-ellenőrzéssel

Ez a feladat javítja az 5. megerősített v3.5.1-hibát: az `index.ts` nem futtatott migrációt, ezért lokálisan a szerver elindult, de minden lekérdezés hiányzó táblára futott.

**Fájlok:**
- Létrehoz: `apps/api/src/db/migrate.ts`, `apps/api/src/db/migrations/meta/_journal.json`, az első `.sql` migrációk
- Teszt: `apps/api/src/db/migrate.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/db/migrate.test.ts`:

```ts
import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MigrationSetupError,
  MissingMigrationFileError,
  OrphanMigrationFileError,
  inspectMigrations,
  runMigrations,
} from './migrate.js'

const log = pino({ level: 'silent' })

let root: string
let migrationsDir: string
let backupDir: string
let sqlite: Database.Database

function writeMigration(tag: string, sqlText: string): void {
  writeFileSync(path.join(migrationsDir, `${tag}.sql`), sqlText, 'utf-8')
}

function writeJournal(tags: string[]): void {
  const entries = tags.map((tag, idx) => ({ idx, version: '6', when: 1_700_000_000_000 + idx, tag }))
  writeFileSync(
    path.join(migrationsDir, 'meta', '_journal.json'),
    JSON.stringify({ version: '7', dialect: 'sqlite', entries }, null, 2),
    'utf-8'
  )
}

function tableExists(name: string): boolean {
  return Boolean(
    sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(name)
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-migrate-'))
  migrationsDir = path.join(root, 'migrations')
  backupDir = path.join(root, 'backups')
  mkdirSync(path.join(migrationsDir, 'meta'), { recursive: true })
  mkdirSync(backupDir, { recursive: true })
  sqlite = new Database(path.join(root, 'test.sqlite'))
})

afterEach(() => {
  sqlite.close()
  rmSync(root, { recursive: true, force: true })
})

describe('runMigrations', () => {
  it('lefuttatja az alkalmazatlan migrációkat, másodszorra pedig nem csinál semmit', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeMigration('0001_masodik', 'CREATE TABLE masodik (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap', '0001_masodik'])

    const first = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(first.applied).toEqual(['0000_alap', '0001_masodik'])
    expect(first.pending).toEqual([])
    expect(first.ok).toBe(true)
    expect(tableExists('alap')).toBe(true)
    expect(tableExists('masodik')).toBe(true)

    const second = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(second.pending).toEqual([])
    expect(second.applied).toHaveLength(2)
  })

  it('árva .sql fájlnál (nincs journalban) fail-fast, és semmit nem alkalmaz', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeMigration('0001_arva', 'CREATE TABLE arva (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])

    await expect(
      runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    ).rejects.toBeInstanceOf(OrphanMigrationFileError)
    expect(tableExists('alap')).toBe(false)
  })

  it('journalban szereplő, de hiányzó fájlnál fail-fast', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap', '0001_nincs_meg'])

    await expect(
      runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    ).rejects.toBeInstanceOf(MissingMigrationFileError)
  })

  it('mentést készít, mielőtt egy már migrált adatbázisra újabb migrációt alkalmaz', async () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])
    await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(readdirSync(backupDir)).toHaveLength(0)

    writeMigration('0001_uj', 'ALTER TABLE alap ADD COLUMN nev TEXT;')
    writeJournal(['0000_alap', '0001_uj'])
    await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })

    const backups = readdirSync(backupDir).filter((f) => f.endsWith('.sqlite'))
    expect(backups).toHaveLength(1)
    expect(backups[0]).toMatch(/migracio-elott\.sqlite$/)
  })

  it('az "already exists" hibát tűri (idempotencia), de a migrációt alkalmazottnak jelöli', async () => {
    sqlite.exec('CREATE TABLE kezzel (id TEXT PRIMARY KEY);')
    writeMigration('0000_kezzel', 'CREATE TABLE kezzel (id TEXT PRIMARY KEY);')
    writeJournal(['0000_kezzel'])

    const status = await runMigrations({ sqlite, log, dir: migrationsDir, backupDir })
    expect(status.applied).toEqual(['0000_kezzel'])
    expect(status.ok).toBe(true)
  })

  it('hiányzó journalnál érthető hibát ad, nem néma nulla migrációt', () => {
    rmSync(path.join(migrationsDir, 'meta', '_journal.json'), { force: true })
    expect(() => inspectMigrations(sqlite, migrationsDir)).toThrow(MigrationSetupError)
  })

  it('az inspectMigrations nem hozza létre a nyilvántartó táblát (csak olvas)', () => {
    writeMigration('0000_alap', 'CREATE TABLE alap (id TEXT PRIMARY KEY);')
    writeJournal(['0000_alap'])

    const status = inspectMigrations(sqlite, migrationsDir)
    expect(status.pending).toEqual(['0000_alap'])
    expect(tableExists('__drizzle_migrations')).toBe(false)
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/db/migrate.test.ts`
Elvárt: BUKÁS.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/db-migracio/apps/api/src/db/migrate.ts`](blocks/db-migracio/apps/api/src/db/migrate.ts).

A **háromirányú** ellenőrzés a lényeg — a `.sql` fájlok, a `meta/_journal.json` és a `__drizzle_migrations` tábla összevetése mindhárom irányban:

| Eset | Mit jelent | Válasz |
|---|---|---|
| árva fájl | van `.sql`, nincs journal-bejegyzés | **fail-fast** — sosem futna le |
| hiányzó fájl | van journal-bejegyzés, nincs `.sql` | **fail-fast** — szétcsúszott telepítés |
| alkalmazatlan | van fájl és journal, nincs a táblában | mentés → alkalmazás |

Az `already exists` tolerancia megmarad az idempotencia miatt, **de mostantól WARN szintű naplósorral**, nem csendes továbblépéssel.

A mentés a migráció ELŐTT készül, `better-sqlite3` `.backup()`-pal — **nem `cp`-vel**. A v3.5.1 shell-mentése sima `cp` volt, ami WAL-módú fájlt a `-wal` társfájl nélkül másolt, tehát hiányos mentést adott.

**5. és 6. döntés:** az exportált név `inspectMigrations(sqlite, dir?)`, a `dir` alapértéke `config.migrationsDir`. Nincs `getMigrationStatus`, és nincs beírt relatív útvonal.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/db/migrate.test.ts`
Elvárt: ZÖLD, benne az árva és a hiányzó fájl esetével is.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/db/migrate.ts apps/api/src/db/migrations apps/api/src/db/migrate.test.ts
git commit -m "migráció: háromirányú drift-ellenőrzés és online mentés futtatás előtt"
```

---
### 9. feladat: PIN-hash és zárolás

A zárolás kulcsa az illesztési vizsgálat **10. ellentmondása** volt — a terv `employeeId`-t írt, a futtatási dokumentum és a mag `userId + IP` párost. A páros nyert.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/passwords.ts`, `apps/api/src/lib/lockout.ts`
- Teszt: `apps/api/src/lib/lockout.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/lockout.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../config.js', () => ({
  config: { loginMaxFailed: 5, loginLockoutSeconds: 60 },
}))

import {
  checkIpFlood,
  checkLockout,
  clearFailures,
  recordFailure,
  resetLockouts,
} from './lockout.js'

const IP = '192.168.1.77' // a közös műhely-tablet
const T0 = 1_700_000_000_000

beforeEach(() => {
  resetLockouts()
})

describe('zárolás — userId + IP kulcs', () => {
  it('öt hibás próba után zárol, és mindig ad retryAfterSec-et', () => {
    for (let i = 1; i <= 4; i++) {
      const s = recordFailure('dolgozo-a', IP, T0)
      expect(s.locked).toBe(false)
      expect(s.failedCount).toBe(i)
    }
    const otodik = recordFailure('dolgozo-a', IP, T0)
    expect(otodik.locked).toBe(true)
    expect(otodik.retryAfterSec).toBeGreaterThan(0)
    expect(otodik.retryAfterSec).toBeLessThanOrEqual(60)

    const most = checkLockout('dolgozo-a', IP, T0)
    expect(most.locked).toBe(true)
    expect(most.retryAfterSec).toBe(60)
  })

  it('20 dolgozó, EGY IP, vegyes PIN — a hatodik helyes PIN nem kap 429-et', () => {
    const dolgozok = Array.from({ length: 20 }, (_, i) => `dolgozo-${i}`)

    // Az első öt dolgozó fejenként ötször elrontja ugyanarról a tabletről.
    for (const id of dolgozok.slice(0, 5)) {
      for (let i = 0; i < 5; i++) recordFailure(id, IP, T0)
      expect(checkLockout(id, IP, T0).locked).toBe(true)
    }

    // A hatodik dolgozó helyes PIN-nel jön — nem lehet zárolva.
    expect(checkLockout('dolgozo-5', IP, T0).locked).toBe(false)

    // És a maradék tizennégy sem.
    for (const id of dolgozok.slice(5)) {
      expect(checkLockout(id, IP, T0).locked).toBe(false)
    }
  })

  it('a sikeres belépés CSAK a saját számlálót nullázza', () => {
    for (let i = 0; i < 4; i++) recordFailure('dolgozo-a', IP, T0)
    for (let i = 0; i < 4; i++) recordFailure('dolgozo-b', IP, T0)

    clearFailures('dolgozo-a', IP)

    expect(checkLockout('dolgozo-a', IP, T0).failedCount).toBe(0)
    expect(checkLockout('dolgozo-b', IP, T0).failedCount).toBe(4)

    // A "b" ötödik hibája már zárol, az "a" pedig újra a nulláról indul.
    expect(recordFailure('dolgozo-b', IP, T0).locked).toBe(true)
    expect(recordFailure('dolgozo-a', IP, T0).locked).toBe(false)
  })

  it('ugyanaz a dolgozó másik gépről nincs zárolva', () => {
    for (let i = 0; i < 5; i++) recordFailure('dolgozo-a', IP, T0)
    expect(checkLockout('dolgozo-a', IP, T0).locked).toBe(true)
    expect(checkLockout('dolgozo-a', '10.0.0.9', T0).locked).toBe(false)
  })

  it('a zárolás lejár, és a számláló nullázódik', () => {
    for (let i = 0; i < 5; i++) recordFailure('dolgozo-a', IP, T0)
    expect(checkLockout('dolgozo-a', IP, T0 + 59_000).locked).toBe(true)

    const utana = checkLockout('dolgozo-a', IP, T0 + 61_000)
    expect(utana.locked).toBe(false)
    expect(utana.failedCount).toBe(0)
  })

  it('a régi hibák elévülnek — négy elgépelés fél év alatt nem zárol', () => {
    for (let i = 0; i < 4; i++) recordFailure('dolgozo-a', IP, T0)
    const kesobb = recordFailure('dolgozo-a', IP, T0 + 3_600_000)
    expect(kesobb.failedCount).toBe(1)
    expect(kesobb.locked).toBe(false)
  })
})

describe('IP-elárasztás — laza limit', () => {
  it('egy normál műszakkezdés belefér, a szkennelés nem', () => {
    for (let i = 0; i < 120; i++) {
      expect(checkIpFlood(IP, T0).locked).toBe(false)
    }
    const tul = checkIpFlood(IP, T0)
    expect(tul.locked).toBe(true)
    expect(tul.retryAfterSec).toBeGreaterThan(0)
  })

  it('az ablak lejárta után újra enged', () => {
    for (let i = 0; i < 130; i++) checkIpFlood(IP, T0)
    expect(checkIpFlood(IP, T0 + 61_000).locked).toBe(false)
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/lockout.test.ts`
Elvárt: BUKÁS.

- [ ] **3. lépés: valósítsd meg**

Másold be: [`blocks/auth-pin/apps/api/src/lib/passwords.ts`](blocks/auth-pin/apps/api/src/lib/passwords.ts) és [`blocks/auth-pin/apps/api/src/lib/lockout.ts`](blocks/auth-pin/apps/api/src/lib/lockout.ts).

**10. döntés — miért `userId + IP` páros:**

| Kulcs | Támadás, amit nem véd |
|---|---|
| csak IP | egy közös tablet: az első ember öt elgépelése kizárja az egész műszakot |
| csak `userId` | bárhonnan öt rossz PIN-nel célzottan kizárható egy dolgozó (kizárás-DoS) |
| **páros** | mindkettő ellen véd |

A `429`-es válasz **mindig** ad `retryAfterSec`-et, hogy a UI vissza tudjon számolni. Sikeres belépés **csak a saját** `userId` számlálóját nullázza.

**16. döntés:** a `checkIpFlood(ip, now?)` az egyetlen IP-sebességkorlát a rendszerben. A `clientError.ts` (11. feladat) ezt hívja saját kvótával — nem ír másodikat.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/lockout.test.ts`
Elvárt: ZÖLD. **Külön keresd meg a kulcs-esetet:** 20 dolgozó, egy IP, vegyes jó és rossz PIN — a hatodik **helyes** PIN nem kaphat `429`-et. Ha ez az eset nincs a tesztben, írd meg.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/lib/passwords.ts apps/api/src/lib/lockout.ts apps/api/src/lib/lockout.test.ts
git commit -m "auth: bcrypt PIN-kezelés és userId+IP kulcsú zárolás"
```

---

### 10. feladat: bootstrap — az indulási sorrend egy helyen

Ez váltja ki a v3.5.1 `deploy/unraid/startup.sh`-ját. Attól, hogy a logika a Node-folyamatba kerül, fejlesztői gépen és bármely későbbi kiszolgálón **ugyanaz** fut.

**Fájlok:**
- Létrehoz: `apps/api/src/db/bootstrap.ts`
- Teszt: `apps/api/src/db/bootstrap.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/db/bootstrap.test.ts`:

```ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const log = pino({ level: 'silent' })
let root: string

/** A config-mag által exportált objektum — a bootstrap CSAK ezeket olvassa. */
const configMock = {
  nodeEnv: 'test' as 'development' | 'test' | 'production',
  dataDir: '',
  databaseFile: '',
  backupDir: '',
  jwtSecret: null as string | null,
  migrateOnStart: true,
  startupSelftest: true,
  seedAdminName: 'Admin',
  seedAdminPin: null as string | null,
}

vi.mock('../config.js', () => ({ config: configMock }))

/** Megnyitja a temp DB-t, és felveszi a users táblát (a többit a migrációk hozzák). */
async function openTestDb(): Promise<void> {
  const { openDatabase, getSqlite } = await import('./connection.js')
  openDatabase(configMock.databaseFile, log)
  getSqlite().exec(
    "CREATE TABLE users (" +
      'id TEXT PRIMARY KEY, ' +
      'name TEXT NOT NULL, ' +
      "email TEXT NOT NULL DEFAULT '', " +
      "role TEXT NOT NULL DEFAULT 'operator', " +
      "notes TEXT NOT NULL DEFAULT '', " +
      'pin_hash TEXT, ' +
      'active INTEGER NOT NULL DEFAULT 1, ' +
      'last_login_at TEXT, ' +
      "created_at TEXT NOT NULL DEFAULT '', " +
      "updated_at TEXT NOT NULL DEFAULT '')"
  )
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-boot-'))
  configMock.nodeEnv = 'test'
  configMock.dataDir = root
  configMock.databaseFile = path.join(root, 'produktivpro.sqlite')
  configMock.backupDir = path.join(root, 'backups')
  configMock.jwtSecret = null
  configMock.seedAdminPin = null
})

afterEach(async () => {
  const { closeDatabase } = await import('./connection.js')
  closeDatabase()
  rmSync(root, { recursive: true, force: true })
})

describe('seedAdmin', () => {
  it('üres users táblánál létrehozza az első admint a megadott PIN-nel', async () => {
    configMock.seedAdminPin = '4321'
    await openTestDb()
    const { seedAdmin } = await import('./bootstrap.js')
    const { getSqlite } = await import('./connection.js')

    const result = seedAdmin(log, (pin) => `hash:${pin}`)

    expect(result.created).toBe(true)
    const row = getSqlite().prepare('SELECT role, pin_hash FROM users').get() as {
      role: string
      pin_hash: string
    }
    expect(row.role).toBe('admin')
    expect(row.pin_hash).toBe('hash:4321')
  })

  it('nem seedel, ha már van felhasználó', async () => {
    await openTestDb()
    const { getSqlite } = await import('./connection.js')
    getSqlite().prepare("INSERT INTO users (id, name, role) VALUES ('u1', 'Béla', 'operator')").run()
    const { seedAdmin } = await import('./bootstrap.js')

    expect(seedAdmin(log, () => 'hash').created).toBe(false)
  })

  it('érvénytelen PIN-formátumnál fail-fast, nem használhatatlan app', async () => {
    configMock.seedAdminPin = '12'
    await openTestDb()
    const { seedAdmin, StartupError } = await import('./bootstrap.js')

    expect(() => seedAdmin(log, () => 'hash')).toThrow(StartupError)
  })

  it('production-ben SEED_ADMIN_PIN nélkül fail-fast', async () => {
    configMock.nodeEnv = 'production'
    await openTestDb()
    const { seedAdmin } = await import('./bootstrap.js')

    expect(() => seedAdmin(log, () => 'hash')).toThrow(/SEED_ADMIN_PIN/)
  })
})

describe('ensureJwtSecret', () => {
  it('dev-ben fájlba menti a titkot, és másodszor ugyanazt tölti be', async () => {
    configMock.nodeEnv = 'development'
    const { ensureJwtSecret } = await import('./bootstrap.js')

    const first = ensureJwtSecret(log)
    const second = ensureJwtSecret(log)

    expect(first).toHaveLength(96)
    expect(second).toBe(first)
  })

  it('production-ben env-titok nélkül fail-fast (nincs fájl-fallback)', async () => {
    configMock.nodeEnv = 'production'
    const { ensureJwtSecret, StartupError } = await import('./bootstrap.js')

    expect(() => ensureJwtSecret(log)).toThrow(StartupError)
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/db/bootstrap.test.ts`
Elvárt: BUKÁS.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/db-migracio/apps/api/src/db/bootstrap.ts`](blocks/db-migracio/apps/api/src/db/bootstrap.ts).

A sorrend kötött: **adatmappa-ellenőrzés → mentés → migráció → első admin → önteszt**.

**4. döntés:** a JWT-titkot **nem** itt oldjuk fel — az a config dolga (2. feladat). A bootstrap a `config.jwtSecret`-et használja készen kapott értékként.

A `hashPin`-t a bootstrap **paraméterként** kapja, nem importálja. Ez szándékos ciklus-elkerülés; ne fordítsd meg.

Az első admin szabálya:
- Dev: ha a `users` tábla üres, `SEED_ADMIN_PIN` alapértéke `1234`, és minden induláskor **hangos figyelmeztetés** megy a naplóba.
- Production: nincs alapérték. Üres tábla + hiányzó `SEED_ADMIN_PIN` → **fail-fast**, mert enélkül a rendszer elindul, de senki nem tud belépni (ez a v3.5.1-ben csak WARN volt, majd használhatatlan app).

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/db/bootstrap.test.ts`
Elvárt: ZÖLD.

- [ ] **5. lépés: commit**

```bash
git add apps/api/src/db/bootstrap.ts apps/api/src/db/bootstrap.test.ts
git commit -m "bootstrap: adatmappa, mentés, migráció, első admin és önteszt egy sorrendben"
```

---

### 11. feladat: `buildApp`, készenlét, kliens-hiba, statikus SPA

Ez a **gazdátlan összekötő lépés**: négy mag hivatkozott rá („a `buildApp`-ban egyszer, a route-ok ELŐTT"), de egyik sem írta meg. A regisztrációs sorrendet itt rögzítjük.

**Fájlok:**
- Létrehoz: `apps/api/src/index.ts`, `apps/api/src/lib/authPlugin.ts`, `apps/api/src/lib/staticSpa.ts`, `apps/api/src/routes/health.ts`, `apps/api/src/routes/clientError.ts`
- Teszt: `apps/api/src/routes/health.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/routes/health.test.ts`:

```ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-ready-'))

const state = vi.hoisted(() => ({
  quickCheck: 'ok' as string,
  adminCount: 1,
  migrations: { applied: 29, pending: [] as string[], orphanFiles: [] as string[], missingFiles: [] as string[] },
  pdfEngine: 'off' as 'off' | 'chromium',
}))

vi.mock('../config.js', () => ({
  config: {
    get databaseFile() {
      return '/tmp/pp-test/produktivpro.sqlite'
    },
    get backupDir() {
      return backupDir
    },
    get pdfEngine() {
      return state.pdfEngine
    },
    pdfEngineReason: 'Nem található Chromium',
  },
}))

vi.mock('../version.js', () => ({ APP_VERSION: '4.0.0-dev' }))

vi.mock('../db/connection.js', () => ({
  getSqlite: () => ({
    pragma: (q: string) => (q === 'quick_check' ? [{ quick_check: state.quickCheck }] : []),
    prepare: () => ({ get: () => ({ c: state.adminCount }) }),
  }),
}))

vi.mock('../db/migrate.js', () => ({ getMigrationStatus: () => state.migrations }))

const { healthRoutes } = await import('./health.js')

async function buildTestApp() {
  const app = Fastify({ logger: false })
  await app.register(healthRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

afterEach(() => {
  state.quickCheck = 'ok'
  state.adminCount = 1
  state.migrations = { applied: 29, pending: [], orphanFiles: [], missingFiles: [] }
  state.pdfEngine = 'off'
})

describe('GET /api/v1/health', () => {
  it('statikus élet-jel a verzióval', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/health' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('ok')
    expect(body.version).toBe('4.0.0-dev')
    expect(typeof body.time).toBe('string')
    await app.close()
  })
})

describe('GET /api/v1/ready', () => {
  it('egészséges esetben 200, a terv szerinti checks alakkal — a hiányzó PDF-motor nem degradál', async () => {
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(200)

    const body = res.json()
    expect(body.status).toBe('ok')
    expect(Object.keys(body.checks)).toEqual(['db', 'migrations', 'admin', 'backupDir', 'pdf'])
    expect(body.checks.db).toEqual({
      ok: true,
      file: '/tmp/pp-test/produktivpro.sqlite',
      quickCheck: 'ok',
    })
    expect(body.checks.migrations).toEqual({ ok: true, applied: 29, pending: [], orphanFiles: [] })
    expect(body.checks.admin).toEqual({ ok: true, count: 1 })
    expect(body.checks.backupDir).toEqual({ ok: true, writable: true, lastBackup: null })
    expect(body.checks.pdf).toEqual({ ok: false, engine: 'off', reason: 'Nem található Chromium' })
    await app.close()
  })

  it('migrációs drift esetén 503 degraded', async () => {
    state.migrations = {
      applied: 26,
      pending: ['0027_tools.sql'],
      orphanFiles: ['0099_kezzel_bemasolt.sql'],
      missingFiles: [],
    }
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    const body = res.json()
    expect(body.status).toBe('degraded')
    expect(body.checks.migrations.ok).toBe(false)
    expect(body.checks.migrations.pending).toEqual(['0027_tools.sql'])
    await app.close()
  })

  it('hiányzó admin esetén 503 degraded', async () => {
    state.adminCount = 0
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.admin).toEqual({ ok: false, count: 0 })
    await app.close()
  })

  it('sérült adatbázis esetén 503 degraded', async () => {
    state.quickCheck = '*** in database main ***'
    const app = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(res.statusCode).toBe(503)
    expect(res.json().checks.db.ok).toBe(false)
    await app.close()
  })
})
```

- [ ] **2. lépés: fordítsd meg a PDF-állítást a tesztben**

**8. döntés:** a hiányzó PDF-motor **degradál**. A blokk-tesztben ez fordítva szerepel (a spec hibás minta-JSON-ja alapján). Javítsd:

```ts
it('a hiányzó PDF-motor degradálja a készenlétet', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/v1/ready' })
  expect(res.statusCode).toBe(503)
  expect(res.json().status).toBe('degraded')
  expect(res.json().checks.pdf.ok).toBe(false)
})
```

Indok: három normatív hely („semmi nem maradhat csak a logban") áll egyetlen illusztratív kódblokk ellen. Következmény, amit vállalunk: friss fejlesztői gépen a `/ready` alapból nem zöld — és pontosan ez a cél.

- [ ] **3. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/routes/health.test.ts`
Elvárt: BUKÁS.

- [ ] **4. lépés: valósítsd meg a route-okat**

Másold be: [`blocks/hibakezeles/apps/api/src/routes/health.ts`](blocks/hibakezeles/apps/api/src/routes/health.ts) és [`blocks/hibakezeles/apps/api/src/routes/clientError.ts`](blocks/hibakezeles/apps/api/src/routes/clientError.ts).

**7. döntés — a `/ready` alakja.** A választ a health-route birtokolja, az adatot a `runSelfTest()` adja (10. feladat), és a route a saját `pdf` blokkját fűzi hozzá. A route **nem** számol újra admint és `quick_check`-et. Kulcsnevek a spec mintája szerint:

```
checks: { db, migrations, admin, backupDir, pdf }
```

A config `degraded.backup` kulcsát nevezd át `backupDir`-re, hogy egyezzen.

**16. döntés:** a `clientError.ts` sebességkorlátja a `lockout.ts` `checkIpFlood`-ját hívja, nem ír másodikat.

- [ ] **5. lépés: írd meg a `buildApp`-ot**

`apps/api/src/index.ts` — a regisztrációs sorrend kötött:

```ts
export async function buildApp(): Promise<FastifyInstance> {
  // 1. Folyamat-őrök MINDEN más előtt.
  installProcessGuards()

  // 2. Fastify, saját kérés-azonosítóval.
  const app = Fastify({
    genReqId: newRequestId,
    logger: buildLoggerOptions(),   // config.logLevel + config.logFormat
    bodyLimit: config.maxBodyBytes,
  })

  // 3. Az EGYETLEN hibakezelő — a route-ok ELŐTT.
  app.setErrorHandler(errorHandler)
  app.setNotFoundHandler(apiNotFoundHandler)

  // 4. Pluginek.
  await app.register(cookie)
  await app.register(cors, { origin: [...config.corsOrigins], credentials: true })
  await registerAuthPlugins(app)

  // 5. Route-ok a /api/v1 prefix alatt.
  await app.register(async (api) => {
    await api.register(healthRoutes)
    await api.register(clientErrorRoutes)
    await api.register(authRoutes)      // 12. feladat
  }, { prefix: '/api/v1' })

  // 6. Statikus SPA — CSAK ha a STATIC_DIR be van állítva. Mindig UTOLSÓ,
  //    mert a fallbackje mindent elnyelne, ami elé kerülne.
  if (config.staticDir) await registerStaticSpa(app)

  return app
}
```

A belépőpont a `buildApp` ELŐTT hívja a `bootstrap()`-ot — a szerver ne induljon el migrálatlan adatbázissal.

**Statikus SPA (10. rés):** a `staticSpa.ts` a `STATIC_DIR`-ből szolgálja az `index.html`-t, és SPA-fallbacket ad. **Fontos:** a fallback nem nyelheti el a `/api/`-t — az `apiNotFoundHandler` ott `404`-et ad a hibaborítékban. A v3.5.1-ben a Vite SPA-fallbackje mindenre `200`-at adott, ezért a kapcsolat-figyelő dev-ben sosem látott offline állapotot.

- [ ] **6. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/routes/health.test.ts`
Elvárt: ZÖLD.

- [ ] **7. lépés: indítsd el élesben**

Futtasd: `npm run dev:api`
Elvárt indulási napló (a sorrend és a tartalom is számít):

```
[config] NODE_ENV=development, időzóna=Europe/Budapest
[config] DATA_DIR=.../Magma v2 - 2026.08.18/data (írható)
[config] DB=.../data/produktivpro.sqlite
[db]     ÚJ, üres adatbázis jön létre
[auth]   JWT-titok generálva és elmentve: .../data/.jwt_secret (chmod 600)
[migrate] N fájl / N journal / 0 alkalmazva → N migráció futtatása…
[migrate] kész: N alkalmazva, nincs drift
[bootstrap] FIGYELEM: fejlesztői admin létrehozva — PIN=1234 (production-ben tiltott)
[pdf]    PDF_ENGINE=auto → nem találtam Chromiumot, PDF letiltva
[server] http://127.0.0.1:5050
```

Majd:
```bash
curl -s localhost:5050/api/v1/health
curl -s localhost:5050/api/v1/ready | python3 -m json.tool
```
Elvárt: a `health` gyors és `ok`; a `ready` **`503` és `degraded`**, mert nincs Chromium — és a `checks.pdf.reason` megmondja, miért.

- [ ] **8. lépés: commit**

```bash
git add apps/api/src/index.ts apps/api/src/lib/authPlugin.ts apps/api/src/lib/staticSpa.ts apps/api/src/routes apps/api/src/routes/health.test.ts
git commit -m "szerver: buildApp rögzített regisztrációs sorrenddel, health/ready és statikus SPA"
```

---

### 12. feladat: auth guardok és belépés

**Fájlok:**
- Létrehoz: `apps/api/src/lib/authGuards.ts`, `apps/api/src/routes/auth.ts`
- Teszt: `apps/api/src/lib/authGuards.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/authGuards.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

vi.mock('../config.js', () => ({
  config: {
    jwtSecret: 'x'.repeat(48),
    sessionTtlSeconds: 3600,
    cookieSecure: false,
    devAuthBypass: false,
    loginMaxFailed: 5,
    loginLockoutSeconds: 60,
  },
}))

import { registerAuthPlugins, COOKIE_NAME, type CurrentUser } from './authPlugin.js'
import { requireAuth, requireRole, tryAuth } from './authGuards.js'

let app: FastifyInstance
/** Igazra vált, ha egy védett handler lefutott — a 401 után NEM szabad. */
let handlerFutott = false

beforeEach(async () => {
  handlerFutott = false
  app = Fastify({ logger: false })
  await registerAuthPlugins(app)

  app.get('/vedett', { preHandler: requireAuth }, async () => {
    handlerFutott = true
    return { ok: true }
  })
  app.get('/admin', { preHandler: requireRole('admin') }, async () => {
    handlerFutott = true
    return { ok: true }
  })
  app.get('/puha', { preHandler: tryAuth }, async (req) => {
    const user = (req as unknown as { user?: CurrentUser }).user
    return { userId: user?.id ?? null }
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

function sutivel(role: CurrentUser['role']): Record<string, string> {
  const token = app.jwt.sign({ sub: 'u-1', name: 'Teszt Elek', role })
  return { [COOKIE_NAME]: token }
}

describe('requireAuth', () => {
  it('süti nélkül 401-et ad, és a handler NEM fut le', async () => {
    const res = await app.inject({ method: 'GET', url: '/vedett' })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)

    const body = res.json() as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('AUTH')
    expect(body.error.message).toBe('A munkamenet lejárt, jelentkezz be újra')
    expect(body.error.requestId).toBeTruthy()
  })

  it('érvényes sütivel átenged', async () => {
    const res = await app.inject({ method: 'GET', url: '/vedett', cookies: sutivel('operator') })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
  })

  it('hamis tokent elutasít', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/vedett',
      cookies: { [COOKIE_NAME]: 'nem.egy.jwt' },
    })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)
  })
})

describe('requireRole', () => {
  it('rossz szerepnél 403-at ad, a handler nem fut le', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin', cookies: sutivel('operator') })
    expect(res.statusCode).toBe(403)
    expect(handlerFutott).toBe(false)

    const body = res.json() as { error: { code: string; message: string } }
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.error.message).toBe('Ehhez nincs jogosultságod')
  })

  it('süti nélkül 401, nem 403 — a két kód élesen elválik', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin' })
    expect(res.statusCode).toBe(401)
    expect((res.json() as { error: { code: string } }).error.code).toBe('AUTH')
  })

  it('megfelelő szerepnél átenged', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin', cookies: sutivel('admin') })
    expect(res.statusCode).toBe(200)
  })
})

describe('tryAuth', () => {
  it('süti nélkül is továbbenged, user nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/puha' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ userId: null })
  })

  it('sütivel beolvassa a felhasználót', async () => {
    const res = await app.inject({ method: 'GET', url: '/puha', cookies: sutivel('operator') })
    expect(res.json()).toEqual({ userId: 'u-1' })
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/authGuards.test.ts`
Elvárt: BUKÁS.

- [ ] **3. lépés: valósítsd meg**

Másold be: [`blocks/auth-pin/apps/api/src/lib/authGuards.ts`](blocks/auth-pin/apps/api/src/lib/authGuards.ts) és [`blocks/auth-pin/apps/api/src/routes/auth.ts`](blocks/auth-pin/apps/api/src/routes/auth.ts).

**MINDEN guard `return reply...`-t használ.** A v3.5.1-ben a `requireAuth` return nélkül válaszolt, a `requireRole` return-nel — két különböző Fastify-életciklus ugyanabban a rétegben.

**15. döntés — süti:** a `sessionCookieOptions()` kizárólag `config.cookieSecure`-ból és `config.sessionTtlSeconds`-ből számol, beírt literál nélkül. Egyedül a `sameSite: 'lax'` marad literál. Különben a session-hossznak második alapértéke születne a sütiben, és a `COOKIE_SECURE` production-figyelmeztetés hazudna.

A login **konstans idejű**: ha nincs ilyen user, akkor is lefut egy dummy bcrypt-ellenőrzés, hogy a válaszidő ne árulja el a létező felhasználókat.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/authGuards.test.ts`
Elvárt: ZÖLD.

- [ ] **5. lépés: ellenőrizd végponttól végpontig**

```bash
npm run dev:api
```

Másik terminálban:
```bash
curl -s localhost:5050/api/v1/auth/users-public | python3 -m json.tool
```
Elvárt: az `Admin` felhasználó, `id`, `name`, `role` mezőkkel — **PIN és e-mail nélkül**.

```bash
curl -s -c /tmp/pp.jar -X POST localhost:5050/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"userId":"<a fenti id>","pin":"1234"}'
curl -s -b /tmp/pp.jar localhost:5050/api/v1/auth/me
```
Elvárt: a login `200`-at ad és sütit állít; a `/auth/me` a bejelentkezett felhasználót adja vissza.

Rossz PIN-nel:
```bash
for i in 1 2 3 4 5 6; do
  curl -s -o /dev/null -w "%{http_code} " -X POST localhost:5050/api/v1/auth/login \
    -H 'content-type: application/json' -d '{"userId":"<id>","pin":"9999"}'
done; echo
```
Elvárt: `401 401 401 401 429 429` — az **ötödik** hibás próba már `429`-et ad, és a testében ott a `retryAfterSec`.

*(Miért nem `401×5, majd 429`: a `lockout.ts` `recordFailure`-je magánál az ötödik hívásnál állítja `locked: true`-ra az állapotot — a `lockout.test.ts` ezt kifejezetten elvárja. Az ötödik válasz tehát már a zárolás, nem az ötödik elutasítás.)*

- [ ] **6. lépés: commit**

```bash
git add apps/api/src/lib/authGuards.ts apps/api/src/routes/auth.ts apps/api/src/lib/authGuards.test.ts
git commit -m "auth: guardok egységes return-nel és PIN-belépés zárolással"
```

---

## Végállapot

Ha minden feladat kész, ennek kell igaznak lennie:

```bash
npm run lint          # a három szabály zöld
npm run typecheck     # tsc --noEmit hiba nélkül
npm test              # minden vitest teszt zöld
npm run doctor        # konfig + DB állapot + migrációs drift
npm run contracts:check   # a generált séma nem csúszott el
npm run dev:api       # elindul, migrál, seedel, figyelmeztet a PDF-re
```

Ami ekkor **működik**: validált konfiguráció összegyűjtött hibákkal, migrált adatbázis háromirányú drift-ellenőrzéssel, mentés minden migráció előtt, seedelt admin, PIN-belépés zárolással, egységes hibaboríték requestId-vel, és egy `/ready`, ami őszintén megmondja, mi hiányzik.

Ami **még nincs**: felület (2. terv), jelenlét (3. terv), a teljes séma és az adatátvétel (4. terv), valamint a keresztmetsző szolgáltatások — audit, lomtár, sorszám-foglalás, optimista konkurencia, SSE, mentés-ütemező, PDF (2. terv).

---

## Amit ez a terv szándékosan NEM tartalmaz

Az illesztési vizsgálat 22 rést talált; ezek a következő tervekbe kerülnek, hogy egy se vesszen el. A teljes lista a [00-dontesek.md](00-dontesek.md) végén van. A legfontosabbak: a teljes séma (4. terv), az audit és a lomtár (2. terv), az SSE és az optimista konkurencia (2. terv), a jelenlét backend a punch-végponton túl (3. terv), és a kioszk offline sora (3. terv).
