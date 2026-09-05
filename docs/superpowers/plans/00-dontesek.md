# Kötelező döntések — a v4 építése előtt

**Dátum:** 2026-08-29 · Kiegészítés a [váz + jelenlét tervhez](../specs/2026-08-29-produktivpro-v4-vaz-jelenlet-design.md) és a [futtatási dokumentumhoz](../specs/2026-08-29-produktivpro-v4-futtatas-es-hibakiszures.md)

Tizennégy technikai magot írtak meg egymástól függetlenül dolgozó szerzők (a kimenetük a [`blocks/`](blocks/README.md) mappában, 132 fájl). Három illesztési kör kereste bennük az ellentmondást — **összesen 44-et talált**. Az alábbi döntések kötelezőek: a `blocks/` referencia-kódot ezekkel kell összeegyeztetni, mielőtt bármelyik fájl a repóba kerül.

Négy ellentmondás a **tervdokumentumokban** volt, nem a kódban — azokat már javítottam a specekben; itt a döntés indoklása szerepel.

> **Miért ennyi.** Ez nem a szerzők hibája, hanem a párhuzamos munka ára: ha tizennégy ember külön szobában ír kódot ugyanahhoz a rendszerhez, a határfelületeken elkerülhetetlenül szétcsúsznak. Az olcsó pillanat erre a tervezés, nem az integráció.

---

## Hogyan hivatkozz egy döntésre

A számozás **folyamatos, 1-től 73-ig**, körökre bontva:

| Kör | Globális számok | Miről szól |
|---|---|---|
| 1. kör | **1–16** | a váz technikai magjai (config, hibák, séma, DB, auth) |
| 2. kör | **17–31** | keresztmetsző szolgáltatások és frontend |
| 3. kör | **32–44** | jelenlét és a teljes séma |
| 4. kör | **45–50** | sablonrendszer (tervezési kör, nem illesztési vizsgálat) |
| 5. kör | **51–54** | kereskedelmi mag (Vevők / Termékek / Rendelések) |
| 6. kör | **55–58** | gyártás-modul |
| 7. kör | **59–65** | készlet + szállítás + dokumentumok |
| 8. kör | **66–68** | árazás (árlista, ár-oszlopok, kalkulátor) |
| 9. kör | **69–73** | ajánlati lap (fej + tételsorok, fagyasztott árazási paraméterek) |

