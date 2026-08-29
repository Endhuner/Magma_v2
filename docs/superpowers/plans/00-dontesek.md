# Kötelező döntések — a v4 váz építése előtt

**Dátum:** 2026-08-29 · Kiegészítés a [váz + jelenlét tervhez](../specs/2026-08-29-produktivpro-v4-vaz-jelenlet-design.md) és a [futtatási dokumentumhoz](../specs/2026-08-29-produktivpro-v4-futtatas-es-hibakiszures.md)

Hét, egymástól függetlenül dolgozó szerző készítette el a váz technikai magjait (a kimenetük a [`blocks/`](blocks/README.md) mappában van). Egy nyolcadik átvizsgálta, hol mondanak ellent egymásnak — **16 ellentmondást** talált. Az alábbi döntések kötelezőek: a `blocks/` referencia-kódot ezekkel kell összeegyeztetni, mielőtt bármelyik fájl a repóba kerül.

Négy ellentmondás a **tervdokumentumokban** volt, nem a kódban — azokat már javítottam a specekben; itt a döntés indoklása szerepel.

---

## Összefoglaló

| # | Miről | Döntés |
|---|---|---|
| 1 | `errors.ts` két paradigmája | A dobás-alapú taxonómia nyer; a `sendError` megmarad, de csak burkolóként |
| 2 | Verzióellenőrzés státuszkódja | Új kód: `PRECONDITION_REQUIRED → 428`; a 412 marad üzleti előfeltételre |
| 3 | Config mezőnevek | A config a névadó, de a `pdfEngine` MINDIG a feloldott érték |
| 4 | JWT-titok tulajdonosa | A config oldja fel, nem a bootstrap |
| 5 | Migrációs állapot lekérdezése | `inspectMigrations(sqlite, dir?)` nyer |
| 6 | Migrációs mappa alapértéke | `config.migrationsDir` az egyetlen forrás |
| 7 | A `/ready` alakja | A spec mintája nyer: `db, migrations, admin, backupDir, pdf` |
| 8 | Degradál-e a hiányzó PDF? | **Igen** — a prózai szabály nyer, a minta-JSON hibás volt *(a specben javítva)* |
| 9 | PORT alapértéke | **5050** — a 80 a konténer-világ maradványa *(a specben javítva)* |
| 10 | Kioszk-zárolás kulcsa | **`userId` + IP páros** — mindkét egyoldalú kulcs támadható *(a specben javítva)* |
| 11 | `source` értékkészlete | Négy érték, a `kiosk-offline`-nal együtt *(a specben javítva)* |
| 12 | A `contracts` csomag „generált" hatóköre | Csak a `src/generated/` mappa |
| 13 | Két `version.ts` | Két fájl rendben, de EGY forrás: `apps/api/package.json` |
| 14 | Toaster smoke-teszt horgonya | A `<Toaster />` kötelezően kap `data-testid="toaster"`-t |
| 15 | Süti-beállítások forrása | Kizárólag `config.cookieSecure` + `config.sessionTtlSeconds` |
| 16 | Két IP-sebességkorlát | Egy implementáció: a `lockout.ts` `checkIpFlood`-ja |

---

## Részletek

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

### 12. A `contracts` csomag „generált" hatóköre

**Érintett:** váz-spec 2.2.1 ↔ jelenlét-mag ↔ db-migráció (a contracts csomag)

**A baj.** A 2.2.1 SZABÁLY szerint „a packages/contracts generált — kézzel nem szerkesztjük”, és a CI a fájlt diffeli. A jelenlét-mag viszont KÉT kézzel írt fájlt tesz ugyanebbe a csomagba (`workCalendar.ts`, `attendanceCalc.ts`), a db-mag `index.ts`-e pedig csak „a generált sémák újraexportálása” — vagyis a két kézzel írt modul a csomag belépési pontján keresztül elérhetetlen.

**Döntés.** A „generált, ne szerkeszd” szabály hatóköre pontosítandó: kizárólag a `packages/contracts/src/generated/` mappára vonatkozik, és a `generate-contracts --check` is csak ezt diffeli. A csomag `index.ts`-e a generált sémák MELLETT a `workCalendar` és `attendanceCalc` modult is újraexportálja — különben a frontend és a jelenlét-route-ok mély útvonalon importálnának, ami első átnevezéskor eltörik.

### 13. Két `version.ts`

**Érintett:** config (apps/api/src/version.ts) ↔ dizájn-shell (src/version.ts) ↔ futtatás-spec VITE_APP_VERSION

**A baj.** Két `APP_VERSION`, két forrás. A szerveroldali az `apps/api/package.json` version mezőjéből olvas, a kliensoldali a `vite.config` által injektált `VITE_APP_VERSION`-ből, amiről a spec annyit mond, hogy „a package.json version mezőjéből” — nincs megmondva, melyikből. Ha a gyökér és az `apps/api` package.json verziója elválik, a fejlécben más verzió látszik, mint amit a `/health` és a `/ready` visszaad, és a service worker cache-kulcsa is elcsúszik.

**Döntés.** Két version.ts fájl rendben van (két külön bundle), két version-FORRÁS nincs. Mindkettő az `apps/api/package.json` version mezőjét olvassa: a `vite.config.ts` innen injektálja a `VITE_APP_VERSION`-t. Az `apps/api/package.json` azért nyer a gyökér fölött, mert a config-mag helyesen jegyzi meg, hogy ez az egyetlen útvonal, ami dev és `dist` alatt is ugyanoda mutat. A verzió-emelés ezt az egy fájlt írja.

### 14. Toaster smoke-teszt horgonya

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

---

## Amit egyik mag sem fed le

Az illesztési vizsgálat 22 rést talált. Ezek a tervekben külön feladatként szerepelnek — itt a teljes lista, hogy egy se maradjon ki:

1. A TELJES SÉMA HIÁNYZIK — ez a legsúlyosabb rés. A váz-spec 1. fejezete kimondja: „Séma + migráció: TELJES — minden tábla, minden éles rekord átmigrálva”, a db-migráció-mag viszont csak hét váz-táblát ad (users, auditLog, trash, appSettings, documentSequences, attendancePunches, leaveRequests). Hiányzik: customers, products, orders, inventory_items, inventory_transactions, machines, materials, tools, delivery_notes, production_shifts, machine_maintenance, machine_planning_log, document_templates, template_bindings, quotes, messages. Következmény: az ETL-mag `PLANS` tömbjének nincs cél-táblája, tehát az etl-mag jelen állapotában nem futtatható.
2. A 3.2–3.5 séma-tisztítási döntéseknek nincs gazdája: `customer_id` + `customer_name_snapshot` a névoszlopok helyett, `orders.product_id NOT NULL`, a TEXT→real/integer oszlopkonverzió, a `document_templates` + `template_bindings` páros a `customer > product > default` feloldással, a `delivery_notes.linked_note_id` kölcsönös hivatkozás és az együttes törlés kikényszerítése, az `orderStatusSchema.catch('Felvéve')` eltávolítása, az egységesített audit entitás-enum.
3. Audit: a `recordAudit` szerveroldali író, a `GET /api/v1/audit-log` lapozott olvasó, és a szerverre költöztetett magyar címkék (`FIELD_LABELS`, `entityLabelFor`, `actionLabelFor`) egyik magban sincsenek. Külön hiányzik a doc2 kemény invariánsa: „az audit-írás hibája a fő műveletet is visszagörgeti (egy tranzakcióban)” — ehhez a mutáló adatréteg és az audit egyetlen tranzakcióban kell fusson.
4. Lomtár: a `trash` tábla létezik, a soft-delete/visszaállítás/30 napos ürítés nem. Hiányzik a `TRASH_RETENTION_DAYS` szerinti ürítő futás, annak auditálása és a `[trash] N rekord véglegesen törölve (>30 nap)` naplósor.
5. Mentés: a teljes backup-alrendszer gazdátlan — a Node-folyamaton belüli cron-ütemező (`BACKUP_CRON`, `BACKUP_ENABLED`), a `.backup()`-alapú mentéskészítés, a lista/letöltő route, a `BACKUP_RETENTION_DAYS` szerinti takarítás, a `checks.backupDir.lastBackup` mező, a „következő mentés” indulási naplósor, és a „2 egymást követő hiba → piros rendszer-sáv” számláló. A config csak az `isValidCron`-t adja, a migrációs mag csak a migráció ELŐTTI mentést.
6. SSE: a 2.2.4 pont resource-onkénti eseménytípusai, a szerveroldali kiadó, és a kliensoldali megosztott kapcsolat, ami `queryClient.invalidateQueries`-t hív. A dizájn-shell hivatkozik rá („az SSE-modul EZT importálja”), de senki nem írja meg. Ide tartozik a `connected/reconnecting/failed` állapot és a fejléc-jelző is.
7. Optimista konkurencia: a KÖTELEZŐ `If-Unmodified-Since`/verzió fejléc minden PATCH/PUT-on, a hiányzó fejléc → 428, az ütközés → 409 + a két verzió különbségét mutató dialógus. Egyik mag sem érinti, és a hibakódkészletben sincs 428-ra képződő kód.
8. Szerver-oldali listák: a `GET /api/v1/<resource>?q=&from=&to=&status=&sort=&limit=&offset=` → `{ items, total }` minta (2.2.3) és maga a mutáló adatréteg, ami a `withBusyRetry`-t használná. A hibakezelés-mag megírja a retry-t, de nincs réteg, ami hívja.
9. Az `apps/api/src/index.ts` / `buildApp` maga: NÉGY mag hivatkozik rá („a buildApp-ban egyszer, a route-ok ELŐTT”, „az index.ts így naplózza a configSummary-t”, „a Fastify létrehozása ELŐTT hívja a bootstrapet”, „`Fastify({ genReqId })`”), de egyik sem tulajdonosa. A regisztrációs sorrend (genReqId → errorHandler → requestContext → authPlugin → route-ok → processGuards → listen) sehol nincs egy fájlban rögzítve.
10. Statikus SPA-kiszolgálás: a `STATIC_DIR` alapján az index.html kiszolgálása és a `setNotFoundHandler` SPA-fallback. A hibakezelés-mag `apiNotFoundHandler`-je erre a modulra hivatkozik, de a modul nem létezik. Ez blokkolja a runbook 7. pontját (prod-szerű futtatás).
11. PDF: a `POST /api/v1/generate-pdf`, a szerveroldali sablon-kitöltés és renderelés, az 'off' módú 503 a telepítő paranccsal, a `PDF_ARCHIVE_DIR`-be írás és a válasz `warnings` mezője. A config detektálja a motort, a `/ready` jelenti — használni senki nem használja.
12. Jelenlét backend a punch-on túl: a sávok listázása/szerkesztése/törlése ID alapján (5.4 SZABÁLY), a havi ív adatvégpontja az operátor-önmagára korlátozással (`employeeId` a JWT-ből, nem a kérésből), a `leave_requests` beadás/jóváhagyás/elutasítás adminjoggal, és az Excel-export (`exceljs`).
13. Jelenlét frontend: mind a négy oldal (Kioszk, Napi lista, Havi ív, Szabadságok). A `KioszkPinPad` csak a PIN-panel; hiányzik az operátor-kártyás rács a négy állapottal, a „Bent: N fő” fejléc, a 16 óránál régebbi nyitott sáv figyelmeztetése, a nyomtatható A4-es ív az aláírás-sorokkal, és az éves keret-sáv.
14. A kioszk OFFLINE SORA — a spec szerint ez az egyetlen offline út a rendszerben, kiemelt szabállyal (a sor nem tárolja a PIN-t, `kiosk-offline` forrással játszik vissza), és egyik mag sem érinti. Vele együtt hiányzik a kapcsolat-figyelő (`/api/v1/health` ping), az állandó fejléc-sáv, a „Sikertelen műveletek” panel és a dev offline-kapcsoló.
15. Beállítások: az `attendance-settings` és a `work-calendar` kulcs betöltése/mentése az `app_settings`-ből, a tárolt blob Zod-validálása, és a Beállítások UI. A számítómag paraméterként kapja a beállítást, de senki nem tölti be — jelenleg mindig a `DEFAULT_ATTENDANCE_SETTINGS` futna.
16. `document_sequences` foglalás: a tábla megvan, a tranzakcióban foglaló `SZL####`/`CMR####` kiosztás (2.2.5) nincs.
17. Adatintegritás futásidőben: a `*_raw` oszlopok, a válaszok `_integrity` mezője, és a sárga cella + tooltip a UI-n. Az ETL-mag felajánlja a `parseDecimal`-t erre az ágra, de az ág maga nincs megírva.
18. `DEV_AUTH_BYPASS` futásidejű viselkedése: a 30 másodpercenkénti WARN sor és az állandó piros 'AUTH KIKAPCSOLVA' sáv a UI tetején, valamint a `VITE_DEV_AUTH_BYPASS` kliensoldali párja. A `RequireRole` csak annyit mond, hogy „bypass módban mindent enged”.
19. Frontend API-kliens: a `src/lib/config.ts` (`VITE_API_BASE_URL` egyetlen olvasási pontja + a dev-beli konzol-ERROR), az `apiFetch`, a hibaboríték → toast leképezés, a `fields` → űrlapmező-hibák leképezés, és a 401 → 'session lejárt' globális figyelő. A dizájn-shell csak a `queryClient`-et adja.
20. Eszközlánc: az ESLint-konfiguráció (`no-restricted-properties: process.env`, `no-empty` catch HIBA szinten, `console.*` tiltása a szerverkódban) — a váz-spec 8. fejezete futtatható ellenőrzésként sorolja fel. Vele együtt: a `typecheck` (`tsc --noEmit`) lépés, a pre-commit, a CI-munkafolyamat, a `drizzle.config.ts` (amit a config-mag emleget, de senki nem szállít — és amiben az `import config` mellékhatásai (mkdir, .env, JWT-fájl) drizzle-kit alatt is lefutnának), valamint a gyökér `npm run dev/dev:api/dev:web/build/start` szkriptek és a Vite dev-proxy.
21. Ikonkészlet: a 2.2.8 SZABÁLY egyetlen ikonkészletet ír elő (Phosphor) és a shadcn-primitívekbe beégetett lucide-ikonok cseréjét. A dizájn-shell annyit mond, hogy „minden lucide-ikon kikerült”, és a `NavGroup.icon: Icon` típust hivatkozza — hogy honnan jön az `Icon`, sehol nincs kimondva.
22. `materialConsolidationEnabled` mező hiányzik az `AppConfig`-ból. A config-mag 31 szerveroldali `ENV_KEYS`-t ígér (és a doc2 pontosan 31-et sorol fel), de a felsorolt `AppConfig` mezők között nincs párja a `MATERIAL_CONSOLIDATION_ENABLED`-nek — a hozzá tartozó napi anyagkönyvelési háttérfolyamat pedig szintén gazdátlan.