**Figyelem:** a tervekben néhol az adott kör SAJÁT sorszámával hivatkozom egy döntésre (pl. „a 2. kör 9. döntése"), ami itt a **25.** Ha egy hivatkozott szám nem stimmel a tartalommal, **a címre keress rá** — a döntés szövege a mérvadó, nem a szám.

---

## Összefoglaló


### 1. kör — a váz technikai magjai — 16 ellentmondás

| # | Miről | Döntés |
|---|---|---|
| 1 | `errors.ts` két paradigmája | A dobás-alapú taxonómia nyer; a `sendError` csak guard-burkoló |
| 2 | Verzióellenőrzés státuszkódja | Új kód: `PRECONDITION_REQUIRED → 428`; a 412 marad üzletire |
| 3 | Config mezőnevek | A config a névadó, de a `pdfEngine` MINDIG a feloldott érték |
| 4 | JWT-titok tulajdonosa | A config oldja fel, nem a bootstrap |
| 5 | Migrációs állapot lekérdezése | `inspectMigrations(sqlite, dir?)` nyer |
| 6 | Migrációs mappa alapértéke | `config.migrationsDir` az egyetlen forrás |
| 7 | A `/ready` alakja | A spec mintája nyer: `db, migrations, admin, backupDir, pdf` |
| 8 | Degradál-e a hiányzó PDF? | **Igen** — a prózai szabály nyer, a minta-JSON hibás volt *(a specben javítva)* |
| 9 | PORT alapértéke | **5050** — a 80 a konténer-világ maradványa *(a specben javítva)* |
| 10 | Kioszk-zárolás kulcsa | **`userId` + IP páros** — mindkét egyoldalú kulcs támadható *(a specben javítva)* |
| 11 | `source` értékkészlete | Négy érték, a `kiosk-offline`-nal *(a specben javítva)* |
| 12 | A „generált" hatóköre | Csak a `packages/contracts/src/generated/` mappa |
| 13 | Két `version.ts` | Két fájl, EGY forrás: `apps/api/package.json` |
| 14 | Toaster-teszt horgonya | A `<Toaster />` kötelezően kap `data-testid="toaster"`-t |
| 15 | Süti-beállítások forrása | Kizárólag `config.cookieSecure` + `sessionTtlSeconds` |
| 16 | Két IP-sebességkorlát | Egy implementáció: a `lockout.ts` `checkIpFlood`-ja |

### 2. kör — keresztmetsző szolgáltatások és frontend — 15 ellentmondás

| # | Miről | Döntés |
|---|---|---|
| 17 | jelenlet-backend (routes/attendance.ts DELETE) ↔ audit-lomtar-sorszam (trashService/auditService) ↔ doc2 kemény invariáns | Az audit-mag nyer, kivétel nélkül |
| 18 | jelenlet-backend (attendance/leave PATCH) ↔ konkurencia-sse (concurrency.ts, sseBroadcaster.ts) ↔ futtatás-spec 3. Konkurencia | A konkurencia-mag nyer: minden jelenléti PATCH első sora `assertVersionMatches(req, current)`, és minden sikeres commit után `broa |
| 19 | konkurencia-sse (crudFactory.ts) ↔ jelenlet-backend (attendance.ts, leave.ts) | A jelenléti route-ok maradnak kézzel írva, DE csak vékony hívóként |
| 20 | jelenlet-ui (KioszkPage, NapiListaPage) ↔ jelenlet-backend (attendance.ts, attendanceExport.ts) | A backend útvonalcsaládja nyer (`/attendance…`), mert a spec 5 |
| 21 | jelenlet-ui (@/lib/api) ↔ frontend-api (@/lib/apiFetch, @/lib/errorToToast, @/lib/config) | A frontend-api nyer mindhárom néven (`@/lib/apiFetch`, `@/lib/errorToToast`, `@/lib/config`), a `toastApiError` név nem születik m |
| 22 | konkurencia-sse (src/lib/queries.ts) ↔ frontend-api (src/lib/queryClient.ts) | A globális `mutationCache |
| 23 | jelenlet-ui (lib/offlineQueue.ts) ↔ frontend-api (components/ConnectionBanner.tsx) | A ConnectionBanner nyer (ő a spec által előírt `/api/v1/health`-pinger, és ő rajzolja az állandó fejléc-sávot); az `offlineQueue`  |
| 24 | jelenlet-ui (query-kulcsok) ↔ konkurencia-sse (keys.* és az SSE-invalidálás) | A `keys |
| 25 | konkurencia-sse (concurrency.ts, queries.ts) ↔ hibakezelés (errors.ts) ↔ frontend-api (apiFetch.ts) | Két, pontosan behatárolt bővítés, sehol máshol: (1) `errors |
| 26 | hibakezelés (errors.ts STATUS_BY_CODE) ↔ 00-dontesek 2. ↔ konkurencia-sse (PreconditionRequiredError) | A 2 |
| 27 | pdf-mentes (lib/cron.ts) ↔ config (config.ts saját isValidCron-ja) | A `lib/cron |
| 28 | hibakezelés (routes/health.ts) ↔ pdf-mentes (isPdfAvailable, backupHealth) ↔ 00-dontesek 3./7./8. | A döntések + pdf-mentes nyernek: `checks` = `{db, migrations, admin, dataDir, backupDir, pdf}`; a `backupDir` blokk a `runSelfTest |
| 29 | konkurencia-sse (crudFactory.ts) / auth-pin (authPlugin.ts) ↔ db-séma + contracts (USER_ROLES) | A séma/contracts nyer (a megvalósítási sorrend 3 |
| 30 | jelenlet-backend (attendance.ts patchBodySchema) ↔ 00-dontesek 11. (PUNCH_SOURCES) | A `PUNCH_SOURCES` nyer: `z |
| 31 | db-sema-teljes (schema.ts) ↔ db-migracio (schema.ts) ↔ audit-lomtar-sorszam (auditLabels.ts) | A db-sema-teljes `schema |

### 3. kör — jelenlét és a teljes séma — 13 ellentmondás

| # | Miről | Döntés |
|---|---|---|
| 32 | konkurencia-sse (concurrency.ts, src/lib/queries.ts) ↔ hibakezelés (errors.ts) ↔ frontend-api (apiFetch.ts) | A konkurencia-sse igénye nyer, mert a két verzió különbségét mutató dialógus a spec 3 |
| 33 | jelenlet-ui (SzabadsagokPage.tsx) ↔ jelenlet-backend (leave.ts) ↔ 00-dontesek 2. döntés | A backend nyer — a kötelező verzióellenőrzés a 2 |
| 34 | frontend-api (queryClient.ts globális mutationCache.onError) ↔ konkurencia-sse (queries.ts) + jelenlet-ui (SzabadsagokPage, MunkanaptarPage) | A globális `mutationCache |
| 35 | frontend-api (ConnectionBanner.tsx) ↔ jelenlet-ui (offlineQueue.ts, KioszkPage.tsx) ↔ konkurencia-sse (src/lib/sse.ts) | A `ConnectionBanner` állapotgépe nyer, mert az működik munkamenet nélkül is (a kioszk nem nyit sessiont, tehát SSE-je sincs), és m |
| 36 | jelenlet-ui (KioszkPage, SzabadsagokPage, HaviIvPage, MunkanaptarPage) ↔ jelenlet-backend + konkurencia-sse | A UI igénye nyer, mert a kioszk-rács, a Beállítások-képernyő és a dolgozó-választó a spec 5 |
| 37 | db-sema-teljes (schema.ts, migrations.test.ts) ↔ 00-dontesek megvalósítási sorrend 3. és 13. lépése ↔ audit-lomtar-sorszam (auditLabels.ts) | A db-sema-teljes fájlja nyer tartalomban, a sorrend nyer szervezésben, és a kettő úgy fér össze, hogy a fájl két menetben kerül be |
| 38 | konkurencia-sse (crudFactory.ts, pdf-mentes/routes/pdf.ts) ↔ jelenlet-backend (attendance.ts, leave.ts) + audit-lomtar-sorszam (auditLog.ts, trash.ts) | A ` |
| 39 | konkurencia-sse (crudFactory.ts) + auth-pin (authPlugin.ts) ↔ db-sema-teljes (schema.ts USER_ROLES, PUNCH_SOURCES) ↔ 00-dontesek 11. döntés | A séma nyer, változtatás nélkül: az `authPlugin |
| 40 | jelenlet-backend (attendance.ts attendanceListQuerySchema) ↔ jelenlet-ui (NapiListaPage.tsx) | A `mind|bent|lezart` nyer (ezt küldi az egyetlen tényleges hívó, és ez a magyar szótár illeszkedik a felület címkéihez) |
| 41 | pdf-mentes (backupService.backupHealth) ↔ hibakezelés (routes/health.ts checkBackupDir) ↔ 00-dontesek 7. döntés (runSelfTest) | A 7 |
| 42 | audit-lomtar-sorszam (routes/auditLog.ts POST /audit-log/prune) ↔ futtatás-spec kemény invariánsa + rés-lista 3. | A spec nyer: a végpont törlendő |
| 43 | pdf-mentes (routes/pdf.ts) ↔ rés-lista 11. tétel ↔ db-sema-teljes (documentTemplates, templateBindings) + audit-lomtar-sorszam (sequenceService) | A spec nyer: a végpont bemenete `{ kind, entityId }` (esetleg `overrides`), a HTML a szerveren áll össze a feloldott sablonból, a  |
| 44 | jelenlet-backend (attendance.ts, leave.ts, appSettings.ts) ↔ konkurencia-sse (crudFactory.ts, sseBroadcaster.ts) | A crudFactory konvenciója nyer: minden mutáló ág a commit UTÁN kiad egy eseményt, a resource nevével (`attendance`, `leave`, `sett |

---

### 4. kör — sablonrendszer — 6 döntés

| # | Miről | Döntés |
|---|---|---|
| 45 | Sablon-verziózás | Valódi verziótörténet: `document_template_versions`, tartalmi mentés előtt eltesz, a visszaállítás is verziót képez |
| 46 | Nyelvkezelés | Sablon-szintű szótár: `translations` JSON + `{{t.kulcs}}`; a nyelv a vevő `language` mezője, fallback `hu` |
| 47 | Nyelvtan + validálás | Mezőkatalógus a contracts-ban; mentéskor ismeretlen helyőrző → 400; zárt nyelvtan: `{{mező}}`, egy `{{#items}}`-szint, `{{index}}`, `{{t.kulcs}}`; a `supports_items`-et a szerver számolja |
| 48 | Szerkesztő alakja | Űrlap-fülek (lap, margó, rács → `layout` JSON → generált CSS) + „Haladó" fül nyers HTML/CSS-hez |
| 49 | Sablon-átvétel köre | A használatban lévő **7** sablon jön át (4 aktív + 3 kötött), a 2 ténylegesen leváltott kimarad; a v3 kötések → `template_bindings` |
| 50 | Sorszám-szemantika | A szám az entitásé, nem a nyomtatásé: foglalás + pecsételés egy tranzakcióban, render utána; újranyomtatás nem foglal újat |

---

## Részletek


## 1. kör — a váz technikai magjai

### 1. `errors.ts` két paradigmája

**Érintett:** hibakezelés ↔ auth-pin

**A baj.** Ugyanaz a fájl, `apps/api/src/lib/errors.ts`, két teljesen eltérő API-val és két ellentétes paradigmával. A hibakezelés-mag DOBÁLHATÓ hiba-taxonómiát ad (`AppError` + 10 leszármazott, `toEnvelope`, `classifySqliteError`, `zodIssuesToFields`, `withBusyRetry`), és az EGYETLEN `app.setErrorHandler` normalizál. Az auth-pin-mag ugyanebben a fájlban egy KÜLDŐ függvényt deklarál (`sendError(reply, code, message, opts)` + `zodFields` + saját `ErrorCode` union). Két név ugyanarra a Zod-mezőtérképre (`zodIssuesToFields` vs `zodFields`), két `ErrorCode` definíció, és két hely, ahol a státuszkód a kódból származik.

**Döntés.** A hibakezelés-mag verziója nyer, mert a doc2 3. fejezete kifejezetten EGYETLEN setErrorHandler-t ír elő normalizálási pontnak, és a dobás-alapú út immunis arra a hibára, amit maga az auth-pin-mag dokumentál (a v3 `requireAuth` return nélkül válaszolt): egy elfelejtett `return sendError(...)` ugyanezt hozná vissza. A `sendError` viszont TÉNYLEG kell a preHandler-guardoknak (ott `return reply` kötelező az életciklus megállításához), ezért marad, de ugyanabban a fájlban, a `toEnvelope` fölé húzott 5 soros burkolóként — nem második borítékforrásként. `zodFields` törölve, `zodIssuesToFields` a név. Az `ErrorCode` union és a kód→státusz tábla egyszer létezik, a hibakezelés-mag fájljában; az `AppError` leszármazottak státusza EBBŐL a táblából jön, nem külön `statusCode` opcióból.

### 2. Verzióellenőrzés státuszkódja

**Érintett:** auth-pin (sendError státusz-tábla) ↔ futtatás-spec 3. fejezet (Konkurencia)

**A baj.** Az auth-pin `PRECONDITION → 412`-t képez, a spec viszont a hiányzó verziófejlécre `428 Precondition Required`-et ír elő („nem last-write-wins”), a tényleges ütközésre pedig 409-et. A tíz elemű `ErrorCode` készletben nincs egyetlen kód sem, ami 428-ra képződne, tehát a kötelező verzióellenőrzés a jelenlegi taxonómiával nem megvalósítható.

**Döntés.** A státusz-tábla kiegészül: `PRECONDITION_REQUIRED → 428` (hiányzó/érvénytelen verziófejléc — programozói hiba, magyar üzenettel), a meglévő `PRECONDITION → 412` marad az üzleti előfeltételekre (pl. a punch-végpont óra-elcsúszása). A spec nyer, mert a 428 nélkül a „kötelező, nem opcionális verzióellenőrzés” szabály némán kikapcsolható marad — pontosan az a v3-hiba, amit a fejezet meg akar szüntetni. A bővítés a hibakezelés-mag `errors.ts`-ébe és a `errorHandler.test.ts`-be kerül, nem külön fájlba.

### 3. Config mezőnevek

**Érintett:** config ↔ hibakezelés ↔ db-migráció ↔ etl (mezőnevek)

**A baj.** Négy mag négyféle nevet vár ugyanarra a config-mezőre. NODE_ENV: a config `env`-et exportál, a db-migráció `nodeEnv`-et követel. Időzóna: a config `timezone`, az etl `timeZone`. PDF: a config `pdfEngine`-t ('auto'|'chromium'|'off' nyers) + `pdfEngineResolved`-ot exportál, a hibakezelés viszont `pdfEngine`-t MÁR FELOLDOTT értékként ('chromium'|'off') + `pdfEngineReason`-t olvas — vagyis ugyanaz a mezőnév két magnál más értékkészletet jelent. Ez pontosan a v3 „egy fogalomnak két alapértéke” osztálya, csak típusszinten.

**Döntés.** A config-mag a tulajdonos (doc2 1. fejezet: egyetlen olvasási pont), tehát a NEVET ő adja, de a hibakezelés SZEMANTIKÁJA nyer: `pdfEngine: 'chromium' | 'off'` MINDIG a feloldott érték, a nyers kérés `pdfEngineRequested`-ként külön mezőben él, a `pdfEngineResolved` törölve. Indok: egy olyan nevű mező, ami feloldatlan 'auto'-t is tarthat, ugyanaz a csapda, mint a `parseInt || default` — minden fogyasztónak emlékeznie kellene rá. A `pdfEngineReason` NEM születik meg: a `/ready` a már létező `config.degraded.pdf` szövegét használja okként (egy mechanizmus, nem kettő). Az `env` marad `env` (a db-migráció `nodeEnv` igénye egy import-sor a `bootstrap.ts`-ben), a `timezone` marad kisbetűs (az etl-mag maga írja, hogy nála ez egy helyen javítandó).

### 4. JWT-titok tulajdonosa

**Érintett:** config ↔ db-migráció (JWT-titok tulajdonosa)

**A baj.** Mindkét mag magának követeli a JWT-titok feloldását. A config-mag szerint a dev-titok a `${DATA_DIR}/.jwt_secret` fájlból töltődik/generálódik a config importjának mellékhatásaként, és `AppConfig.jwtSecret` + `jwtSecretSource` áll elő. A db-migráció-mag szerint `config.jwtSecret` KIZÁRÓLAG a `JWT_SECRET` env értéke (dev-ben `null`), a fájlba mentés/generálás a `bootstrap()` dolga, és a titkot a bootstrap adja vissza. A kettő együtt nem állhat fenn: vagy null a dev-titok, vagy nem.

**Döntés.** A config-mag nyer. Két kényszerítő ok: (1) az `.jwt_secret` útvonala a `DATA_DIR`-ből származik, ami a doc2 szerint az EGYETLEN útvonal-gyökér és a config tulajdona — a bootstrapben újraszámolva második útvonal-forrás születne; (2) az auth-pin `registerAuthPlugins(app)` szignatúrája nem vesz át titkot, tehát `config.jwtSecret`-ből olvas — a db-magok terve szerint ez dev-ben `null` lenne, és a `@fastify/jwt` regisztráció eldőlne. Következmény: `AppConfig.jwtSecret: string` (soha nem null), a `bootstrap()` visszatérési típusából a `jwtSecret` mező törlendő, a `[auth] JWT-titok betöltve: …` naplósor pedig az indulási logba kerül `config.jwtSecretSource`-ból. A `connection.ts` config-mentessége (a db-mag szándékos döntése) ettől érintetlen marad.

### 5. Migrációs állapot lekérdezése

**Érintett:** hibakezelés ↔ db-migráció (migrációs állapot lekérdezése)

**A baj.** A hibakezelés-mag `getMigrationStatus(): { applied, pending, orphanFiles, missingFiles? }` paraméter nélküli függvényt IGÉNYEL a `migrate.ts`-től, a db-migráció-mag viszont `inspectMigrations(sqlite: Database, dir?: string): MigrationStatus`-t EXPORTÁL, bővebb alakkal (`files, journal, applied, pending, orphanFiles, missingFiles, unknownApplied, ok`). Eltérő név, eltérő szignatúra, eltérő visszatérési alak.

**Döntés.** Az `inspectMigrations(sqlite, dir?)` nyer, mert a migrációs mag a fájl tulajdonosa, és az explicit `sqlite` paraméter tartja tesztelhetőnek (a `/ready` route-nak amúgy is kezében van a `getSqlite()`). A `getMigrationStatus` név nem születik meg. A `dir` paraméter KIZÁRÓLAG tesztekhez van: az alapértéke `config.migrationsDir`, sehol máshol nincs második alapérték.

### 6. Migrációs mappa alapértéke

**Érintett:** config ↔ db-migráció ↔ etl (migrációs mappa alapértéke)

**A baj.** Három helyen három alapérték ugyanarra az útvonalra: a config `migrationsDir`-t exportál, a `runMigrations`/`inspectMigrations` saját `dir?` alapértéket ad, az ETL pedig a `--migraciok` kapcsoló alapértékeként közvetlenül `apps/api/src/db/migrations/`-ra mutat. Ez szó szerint az a minta, amit a doc1 2.2.6b/6. pontja megerősített v3-hibaként nevez meg (`DATABASE_FILE` két alapértéke).

**Döntés.** `config.migrationsDir` az egyetlen alapérték. A `migrate.ts` `dir?` paramétere marad, de alapértéke `config.migrationsDir`, nem beírt relatív út; az ETL `--migraciok` alapértéke szintén `config.migrationsDir`. Ugyanez a szabály a `databaseFile`-ra: a `drizzle.config.ts`, a backup-route, a doctor és az ETL `--forras` alapértéke mind `config.databaseFile`.

### 7. A `/ready` alakja

**Érintett:** hibakezelés ↔ db-migráció ↔ futtatás-spec (a /ready alakja)

**A baj.** Három eltérő `checks` objektum. A spec 4. fejezetének minta-válasza: `db, migrations, admin, backupDir, pdf`. A `runSelfTest()` alakja: `db, migrations, admin, dataDir, backupDir` (van `dataDir`, nincs `pdf`). A config `degraded` kulcsai: `backup, pdf, pdfArchive, cookie, auth` — a `backup` ütközik a `backupDir` névvel. Közben a `health.test.ts` a „checks objektum PONTOS alakját” állítja ellenőrizni, a `bootstrap.ts` pedig ugyanazt az admin-számlálást és quick_checket implementálja, mint a `/ready` route.

**Döntés.** A `/ready` VÁLASZÁT a health-route birtokolja, de az adatot a `runSelfTest()` adja, és a route a saját `pdf` blokkját fűzi hozzá — ezt a db-mag maga is így írja le, tehát ez a duplikáció megszűnik (a route nem számol újra admint és quick_checket). Kulcsnevek: a spec mintája nyer → `checks.backupDir` (a config `degraded.backup` kulcsa belső, warning-oldali név, a route képezi le). A `checks` végleges, tesztben rögzített halmaza: `db, migrations, admin, dataDir, backupDir, pdf` — a `dataDir` bent marad, mert a doc2 STARTUP_SELFTEST felsorolása kifejezetten követeli.

### 8. Degradál-e a hiányzó PDF?

**Érintett:** hibakezelés (health.test.ts) ↔ config ↔ futtatás-spec (a PDF degradál-e)  *(ez a tervdokumentumban volt ellentmondás — már javítva)*

**A baj.** A hibakezelés-mag tesztje azt rögzíti, hogy a hiányzó PDF-motor SZÁNDÉKOSAN nem degradál, a spec 4. fejezetének minta-JSON-jára hivatkozva (`pdf.ok:false` mellett `status:"ok"`). A config-mag viszont a `pdf`-et beteszi a `degraded` térképbe, amiből a `/ready` a degraded állapotot képezi. A spec önmagával is ellentmond: a 2. fejezet PDF_ENGINE bekezdése („'off' módba vált EGY hangos WARN-nal és a /ready degraded-et jelez”), a STARTUP_SELFTEST bekezdése („nincs admin, nincs Chromium, nem írható backup-mappa → degraded állapot: indul, de a /ready 503-at ad”) és az 5.4 kockázat mind degradálást ír elő — a minta-JSON az egyetlen ellenkező hely.

**Döntés.** A prózai szabály nyer, a minta-JSON hibás és javítandó: a hiányzó PDF-motor IGENIS degradál. Indok: három normatív hely áll egy illusztratív kódblokk ellen, és a dokumentum vezérelve („semmi nem maradhat csak a logban”) pontosan ezt követeli. A `health.test.ts` állítását meg kell fordítani. Következmény, amit vállalni kell: friss Macen Chromium nélkül a `/ready` alapból 503 — ez a spec szándéka. Ha ez a CI/liveness-próbát zavarja, a lazább megoldás: a `status` mezőben `degraded`, de HTTP 200 a nem-blokkoló osztályra (pdf, backupDir, cookie), és 503 kizárólag a blokkoló hármasra (quick_check bukás, migrációs drift, nincs admin) — ezt viszont a specben KELL rögzíteni, nem a tesztben eldönteni.

### 9. PORT alapértéke

**Érintett:** váz-spec 3.5 ↔ futtatás-spec 2 ↔ config  *(ez a tervdokumentumban volt ellentmondás — már javítva)*

**A baj.** PORT alapértéke. A váz-spec 3.5 pontja kimondja: „PORT: egyetlen alapérték (80), a config.ts 5050-es defaultja … eltűnik.” A futtatás-spec ugyanerre 5050-et ír, és erre épül a `VITE_DEV_API_TARGET` alapértéke, a teljes runbook, a hibaelhárító tábla és a config-mag doctor-kimenete is.

**Döntés.** 5050 nyer. A 80-as érték a Docker-világ maradványa, amit a váz-spec 2.2.0 pontja maga töröl el („nincs Unraid, nincs konténer”), macOS-en ráadásul root jogot igényelne. A váz-spec 3.5 sorát kell javítani, nem a config-magot. Ez az egyetlen alapérték az egész rendszerben; a Vite dev-proxy ugyanebből dolgozik.

### 10. Kioszk-zárolás kulcsa

**Érintett:** váz-spec 5.4 ↔ futtatás-spec 2/5.12 ↔ auth-pin  *(ez a tervdokumentumban volt ellentmondás — már javítva)*

**A baj.** A kioszk-zárolás kulcsa. A váz-spec 5.4 kifejezetten így fogalmaz: „a brute-force védelem a kioszkon dolgozónként számol, nem IP-nként. Kulcs: `employeeId`”. A futtatás-spec (LOGIN_MAX_FAILED és az 5.12 kockázat) és az auth-pin-mag `userId + IP` PÁROST ír elő.

**Döntés.** A `userId + IP` páros nyer (futtatás-spec + auth-pin). Mindkét dokumentum kötelező tesztje („20 dolgozó, egy IP, a hatodik HELYES PIN nem kaphat 429-et”) a páros kulccsal is zöld, a páros viszont ráadásul kizárja a távoli, célzott kizárás-DoS-t (tiszta `employeeId` kulccsal bárhonnan öt rossz PIN-nel ki lehet zárni egy dolgozót a műszakja elejéről). A váz-spec 5.4 „Kulcs: employeeId” mondatát „employeeId + IP”-re kell javítani, hogy a két dokumentum ne mondjon mást.

### 11. `source` értékkészlete

**Érintett:** váz-spec 5.2 DDL ↔ váz-spec 5.4 ↔ jelenlét-mag ↔ db-migráció  *(ez a tervdokumentumban volt ellentmondás — már javítva)*

**A baj.** A `source` értékkészlete. Az 5.2 DDL kommentje három értéket ismer (`kiosk | manual | import`), az 5.4 offline szabálya viszont egy negyediket vezet be (`kiosk-offline`), a jelenlét-mag `PunchSource`-a négyet deklarál, a db-mag pedig `PUNCH_SOURCES` néven exportál egy készletet a sémából. Ráadásul a `Punch` interfész KÉZZEL van megírva a `packages/contracts/src/attendanceCalc.ts`-ben, miközben ugyanennek a táblának a Zod-sémája és típusa GENERÁLÓDIK a `packages/contracts/src/generated/schema.ts`-be — két független entitás-definíció ugyanabban a csomagban, azaz pontosan az a divergencia, amit a 2.2.1 megszüntetni hivatott.

**Döntés.** Négy érték, a `kiosk-offline`-nal együtt; az 5.2 DDL kommentje elavult az 5.4-hez képest. Az EGYETLEN forrás a `schema.ts` `PUNCH_SOURCES` konstansa; az `attendanceCalc.ts` `PunchSource`-a és `Punch` interfésze nem saját deklaráció, hanem a generált típusból származtatott alias (`type Punch = AttendancePunch`), a `PunchTimes` marad `Pick<...>`. Így a DB oszlopkészlete és a számítómag Punch-alakja nem tud némán szétcsúszni.

### 12. A „generált" hatóköre

**Érintett:** váz-spec 2.2.1 ↔ jelenlét-mag ↔ db-migráció (a contracts csomag)

**A baj.** A 2.2.1 SZABÁLY szerint „a packages/contracts generált — kézzel nem szerkesztjük”, és a CI a fájlt diffeli. A jelenlét-mag viszont KÉT kézzel írt fájlt tesz ugyanebbe a csomagba (`workCalendar.ts`, `attendanceCalc.ts`), a db-mag `index.ts`-e pedig csak „a generált sémák újraexportálása” — vagyis a két kézzel írt modul a csomag belépési pontján keresztül elérhetetlen.

**Döntés.** A „generált, ne szerkeszd” szabály hatóköre pontosítandó: kizárólag a `packages/contracts/src/generated/` mappára vonatkozik, és a `generate-contracts --check` is csak ezt diffeli. A csomag `index.ts`-e a generált sémák MELLETT a `workCalendar` és `attendanceCalc` modult is újraexportálja — különben a frontend és a jelenlét-route-ok mély útvonalon importálnának, ami első átnevezéskor eltörik.

### 13. Két `version.ts`

**Érintett:** config (apps/api/src/version.ts) ↔ dizájn-shell (src/version.ts) ↔ futtatás-spec VITE_APP_VERSION

**A baj.** Két `APP_VERSION`, két forrás. A szerveroldali az `apps/api/package.json` version mezőjéből olvas, a kliensoldali a `vite.config` által injektált `VITE_APP_VERSION`-ből, amiről a spec annyit mond, hogy „a package.json version mezőjéből” — nincs megmondva, melyikből. Ha a gyökér és az `apps/api` package.json verziója elválik, a fejlécben más verzió látszik, mint amit a `/health` és a `/ready` visszaad, és a service worker cache-kulcsa is elcsúszik.

**Döntés.** Két version.ts fájl rendben van (két külön bundle), két version-FORRÁS nincs. Mindkettő az `apps/api/package.json` version mezőjét olvassa: a `vite.config.ts` innen injektálja a `VITE_APP_VERSION`-t. Az `apps/api/package.json` azért nyer a gyökér fölött, mert a config-mag helyesen jegyzi meg, hogy ez az egyetlen útvonal, ami dev és `dist` alatt is ugyanoda mutat. A verzió-emelés ezt az egy fájlt írja.

### 14. Toaster-teszt horgonya

**Érintett:** váz-spec 8 / futtatás-spec 3 (Toaster smoke-teszt) ↔ dizájn-shell

**A baj.** Mindkét spec szó szerint így írja elő a kötelező tesztet: `render(<App/>); expect(screen.getByTestId('toaster')).toBeInTheDocument()`. A dizájn-shell-magban viszont nincs `App.tsx` — a gyökér `AppRoot.tsx`-re és `main.tsx`-re vált szét —, és a `<Toaster />` szerződésében sehol nem szerepel a `data-testid="toaster"` attribútum, ami nélkül a specifikált állítás nem írható meg.

**Döntés.** A dizájn-shell nyer a fa alakjában (`render(<AppRoot>…</AppRoot>)`), a spec nyer a lehorgonyzásban: a `<Toaster />` KÖTELEZŐEN kap `data-testid="toaster"`-t. Apró tétel, de pontosan az 1. számú megerősített v3-hibát védő egyetlen teszt múlik rajta — a specben lévő selector nem opcionális illusztráció.

### 15. Süti-beállítások forrása

**Érintett:** auth-pin (sessionCookieOptions) ↔ config

**A baj.** A `sessionCookieOptions(): { httpOnly: true; secure: boolean; sameSite: 'lax'; path: string; maxAge: number }` szerződésből nem derül ki, honnan jön a `secure` és a `maxAge`. A configban erre két mező van (`cookieSecure`, `sessionTtlSeconds`), és a doc2 mindkettőhöz saját tartomány-ellenőrzést és prod-figyelmeztetést ír elő.

**Döntés.** A `sessionCookieOptions()` kizárólag `config.cookieSecure`-ból és `config.sessionTtlSeconds`-ből számol, beírt literál nélkül — különben a session-hossz második alapértéke születik meg a cookie-ban, és a `COOKIE_SECURE` prod-figyelmeztetés hazudni fog. A `sameSite: 'lax'` marad literál (a cross-origin/SameSite=None eset a doc2 szerint csak build-idejű figyelmeztetés, nem támogatott futtatási mód).

### 16. Két IP-sebességkorlát

**Érintett:** hibakezelés (clientError.ts) ↔ auth-pin (lockout.ts)

**A baj.** Két, egymástól független memóriabeli IP-alapú sebességkorlát: a `POST /client-error` sajátja, és a `checkIpFlood` a kioszk-végponthoz. Ugyanaz a mechanizmus két implementációban, két lejárati logikával, két memóriaszivárgási felülettel.

**Döntés.** Egy implementáció: a `lockout.ts` `checkIpFlood(ip, now?)`-ja marad, a `clientError.ts` ezt hívja saját kvótával. Nem érdemes külön absztrakciót építeni rá — a `checkIpFlood` már pontosan ezt a feladatot végzi, és tesztelve is van.


## 2. kör — keresztmetsző szolgáltatások és frontend

### 17. jelenlet-backend (routes/attendance.ts DELETE) ↔ audit-lomtar-sorszam (trashService/auditService) ↔ doc2 kemény invariáns

**Érintett:** jelenlet-backend (routes/attendance.ts DELETE) ↔ audit-lomtar-sorszam (trashService/auditService) ↔ doc2 kemény invariáns

**A baj.** A `DELETE /attendance/:id` SAJÁT `INSERT INTO trash`-t ír (entityType/payload/deletedBy kézzel összerakva) a `moveToTrash()` helyett, és EGYETLEN audit-sort sem ír. Ugyanígy a `PATCH /attendance/:id` és a `PATCH /leave/:id`: nulla `recordAudit`. A jelenlet-backend-ben nulla találat a `recordAudit|moveToTrash|broadcast|assertVersionMatches` grepre. Ez pontosan a v3 hibája (nyom nélküli írás), és két soft-delete implementáció is születik ugyanarra a táblára.

**Döntés.** Az audit-mag nyer, kivétel nélkül. A jelenléti route-ok NEM írnak közvetlenül a `trash` táblába és nem mutálnak audit nélkül: `moveToTrash({entityType:'attendancePunch', entityId, actor})` és `recordAudit(..., sqlite)` a hívó tranzakciójában. Indok: a doc2 kemény invariánsa („ha nem tudunk auditálni, nem írunk adatot sem") csak akkor kikényszeríthető, ha EGY írója van az auditnak és EGY implementációja a soft delete-nek — a kézi trash-INSERT ráadásul némán kihagyja a `restoreFromTrash` által elvárt payload-alakot.

### 18. jelenlet-backend (attendance/leave PATCH) ↔ konkurencia-sse (concurrency.ts, sseBroadcaster.ts) ↔ futtatás-spec 3. Konkurencia

**Érintett:** jelenlet-backend (attendance/leave PATCH) ↔ konkurencia-sse (concurrency.ts, sseBroadcaster.ts) ↔ futtatás-spec 3. Konkurencia

**A baj.** A `PATCH /attendance/:id` és `PATCH /leave/:id` nem hívja az `assertVersionMatches`-t (nincs verzió-fejléc), és egyik mutáló ág sem hív `broadcast`-ot. A spec viszont KÖTELEZŐ verzióellenőrzést ír elő MINDEN PATCH/PUT-ra, és a napi lista élő frissítése SSE-n múlik.

**Döntés.** A konkurencia-mag nyer: minden jelenléti PATCH első sora `assertVersionMatches(req, current)`, és minden sikeres commit után `broadcast('attendance', 'update'|'delete', id)`. Indok: a v3 hibája szó szerint az volt, hogy a verzióellenőrzés VÉLETLENÜL kikapcsolható maradt — ha az első kézzel írt route kihagyhatja, a szabály már az induláskor lyukas.

### 19. konkurencia-sse (crudFactory.ts) ↔ jelenlet-backend (attendance.ts, leave.ts)

**Érintett:** konkurencia-sse (crudFactory.ts) ↔ jelenlet-backend (attendance.ts, leave.ts)

**A baj.** Átfedő hatáskör: a `registerCrudRoutes` teljes REST-felületet ad (lista {items,total}, :id, POST/PATCH/PUT/DELETE, audit+lomtár egy tranzakcióban, verzióellenőrzés, SSE), a jelenléti route-ok viszont ugyanezt kézzel, gyengébben csinálják ugyanarra a két táblára.

**Döntés.** A jelenléti route-ok maradnak kézzel írva, DE csak vékony hívóként. Nem tolhatók be a crudFactory-ba, mert négy dolgot tudnak, amit a generikus gyár nem: a részleges unique index adta „egy nyitott sáv" 409, a `work_date` újraszámolása `inAt` változásakor, a havi ív `employeeId`-ja a JWT-ből (nem a kérésből), és a `POST /attendance/punch` session nélküli, PIN-es útja. Cserébe KÖTELEZŐEN ugyanazt a négy építőelemet használják, amit a gyár: `assertVersionMatches`, `recordAudit`, `moveToTrash`, `broadcast` — plusz `registerTrashable('attendancePunch', …)`. A crudFactory a többi (törzsadat, rendelés, szállítólevél) resource egyetlen mintája marad.

### 20. jelenlet-ui (KioszkPage, NapiListaPage) ↔ jelenlet-backend (attendance.ts, attendanceExport.ts)

**Érintett:** jelenlet-ui (KioszkPage, NapiListaPage) ↔ jelenlet-backend (attendance.ts, attendanceExport.ts)

**A baj.** Ugyanaz a fogalom két útvonalon: a UI `/attendance/punches`, `/attendance/punches/:id`, `/attendance/punches/export.xlsx` címre hív, a backend `/attendance`, `/attendance/:id`, `/attendance/export.xlsx` néven regisztrál. A UI ezen felül két nem létező végpontot hív: `GET /attendance/kiosk` és `POST /attendance/offline-punch`.

**Döntés.** A backend útvonalcsaládja nyer (`/attendance…`), mert a spec 5.4 által rögzített `POST /api/v1/attendance/punch` ennek a testvére, és mert a resource-név egyszerre URL-szegmens, SSE-esemény-típus és query-kulcs (crudFactory szabály) — az `attendance` erre alkalmas, a `punches` alszegmens fölösleges második nevet szülne. A UI-t kell javítani. A két hiányzó végpont a jelenlét-backend feladata (ld. rések).

### 21. jelenlet-ui (@/lib/api) ↔ frontend-api (@/lib/apiFetch, @/lib/errorToToast, @/lib/config)

**Érintett:** jelenlet-ui (@/lib/api) ↔ frontend-api (@/lib/apiFetch, @/lib/errorToToast, @/lib/config)

**A baj.** A jelenlét-UI egy nem létező `@/lib/api` modulból importál `ApiError`, `apiFetch`, `apiUrl` és `toastApiError` néven. A `toastApiError` ugyanaz a fogalom, mint a frontend-api `errorToToast`-ja, csak más néven; az `apiUrl` a frontend-api `config.ts`-ében él.

**Döntés.** A frontend-api nyer mindhárom néven (`@/lib/apiFetch`, `@/lib/errorToToast`, `@/lib/config`), a `toastApiError` név nem születik meg. Indok: a frontend-api a 19. rés gazdája, a boríték→toast→`data-testid="toaster"` kört TESZTTEL zárja le a valódi AppRoot fán, és a `@/lib/api` gyűjtőmodul pont azt a copy-paste réteget hozná vissza, amit a spec egy olvasási pontra vágott.

### 22. konkurencia-sse (src/lib/queries.ts) ↔ frontend-api (src/lib/queryClient.ts)

**Érintett:** konkurencia-sse (src/lib/queries.ts) ↔ frontend-api (src/lib/queryClient.ts)

**A baj.** Dupla toast minden elbukott íráson: a `queries.ts` mind a három mutációja `errorToToast(error, …)`-t hív az `onError`-ben, miközben a `queryClient` `mutationCache.onError`-je MINDEN mutáció hibájára szintén meghívja az `errorToToast`-ot.

**Döntés.** A globális `mutationCache.onError` nyer, a `queries.ts` saját `errorToToast` hívásai törlendők (a `toast.success` és a 409-es ütközés-tár marad). Indok: a frontend-api kifejezetten azért tette globálissá, hogy az írás láthatósága NE a hívóhely fegyelmén múljon; ahol a mutáció maga rajzol hibafelületet (409 → UtkozesDialog), ott a már meglévő `meta: { csendes: true }` kimenekülő ág a helyes eszköz.

### 23. jelenlet-ui (lib/offlineQueue.ts) ↔ frontend-api (components/ConnectionBanner.tsx)

**Érintett:** jelenlet-ui (lib/offlineQueue.ts) ↔ frontend-api (components/ConnectionBanner.tsx)

**A baj.** Két független kapcsolat-figyelő és két dev offline-kapcsoló: `startConnectionMonitor` + `setKenyszeritettOffline`/`kenyszeritettOfflineE` az offline sorban, `getKapcsolat`/`subscribeKapcsolat`/`setSzimulaltOffline` a sávban. Két ping ugyanarra a `/api/v1/health`-re, és két egymásnak ellentmondható „offline" igazság ugyanazon a tableten.

**Döntés.** A ConnectionBanner nyer (ő a spec által előírt `/api/v1/health`-pinger, és ő rajzolja az állandó fejléc-sávot); az `offlineQueue` a `subscribeKapcsolat`/`getKapcsolat`-ra iratkozik fel, saját monitorja és saját kapcsolója törölve. Indok: a 14. rés kifejezetten EGY kapcsolat-figyelőről beszél, és két pinger mellett a „sorba tettem, mert offline vagy" és a „online vagy" állapot egyszerre lehet igaz.

### 24. jelenlet-ui (query-kulcsok) ↔ konkurencia-sse (keys.* és az SSE-invalidálás)

**Érintett:** jelenlet-ui (query-kulcsok) ↔ konkurencia-sse (keys.* és az SSE-invalidálás)

**A baj.** A jelenlét-oldalak `queryClient.invalidateQueries({ queryKey: ['jelenlet'] })`-et hívnak, az SSE-kliens viszont `invalidateQueries({ queryKey: [type] })`-t, ahol a `type` a resource neve (`attendance`). A szerver-esemény tehát SOHA nem frissítené a kioszkot és a napi listát — pont ott, ahol az élő frissítés a legfontosabb.

**Döntés.** A `keys.resource(r) = [r]` konvenció nyer, a `['jelenlet']` kulcs törlendő. Indok: a resource-név egyetlen forrásként való használata (URL + SSE-típus + query-kulcs) az a szabály, ami a v3 hibáját (a sablonlista frissült rendelés-mentésre, a szállítólevél nem) megszünteti.

### 25. konkurencia-sse (concurrency.ts, queries.ts) ↔ hibakezelés (errors.ts) ↔ frontend-api (apiFetch.ts)

**Érintett:** konkurencia-sse (concurrency.ts, queries.ts) ↔ hibakezelés (errors.ts) ↔ frontend-api (apiFetch.ts)

**A baj.** A 409-es válasz `current` mezője (a szerver aktuális rekordja) sehol nincs a boríték típusában: az `AppErrorOptions`-ben nincs `current`, az `ErrorEnvelope`-ben nincs `current`, az `ApiError` osztálynak nincs `current` mezője — a `queries.ts` mégis `(error as ApiError).current`-et olvas. Jelen állapotban nem fordul le, és a ütközés-dialógus üres lenne.

**Döntés.** Két, pontosan behatárolt bővítés, sehol máshol: (1) `errors.ts` — `AppErrorOptions.current?: unknown` és `toEnvelope` kiírja az `error.current`-et; (2) `apiFetch.ts` — az `ApiError` kiolvassa ugyanezt. A boríték továbbra is EGY forrásból származik (döntés 1.), csak egy mezővel bővül; a kliens nem importál backend-modult.

### 26. hibakezelés (errors.ts STATUS_BY_CODE) ↔ 00-dontesek 2. ↔ konkurencia-sse (PreconditionRequiredError)

**Érintett:** hibakezelés (errors.ts STATUS_BY_CODE) ↔ 00-dontesek 2. ↔ konkurencia-sse (PreconditionRequiredError)

**A baj.** Az errors.ts a `PRECONDITION`-t 428-ra képezi, a döntés viszont azt mondja: `PRECONDITION → 412` marad az üzleti előfeltételre, és ÚJ kód jön, `PRECONDITION_REQUIRED → 428`. A konkurencia-mag `PreconditionRequiredError`-t dob, ami még nem létezik. Mellette a pdf-mentes `CronParseError`-t vezet be, ami nincs a kód→státusz táblában.

**Döntés.** A 2. döntés szó szerint nyer: 11 elemű `ERROR_CODES`, `PRECONDITION: 412`, `PRECONDITION_REQUIRED: 428`, új `PreconditionRequiredError` osztály, és az `errorHandler.test.ts` mindkettőt rögzíti. A `CronParseError` maradhat a taxonómián KÍVÜL, mert kizárólag indulási/config-validálási úton dobódik és a `backupScheduler` elkapja — de tilos route-ból hívható úton hagyni; ha valaha route-ból is hívnánk a `parseCron`-t, `ValidationError`-ra kell fordítani.

### 27. pdf-mentes (lib/cron.ts) ↔ config (config.ts saját isValidCron-ja)

**Érintett:** pdf-mentes (lib/cron.ts) ↔ config (config.ts saját isValidCron-ja)

**A baj.** Két cron-nyelvtan: a config szerkezeti ellenőrzője és az ütemező tényleges értelmezője. A pdf-mentes kivonta egy config-mentes `lib/cron.ts`-be, és azt kéri, hogy a config innen importálja/re-exportálja az `isValidCron`-t — ez viszont az első kör config-magjának fájlját módosítja.

**Döntés.** A `lib/cron.ts` nyer, a config `isValidCron`-ja onnan re-exportálódik. Indok: ez ugyanaz a szabály, mint a 6. döntés (`config.migrationsDir` az egyetlen alapérték) — egy fogalomnak egy implementációja; a `BACKUP_CRON`, amit a config átenged, de az ütemező máshogy ért, néma „soha nem fut le a mentés" hibát ad. A modul függőség-mentes, tehát nincs körkörös import.

### 28. hibakezelés (routes/health.ts) ↔ pdf-mentes (isPdfAvailable, backupHealth) ↔ 00-dontesek 3./7./8.

**Érintett:** hibakezelés (routes/health.ts) ↔ pdf-mentes (isPdfAvailable, backupHealth) ↔ 00-dontesek 3./7./8.

**A baj.** A health.ts a már megszüntetett `config.pdfEngineReason`-t olvassa (3. döntés törölte), a `degraded` számításából KIHAGYJA a pdf-et (a 8. döntés szerint degradálnia KELL), saját `checkBackupDir()`-t számol (a 7. döntés szerint az adatot a `runSelfTest()` adja), és nincs `dataDir` blokkja. Közben a pdf-mentes egy harmadik forrást hoz: `isPdfAvailable()` és `backupHealth()`.

**Döntés.** A döntések + pdf-mentes nyernek: `checks` = `{db, migrations, admin, dataDir, backupDir, pdf}`; a `backupDir` blokk a `runSelfTest()` írhatóság-eredményének és a `backupHealth()` `lastBackup`/`consecutiveFailures` mezőinek ÖSSZEFŰZÉSE a route-ban; a `pdf` blokk `isPdfAvailable()` + `config.degraded.pdf` (nem `pdfEngineReason`); a `degraded` tartalmazza a pdf-et. A health.test.ts pdf-re vonatkozó állítását meg kell fordítani.

### 29. konkurencia-sse (crudFactory.ts) / auth-pin (authPlugin.ts) ↔ db-séma + contracts (USER_ROLES)

**Érintett:** konkurencia-sse (crudFactory.ts) / auth-pin (authPlugin.ts) ↔ db-séma + contracts (USER_ROLES)

**A baj.** A `crudFactory` a `UserRole`-t az `./authPlugin.js`-ből importálja, ahol az egy kézzel írt `'admin'|'operator'|'viewer'` union — miközben a séma `USER_ROLES` konstansa és a generált contracts-típus ugyanennek a másik deklarációja. Két forrás ugyanarra az enumra a szerveren.

**Döntés.** A séma/contracts nyer (a megvalósítási sorrend 3. pontja szó szerint innen származtatja a `UserRole`-t). Az `authPlugin` legfeljebb típus-aliasként re-exportálhatja. Indok: ugyanaz az érv, mint a `PunchSource`-nál (11. döntés) — a DB oszlopkészlete és a kód uniója nem csúszhat szét némán.

### 30. jelenlet-backend (attendance.ts patchBodySchema) ↔ 00-dontesek 11. (PUNCH_SOURCES)

**Érintett:** jelenlet-backend (attendance.ts patchBodySchema) ↔ 00-dontesek 11. (PUNCH_SOURCES)

**A baj.** A PATCH törzs sémája beírt `z.enum(['kiosk','kiosk-offline','manual','import'])`-ot használ a `source`-ra, miközben a 11. döntés szerint az EGYETLEN forrás a `schema.ts` `PUNCH_SOURCES` konstansa.

**Döntés.** A `PUNCH_SOURCES` nyer: `z.enum(PUNCH_SOURCES)`. Apró tétel, de pont az a minta, amit a 11. döntés zárt le — egy ötödik forrásérték felvételekor a séma és a route némán szétcsúszna.

### 31. db-sema-teljes (schema.ts) ↔ db-migracio (schema.ts) ↔ audit-lomtar-sorszam (auditLabels.ts)

**Érintett:** db-sema-teljes (schema.ts) ↔ db-migracio (schema.ts) ↔ audit-lomtar-sorszam (auditLabels.ts)

**A baj.** Két `apps/api/src/db/schema.ts` eltérő tartalommal: 7 váz-tábla / 21 audit-entitás vs. 30+ tábla / 24 audit-entitás. Az `auditLabels.ts` `ENTITY_LABELS`-e TELJES `Record`-ként a 24 elemű készletre készült (`message`, `productDatasheet`, `filledForm`), tehát a kis sémával FORDÍTÁSI HIBÁT ad — vagyis az audit-mag nem is fordul le, amíg a teljes séma nincs bent.

**Döntés.** A db-sema-teljes `schema.ts`-e nyer (a db-migracio séma-fájlját felváltja, nem kiegészíti), és emiatt a teljes sémát ELŐRE kell hozni a megvalósítási sorrendben, az audit elé. Indok: a kis séma külön életútja azt jelentené, hogy a `schema.ts`-t, a generált contractsot és az `ENTITY_LABELS`-t kétszer írjuk meg — ez drágább, mint a nagyobb séma-fájl korai bevitele, ami futásidőben semmit nem kockáztat (az extra táblák üresek, route-juk még nincs).


## 3. kör — jelenlét és a teljes séma

### 32. konkurencia-sse (concurrency.ts, src/lib/queries.ts) ↔ hibakezelés (errors.ts) ↔ frontend-api (apiFetch.ts)

**Érintett:** konkurencia-sse (concurrency.ts, src/lib/queries.ts) ↔ hibakezelés (errors.ts) ↔ frontend-api (apiFetch.ts)

**A baj.** A 409-es ütközés-dialógus a szerver aktuális rekordján áll, de az soha nem jut el a klienshez. A `concurrency.ts` így dob: `new ConflictError(msg, { current: view })` — az `AppErrorOptions`-ban viszont nincs `current` mező (csak fields/retryAfterSec/context/statusCode/cause), és a `toEnvelope` sem adja ki. A kliens oldalon ugyanez: az `ApiError`-nak nincs `current` property-je, a `borotekbolHiba` nem olvassa ki, a `queries.ts` `utkozesRekord()`-ja mégis `(error as ApiError).current`-et néz. Következmény: az `utkozesRekord` MINDIG `null`-t ad, a `setUtkozes` sosem fut le, az `UtkozesDialog` sosem nyílik meg — a 409 néma toasttá degradálódik, ami pontosan a v3 „csendes reload" hibája új köntösben, és a TS-fordítás is elszáll a nem létező property-n.

**Döntés.** A konkurencia-sse igénye nyer, mert a két verzió különbségét mutató dialógus a spec 3. fejezetének kötelező eleme, és a `current` nélkül a 428/409 pár fele használhatatlan. Egy mezőbővítés három helyen: `AppErrorOptions.current?: unknown` + a `toEnvelope` kiadja (a `fields`/`retryAfterSec` mintájára, csak ha van), `ApiError.current` + a `borotekbolHiba` beolvassa. A bővítés a 2. lépésben, az egyesített `errors.ts`-be megy — utólag minden 409-es ág átírandó lenne. A `context` NEM alkalmas rá: az szándékosan csak naplóba megy.

### 33. jelenlet-ui (SzabadsagokPage.tsx) ↔ jelenlet-backend (leave.ts) ↔ 00-dontesek 2. döntés

**Érintett:** jelenlet-ui (SzabadsagokPage.tsx) ↔ jelenlet-backend (leave.ts) ↔ 00-dontesek 2. döntés

**A baj.** A `leave.ts` PATCH-je `assertVersionMatches(req, current)`-et hív, ami fejléc hiányában 428-at dob. A `SzabadsagokPage` `elbiralas` mutációja viszont csupasz `apiFetch('/leave/:id', { method: 'PATCH', body: { status } })` — nincs `x-if-unmodified-since` fejléc, és a `Kerelem` típusból nem is olvassa az `updatedAt`-ot. Következmény: MINDEN jóváhagyás és elutasítás 428-cal bukik, a funkció 0%-ban működik. A Napi lista ugyanezt már helyesen csinálja (`useUpdate`), tehát a két jelenlét-képernyő két különböző mintát követ.

**Döntés.** A backend nyer — a kötelező verzióellenőrzés a 2. döntés és a rés-lista 7. tétele, és pont az a szabály, amit véletlenül kikapcsolhatóvá tenni tilos. A UI javítandó: az elbírálás a közös `useUpdate('leave')`-re cserélendő (az küldi a fejlécet, kezeli a 409-dialógust és a rollbacket), a `Kerelem` típusba felveendő az `updatedAt`. Ugyanez a csapda vár a `PUT /settings/:kulcs`-ra: ott viszont a beállítás kulcs-szintű blob, nincs `updatedAt` szerződés a kliensnél — ezért ki kell mondani, hogy a verziófejléc a rekord-PATCH-ekre kötelező, a beállítás-mentés pedig szándékosan last-write-wins, adminjoggal és audittal.

### 34. frontend-api (queryClient.ts globális mutationCache.onError) ↔ konkurencia-sse (queries.ts) + jelenlet-ui (SzabadsagokPage, MunkanaptarPage)

**Érintett:** frontend-api (queryClient.ts globális mutationCache.onError) ↔ konkurencia-sse (queries.ts) + jelenlet-ui (SzabadsagokPage, MunkanaptarPage)

**A baj.** A `frontend-api` a `mutationCache.onError`-ban EGY helyen hívja az `errorToToast`-ot, kifejezetten azzal az indokkal, hogy „nem a hívó fegyelmén múlik". A `queries.ts` `useCreate`/`useUpdate`/`useRemove`-ja, a `SzabadsagokPage` mindkét mutációja és a `MunkanaptarPage` mentései viszont MIND saját `onError`-ban is `errorToToast`-ot hívnak. Következmény: minden hibás mutációra két toast jelenik meg egymás alatt, ugyanazzal a szöveggel és ugyanazzal a `requestId`-vel — a 409-es ágon pedig a toast a dialógus MELLETT is felvillan, holott a queries.ts kommentje szerint ott szándékosan nincs toast.

**Döntés.** A globális `mutationCache.onError` marad az egyetlen kimondó (frontend-api nyer). A lokális `onError`-ok CSAK azt csinálják, amit a globális nem tud: rollback (`visszaallit`), 409 → `setUtkozes`, űrlapmező-hibák (`setError`) — `errorToToast`-ot nem hívnak. A 409-es ág és minden saját felülettel válaszoló mutáció a már meglévő `meta: { csendes: true }` kimenekülő ágat használja; a globális kezelő a 401 mellett a 409-et is kihagyja, ugyanazzal az indoklással (már van látható felület).


*Pontosítás (3. terv, 3. feladat, 2026-08-30): a globális kezelő a 409-et csak akkor hagyja ki, ha a boríték `current`-et hozott — csak ilyenkor van látható felület (UtkozesDialog). A `current` nélküli üzleti ConflictError (pl. lomtár-visszaállítás ütközése) toastot kap, különben új néma hibaút születne — pont az, amit ez a döntés irtani hivatott. A spec-vizsgálat a pontosítást szükségesnek minősítette.*
### 35. frontend-api (ConnectionBanner.tsx) ↔ jelenlet-ui (offlineQueue.ts, KioszkPage.tsx) ↔ konkurencia-sse (src/lib/sse.ts)

**Érintett:** frontend-api (ConnectionBanner.tsx) ↔ jelenlet-ui (offlineQueue.ts, KioszkPage.tsx) ↔ konkurencia-sse (src/lib/sse.ts)

**A baj.** Három független kapcsolat-állapotgép él egymás mellett. (1) A `ConnectionBanner` 15/5 másodpercenként pingeli az `/api/v1/health`-et, modul-szintű `getKapcsolat()`/`subscribeKapcsolat()` állapottal és egy dev offline-kapcsolóval a jobb alsó sarokban. (2) Az `offlineQueue.ts` SAJÁT pingelőt futtat 20 másodpercenként, saját `online` mezővel és saját `setKenyszeritettOffline()` dev-kapcsolóval — ráadásul beégetett `HEALTH_URL = '/api/v1/health'` sztringgel, ami szó szerint sérti a `frontend-api/src/lib/config.ts` kimondott szabályát („kézzel összefűzött '/api/v1/' + valami sztring nincs"). (3) Az SSE-kliens `connected|reconnecting|failed` állapotot vezet. Az `AppRoot` a `ConnectionBanner` sávját fixen a képernyő tetejére teszi, a `KioszkPage` pedig még egy saját, állandóan látható offline sávot és még egy dev-kapcsolót rajzol. Két ping, három igazság, két sáv, két kapcsoló.

**Döntés.** A `ConnectionBanner` állapotgépe nyer, mert az működik munkamenet nélkül is (a kioszk nem nyit sessiont, tehát SSE-je sincs), és mert már modul-szintű, React-en kívülről olvasható API-t ad — pont amit az offline sor kér. Az `offlineQueue.ts`-ből törlendő a ping, a timer, a `HEALTH_URL` és a `setKenyszeritettOffline`; helyette `subscribeKapcsolat`-ra iratkozik és `getKapcsolat().online`-t olvas. A `KioszkPage` saját sávja és kapcsolója törlendő (az `AppRoot` sávja a belépőképernyőn is látszik, a kioszkon is). Az SSE `useSseStatus()` MEGMARAD, de más szerepben: a fejléc SSE-jelzője, nem a rendszer online-sága — ezt a két fogalmat a fejlécen is külön kell mutatni.

### 36. jelenlet-ui (KioszkPage, SzabadsagokPage, HaviIvPage, MunkanaptarPage) ↔ jelenlet-backend + konkurencia-sse

**Érintett:** jelenlet-ui (KioszkPage, SzabadsagokPage, HaviIvPage, MunkanaptarPage) ↔ jelenlet-backend + konkurencia-sse

**A baj.** A jelenlét-UI négy olyan végpontot hív, amelynek egyik magban sincs gazdája: `GET /attendance/kiosk` (az operátor-kártyák rácsa a mai sávokkal és a szabadság-állapottal), `POST /attendance/offline-punch` (a helyi sor visszajátszása), `GET`/`PUT /settings/work-calendar` és `/settings/attendance-settings` (az `appSettings.ts` csak a szolgáltatás-réteget adja, route-ot nem), valamint `GET /users?limit=500` (a dolgozó-választóhoz). A négyből a legveszélyesebb az `offline-punch`: PIN nélküli rögzítés, aminek sem a jogosultsági szabálya, sem a bemeneti alakja nincs sehol kimondva.

**Döntés.** A UI igénye nyer, mert a kioszk-rács, a Beállítások-képernyő és a dolgozó-választó a spec 5.4/5.5 kötelező elemei — a végpontokat meg kell írni. De az `offline-punch` NEM születhet meg hitelesítetlen, PIN nélküli végpontként: `requireAuth` mögé kerül (a kioszk-tablet az `AuthGate` mögött van, csak a punch maga session-mentes), a törzs `{ employeeId, tipus, at }`, a szerver a rögzítés VALÓDI idejét fogadja el (nem a beérkezését), és `source: 'kiosk-offline'`-t ír. A `/settings/:kulcs` az `appSettings.ts` `getAttendanceSettings`/`saveAttendanceSettings` és `getWorkCalendar`/`saveWorkCalendar` párjára ül rá, `requireRole('admin')`-nal. A `/users` a crudFactory-val megy, `redactOutput`-tal a `pinHash`-re.

### 37. db-sema-teljes (schema.ts, migrations.test.ts) ↔ 00-dontesek megvalósítási sorrend 3. és 13. lépése ↔ audit-lomtar-sorszam (auditLabels.ts)

**Érintett:** db-sema-teljes (schema.ts, migrations.test.ts) ↔ 00-dontesek megvalósítási sorrend 3. és 13. lépése ↔ audit-lomtar-sorszam (auditLabels.ts)

**A baj.** A teljes séma EGY fájlban érkezik 29 táblával és 24 elemű `AUDIT_ENTITY_TYPES`-szal, a kötelező sorrend viszont a vázat a 3., a törzsadatot a 13. lépésre teszi — és a `migrations.test.ts` kifejezetten a schema.ts ↔ migrációk EGYEZÉSÉT méri. Ha a 3. lépés a teljes fájlt viszi be, a teszt piros (22 táblának nincs alkalmazott migrációja), ha a vázat viszi, akkor a 13. lépésig két, kézzel karbantartott séma-változat él. Ehhez jön egy rejtett, kemény függés: az `auditLabels.ts` `ENTITY_LABELS`-e TELJES `Record<AuditEntityType, string>` 24 bejegyzéssel — a 21 elemű váz-készlettel fordítási hibát ad, tehát az audit-mag a teljes séma ELŐTT nem fordul le.

**Döntés.** A db-sema-teljes fájlja nyer tartalomban, a sorrend nyer szervezésben, és a kettő úgy fér össze, hogy a fájl két menetben kerül be: a 3. lépés a `0000_vaz.sql`-t és a schema.ts váz-szeletét kapja (a `users … leave_requests` blokk bizonyítottan bájtazonos a db-migracio magéval, tehát ez tiszta vágás), a 13. lépés fűzi hozzá a maradék 22 táblát, a `0001_…sql`-t, a `CONTRACT_NAMES` 29 bejegyzését és az `AUDIT_ENTITY_TYPES` három új elemét. Ebből következik egy sorrend-kényszer, amit ki kell mondani: az audit/lomtár-mag NEM mehet a teljes séma elé, tehát a rés-lista 15. tételének „audit megy elsőnek" szabálya a teljes séma UTÁNI sorrendre értendő.

### 38. konkurencia-sse (crudFactory.ts, pdf-mentes/routes/pdf.ts) ↔ jelenlet-backend (attendance.ts, leave.ts) + audit-lomtar-sorszam (auditLog.ts, trash.ts)

**Érintett:** konkurencia-sse (crudFactory.ts, pdf-mentes/routes/pdf.ts) ↔ jelenlet-backend (attendance.ts, leave.ts) + audit-lomtar-sorszam (auditLog.ts, trash.ts)

**A baj.** Két hibakezelési stílus ugyanarra a feladatra. A crudFactory és a PDF-route `schema.parse(req.body)`-t hív, és a dobott Zod-hibát a KÖZPONTI `setErrorHandler` fordítja borítékká (`isZodLike` → `zodIssuesToFields`) — pontosan az 1. döntés dobás-alapú útja. Az attendance, a leave, az audit-log és a trash route viszont route-onként megismétli ugyanezt kézzel: `safeParse` → `if (!parsed.success) throw new ValidationError('Érvénytelen szűrő.', { fields: zodIssuesToFields(...) })`, minden végponton más magyar bevezetővel, sőt két helyen egy másolt `mezoHibak()` segédfüggvénnyel is. Nyolc sor ott, ahol egy elég, és a bevezető szövegek máris szétcsúsztak („Érvénytelen kérés." / „Érvénytelen szűrő." / „Érvénytelen szűrő a lomtár lekérdezésében.").

**Döntés.** A `.parse()` + központi kezelő nyer: az 1. döntés kifejezetten EGYETLEN normalizálási pontot ír elő, és a kézi ág nem ad hozzá semmit, csak felületet a szétcsúszásra. A route-okból törlendő a `safeParse`-blokk és a duplikált `mezoHibak()`. Ahol tényleg kell saját bevezető mondat, ott egy háromsoros közös segéd a helye (`parseOr(schema, input, 'Érvénytelen szűrő.')`), nem végpontonkénti nyolc sor.

### 39. konkurencia-sse (crudFactory.ts) + auth-pin (authPlugin.ts) ↔ db-sema-teljes (schema.ts USER_ROLES, PUNCH_SOURCES) ↔ 00-dontesek 11. döntés

**Érintett:** konkurencia-sse (crudFactory.ts) + auth-pin (authPlugin.ts) ↔ db-sema-teljes (schema.ts USER_ROLES, PUNCH_SOURCES) ↔ 00-dontesek 11. döntés

**A baj.** A 11. döntés kimondja, hogy az értékkészletek EGYETLEN forrása a `schema.ts`, a 3. lépés pedig hogy „innen jön a USER_ROLES/UserRole". A crudFactory mégis `import type { UserRole } from './authPlugin.js'`-t ír, az `authPlugin.ts` pedig kézzel deklarálja: `export type UserRole = 'admin' | 'operator' | 'viewer'`. Ugyanez a jelenlétnél: az `attendance.ts` `patchBodySchema`-ja kézzel írja ki a `z.enum(['kiosk','kiosk-offline','manual','import'])` négyest — ez a `source` értékkészlet NEGYEDIK deklarációja a rendszerben, holott a 11. döntés pont ezt zárta le.

**Döntés.** A séma nyer, változtatás nélkül: az `authPlugin.ts` `export type UserRole = (typeof USER_ROLES)[number]`-ra vált (a contracts-ból), a crudFactory importja maradhat ott, ahol van, mert onnantól ugyanaz a típus. Az `attendance.ts` `z.enum(PUNCH_SOURCES)`-ot használ. Mindkettő egysoros csere; ha nem most történik meg, a következő szerep- vagy forrás-bővítés két helyen fog átmenni és egy harmadikon némán elhasad.

### 40. jelenlet-backend (attendance.ts attendanceListQuerySchema) ↔ jelenlet-ui (NapiListaPage.tsx)

**Érintett:** jelenlet-backend (attendance.ts attendanceListQuerySchema) ↔ jelenlet-ui (NapiListaPage.tsx)

**A baj.** A backend `status` szűrője öt értéket fogad el (`mind|bent|lezart|open|closed`) és az utóbbi kettőt normalizálja, azzal az indokkal, hogy „a jelenlét-UI blokk ezeket küldi". A jelenlét-UI viszont kizárólag `mind|bent|lezart`-ot küld, és a `Szuro` típusa kommentben ki is mondja: „a backend értékkészlete — nem `open`/`closed`". A kompatibilitási ág tehát egy nem létező hívó kedvéért él.

**Döntés.** A `mind|bent|lezart` nyer (ezt küldi az egyetlen tényleges hívó, és ez a magyar szótár illeszkedik a felület címkéihez). Az `open`/`closed` ág és a `.transform(...)` törlendő — a blokk saját ponytail-megjegyzése is pontosan ezt írja elő arra az esetre, ha a UI már úgyis a magyar alakot küldi. Két elfogadott név egy fogalomra azt jelenti, hogy a következő olvasó két helyen keresi az igazságot.

### 41. pdf-mentes (backupService.backupHealth) ↔ hibakezelés (routes/health.ts checkBackupDir) ↔ 00-dontesek 7. döntés (runSelfTest)

**Érintett:** pdf-mentes (backupService.backupHealth) ↔ hibakezelés (routes/health.ts checkBackupDir) ↔ 00-dontesek 7. döntés (runSelfTest)

**A baj.** A `checks.backupDir` blokknak három gazdája lett. A 7. döntés szerint az adatot a `runSelfTest()` adja, és a route csak a saját `pdf` blokkját fűzi hozzá. A `health.ts` ezzel szemben maga is fájlrendszer-próbát végez (`mkdirSync` + próbafájl + `readdirSync` a `lastBackup`-hoz). A pdf-mentes pedig egy harmadik forrást ad: `backupHealth()` → `{ ok, lastBackup, consecutiveFailures }`, a `BACKUP_FAILURE_LIMIT = 2`-vel, és a kommentjében kifejezetten azt kéri, hogy a route az önteszt eredményével FŰZZE ÖSSZE.

**Döntés.** A 7. döntés kerete nyer (a route nem számol újra), a pdf-mentes ADATA nyer (az önteszt nem tud a mentések történetéről): `checks.backupDir` = `runSelfTest().backupDir` (írhatóság) + `backupHealth()` (`lastBackup`, `consecutiveFailures`). A `health.ts` saját `checkBackupDir`-je törlendő. A két egymást követő hibás mentés → `ok:false` → degraded — ez EGYBEN a spec „2 hiba → piros rendszer-sáv" számlálója is, ne szülessen meg még egyszer a kliensen.

### 42. audit-lomtar-sorszam (routes/auditLog.ts POST /audit-log/prune) ↔ futtatás-spec kemény invariánsa + rés-lista 3.

**Érintett:** audit-lomtar-sorszam (routes/auditLog.ts POST /audit-log/prune) ↔ futtatás-spec kemény invariánsa + rés-lista 3.

**A baj.** A mag egy `POST /api/v1/audit-log/prune` végpontot szállít, ami `keepDays`-nél régebbi naplósorokat töröl VÉGLEGESEN. Ezt senki nem kérte: a rés-lista 3. tétele az írót, a lapozott olvasót és a magyar címkéket sorolja fel, semmi többet. A művelet ráadásul pont az egyetlen olyan adatot semmisíti meg, amire a rendszer kemény invariánsa épül („ha nem tudunk auditálni, adatot sem írunk"), és a saját kommentje szerint sem hagy nyomot: az `AUDIT_ENTITY_TYPES`-ban nincs `auditLog` entitás, tehát a törlés nem auditálódik, lomtárba sem kerül, egyetlen WARN naplósor marad utána — ami az első logrotálás után elenyészik.

**Döntés.** A spec nyer: a végpont törlendő. Nincs mögötte se követelmény, se méret-probléma (SQLite-ban a naplótábla évekig elfér), viszont van mögötte egy admin-gomb, ami visszafordíthatatlanul megsemmisíti a rendszer nyomvonalát. Ha a napló mérete valaha tényleg gond lesz, a helye a lomtár-ürítéshez hasonló, ütemezett ÉS auditált rotáció (`startTrashCleanup` mintájára), nem egy kézi végpont.

### 43. pdf-mentes (routes/pdf.ts) ↔ rés-lista 11. tétel ↔ db-sema-teljes (documentTemplates, templateBindings) + audit-lomtar-sorszam (sequenceService)

**Érintett:** pdf-mentes (routes/pdf.ts) ↔ rés-lista 11. tétel ↔ db-sema-teljes (documentTemplates, templateBindings) + audit-lomtar-sorszam (sequenceService)

**A baj.** A `POST /generate-pdf` bemenete `{ html, filename }` — vagyis a sablon-kitöltés a kliensen marad, a szerver csak nyomtat. A rés-lista 11. tétele ezzel szemben „szerveroldali sablon-kitöltés és renderelés"-t ír elő. A következmény kétirányú: (a) a most megszületett `template_bindings` tábla és a `customer > product > default` feloldás egyetlen fogyasztó nélkül marad, ahogy az `allocateSequence()` (SZL/CMR foglalás) is — három kész mag hívó nélkül; (b) egy bejelentkezett felhasználó tetszőleges HTML-t küldhet a Chromiumba, és a sablon gépenként eltérhet, ami pont a v3 „minden gépen más" osztálya.

**Döntés.** A spec nyer: a végpont bemenete `{ kind, entityId }` (esetleg `overrides`), a HTML a szerveren áll össze a feloldott sablonból, a szükséges sorszám pedig UGYANABBAN a tranzakcióban foglalódik az `allocateSequence`-szel. A jelenlegi `{ html }` alak legfeljebb átmeneti állapotként tartható meg, és akkor is csak `requireRole('admin')` mögött — de a 19. lépésnél cserélendő, mert a sablonrendszernek enélkül nincs értelme. *(Kiegészítés — 4. kör, 2026-08-29: a `{ kind, entityId }` út a 6. tervben elkészül; a `{ html }` ág admin mögött TARTÓSAN megmarad hibakereső-útként — normál folyamatbeli fogyasztója nincs, a szerkesztő előnézete kliens-oldali kitöltés, nem szerverhívás.)*

### 44. jelenlet-backend (attendance.ts, leave.ts, appSettings.ts) ↔ konkurencia-sse (crudFactory.ts, sseBroadcaster.ts)

**Érintett:** jelenlet-backend (attendance.ts, leave.ts, appSettings.ts) ↔ konkurencia-sse (crudFactory.ts, sseBroadcaster.ts)

**A baj.** A crudFactory minden sikeres commit UTÁN `broadcast(resource, action, id)`-t ad ki, és a spec 2.2.4 pontja szerint ez a rendszer frissítési mechanizmusa. A jelenlét-backend három mutáló modulja viszont egyetlen eseményt sem ad ki: az `attendance.ts` PATCH/DELETE-je, a `leave.ts` POST/PATCH-e és az `appSettings.writeSetting` mind némán ír. Közben a UI pontosan ezekre a kulcsokra épít (`['attendance']`, `['leave']`, `['settings']`), sőt a `SzabadsagokPage` kommentje kimondja, hogy a jóváhagyás a Kioszk „Szabadságon" állapotát is átírja. Következmény: a második tableten a javított sáv és a jóváhagyott szabadság csak kézi újratöltésre jelenik meg — ugyanaz a hiba, amit a 2.2.4 pont megszüntetni hivatott, csak most a nem-crudFactory route-okban.

**Döntés.** A crudFactory konvenciója nyer: minden mutáló ág a commit UTÁN kiad egy eseményt, a resource nevével (`attendance`, `leave`, `settings`). Három-négy sor a három modulban. A `broadcast` szándékosan a tranzakción KÍVÜL hívandó (visszagörgetett írásról nem szólunk) — ezt a crudFactory már így csinálja, a jelenlét-modulok másolják.

---

## 4. kör — sablonrendszer

Ez a kör nem illesztési vizsgálatból, hanem **tervezési körből** született (2026-08-29): a 2. terv lezárásakor három kész magnak (`template_bindings`, a `customer > product > default` feloldás, `allocateSequence`) nem volt hívója. A döntések a v3.5.1 **élő adatainak** felméréséből indultak: 9 mentett sablon, 4 renderelő, 4 különböző helyőrző-szótár, és semmi nem ellenőrizte az egyezésüket.

**45. Valódi verziótörténet.** A v3-ban a verziózás másolással megy (`_v2`, `_v3(másolat)`, dátumozott nevek) — a felmérés szerint a másolatok pont a hibás helyőrzőjű sablonok után születtek, mert se történet, se validálás nem volt. Az új `document_template_versions` tábla minden tartalmi mentés (name/body/styles/layout/translations változás) előtt elteszi a régi állapotot, a mentéssel **egy tranzakcióban** (a `crudFactory` új `beforeUpdate` horgán át). A **visszaállítás nem külön végpont**: a kliens a verzió tartalmát PATCH-eli vissza — így ingyen kapja a 428/409-et, az auditot és az automatikus verzió-mentést. Darablimit nincs (pár KB-os sorok). A `template_id` oszlopon **szándékosan nincs idegen kulcs**: a lomtárba helyezés törli az eredeti sort, és egy FK vagy a történetet törölné (CASCADE), vagy a törlést blokkolná (sima FK). Az árván maradt verziósorok pár KB-nyi, láthatatlan szemetet érnek — elfogadott ár.

**46. Sablon-szintű szótár.** A magyar és az „angol" szállítólevél-sablon **bájtra azonos szerkezetű és CSS-ű** — csak 6 felirat tér el (és az „angol" valójában kétnyelvű: „Qty (pcs) / Mennyiség (db)"). `translations` JSON-oszlop (`{kulcs: {hu, en, de}}`), a body `{{t.kulcs}}`-csal hivatkozik; a renderelés nyelve a vevő `language` mezője, fallback `hu`. Az átvett sablonok **nem** konvertálódnak erőből — a kétnyelvű feliratok maradnak, a szótár akkor kerül használatba, amikor a szerkesztőben szétszeded őket.

**47. Mezőkatalógus + zárt nyelvtan.** A v3 négy renderelője négy különböző szótárral dolgozik (szállítólevél 26, CMR 37, doboz-címke 9, raklap-címke 13 mező), és a mentés semmit nem ellenőriz — a leváltott sablonok között kettő ma is nem-helyettesített helyőrzőt tartalmaz (üres foltként nyomtatna). A katalógus a `packages/contracts`-ban él (kézzel írt modul, fajtánként: mező + magyar címke + mintaérték, külön az `items`-almezők), a mentés a katalógus ellen validál: **ismeretlen helyőrző → 400**, mezőnkénti hibaüzenettel. A nyelvtan zárt, és pontosan az, amit a v3 sablonjai ténylegesen használnak: `{{mező}}`, legfeljebb **egy** `{{#items}}…{{/items}}` szint, `{{index}}` csak a cikluson belül, `{{t.kulcs}}` a szótárhoz. Feltétel, formázás, beágyazás **nincs** — a 9 létező sablon egyike sem igényelte. A `supports_items` oszlopot a **szerver számolja** a body-ból (van-e `{{#items}}`), nem kézi kapcsoló — egy kézzel állítható jelző előbb-utóbb hazudna.

**48. Szerkesztő: űrlap + haladó fül.** Fülek: *Elrendezés* (lapméret, margók, címkerács mezőkként → `layout` JSON → generált CSS), *Tartalom* (helyőrző-beszúró gombok a katalógusból), *Szótár*, *Haladó* (nyers HTML/CSS). Élő előnézet a katalógus mintaértékeivel. Mentés = verzió. A napi munka nem igényel HTML-t; a különleges eset mégis megoldható.

**49. Átvétel: a használatban lévő 7, nem a „4 aktív".** Az eredeti válasz a kérdésre „csak a 4 aktív" volt — de a felmérés kimutatta, hogy a leváltottnak hitt sablonok közül **három élő kötésben van**: a Sapiroll Kft. vevő-szinten a magyar szállítólevélre (`Szállítólevél Sablon (alapértelmezett)`) és az alap CMR-re (`CMR Sablon (alapértelmezett)`) van kötve, 14 Systec-termék pedig az `Etiket_Systec` címkére. A szó szerinti „4 aktív" a Sapirollt kétnyelvű sablonra váltaná és a Systec-címkét elveszítené. Ezért a döntés **szellemét** követjük: minden **használatban lévő** sablon átjön (4 aktív + 3 kötött = 7), és pont a 2 ténylegesen leváltott — épp a hibás helyőrzőjű — marad ki (`CMR Fuvarlevél Sablon` v1, `Etiket_v2 - 2026.05.20 09:59`). Az árva `label_templates`-sor (`Hagyományom`, semmi nem hivatkozik rá) szintén kimarad. A kötések leképezése: `active-templates` kv → 4 `default` hatókörű binding; `customers.delivery_template_id`/`cmr_template_id` → `customer` hatókör; `products.label_template_id` → `product` hatókör. *(A felhasználó a döntés-módosításról értesült.)*

**50. Sorszám-szemantika: a szám az entitásé, nem a nyomtatásé.** Első generáláskor `allocateSequence` + a szám a `delivery_notes.sequence_number` mezőre pecsételve, **egy tranzakcióban**; a PDF-render **utána** fut, a tranzakción kívül. Újranyomtatás a már pecsételt számot használja, nem foglal újat — azonos néven felülírja az archív példányt (ugyanannak a papírnak az új változata). Render-hiba nem adja vissza a számot: a dokumentumnak már van száma, csak a PDF nem készült el — a következő próbálkozás ugyanazzal a számmal megy. Címkéknek (doboz, raklap) nincs sorszáma; az árajánlat saját `number` mezőt visel, a sorszám-szolgáltatás készlete (`delivery`, `cmr`) nem bővül.

## 5. kör — kereskedelmi mag (51–54)

Tervezési kör a Vevők / Termékek / Rendelések képernyőkhöz (2026-08-31), a felhasználó döntéseivel.

**51. Szerkesztés: oldalsáv-panel.** A listasorra kattintva jobbról becsúszó panel a teljes űrlappal, a lista közben látszik. Egy rendelésnek ~25 kitölthető mezője van — sorban helyben zsúfolt lenne, külön oldal pedig minden mentés után visszaléptetne. A panel a gyors átkattintást is megőrzi.

**52. Alapnézet: az eszköz megjegyzi az utolsó nézetet.** Szűrők és rendezés eszközönként (localStorage), a sűrűség-beállítás mintájára — nem felhasználónként. Első nyitáskor az aktív rendelések (nem-végállapot) az alapértelmezés, mert a 32-ből 22 már lezárt.

**53. Rendelés-állapotok — ÚJ, hatelemű készlet:** `Felvéve · Gyártásban · Kész · Kiszállítva · Számlázva · Szünetel`. A „Kész" a legyártott, szállításra váró tételt jelenti (a raktárkép miatt), a v3 összevont „Kiszállítva/Számlázva" pedig kettéválik.
   **Migrációs képzés (az ETL-be):** `Kiszállítva/Számlázva` (22 db) → `Számlázva`; `Felvéve` (8) → változatlan; `Folyamatban` (1) → `Gyártásban`; `Szünetel` (1) → változatlan. Ismeretlen állapot → **400**, nincs néma felülírás (a v3 `.catch('Felvéve')`-je törölve).
   *Megfigyelés a forrásból:* a `ready` és az `invoiced` mező használatlan (minden soron azonos érték); a tényleges mérföldkő a szállítólevél (17/32) és a CMR (14/32) kiállítása — az állapotot ezek NEM írják át automatikusan, az ember lépteti.

**54. Kézi sorrend (`pos`): nem használjuk.** Csak oszlop szerinti rendezés. A meglévő `pos`-értékek átjönnek az adatbázisba (adatvesztés nincs), de a felület nem jeleníti meg és nem írja. Ha később kell gyártási prioritás-sor, az külön döntés.

## 6. kör — gyártás-modul (55–58)

Tervezési kör a Gyártás képernyőkhöz (2026-09-02), az öt feltáró olvasó eredményére építve, a felhasználó döntéseivel. A terv: [9. terv](2026-09-02-v4-09-gyartas.md).

**55. A „Leállítás" a Szünetelbe olvad; a „Javítás alatt" megszűnik.** A v3 Leállítás gombja *Előkészítve*-re tette a rendelést, és létezett *Javítás alatt* státusz — az 53. döntés hatelemű készletében egyik sincs, és nem is kerül be. A gyakorlatban mindkettő azt jelenti: „most nem gyártjuk" — erre a `Szünetel` elég. A gyártásvezérlés gombjai: Indítás · Szünetelés (+ Gyártás Kész) — külön Leállítás gomb nem születik. A hatelemű készlet zárt marad.

**56. A gyártási auto-léptetés mindhárom ága marad.** Első legyártott darab → `Gyártásban`; a rendelt mennyiség elérésekor a rendszer FELAJÁNLJA a `Kész`-t (megerősítő dialógus, nem néma átírás); 2 teljes munkanap műszak nélkül → `Szünetel` (munkanaptár, magyar ünnepekkel). Hatókör-pontosítás: az 53. döntés „az ember lépteti" szabálya a SZÁLLÍTÁSI mérföldkövekre vonatkozik (a szállítólevél/CMR kiállítása nem ír státuszt) — a gyártási állapot a műszakrögzítésből egyértelműen következik, a kézi léptetés csak napi plusz kattintás lenne. `Kiszállítva`/`Számlázva` státuszt a gyártási automatika SOHA nem ír felül.

**57. Túltermelés: automatikus átvezetés, kérdés nélkül.** Ha a műszak több darabot hoz, mint ami a rendelésből hiányzik, a felesleg lövések a következő azonos termékű, nyitott rendelésre könyvelődnek folytonos vég-számlálóval — ahogy a v3-ban. A gépkezelő a számlálóállást üti be, nem az ő dolga fejben szétosztani; a v3-as viselkedésre panasz nem érkezett. A mentés-válasz kimondja, hova került a felesleg (toast); ha nincs következő nyitott rendelés, a felesleg az eredeti rendelésen marad túlteljesítésként.

**58. Gyártási hozzáférés: az operátor alapból ír.** Három új mátrix-sor: `production` (élő nézet, műszak, selejt, termelési napló, előzmények), `production-planning` (géptervezés), `machines` (gép-törzs + karbantartás). Alapértékek: operátor `production: write` · `production-planning: read` · `machines: read`; megtekintő `production: read` · `production-planning: read` · `machines: none`. Ez SZÁNDÉKOS eltérés a kereskedelmi erőforrások zárva-indul elvétől — a műszakrögzítés az operátor napi munkája (a v3-ban is az volt); zárva indítani azt jelentené, hogy az élesítés napján senki nem tud műszakot rögzíteni. A tervezés ÍRÁSA (drag&drop) és a gép-törzs írása alapból admin-szintű, de a mátrixban megnyitható. A gyártás-végpontok KÉPESSÉG-jogként a saját belső olvasásaikat maguk engedik (a `pdf-label` `KIND_READS`-mintája): az élő nézethez nem kell `orders` lista-jog. Műszak törlése, selejt módosítása és törlése kódolt adminjog (`CODED_CAPS.production`). *A felhasználó 2026-09-02-én kifejezetten jóváhagyta.*

**Elfogadott YAGNI-feltételezések (a felhasználó jóváhagyásával, 2026-09-02):** a selejt teljes értékű marad (saját dialógus, napi csempe — 2 rekordnyi adat mellett is, mert több képernyőn szerepel); a karbantartás minimál napló-lista (a v3-ban 0 bejegyzés — hely marad neki, automatika nem épül); a gép-törzs extrák (típus/gyáriszám/kapacitás/olajok/tartozékok — mind üresek) nem kapnak UI-t, a séma megtartja a migrált adatot; a `planned_hours_override` elhagyva (az oszlop marad, senki nem írja); a de/du műszakpár marad (az adatban csak ez létezik, a séma bővíthető); az 1440-es lövés-javaslat és a 14:00-s de/du határ beégetett konstans (a v3-ban is az volt); az operátor kezdőoldala `/gyartas`-ra áll vissza, amint az Élő gyártás él.

## 7. kör — készlet + szállítás + dokumentumok (59–65)

Tervezési kör a Készlet / Szállítás / Dokumentumok képernyőkhöz (2026-09-02..03), a három feltáró olvasó (spec, v4-motor, készlet) és a v3-viselkedés/használat-felmérés eredményére építve, a felhasználó döntéseivel. A terv: [10. terv](2026-09-03-v4-10-keszlet-szallitas.md).

**59. Hátralék valós számból + Kiszállítva-FELAJÁNLÁS.** A rendelés-lista szállított/rendelt oszlopot kap a VALÓS szállított mennyiségből (a jegyek `shipped_quantities`-éből, kumulatívan; örökölt, mennyiség nélküli jegy = teljes szállítás; a CMR kimarad, mert a kísérő SZL viszi a mennyiséget) — a mai „bármilyen jegy = teljes szállítás" heurisztika kivezetődik. Ha egy jegy a rendelés TELJES hátralékát fedi, a rendszer FELAJÁNLJA a Kiszállítva-t (megerősítő dialógus, a gyártás Kész-felajánlásának mintája). Automatikus státusz-írás NINCS — az 53. döntés áll, és hetedik státusz („Részben szállítva") sem születik: a részszállítást a szállított/rendelt szám mutatja, nem státusz.

**60. A készlet-modul EGYÜTT jön a szállítással.** A szállítólevél-kiállítás az ELSŐ NAPTÓL készletet von le, a kiállással EGY szerver-tranzakcióban, a v3 képletével: levonandó = min(most szállított, max(0, rendelt − eddigi nettó levonás), készleten lévő) — az „eddigi nettó levonás" a rendelés műszak NÉLKÜLI tranzakcióinak out−in összege, és a `shift_id IS NULL` marad a szállítás-forrás jelölője. Készlet-UI nélküli levonás vakrepülés lenne, ezért a Készlet-képernyők (lista, polc, bevét) ugyanebben a tervben épülnek meg.

**61. Fuvarozó kézi marad.** A CMR fuvarozó-rovata üresen, „Kitöltendő" felirattal nyomtatódik — pontosan így élt a v3 mind a 9 valós CMR-jénél (a fuvarozó-beállítás sosem lett kitöltve, papíron írták rá). Se jegyenkénti fuvarozó-mező, se fuvarozó-dialógus nem épül; ha valaha kell, az overrides-út (43. döntés) kész rá.

**62. Az űrlapok (MOHU + Intermetal) MOST megépülnek.** A v3-mechanizmus jön át: a MOHU gyűjtőhelyi szállítólevél az EREDETI xlsx cella-térképes kitöltése (ExcelJS), az Intermetal fémleadó nyilatkozat az EREDETI PDF fölé koordinátás ráírás (pdf-lib) — az eredeti hivatalos fájlok a v3-ból (`~/Downloads/Magma Docker/public/templates/`) a v4 repóba másolódnak (`apps/api/assets/forms/`). Kitöltés-történet a `filled_forms` táblába, okmányszám-datalist az elmúlt 10 nap szállítóleveleiből. (A valós használat 3 próba-rekord volt egyetlen napon — a felhasználó a megépítés mellett döntött, mert a hulladék-leadás valós folyamat.)

**63. Az anyag-ág is MOST épül.** Anyaglista (materials törzslista) + alapanyag-tároló (élő becslés: könyvelt kg − nem-könyvelt fogyás; bevét/visszaolvasztás `in` tranzakció, leltár ABSZOLÚT `adjustment`; a fogyás-képlet a v3 közös számítója: lövés × (fészek × darabsúly + beömlő) / 1000). **Őszintén rögzítve: az élő v3-adatban NULLA anyag-sor volt** — a funkciót élesben soha nem használták; a felhasználó KIFEJEZETTEN a megépítése mellett döntött. A napi fogyás-KÖNYVELŐ háttérfolyamat (materialConsolidation) nem épül meg — csak az élő becslés; ha az anyag-ág használatba áll, a könyvelő külön döntés.

**64. Az Eszközlista kimarad.** A `/keszlet/eszkozlista` útvonal „hamarosan"-oldal marad, a `tools` séma marad (a v3 ÉLES adatbázisában a tábla nem is létezett). Ha valaha kell, saját kört kap.

**65. Hiány: megerősítéssel enged.** Ha a kiállításkor a készlet nem fedi a kért mennyiséget, a szerver a levonási tervet KISZÁMOLJA, de NEM commitol — dialógus-adatot ad vissza (rendelésenként: kért / készleten / hiány). A kliens megerősítése után UGYANAZ a hívás `confirmShortage` jelzővel commitol: részleges levonás, a hiány a készlet-tranzakció szövegében és a jegy audit-sorában rögzítve. Teljes fedezetnél csendes commit. Túligénylés (kért > hátralék) figyelmeztet, de enged — a levonást a nettó-plafon úgyis védi (7.4 spec-szabály).

**Elfogadott YAGNI-feltételezések (a felhasználó jóváhagyásával, 2026-09-03):** egyéni (rendelés nélküli) szállítólevél és `extraItems` nem épül (0/30 használat — a séma-mezők maradnak); jegy-email és Excel-újraexport nem jön át (0 adat-nyom); a 9 örökölt CMR nem kap visszamenőleges `linked_note_id`-párosítást (a hátralék-matek a CMR-t úgyis kihagyja); jegy-törlés = lomtár, készlet-visszatöltés és státusz-visszaállítás nélkül (a v3-ban is így volt, 6 hét alatt 0 törlés); polcállvány-szerkesztő UI nem épül (a `warehouse-racks` beállítás olvasása + admin PUT elég); a fix készlet-küszöbök (0/50/200) beégetve maradnak, mint a v3-ban; a `/dokumentumok/szallitolevel` külön menüpont megszűnik — EGY jegy-lista van, a `/szallitas`, a mátrix dönt a láthatóságról.

## 8. kör — árazás (66–68)

Tervezési kör az Árajánlat / Árak képernyőkhöz (2026-09-04), az árajánlat-felmérés éles adatai alapján, a felhasználó döntéseivel. A terv: [11. terv](2026-09-04-v4-11-arazas.md).

A kör kiindulópontja egy mérés: a menü „Árajánlat" csoportja **két, egymástól független entitást** mos össze. Az **árajánlat** (`quotes`) egy Quotation-PDF nyilvántartási sora, aminek nincs fogyasztója; a **vevői árlista** (`price_lists`) mozgó anyagáras darabár-tábla, amit a rendelés-lista ár-oszlopa fogyaszt. A kettő csak egy irányban érintkezett (a kalkulátor „Ajánlatba emelés" gombján át), és az adat szerint az egyik halott, a másik él. A kör ezt a két sorsot választja szét.

**66. Árajánlat-készítés kimarad, a kalkulátor megépül.** Az Ajánlatok lista, a `QuoteDialog`, az árajánlat-PDF és az ajánlatszámozás **NEM épül meg** — ez a **64. döntés** (Eszközlista) pontos esete, és a bizonyíték ugyanolyan egyértelmű: az `audit_log` 1655 sora 2026-05-04 → 2026-09-02 között a rendszer TELJES életét lefedi, és benne **nulla** `quote` rekord, **nulla** `entity_type='quote'` audit-sor, **nulla** `A20…` ajánlatszám-nyom, **nulla** `kind='quote'` sablon, **nulla** `quotation-settings` kulcs (a PDF-fejléc — cég, aláíró — sosem lett kitöltve). Négy hónap alatt senki nem nyúlt hozzá, és ez a legdrágább darab az egészben (~25 mezős dialógus, tételtábla, angol A4 PDF-sablon a teljes sablon-motorral, sorszám-generátor, lomtár, duplikálás). A `quotes` tábla, a `quote` sablonfajta katalógus-bejegyzése és a betöltő **szándékos** hiánya (`templateRender.ts:224` — zárva bukik) MARAD: nem kerül semmibe. Az `/arajanlat` útvonal „hamarosan"-oldal marad — kimondva: ez egy olyan „hamarosan", aminek jelenleg nincs érkezése, a menüpont a séma és egy jövőbeli döntés helyét tartja.
   **Ellenben a darabár-kalkulátor önálló oldalként MEGÉPÜL** — a tulajdonos ritkán, de használná (a felmérés 1. kérdésének (c) válasza: „ritkán kell, de akkor fontos"). Nyomtatható összefoglaló nélkül, „Ajánlatba emelés" gomb nélkül; az ajánlat továbbra is Wordben készül. A számítómag (`quoteCalc.ts`) az Excel-képletek hű portja, a `generateQuoteNumber` nélkül. **Kimondva, mert könnyű „megjavítani": a munkadíj NEM használja a ciklusidőt** — tisztán a gép lövésárából és a fészekszámból jön; a ciklusidő és a gép óradíja csak *kijelzett* kapacitás-adat, a szerszámár pedig külön tétel. Teszt őrzi.

**67. Anyagár: kézi átírás vevőnként.** A zamak-jegyzés-nyilvántartó, a negyedéves/kéthavi átlagoló (`periodAverages`) és az „Alkalmaz" gomb **NEM épül meg** — igazoltan sosem futott: a `zamak-price-entries` `app_settings`-kulcs nem létezik (az `app_settings` a migrációban 1:1 átjön, és összesen **2** kulcs van benne, mindkettő v4-korabeli), az `mp_history` mindhárom sorban kézzel írt import-címkét visel („Import (Excel 2026 prices)"), nem a generátor `„2026 Q3"` formátumát. Helyette az **Árak** képernyőn árlistánként **EGY szerkeszthető „Aktuális anyagár (€/kg)" mező** áll. Ez pontosan az, amit a valóság mutat: az árlisták egyetlen valaha végzett szerkesztése ennek az egy számnak az átírása volt, ötször, egyetlen délutánon (Seidel: 3,35 → 3,57 → 3,50 → 3,57 → 4,00 → 3,57). Az `/arajanlat/anyagarak` útvonal „hamarosan" marad. A mentés az `mpHistory`-hoz is fűz egy bejegyzést, hogy az anyagár-váltás ott is visszakereshető legyen, ahol ma a kézi import-címkék állnak.

**68. Az árlista él, és a rendelés mellett látszik.** A `materialPriceCalc` átemelése (a `shipmentCalc`/`productionCalc` idiómájában), a rendelés-lista **darabár- és munkadíj-oszlopa**, valamint az **Árak** képernyő megépül. Ez a modul egyetlen valódi napi értéke: 3 árlista, 118 tételsor, 68 egyedi cikkszám, és **21 rendelés párosítható** rá (Seidel 19, Ela 2) **183 e€ rendelt értékkel**, amiből 64 e€ a munkadíj — a v3 rendelés-listája ezt oszlopként mutatta.
   **ELŐTTE adattisztítás.** A Seidel- és a Systec-árlista az Excel-import miatt duplikált. **A mérés a felmérésnél árnyaltabb, és ezt vállalni kell:** a Seidel 35 sorából 23 **bájtra azonos** ismétlés (35 → 12), a Systecből 21 (39 → 18) — ezeket gép törli. A Systec maradékában viszont **5 olyan pár van, amit gép NEM dönthet el**: négynél a megnevezés az egyik soron kód-utótagos („… (31410201)"), a másikon nem — azonos súly, azonos ár, de **betű szerint nem azonos**; egynél (`6.50.10.00.20-W1L+R`) egyetlen cikkszám alatt **két valódi termék** él (`W1L-S6` és `W1R-S6`). Plusz **2 üres cikkszámú sor** marad (az egyik a `37409035` névre-súlyra-árra azonos ikertestvére, a másiknak nincs párja). Ezeket a rendszer **megjelöli**, és a törlés az ember egy kattintása — **eltérő árút vagy eltérő nevűt a gép SOHA nem töröl.** Az üres cikkszámú sorok maradnak: valódi árat hordoznak, és hamis árat nem okozhatnak (`normKey('') === ''` → a párosítás rajtuk sosem talál).
   **A tisztítás KÉT helyen fut, kényszerből:** a `0010_arlista_duplikatumok.sql` migráció a MÁR LÉTEZŐ adatbázisokat tisztítja (naplózva: `priceList/update` audit-sor a régi és az új tételszámmal), az ETL (`migrate-v1.ts` `transform`) pedig azért, mert a migrációk a sorok betöltése ELŐTT futnak — enélkül minden új ETL-futtatás visszahozná a duplikátumokat. A két implementációt EGY teszt köti össze: a valós három árlistán azonos eredményt kell adniuk.
   **Jogosultság: új `price-lists` mátrix-sor, operátornak ÉS megtekintőnek alapból `none`.** A szerződéses darabár és munkadíj pénzügyi adat; a spec 1242. sora is admin-onlyt ír elő. **Ez az egyetlen új erőforrás a 9–11. tervből, ami a szigorú „zárva indul" elvet KÖVETI, nem tőle tér el** — nincs v3-örökség, ami eltérést indokolna, a v3 menüje is admin-only volt. A sor négy képernyőt fed (`/aktualis-arak`, `/arajanlat`, `/arajanlat/kalkulator`, `/arajanlat/anyagarak`): mind a négy nav-bejegyzés ma `resource` NÉLKÜL, puszta `roles: A`-val él, tehát ma **nem a mátrix vezérli** őket — a `resource` felvétele nem kozmetika, a `main.tsx` ebből állítja fel az útvonal-őrt is.

**Elfogadott YAGNI-feltételezések (a felhasználó jóváhagyásával, 2026-09-04):** árlista-tétel szerkesztő űrlap és XLSX-export nem épül (az adat Excelből jött, tételt soha senki nem vett fel a felületen — az EGYETLEN tétel-írás a megjelölt duplikátum törlése); új árlista létrehozása a felületen nem épül (0 ilyen művelet 4 hónap alatt, a `POST` a gyárral megvan); az `mpHistory` kézi szerkesztője nem épül; a kalkulátor beállításai (árfolyam, gépek, százalékok) **eszközönként, `localStorage`-ba** mentődnek, nem `app_settings` kulcsba (a `quote-calculator-settings` kulcs sosem íródott ki — a defaultokat senki nem módosította); `quotes` mátrix-sor nem születik (a 16. döntés felsorolása említi, de a 66. után nincs mit védeni: nincs route, nincs képernyő); a darabár-párosítás a SZERVEREN fut (két számított GET), nem a kliensen — így a Rendelések képernyőnek nem kell `products: read` + árlista lista-jog, csak az egy `price-lists: read`.


## 9. kör — ajánlati lap (69–73)

Tervezési kör a ténylegesen használt „Csaba" ajánlati laphoz (2026-09-05), a tulajdonos kérésére („Építsd meg. Több sort is meg lehessen adni ha több termékre kérnek árajánlatot. Mindenképpen próbáld logikusan felépíteni. Kereshetsz ilyen motorokat amik öntészetre és öntőszerszámgyártásra vonatkozóak."), két feltárásra építve: az eredeti Excel három munkalapjának cellaszintű kiíratására és egy öntészeti/szerszámgyártási árazási kutatásra (DFMA, NADCA, HotFlo DC-CALC + nyolc bérgyártói forrás konvergenciája). A terv: [12. terv](2026-09-05-v4-12-ajanlati-lap.md).

A kör kiindulópontja két mérés. Az első: a „Csaba" lap MINDEN számolt cellája (`S T W X Y Z AB`) **ugyanazzal a `calcQuote`-tal áll elő, amit a v4 ma használ** — csak más beállításokkal (355 HUF/EUR, 3,57 €/kg MPB, Agrati). Új árképlet tehát nem kell; ami hiányzik, az több sor, fej-szintű beállítás és tárolás. A második: a munkafüzet **három különböző €-árfolyamot** (355 / 370 / 380) és **két MPB-t** (3,57 / 3,00) használ egyszerre, tehát ugyanaz a darab más lapon más árat ad. Ez a kör mindkettőre válaszol.

**69. Az ajánlati lap MEGÉPÜL — ez NEM a 66. döntésben elvetett modul.** A 66. az „Ajánlatok" Quotation-PDF **nyilvántartását** zárta ki (~25 mezős `QuoteDialog`, angol A4 PDF-sablon, `A20…` ajánlatszám-generátor, lomtár, duplikálás), és a bizonyítéka az volt, hogy négy hónap alatt **nulla** `quote` rekord született. Az a bizonyíték arra a funkcióra állt. Ami most épül, az más entitás: a tulajdonos által ténylegesen vezetett **kalkulációs munkalap** — egy fej (vevő, dátum, közös árazási paraméterek) és több tételsor (rajzszám, megnevezés, fészek, anyag, súly, ciklusidő, éves mennyiség, gép), soronként számolt anyagárral, öntési munkadíjjal, utómunkával, bevonattal, darabárral és a **külön tételként kezelt szerszámárral**. Ennek van valós használója: maga az Excel, két élő sorral.
   **A 66. döntés maradéka ÁLL:** ajánlat-PDF nem épül (a `quote` sablonfajta és a `templateRender.ts:224` szándékosan hiányzó betöltője marad, zárva bukik), ajánlatszám nem generálódik (az 50. döntés sorszám-készlete NEM bővül) — a `quotes.number` oszlop **szabad szöveges „Hivatkozás" mezővé** válik, hogy a Wordben kiküldött ajánlat azonosítója beköthető legyen. Ajánlat → rendelés konverzió és ajánlat-duplikálás nincs; a SOR másolása van (a két valós Excel-sor ugyanaz a termék két súllyal — ez a tényleges igény).
   **Séma nem változik.** A `quotes` tábla, az `items` és a `calc` JSON-oszlop, az `AUDIT_ENTITY_TYPES` `'quote'` eleme és a generált kontraktus mind kész; a CRUD a gyárral megy (19. döntés), amiből a verzióellenőrzés, az audit, a lomtár és az SSE ingyen jön. Nulla migráció, nulla kontraktus-újragenerálás.

**70. A fej hordozza a KÖZÖS paramétereket, és a mentés FAGYASZT.** Az ajánlat egy adott PILLANAT ára. A `quotes.calc` JSON-ba az árfolyam, az MPB, a leégés, az engusz-arány, a műszakóra/nap és a **teljes gép-tábla** kerül; a sorok a termék-adatokat a választás pillanatában **másolják** a törzsből (a `customer_name_snapshot` idiómája). Következmény, kimondva: a tavalyi ajánlat mai megnyitása **ugyanazt a számot** mutatja, amit kiküldtünk — akkor is, ha közben a terméktörzs, az árlista vagy a kalkulátor eszköz-beállítása változott; és két kolléga ugyanazt az ajánlatot ugyanazon az áron látja. A számolt oszlopok (anyagár, munkadíj, darabár, szerszámár-összeg, éves számok) **nem tárolódnak** — a `calcQuoteSheet` adja őket olvasáskor a fagyasztott fejjel, ahogy az `ArakPage` is élőben számol; két igazság így nem születhet.
   **Ez oldja fel az Excel három árfolyamát.** A terv nem választ „helyes" árfolyamot (a `quoteCalc.test.ts` Excel-horgonyát nem szabad elmozdítani a defaultok átírásával) — ajánlatonként EGYET kényszerít ki, és kiírja a lapra. A `localStorage`-beli kalkulátor-beállítás (68. döntés YAGNI-pontja) marad, de **egyetlen szerepe** az ÚJ ajánlat kezdőértéke; mentett ajánlaton soha nem hat. A `quotes.mpb TEXT` oszlop **használatlan marad** (a v4 nem írja és nem olvassa), és a sémában `ponytail:` komment mondja ki, miért: az MPB a `calc`-ban él számként, a többi fej-paraméterrel együtt fagyasztva — két helyen tárolva elcsúszna.

**71. A szerszámár a BONTÁS ÖSSZEGE, és külön tétel marad.** A mai Excel `G2 = J2 + L2` — a `Csúszka` (M) és a `Melegcsat.` (N) oszlop **létezik, de a képlet nem használja**. Ma mindkettő üres, ezért nem hazudik; amint valaki kitölti, a szerszámár **némán alulmarad**. Ezt nem replikáljuk: a szerszámár a tömb/acél + megmunkálás + csúszka + melegcsatorna + **próbaöntés** összege. (A próbaöntés az EGYETLEN tétel, amit a kutatás alapján az Excel oszlopain felül veszünk fel — öt független forrás és a NADCA szerszám-fejezete is külön tételként ajánlja, és valós, számlázható esemény. A tervezés/mérnökóra, polírozás, méretjegyzőkönyv és módosítási keret nem jön: ebben az üzemben a megmunkálás-tétel fedi őket.) **Az Excel-invariáns megmarad:** üres M és N mellett 4000 + 4500 = 8500 €.
   **Amortizáció nincs.** A szerszám külön tétel, ahogy ma is — ez a vevő-tulajdonú szerszám nemzetközi normája és a tisztább út. A darabárba építve a kritikus kérdés az osztó, és a szaksajtó egyértelmű: a ténylegesen lehívott, nem a prognosztizált mennyiség (60 e USD / 3 M db = 0,02 USD/db, de 500 e db lehívásnál 0,12 — hatszoros). Erre nincs mérésünk, tehát rejtett kockázat lenne. Kijelzett (tájékoztató) amortizáció sem épül most: nulla hívója lenne.

**72. A `C23` Excel-hibát NEM replikáljuk, és a felület segít észrevenni.** A „db ár kalkulátor" `C23` cellája a gép-hivatkozásokat **felcseréli** (`Műanyag→L7` = 90, `Idra→L6` = 130), így Idránál 4,3919 €/100 db-ot ad, miközben ugyanazon a lapon a `H3` összesítő 3,0405-öt. A v4 a helyeset (`H3`) követi — ma is (`quoteCalc.ts:112`, teszt `quoteCalc.test.ts:29`). **Kimondva, mert könnyű hibajelentés lesz belőle:** aki „az Excel szerint" ellenőrzi majd a v4-et, a `C23`-nál más számot kap. A felület úgy véd, hogy a **gép-választó mellett KIÍRJA a használt lövésárat** („Agrati · 110 HUF/lövés") — a Csaba-lap `AA` oszlopának soronként kézzel írt HUF-ját gép-NÉV váltja fel, egy helyen javítható lövésárral; az eredmény azonos.
   **Ide tartozik a ciklusidő-figyelmeztetés is.** A lövésár egy **névleges 20 s-os ciklusidőn** rögzített óradíj — ez az Excelből bizonyított (a gép-tábla `O` oszlopa `=L6*(60/$C$9)*60`, és `C9 = 20`). A darabár-munkadíj szándékosan nem használja a ciklusidőt (66. döntés, teszt őrzi), de ha a valós ciklusidő a névlegestől ±25%-nál jobban eltér, a lövésár-alapú munkadíj félrevisz: hosszú ciklusú darabot alulárazunk. A lap ezt **jelzi és kiírja a származtatott óradíjat — az árat NEM változtatja**. Gépóra-alapú átárazás (`óradíj × ciklusidő ÷ fészek`, az iparági alapképlet) NEM épül: az a tulajdonos árazási gyakorlatát írná át, és egy második, karbantartandó árazási modell lenne.

**73. Jogosultság: a `price-lists` sor újrahasználva; nyomtatás továbbra sincs.** Nem születik `quotes` mátrix-sor. Az ajánlat a vevői darabár, a gépek lövésára, a leégés-arány és az árfolyam — **pontosan ugyanaz a kereskedelmi know-how**, amit a `price-lists` sor véd; a sor címkéje már ma is „Árazás", a súgója „…és a darabár-kalkulátor", és az `/arajanlat` nav-bejegyzésen a `resource: 'price-lists'` **már ott van** (`navigation.ts:181`). Egy külön sor olyan kapcsoló lenne, amit senki nem állítana másra, mint a szomszédját (a 68. döntés YAGNI-pontja ezt már egyszer kimondta). **A kemény szabály teljesül:** operátor `none`, megtekintő `none`, és a nav-bejegyzésen ott a `resource` — az `/arajanlat/:id` mélylink a `SablonSzerkesztoPage` mintájára ugyanezt a jogot kapja. **A `SSE_TYPE_RESOURCE`-ba `quotes: 'price-lists'` bejegyzés KELL** (`apps/api/src/lib/permissions.ts`): nélküle a `broadcast('quotes')` az ismeretlen ágra esne, és csak az admin kapná meg — nem jogosultsági rés (zárva bukik), de néma nem-frissülés igen.
   **Nyomtatás: a 66. döntés áll, és a felnyitás útja rögzítve.** Ajánlat-PDF nem épül. Ha a tulajdonos később kéri, a munka **egyetlen feladat**, séma-változás nélkül: a `quote` sablonfajta a katalógusban van, a `KIND_READS` jog-sora megvan (`templateRender.ts:213`), a betöltő szándékos hiánya (`:224`) a helyére kerül, és a Quotation-fejléc **négy oszlopa a `quotes` táblában MÁR LÉTEZIK** (`validity_days`, `moq`, `incoterms`, `payment_terms`) — akkor kell kitölteni őket, nem előbb. **Most azért nem épülnek be mezőként, mert nincs fogyasztójuk:** az ajánlat Wordben megy ki, tehát itt bekérve Wordben ÚJRA begépelendők lennének — pontosan az a hiba, amit a `KalkulatorPage.tsx:9–11` már egyszer kizárt („egy pénzügyi mező, ami némán elnyeli az adatot, rosszabb, mint a hiánya").

**Elutasítva a kutatásból, indokkal (2026-09-05):** gépóra-alapú átárazás (72. döntés); szerszám-amortizáció a darabárba (71.); az anyagveszteség kettébontása leégés%-ra és újraolvasztási €/kg-ra (a 6% egy számban fedi, és a `burnRate` már ma is állítható — a források 5–10%-os sávot adnak, a 6% ennek az alsó széle, ez **mérendő, nem feltételezendő**); selejtráta, kézi sorjázás, minőségellenőrzés, csomagolás és logisztika külön tételként (mind az utómunka €/db mezőben van benne, vagy EXW-nél nem a mi költségünk — külön oszloponként egy-egy örökké üres mező születne); külön rezsi-% (a források egybehangzóak: **vagy** az óradíjban, **vagy** külön %-ban, de nem mindkettő — nálunk a lövésárban van, külön % néma dupla terhelés lenne); a DC-CALC ERP-fele (kemenceteljesítmény, hőtartalom, szerszám-előmelegítési lövésszám, raktár-m³/hó, készletkamat, vevői fizetési késedelem kamata, értékesítési rezsi, mozgatási költség) — 65 mezőnyi mérnöki szimuláció és ERP-terület, egy kisüzemben kitölthetetlen; szerszám-élettartam alapú automatikus amortizáció (nincs mérésünk a lövésszámról — a `spru_weight` 1/102-es kitöltöttsége mutatja, mennyire nincs); alkalom-alapú költségek darabárra osztva (felrakási díj 140 €/alkalom, fuvar 263 €/alkalom — a mennyiség ismerete nélkül nem oszthatók, a Word-ajánlatba írandók).

**Elfogadott YAGNI-feltételezések (2026-09-05):** ajánlat-lista szűrő-sáv, lapozás és export nem épül (a `crudFactory` `?q=`-ja és a rendezés jár hozzá; a várható darabszám évi néhány); az ajánlat MPB-je és a `price_lists.mpbEurPerKg` **soha nem kötődik össze** — a mérés szerint a Csaba lap `AG1 = 3,57` a `current_mp_eur_per_kg` (aktuális piaci anyagár), NEM a `mpb_eur_per_kg` (3,00 szerződéses bázis); a vevő kiválasztása a `currentMpEurPerKg`-t **javasolja** felülírható mezőben, automatikus olvasás rossz számot adna; a Kalkulátor és az ajánlati lap közt nincs automatikus átvitel (az utómunka €/db kézzel írandó át — pontosan úgy, ahogy ma az Excel `U8` cellájában, ahol a 0,11695906… kézzel kerekítve 0,117-ként áll; ha zavaróvá válik, a sor `postProcessEur` mezője `operations[]` tömbbé nyílik, és a meglévő `postProcessPieceEur` fut rajta soronként); a termék-előtöltés **javaslat, nem zár** (a 102-ből 77 termék teljes = 75%; a hiányzó mező ÜRESEN marad, nem nullázódik — a két valós Excel-sor ugyanaz a rajzszám két súllyal, tehát a sor azonossága sem lehet a rajzszám); a mentés kifejezett „Mentés" gombbal megy, nem billentyűnként (az `ArakPage` MP-mezőjétől eltérően: ott egy szám élt egy soron, itt egy egész tábla, és a billentyűnkénti PATCH egy pénzügyi dokumentumon zajos audit-nyomot és felesleges ütközés-esélyt szülne).

---

## 10. kör — a tulajdonos három árazási opciója (74–76)

A 9. kör négy nyitott kérdést tett fel a tulajdonosnak az ajánlati lap árazásáról; 2026-09-05-én mind a négyre válaszolt. A válaszok SZÓ SZERINT, mert kettőnél eltért az ajánlásomtól, és az ő megfogalmazása a mérvadó:

1. Haszonkulcs: „**Igen, ajánlat-szinten**".
2. Szerszám: „**Lehetőséget szeretnék hogy a darabárba beépíthessem. Egy kitöltési opciót**".
3. MOQ / felrakási díj: „**Az kis mennyiség vagy minta esetén keletkező felrakási díj. opciót szeretnék rá hogy az árajánlatba bekerülhessen**".
4. Próbaöntés (T0/T1): „**Külön tétel — maradjon a mező**" (a 71. döntésben már így épült meg; nincs teendő).

A leégés 6%-áról a tulajdonos nem döntött: marad 6%, ajánlatonként felülírható (a 9. kör elutasítási listája áll).

**A kör közös állítása, mind a három opcióra: az ALAPÉRTÉK a mai viselkedés.** `marginRate = 0`, `toolInPiecePrice = false`, `setupFeeEur = 0`. Ez nem kényelem, hanem a 70. döntés (fagyasztás) következménye: egy MÁR KIADOTT ajánlat `calc` blobjában és `items` sorain ezek a mezők nincsenek ott, tehát a defaultjuk dönti el, változik-e a száma. A `parseQuoteHead` a hiányzó fej-mezőt 0-ra, a `quoteRowSchema` a hiányzó sor-mezőt `false`/0-ra ejti, és mind a kettőt teszt köti le — ahogy a „Csaba"-lap 13 Excel-invariánsa és a két valós sor (`S2 = 0,0151368`, `T2 = 0,03873239436619718`, `W2 = 0,05386919436619718`, `S3 = 0,04086936`, `W3 = 0,07960175436619718`) is változatlan maradt.

**74. Haszonkulcs: AJÁNLAT-SZINTŰ fej-mező, és a lap kiírja az önköltséget ÉS az eladási árat.** A `quotes.calc` blobba `marginRate` kerül (tizedes tört, 0,15 = 15%), a mentéssel FAGYVA. A tábla „Önköltség €/db" és „Darabár €/db" oszlopa egymás mellett áll, az összesítő pedig „Éves önköltség / Éves fedezet / Éves árbevétel" hármast mutat — a fedezet így nem számolandó ki fejben. **A kulcs a TELJES önköltségre vetül**, a darabárba épített szerszám-hányadot is beleértve: egy darabár EGY kulccsal számolódik, mert két különböző haszonkulcs egy áron belül sem a vevőnek, sem a lapot ellenőrző kollégának nem magyarázható el. **A KÜLÖN tételként maradó szerszámárra viszont NEM vetül**: az a szerszámkészítő átmenő ára, amit a tulajdonos kézzel ír be, tehát a haszon már bele van árazva — a rávetítés néma dupla terhelés lenne. Mindkét szabályt a lap alja kimondja.

**75. Szerszám a darabárban: SORONKÉNTI kapcsoló + saját „elszámolási darabszám", ajánlat-szintű alapérték NÉLKÜL — és ez az ajánlásom ELLENÉBEN hozott döntés.** A 71. döntésben a szerszám-amortizációt kifejezetten elvetettem, két indokkal: a vevő-tulajdonú szerszám külön tételként a nemzetközi norma, és a szaksajtó egyértelmű abban, hogy az osztó a ténylegesen LEHÍVOTT, nem a prognosztizált mennyiség (60 e USD / 3 M db = 0,02 USD/db, de 500 e db lehívásnál 0,12 — hatszoros). Erre nincs mérésünk, tehát rejtett kockázatnak neveztem. **A tulajdonos ezt ismerve is a beépítést kérte, és az ő döntése a mérvadó: az árazási gyakorlat az övé, a kockázat is az övé, és a v4 nem tilthatja meg neki azt, amit a versenytársai megtesznek.** Amit a kockázat helyett kapunk: a lap MINDEN sornál kiírja, hogy a szerszámár be van építve, mennyi darabra oszlik, hány €/db-ot ad, és hogy külön tételként ezért NEM szerepel — a figyelmeztetéssel együtt, hogy a számítottnál kisebb lehívásnál a valós darabár-hányad a számított többszöröse lesz. A lap alja ajánlat-szinten is kimondja a módot, mert egy kiadott ajánlaton ez nem lehet kétséges.
   **Miért soronkénti és nem ajánlat-szintű:** a szerszám soronkénti tulajdonság — a két valós Excel-sor UGYANAZ a rajzszám KÉT külön szerszámmal. Egy ajánlat-szintű alapérték-mező egy két-soros lapon második igazság lenne (egy fej-kapcsoló, amit soronként felül lehet írni, és senki nem tudná, melyik a mérvadó). Ha az ajánlatok rutinszerűen tíznél több sorosak lesznek, egy fej-szintű alapérték egy mező és egy sor kód.
   **Egy néma pénzvesztést a mag zár:** ha a kapcsoló be van kapcsolva, de nincs sem elszámolási darabszám, sem éves mennyiség, akkor a beépítés NEM érvényesül — a szerszámár külön tételként marad, és a lap kiírja, hogy a kapcsoló nem hatott. Enélkül a 8500 € egyszerre tűnt volna el a darabárból és a külön tételből.

**76. Felrakási díj: ALKALOM-díj a fejen, a darabárba NEM vetül — mellette a MOQ, és ez is eltér az eredeti tervtől.** A `quotes.calc` blobba `setupFeeEur` kerül (€/alkalom, 0 = nincs az ajánlatban), a fejre fagyva; a `quotes.moq` szabad szöveges oszlop pedig végre megjelenik a felületen. **A díj a darabárban és az éves árbevételben SINCS benne**, és a lap ezt ki is írja: a tulajdonos „alkalom"-ról beszélt, a v3 füzet is 140 €/alkalom-ot ír, darabra osztani pedig csak egy alkalmankénti mennyiséggel lehetne, amit nem mérünk — ezt a 9. kör elutasítási listája már egyszer kimondta, és ez a döntés NEM vonja vissza. Külön be/ki kapcsoló sincs: a kitöltött mező maga az opció, az üres mező a „nincs".
   **A MOQ megjelenítése eltér a 73. döntéstől, indokkal.** A 73. azt mondta ki, hogy a `validity_days`, `moq`, `incoterms` és `payment_terms` oszlop azért nem épül be mezőként, mert nincs fogyasztójuk — az ajánlat Wordben megy ki, tehát itt bekérve Wordben ÚJRA begépelendők lennének. A `moq`-nak MOST lett fogyasztója: a felrakási díj feltétele maga a kis mennyiség, tehát a díj mellett a küszöb nélkül félmondat marad. A másik három oszlop továbbra sem épül be, és a MOQ is szabad szöveg és opcionális — nem kényszerít.

**Elutasítva ebben a körben, indokkal (2026-09-05):** haszonkulcs a KÜLÖN tételként számlázott szerszámárra (átmenő szállítói ár, a haszon már benne van — 74.); soronkénti haszonkulcs (a tulajdonos szó szerint ajánlat-szintet kért, és egy sor-szintű kulcs a fej-szintűvel együtt két igazság lenne); ajánlat-szintű alapérték a szerszám-beépítés kapcsolójához (75.); a felrakási díj darabárra vetítése (76., és a 9. kör listája); a `validity_days`, `incoterms`, `payment_terms` oszlopok megjelenítése (a 73. döntés áll: nincs fogyasztójuk); külön be/ki kapcsoló a felrakási díjhoz (a 0 érték maga a kapcsoló); a leégés 6%-ának bármilyen mozdítása (a tulajdonos nem döntött róla).

---

## Rögzített kitettség — felhasználó által jóváhagyva

**K1. A kioszk-állapot végpont munkamenet nélkül él.** A `GET /api/v1/attendance/kiosk` a LAN-on bárkinek kiadja az aktív dolgozók nevét, a MAI be/ki időbélyegeit és a jóváhagyott-szabadság jelzőt — ennyi kell a kioszk-rácshoz, és a tablet nem nyit munkamenetet. Szűkítések, amik NEM szivárognak: csak aktív dolgozó, csak a mai nap, csak jóváhagyott szabadság. Olcsó jövőbeli keményítés, ha a LAN megbízhatósága megszűnik: config-kapuzott kioszk-fejléc-token vagy IP-allowlist. *A kitettség tudatos és a felhasználó által JÓVÁHAGYOTT — 2026-08-30, "jó így". A belső üzemi hálózaton ennyi adat kifér; jelszó, PIN és bér nem érintett. Ha a hálózat megbízhatósága valaha megszűnik, az olcsó keményítés a config-kapuzott kioszk-token.*

## Ami továbbra sincs lefedve

A harmadik kör rés-listája a mérvadó (az első kettőé ebbe beleolvadt). Ezek a tervekben külön feladatként szerepelnek:

1. `apps/api/src/index.ts` / `buildApp` továbbra sincs, és most már NYOLC mag hivatkozik rá. Ide kell a teljes regisztrációs sorrend (genReqId → errorHandler → requestContext → authPlugin → route-ok → processGuards → listen) ÉS a mostani nyolc új route-modul bekötése: `attendanceRoutes`, `leaveRoutes`, `attendanceExportRoutes`, `auditLogRoutes`, `trashRoutes`, `eventsRoutes`, `backupRoutes`, `pdfRoutes`, plusz a `registerCrudRoutes` hívások és a `startBackupScheduler` / `startTrashCleanup` indítása.
2. Statikus SPA-kiszolgálás és `setNotFoundHandler` (rés 10.) — érintetlen. Az `apiNotFoundHandler` továbbra is egy nem létező modulra vár, tehát a runbook 7. pontja (prod-szerű futtatás) blokkolva marad.
3. A `crudFactory`-nak EGYETLEN tényleges hívása sincs. Nincs `orders.ts`, `customers.ts`, `products.ts`, `deliveryNotes.ts` — a 22 új tábla egyikéhez sem tartozik route. Emiatt a `registerTrashable` regisztrációk, az SSE-típusnevek és a `permissions` szerep-mátrix mind elméletben állnak; a lomtár visszaállítása például ma egyetlen entitástípusra sem működne az `attendancePunch`-on kívül.
4. A szerződés-generálás nincs átvezetve a teljes sémára: a `generate-contracts.ts` és a `packages/contracts/src/generated/schema.ts` a váz hét táblájára készült, a `CONTRACT_NAMES` viszont már 29 bejegyzést ígér. A generátor lefuttatása, a `--check` CI-kapu újra-zöldítése és az `ORDER_STATUSES`-ből `.catch()` NÉLKÜL képzett státusz-séma mind hiányzik.
5. `GET /attendance/kiosk`, `POST /attendance/offline-punch`, `GET|PUT /settings/:kulcs` és `GET /users` — négy végpont, amit a jelenlét-UI hív, és egyik magban sincs meg (ld. konfliktus 5.).
6. A kliens-oldali összeszerelés hiányzik: `startSse()`-t senki nem hívja (az `AuthGate` mögött kellene, hitelesítés után), a `useSseStatus()`-t senki nem rendereli (a spec fejléc-jelzője), és az `UtkozesDialog`-ot senki nem szereli fel az `AppRoot`-ba. Három kész modul, nulla belépési pont — az SSE ma egyetlen böngészőben sem kapcsolódna.
7. Adatintegritás futásidőben (rés 17.): a `*_raw` oszlopok bekerültek a sémába, de a válaszokba `_integrity` mezőt fűző réteg és a UI sárga cellája + tooltipje továbbra sincs. Az ETL `parseDecimal`-je így olyan oszlopokba ír, amiket senki nem olvas ki.
8. Hiányzó UI-képernyők a kész backendekhez: Lomtár (`/beallitasok/lomtar` szerepel a navigációban), Mentett fájlok (`/beallitasok/mentett`), Sablonok (`/beallitasok/sablonok`). A Változásnaplónak még navigációs bejegyzése sincs, pedig `GET /api/v1/audit-log` végpontja és magyar címkéi elkészültek.
9. A Beállítások UI csak a Munkanaptárt fedi le (`MunkanaptarPage`). Az `attendance-settings` pótlék-mezői ott szerkeszthetők, de a többi `app_settings` kulcsnak (ha lesz) nincs mintája, és a Beállítások-route jogosultsági szabálya sincs kimondva.
10. `DEV_AUTH_BYPASS` szerveroldali futásidejű viselkedése (rés 18.): a 30 másodpercenkénti WARN naplósor hiányzik. A kliensoldali párja (`DevBypassBanner` + `VITE_DEV_AUTH_BYPASS`) elkészült, a szerveroldali ismétlődő figyelmeztetés nem.
11. `materialConsolidationEnabled` továbbra sem szerepel az `AppConfig`-ban (rés 22.), és a hozzá tartozó napi anyagkönyvelési háttérfolyamat is gazdátlan — a `MATERIAL_CONSOLIDATION_ENABLED` env-kulcsnak nincs olvasója.
12. Az ETL és a végleges séma egyezését senki nem ellenőrizte. A `migrate-v1.ts` `PLANS` tömbje most már kap cél-táblákat, de a mezőnevek ↔ a 29 táblás `schema.ts` egyezése (különösen a `customer_id` + `customer_name_snapshot` csere, az `orders.product_id NOT NULL` és a TEXT→szám konverziók `*_raw` párjai) csak a 13. lépés utáni első `--dry-run`-on derül ki.
13. A jelenlét PATCH válaszalakja nem a lista sorának alakja: az `attendance.ts` PATCH-je a nyers `punch` sort adja vissza (`after`), a `NapiListaPage` viszont `AttendanceListItem`-et vár (`employeeName`, `durationMinutes`, `dayTotalMinutes`, `open`, `openTooLong`). Az `onSettled` invalidálás elfedi, de az optimista frissítés utáni pillanatban hiányos sor kerül a gyorsítótárba.
14. Nincs végpont-szintű teszt a 428/409 párra. A `concurrency.test.ts` a függvényt méri, a `crudFactory`-nak és a jelenlét-route-oknak viszont nincs olyan tesztje, ami HTTP-szinten bizonyítaná, hogy a fejléc nélküli PATCH 428-at, az elavult fejléc 409-et ad a `current` mezővel — pedig pont ez a mező hiányzik ma a borítékból (konfliktus 1.).

---

## Megvalósítási sorrend

A harmadik kör sorrendje a mérvadó — ez veszi figyelembe a teljes sémát és a jelenlétet is:

1. 1. Config-mag TELJESEN (config.ts, version.ts, .env.example, vite.config.ts, vitest-configok) + a hiányzó eszközlánc (ESLint-szabályok, typecheck, gyökér npm-szkriptek, drizzle.config.ts). A négy névütközés (env/nodeEnv, timezone/timeZone, pdfEngine feloldott szemantika + pdfEngineRequested, jwtSecret tulajdonos) ITT javítandó, plusz a hiányzó `materialConsolidationEnabled` mező. Végállapot: `npm run doctor` kiírja a feloldott configot (DB-blokk nélkül), `lint` és `typecheck` zöld.
2. 2. Az EGYESÍTETT `errors.ts`: a hibakezelés-mag taxonómiája + a guardoknak megírt `sendError`-burkoló + `PRECONDITION_REQUIRED → 428` (a `PRECONDITION` visszaáll 412-re) + a boríték `current` mezője (`AppErrorOptions.current`, `toEnvelope` kiadja). Utána `requestContext.ts`, `errorHandler.ts`, `processGuards.ts`. A `current` MOST kerül be, nem a konkurencia-lépésben: utólag minden 409-es ág átírandó lenne. Végállapot: `errors.test.ts` és `errorHandler.test.ts` zöld csupasz Fastify-példányon.
3. 3. `schema.ts` VÁZ-SZELETE (users … leave_requests, bájtazonos a db-migracio magéval) + `0000_vaz.sql` + `meta/_journal.json` + `scripts/generate-contracts.ts` + a `packages/contracts` csomag, aminek az `index.ts`-e a generált sémákat ÉS a kézzel írt calc-modulokat exportálja. Innen jön a `USER_ROLES`/`UserRole` és a `PUNCH_SOURCES` — az `authPlugin` és az `attendance.ts` saját unionjai innentől tilosak. Végállapot: `generate-contracts --check` zöld, `schema.test.ts` zöld.
4. 4. Jelenlét-számítómag a contracts csomagon belül (`workCalendar.ts`, `attendanceCalc.ts`), a `Punch`/`PunchSource` a 3. lépés generált sémájából származtatva (`type Punch = AttendancePunch`), nem újradeklarálva. Tiszta függvények, se szerver, se DB. Végállapot: 27 teszt zöld, TZ-független.
5. 5. `connection.ts` + `migrate.ts` (`inspectMigrations(sqlite, dir = config.migrationsDir)`). Végállapot: a háromirányú drift-ellenőrzés bizonyítottan buktat árva és hiányzó migrációs fájlra.
6. 6. `passwords.ts` + `lockout.ts`. A `userId + IP` páros kulcs, a 20-dolgozós zárolási teszt szerver nélkül lefut. Végállapot: `lockout.test.ts` zöld (a hatodik HELYES PIN nem kap 429-et).
7. 7. `bootstrap.ts`: adatmappa → mentés → migráció → első admin → önteszt. A `jwtSecret` a configból jön, a bootstrap visszatérési típusából kikerül. Végállapot: migrált adatbázis seedelt adminnal, `npm run doctor` már a DB-blokkot is kiírja.
8. 8. `index.ts` / `buildApp` + `authPlugin.ts` + health/clientError route-ok + a statikus SPA-kiszolgáló modul. A regisztrációs sorrend ITT rögzül, mert immár nyolc mag hivatkozik rá. A `/ready` a `runSelfTest()`-ből dolgozik (db, migrations, admin, dataDir, backupDir) + a route saját `pdf` blokkja; a hiányzó PDF DEGRADÁL (8. döntés), a `clientError` az `checkIpFlood`-ot hívja (16. döntés). Végállapot: `npm run dev:api` fut, `/api/v1/health` és `/ready` válaszol.
9. 9. `authGuards.ts` + `auth.ts` route-ok. Végállapot: parancssorból végigmegy a belépés → `/auth/me` → kilépés kör.
10. 10. `attendancePunch.ts` route (kioszk, session nélkül, PIN-nel). Végállapot: curl-lel rögzíthető egy be- és egy kilépés, a részleges unique index adja a 409-et.
11. 11. Dizájn-shell: tokens.css, density.css, main.css, tailwind.config, `src/version.ts`, `navigation.ts`, AppShell/AppSidebar/TopBar/RequireRole — DE az `AppRoot.tsx`, `main.tsx` és `queryClient.ts` a frontend-api VÁLTOZATÁVAL (azok a dizájn-shell fájljainak bővítései: `data-testid="toaster"`, rendszer-sávok, globális `mutationCache.onError`). Backendtől nem függ, a 8–10. lépéssel párhuzamosan haladhat. Végállapot: `AppRoot.test.tsx` zöld backend nélkül.
12. 12. Frontend API-kliens és az első végponttól végpontig futó út: `src/lib/config.ts`, `apiFetch` (a `current` mezővel), `errorToToast`, `sessionWatch`, `auth.tsx`, `AuthGate`, `PinLoginScreen`, `ConnectionBanner` (az EGYETLEN kapcsolat-figyelő), `DevBypassBanner`, `KioszkPinPad`. Végállapot: belépés → kioszk → PIN → rögzítés → látható visszajelzés.
13. 13. A TELJES séma: a maradék 22 tábla a `schema.ts`-be, `0001_torzsadat_termeles_sablonok.sql`, a `CONTRACT_NAMES` 29 bejegyzése, az `AUDIT_ENTITY_TYPES` három új eleme, a szerződések újragenerálása. Előrébb nem mehet (a váz-út enélkül is fut), később viszont nem szabad: a következő lépés `auditLabels.ts`-e TELJES `Record`-ot vár a 24 elemű készletre, tehát a 21 elemű váz-készlettel le sem fordul. Végállapot: `migrations.test.ts` zöld, mind a hét DB-kényszer bizonyítottan buktat.
14. 14. Audit + lomtár + sorszám: `auditLabels.ts`, `auditService.ts` (`recordAudit`, `diffChanges`, `auditActorFrom`, `systemActor`), `trashService.ts` (`moveToTrash`, `restoreFromTrash`, `purgeExpiredTrash`, `startTrashCleanup`), `sequenceService.ts`, `GET /audit-log`, `/trash` route-ok — a `POST /audit-log/prune` NÉLKÜL. Az audit megy elsőnek a gazdátlan szolgáltatások közül, mert audit-írás nélkül adatot sem írunk: ha ez utólag kerülne be, minden addigi mutáló ág átírandó. Végállapot: `auditService.test.ts`, `trashService.test.ts`, `sequenceService.test.ts` zöld.
15. 15. Konkurencia + SSE + a mutáló adatréteg, ebben a sorrendben: `concurrency.ts` (428/409, `current`) → `sseBroadcaster.ts` + `GET /events` → `crudFactory.ts` (ez mind a kettőt, plusz a 14. lépést használja). Elfogadási teszt: EGY valódi resource (`customers`) felregisztrálva, curl-lel végigjátszva a fejléc nélküli PATCH → 428 és az elavult fejléc → 409 + `current` kör.
16. 16. A többi resource felregisztrálása a gyárral (orders, products, delivery-notes, inventory, machines, materials, tools, quotes, templates, messages …), `redactOutput`-tal a `users`-re. Innen van `GET /users`, ami a jelenlét-UI dolgozó-választójának kell. Végállapot: minden entitáshoz működik a lista/olvasás/írás/lomtár + SSE.
17. 17. Jelenlét backend: `appSettings.ts`, `attendance.ts`, `leave.ts`, `attendanceExport.ts` — a kézi `safeParse`-blokkok nélkül, `z.enum(PUNCH_SOURCES)`-szal, `broadcast`-tal minden mutáció után, ÉS a három hiányzó végponttal: `GET /attendance/kiosk`, `POST /attendance/offline-punch` (requireAuth mögött, PIN nélkül, `kiosk-offline` forrással), `GET|PUT /settings/:kulcs` (adminjog). Végállapot: curl-lel felvehető, javítható és törölhető egy sáv, lekérdezhető a havi ív és az Excel-export.
18. 18. Jelenlét UI és az offline sor: Kioszk-rács, Napi lista, Havi ív, Szabadságok, Munkanaptár. Ebben a lépésben történik meg a kliens-oldali összeszerelés is: `startSse()` az AuthGate mögött, `UtkozesDialog` és az SSE-jelző a shellbe, az `offlineQueue` rákötése az EGY kapcsolat-figyelőre (saját ping, dev-kapcsoló és a második offline sáv törlésével), a Szabadságok elbírálásának átállítása a `useUpdate`-re (verziófejléc), és a lokális `errorToToast`-hívások kivezetése a globális kezelő javára. Legvégül, mert ez az egyetlen rész, ami minden alatta lévő réteget egyszerre használ.
19. 19. Mentés-ütemező és PDF: `cron.ts`, `backupService.ts`, `backupScheduler.ts`, `/backup/*` route-ok, a `/ready` `backupDir` blokkjának kiegészítése (`lastBackup`, `consecutiveFailures`, 2 hiba → degraded), majd a `POST /generate-pdf` a SZERVER-oldali sablon-kitöltéssel (`document_templates` + `template_bindings` feloldás `customer > product > default`) és az `allocateSequence`-szel egy tranzakcióban. Végállapot: a sablonrendszernek és a sorszám-foglalásnak végre van hívója.
20. 20. ETL: `scripts/etl/convert.ts`, `inspect.ts`, `report.ts`, `migrate-v1.ts` — a `--forras` és `--migraciok` alapértéke a configból. Szándékosan az utolsó előtti: semmit nem ír ki, amíg az élesítési kapu át nem enged. Végállapot: `--dry-run` a júliusi másolaton, riporttal, a mezőnevek ↔ 29 táblás séma egyezésének bizonyításával.
21. 21. A maradék felületek a már kész backendekre: Lomtár, Változásnapló (navigációs bejegyzéssel együtt), Mentett fájlok, Sablonok, valamint az `_integrity` mező + a sárga cella és tooltip. Ezek egyenként élesíthetők, egyik sem blokkolja a többit.