---

## Megvalósítási sorrend

A függőségek úgy állnak, hogy minden lépés után futtatható marad a rendszer:

1. 1. config-mag TELJESEN (config.ts, version.ts, .env.example, vite.config.ts, vitest-configok) + a hiányzó eszközlánc (ESLint-szabályok, typecheck, gyökér npm-szkriptek, drizzle.config.ts). Ez megy elsőnek, mert nulla futásidejű függősége van, ÉS mert a másik hat mag mind config-mezőket IGÉNYEL — a fenti négy névütközést (env/nodeEnv, timezone/timeZone, pdfEngine szemantika, jwtSecret tulajdonos) most egy fájlban javítani egy óra, a hetedik lépés után hét fájlban napokban mérhető. Végállapot: `npm run doctor` fut és kiírja a feloldott configot (DB-blokk nélkül), `npm run lint` és `npm run typecheck` zöld.
2. 2. Az EGYESÍTETT `errors.ts` (hibakezelés-mag taxonómiája + a guardoknak megírt `sendError`-burkoló + a 428-cal kiegészített kód→státusz tábla), majd `requestContext.ts`, `errorHandler.ts`, `processGuards.ts`. Fastify-típusokon kívül semmitől nem függ, viszont MINDEN route utána születik — ha egyetlen végpont is elkészül előbb, saját hibaalakot fog szállítani, és a v3 2. számú megerősített hibája beépül a v4-be. Végállapot: `errors.test.ts` és `errorHandler.test.ts` zöld egy csupasz Fastify-példányon.
3. 3. `schema.ts` + `scripts/generate-contracts.ts` + a `packages/contracts` csomag (`index.ts` a generált sémákat ÉS a kézzel írt calc-modulokat exportálja). Nincs futásidejű függősége, viszont innen jön a `USER_ROLES`/`UserRole`, a `PUNCH_SOURCES` és minden entitás-típus, amit a 4., 6., 9., 10. és 11. lépés importál. Végállapot: `generate-contracts --check` zöld (CI-kapu áll), `schema.test.ts` zöld.
4. 4. jelenlét-mag: `workCalendar.ts` + `attendanceCalc.ts` a contracts csomagon belül, a `Punch`/`PunchSource` típusokat a 3. lépés generált sémájából származtatva (nem újradeklarálva). Tiszta függvények, se szerver, se DB nem kell hozzá — ez a legolcsóbb hely a specifikáció 8. fejezetének 8 kötelező esetét lehorgonyozni, mielőtt bármi rájuk épül. Végállapot: 27 teszt zöld, `TZ`-független.
5. 5. `connection.ts` + `migrate.ts`. A connection szándékosan config-mentes (az útvonalat a bootstrap adja át), a migrate viszont a 2. lépés `INTEGRITY` kódját használja a saját hibaosztályaihoz, és az `inspectMigrations`-t a 8. lépés `/ready`-je fogja hívni. Végállapot: `connection.test.ts` és `migrate.test.ts` zöld, a háromirányú drift-ellenőrzés bizonyítottan buktat árva és hiányzó fájlra.
6. 6. `passwords.ts` + `lockout.ts`. Egymástól és mindentől függetlenek, de a következő lépés `bootstrap()`-ja `hashPin`-t vár paraméterként (ez a szándékos ciklus-elkerülés — nem szabad megfordítani és a bootstrapet importáltatni az auth-maggal). A 20-dolgozós zárolási teszt itt fut le szerver nélkül. Végállapot: `lockout.test.ts` zöld.
7. 7. `bootstrap.ts`. Az 1., 5. és 6. lépés összekötése: adatmappa → mentés → migráció → első admin → önteszt. Innentől létezik migrált adatbázis seedelt adminnal — ez az első pont, ahol a rendszernek egyáltalán van értelme elindulni. A `jwtSecret` a configból jön (ld. konfliktus), a bootstrap visszatérési típusából kikerül. Végállapot: `bootstrap.test.ts` zöld, `npm run doctor` most már a DB-blokkot is kiírja.
8. 8. `index.ts` / `buildApp` + `authPlugin.ts` + health/clientError route-ok + a statikus SPA-kiszolgáló modul. Ez a gazdátlan összekötő lépés (ld. rések); a regisztrációs sorrendet ITT kell rögzíteni, mert négy mag hivatkozik rá. Függ 1, 2, 5, 7-től. Végállapot: `npm run dev:api` fut, `curl /api/v1/health` és `/api/v1/ready` válaszol — a `/ready` egyben az 5. és 7. lépés elfogadási tesztje, nem külön ellenőrzés.
9. 9. `authGuards.ts` + `auth.ts` route-ok. Kell hozzá a 6. lépés (bcrypt, zárolás), a 8. lépés (jwt/cookie plugin regisztrálva) és a 7. lépés seedelt adminja — enélkül a `/auth/login` tesztelhetetlen. Végállapot: `authGuards.test.ts` zöld, parancssorból végigmegy a belépés → `/auth/me` → kilépés kör.
10. 10. `attendancePunch.ts` route. Függ a 3. lépés `attendance_punches` táblájától (a részleges unique index adja a 409-et), a 6. lépéstől, és a 9. lépésben rögzített guard-konvencióktól — noha maga NEM használ guardot (nem nyit sessiont). Végállapot: a kioszk backendje kész, curl-lel rögzíthető egy be- és egy kilépés.
11. 11. dizájn-shell: tokens.css, density.css, main.css, tailwind.config, `src/version.ts`, `navigation.ts`, AppShell/AppSidebar/TopBar/RequireRole, queryClient, AppRoot, main.tsx. A 3. lépéstől függ (a `UserRole` a contractsból, nem az authPluginból — különben backend→frontend importszivárgás) és az 1. lépéstől (injektált verzió). Backendtől NEM függ, tehát a 8–10. lépéssel párhuzamosan is haladhat. Végállapot: `AppRoot.test.tsx` zöld backend nélkül — ez a `data-testid="toaster"` horgony.
12. 12. Frontend API-kliens (`src/lib/config.ts`, apiFetch, boríték→toast, `fields`→űrlaphiba, 401-figyelő), belépőképernyő, `KioszkPinPad`, Kioszk oldal. Függ 9-től, 10-től és 11-től. Ez az első teljes, végponttól végpontig futó út: belépés → kioszk → PIN → rögzítés → látható visszajelzés. Amíg ez nincs meg, egyetlen hibaüzenet-út sem bizonyított.
13. 13. A TELJES séma additív migrációkban (customers, products, orders és a többi tábla, a 3.2–3.5 döntésekkel együtt). Függ a 3. és 5. lépéstől, és MEG KELL ELŐZNIE az ETL-t — a `PLANS` tömbnek különben nincs cél-táblája. Azért van itt és nem korábban, mert a váz-út (1–12) enélkül is fut, a séma-bővítés viszont a futó rendszeren, drift-ellenőrzéssel validálható.
14. 14. ETL: `scripts/etl/convert.ts`, `inspect.ts`, `report.ts`, `migrate-v1.ts`. Függ 1-től (config-mezőnevek), 13-tól (teljes séma + migrációs mappa) és a version-től. Szándékosan az utolsó előtti: semmit nem ír ki, amíg az élesítési kapu át nem enged, tehát nem blokkolja a fenti lépéseket, viszont a hiányos séma azonnal séma-panasszal buktatná. Végállapot: `--dry-run` a júliusi másolaton, riporttal.
15. 15. A gazdátlan váz-szolgáltatások, ebben a sorrendben: audit (mert az adatréteg tranzakciója rá épül) → lomtár → `document_sequences` foglalás → optimista konkurencia (428/409) → SSE → mentés-ütemező → PDF-végpont. Mind a 2., 5. és 8. lépésre épül; azért jönnek a futó szerver UTÁN, mert mindegyik egy meglévő végponthoz vagy adatréteghez csatlakozik, és külön-külön is élesíthető. Az audit megy elsőnek közülük, mert a doc2 kemény invariánsa szerint audit-írás nélkül adatot sem írunk — ha ez utólag kerül be, minden addigi mutáló ág átírandó.
16. 16. Jelenlét UI és offline sor: Napi lista, Havi ív, Szabadságok, Excel-export, valamint a kioszk offline sora a kapcsolat-figyelővel és a „Sikertelen műveletek” panellel. Függ 4-től (számítómag), 10-től és a 15. lépés SSE-jétől és auditjától. Legvégül, mert ez az egyetlen olyan rész, ami minden alatta lévő réteget egyszerre használ — és mert az offline sor az egyetlen hely, ahol a rendszer adatot tárol a szerveren kívül, tehát a legkevésbé szabad félkész alapra építeni.

