# ProduktívPro v4 — futtatás, konfiguráció, hibakiszűrés

**Dátum:** 2026-08-29 · Kísérő dokumentum a [váz + jelenlét tervhez](2026-08-29-produktivpro-v4-vaz-jelenlet-design.md)

Ez a dokumentum arra a kérdésre válaszol, hogy **milyen környezeti változókkal és milyen hibakiszűréssel lehet a rendszert újra felépíteni** úgy, hogy semmi ne kösse egy konkrét szerverhez.

**Vezérelv:** a rendszer nulla konfigurációval induljon el egy friss gépen, de production-ben minden hiányzó titok azonnal állítsa meg. Ami a fejlesztő gépén másképp működik, mint egy éles kiszolgálón, az legyen **látható** — ne csak akkor derüljön ki, amikor valaki bejelenti.

**Semmi nem kötődik** Unraidhez, a `magma_folyamat` konténerhez, a `br0` hálózathoz, a 192.168.1.5 IP-hez vagy a GHCR-hez. A v3.5.1-ben ez a kötés hat fájlba szóródott szét (`docker-compose.yml`, `update-magma.sh`, `release.yml`, `produktivpro.xml`, `build-and-deploy.sh`, `deploy/.env.example`), és négy dokumentált változó (`GITHUB_OWNER`, `GITHUB_REPO`, `FRONTEND_PORT`, `CLOUDFLARE_TUNNEL_TOKEN`) egyáltalán nem volt felhasználva sehol.

---

## 1. Alapszabályok

**SZABÁLY — egyetlen olvasási pont.** A `process.env`-hez KIZÁRÓLAG a `config.ts` és a `vite.config.ts` nyúl. ESLint kényszeríti (`no-restricted-properties: process.env`). A v3.5.1-ben nyolc változó (`STATIC_DIR`, `MAX_BODY_BYTES`, `PDF_OUTPUT_DIR`, `PUPPETEER_EXECUTABLE_PATH`, `BACKUP_RETENTION_DAYS`, `DISABLE_SCHEDULED_BACKUP`, `DISABLE_MATERIAL_CONSOLIDATION`, `NODE_ENV`) megkerülte a központi konfigot — ezért lehetett két különböző alapértéke ugyanannak a fogalomnak.

**SZABÁLY — egyetlen séma, összegyűjtött hibák.** A teljes környezetet egy Zod-séma validálja a folyamat legelső lépéseként. Nem az első hibánál dobunk: **összegyűjtjük az összes hibát**, kiírjuk egyben, majd `exit 1`.

**SZABÁLY — szigorú logikai érték.** Csak `true` vagy `false` fogadható el. A `True`, `1`, `yes`, `igen` mind indulási hiba. A v3.5.1 `parseBool`-ja minden elgépelést csendben `false`-ra vitt — egy elgépelt `BACKUP_ENABLED` így némán kikapcsolta a mentést.

**SZABÁLY — nincs `|| default` falsy-csapda.** A `parseInt(x) || 30` mintát tiltjuk: a `0` falsy, tehát csendben `30` lett belőle. Minden numerikus érték tartomány-ellenőrzött.

**SZABÁLY — minden útvonal egy gyökérből.** A `DATA_DIR` az egyetlen kiindulópont; a DB, a mentések, a JWT-titok és a PDF-archívum mind ebből származik. A v3.5.1-ben a `DATABASE_FILE`-nak két különböző alapértéke volt (`./data/...` a `config.ts`-ben, `/data/...` a `routes/backup.ts`-ben), ezért dev-ben a mentés-letöltő végpont **más fájlt keresett, mint amit az app írt**.

**SZABÁLY — a config a saját fájlhelyéből számol, nem a `cwd`-ből.** A v3.5.1-ben az `npm run dev -w @produktivpro/api` cwd-váltása miatt a `dotenv` nem találta a gyökér `.env`-et, és egy másik, üres adatbázis jött létre.

---

## 2. Környezeti változók


### Futási mód és útvonalak

**`NODE_ENV`** — opcionális  
Futási mód. Egyetlen kapcsoló, ami eldönti: fail-fast szigor, log-formátum, dev-kényelmi kapcsolók engedélyezése. A v4-ben NEM olvassa senki közvetlenül a process.env-ből, csak a config modul.  
*Alapérték:* development (ha nincs megadva)  
*Ellenőrzés:* enum: development | test | production. Bármi más → indulási hiba.  
*Hiba esetén:* Fail-fast indulás előtt: `[config] NODE_ENV érvénytelen: 'prod' — engedett: development|test|production`, exit 1. Nincs 'ismeretlen érték = dev' csendes ág.

**`DATA_DIR`** — csak production-ben kötelező  
MINDEN perzisztens állomány gyökere: SQLite fájl, backupok, JWT-titok, PDF-archívum. Ez váltja ki a v3 './data' vs '/data' ellentmondását — egyetlen gyökér, minden más ebből származik.  
*Alapérték:* <repo-gyökér>/data (a config modul a saját fájlhelyéből számolja, NEM a cwd-ből — így mindegy, honnan indítod)  
*Ellenőrzés:* Abszolút vagy relatív útvonal; indulásnál mkdir -p, majd írhatóság-teszt (ideiglenes fájl írása+törlése). Production-ben kötelező explicit érték.  
*Hiba esetén:* Nem írható vagy nem hozható létre → fail-fast, exit 1: `[config] DATA_DIR nem írható: /Users/... — javítsd a jogokat vagy adj meg másikat`. Prod-ban hiányzó érték → fail-fast.

**`DATABASE_FILE`** — opcionális  
A SQLite fájl útvonala. Csak akkor add meg, ha el akarsz térni a DATA_DIR-től (pl. két párhuzamos DB dev alatt).  
*Alapérték:* ${DATA_DIR}/produktivpro.sqlite (származtatott, nem beírt konstans)  
*Ellenőrzés:* path.resolve; a szülőmappa létre lesz hozva. Ugyanezt az értéket kapja a drizzle.config.ts, a backup-route és az ütemezett mentés — EGY forrásból (config.databaseFile), sehol nincs második default.  
*Hiba esetén:* Ha a fájl létezik, de nem SQLite (fejléc-ellenőrzés: 'SQLite format 3') vagy nem olvasható → fail-fast, exit 1. Új fájl létrehozása normál eset, de az indulási log kiírja: `[db] ÚJ, üres adatbázis jön létre: <path>` — hogy soha ne keverd össze az élővel.

**`BACKUP_DIR`** — opcionális  
Automatikus és kézi mentések helye. A backup-letöltő végpont, a lista-végpont és az ütemező mind ezt használja.  
*Alapérték:* ${DATA_DIR}/backups  
*Ellenőrzés:* Írható mappa; mkdir -p induláskor.  
*Hiba esetén:* Nem írható → NEM fail-fast (a mentés nem indulási feltétel), hanem: WARN log + a /api/v1/ready 'degraded' állapotot ad vissza `backup: 'BACKUP_DIR nem írható'` okkal, és a UI rendszer-panelján sárga sáv jelenik meg. Néma elnyelés tilos.

**`TZ`** — opcionális  
Időzóna. A jelenléti dátumok, a műszak-napok és a cron-mentés is helyi idő szerint értelmezettek — ha a fejlesztői gép és az éles szerver zónája eltér, néma dátum-eltolódás keletkezik.  
*Alapérték:* Europe/Budapest (a config beállítja, ha nincs megadva)  
*Ellenőrzés:* IANA zónanév; Intl.DateTimeFormat próbával validálva.  
*Hiba esetén:* Érvénytelen zóna → fail-fast. Az indulási log MINDIG kiírja: `[config] időzóna: Europe/Budapest, helyi idő: 2026-08-29 09:14`.


### Hálózat és kiszolgálás

**`HOST`** — opcionális  
A Fastify listen címe.  
*Alapérték:* 127.0.0.1 (macOS-en így NEM ugrik fel a tűzfal-engedélykérés; ha tabletről akarod tesztelni, állítsd 0.0.0.0-ra)  
*Ellenőrzés:* nem üres string; a listen hibáját elkapjuk.  
*Hiba esetén:* EADDRNOTAVAIL → fail-fast érthető üzenettel, exit 1.

**`PORT`** — opcionális  
Az API port. A v4-ben EGYETLEN alapérték létezik az egész rendszerben (a v3-ban 5050/80/8080 ment egyszerre).  
*Alapérték:* 5050  
*Ellenőrzés:* egész 1..65535. A Vite dev-proxy ugyanezt az alapértéket használja (VITE_DEV_API_TARGET default = http://localhost:5050).  
*Hiba esetén:* Érvénytelen érték → fail-fast, exit 1. EADDRINUSE → külön, kezelt hibaüzenet a megoldással: `[server] a(z) 5050 port foglalt — 'lsof -ti tcp:5050 | xargs kill' vagy PORT=5051`.

**`CORS_ORIGIN`** — csak production-ben kötelező  
Engedett origin-ek vesszős listája.  
*Alapérték:* http://localhost:5173,http://127.0.0.1:5173  
*Ellenőrzés:* vesszős lista, minden elem parse-olható URL. A '*' KIZÁRÓLAG akkor engedett, ha a credentials ki van kapcsolva — mivel a rendszer cookie-alapú, a '*' gyakorlatilag tiltott. Üres/whitespace-only lista → hiba (a v3-ban ez némán MINDEN origin-t blokkolt).  
*Hiba esetén:* Fail-fast, exit 1: `[config] CORS_ORIGIN='*' nem engedhető meg cookie-alapú auth mellett — sorold fel a konkrét origin-eket`. Production-ben a hiányzó érték is fail-fast.

**`STATIC_DIR`** — opcionális  
A lebuildelt SPA kiszolgálása egyetlen folyamatból (prod-szerű futtatás Docker nélkül: npm run build && STATIC_DIR=./dist npm start).  
*Alapérték:* üres (nincs statikus kiszolgálás — a Vite dev-server szolgálja a frontendet)  
*Ellenőrzés:* Ha meg van adva: a mappának léteznie kell ÉS tartalmaznia kell index.html-t.  
*Hiba esetén:* Megadott, de nem létező/üres mappa → fail-fast, exit 1: `[static] STATIC_DIR=./dist nem tartalmaz index.html-t — futtass npm run build-et`. (A v3-ban ez csendben SPA nélküli szerverré degradált.)

**`MAX_BODY_BYTES`** — opcionális  
Fastify bodyLimit (Excel-import, PDF-html, export).  
*Alapérték:* 5242880 (5 MB)  
*Ellenőrzés:* pozitív egész, 1024 .. 104857600 (100 MB).  
*Hiba esetén:* Fail-fast, exit 1 (a v3 `|| 5MB` mintája a 0-t és a szemetet is csendben elnyelte). Túllépéskor a kliens 413-at kap egységes hibaborítékban, magyar üzenettel.


### Biztonság és munkamenet

**`JWT_SECRET`** — csak production-ben kötelező  
A pp_session cookie-ban lévő JWT aláíró kulcsa.  
*Alapérték:* nincs env-alapérték — dev-ben a rendszer EGYSZER generál egyet és a ${DATA_DIR}/.jwt_secret fájlba menti (chmod 600), majd onnan tölti. Így nulla konfigurációval indul, DE a restart nem jelentkeztet ki senkit (a v3 ephemeral kulcsa igen).  
*Ellenőrzés:* min. 32 karakter. Production-ben: kizárólag env-ből fogadjuk el (fájl-fallback prod-ban TILOS, mert az elfedi a hiányzó titkot). Tiltólistás értékek (changeme, secret, test, a dokumentációban szereplő minta) → elutasítva.  
*Hiba esetén:* Production: fail-fast az első kód-sorban, exit 1, magyar üzenettel + generáló paranccsal: `JWT_SECRET hiányzik vagy <32 karakter. Generálás: openssl rand -hex 48`. Dev: fájlból tölt/generál, INFO log (`[auth] JWT-titok betöltve: <DATA_DIR>/.jwt_secret`), nincs figyelmeztetés-zaj.

**`SESSION_TTL_SECONDS`** — opcionális  
A bejelentkezési session élettartama (cookie maxAge + JWT exp).  
*Alapérték:* 28800 (8 óra)  
*Ellenőrzés:* egész, 60 .. 2592000 (1 perc .. 30 nap).  
*Hiba esetén:* Fail-fast, exit 1.

**`COOKIE_SECURE`** — opcionális  
A session-cookie Secure flagje.  
*Alapérték:* false (http://localhost)  
*Ellenőrzés:* strict bool. Production + COOKIE_SECURE=false → indulási FIGYELMEZTETÉS a logban és a /api/v1/ready 'degraded' jelzés; ha HTTPS mögött vagy, állítsd true-ra.  
*Hiba esetén:* Elgépelés → fail-fast (nem csendes false). Prod-beli false → nem blokkolja az indulást, de látható, nem elnyelt figyelmeztetés.

**`LOGIN_MAX_FAILED`** — opcionális  
Hány hibás PIN után zárolunk. A v4-ben a zárolás kulcsa userId + IP páros, nem csak IP — így a közös kioszk-tableten egy ember hibája nem zárolja ki a többi húsz dolgozót.  
*Alapérték:* 5  
*Ellenőrzés:* egész 1..50.  
*Hiba esetén:* Fail-fast. A 429-es válasz mindig tartalmazza a hátralévő másodperceket (`retryAfterSec`), hogy a UI vissza tudja számolni.

**`LOGIN_LOCKOUT_SECONDS`** — opcionális  
A zárolás hossza másodpercben.  
*Alapérték:* 60  
*Ellenőrzés:* egész 5..3600.  
*Hiba esetén:* Fail-fast.

**`DEV_AUTH_BYPASS`** — opcionális  
Fejlesztői auth-megkerülés (fake admin). A v3 DISABLE_AUTH-ja utód-változója, de KEMÉNY production-tiltással.  
*Alapérték:* false  
*Ellenőrzés:* strict bool. NODE_ENV=production + true → azonnali fail-fast (a v3-ban ezt csak egy komment tiltotta).  
*Hiba esetén:* Prod: exit 1 — `[config] DEV_AUTH_BYPASS production-ben tilos`. Dev: bekapcsolva minden 30 másodpercben WARN sor a logban és egy piros sáv a UI tetején ('AUTH KIKAPCSOLVA'), hogy soha ne felejtsd bekapcsolva.


### Indulás, séma, bootstrap

**`MIGRATE_ON_START`** — opcionális  
Migráció futtatása induláskor — a v4-ben DEV-BEN IS alapból bekapcsolva. Ez szünteti meg a v3 legnagyobb lokális vakfoltját (a séma-drift csak a konténerben derült ki).  
*Alapérték:* true  
*Ellenőrzés:* strict bool. Sorrend: (1) DB-integritás-ellenőrzés, (2) biztonsági másolat a migráció ELŐTT, (3) migráció, (4) drift-riport.  
*Hiba esetén:* Migrációs hiba → fail-fast, exit 1, a szerver el sem indul (nem indul el 'bejelentkezhetetlen' állapotban). false-ra állítva az indulási log HANGOSAN figyelmeztet: `[migrate] KIHAGYVA (MIGRATE_ON_START=false) — 3 alkalmazatlan migráció van!`

**`STARTUP_SELFTEST`** — opcionális  
Induláskori önteszt: PRAGMA quick_check, migrációs drift (fájl↔journal↔__drizzle_migrations mindhárom irányban), 'van-e admin', DATA_DIR írhatóság, PDF-motor elérhetőség. Az eredmény a /api/v1/ready válaszába és az indulási logba kerül.  
*Alapérték:* true  
*Ellenőrzés:* strict bool.  
*Hiba esetén:* quick_check hiba vagy alkalmazatlan/árva migráció → fail-fast, exit 1. A többi (nincs admin, nincs Chromium, nem írható backup-mappa) → degraded állapot: indul, de a /ready 503-at ad és a UI rendszer-sávja jelzi. Semmi nem marad csak a logban.

**`SEED_ADMIN_NAME`** — opcionális  
Az első (bootstrap) admin felhasználó neve — csak akkor használjuk, ha a users tábla ÜRES.  
*Alapérték:* Admin  
*Ellenőrzés:* 1..64 karakter.  
*Hiba esetén:* Érvénytelen → fail-fast (olcsó ellenőrzés, drága következmény).

**`SEED_ADMIN_PIN`** — csak production-ben kötelező  
Az első admin PIN-je. Enélkül a v3-ban friss adatbázison senki nem tudott belépni, és ez csak WARN-ként látszott.  
*Alapérték:* 1234 (KIZÁRÓLAG NODE_ENV != production esetén; minden induláskor WARN: `[bootstrap] fejlesztői admin PIN=1234 — production-ben ez tiltott`)  
*Ellenőrzés:* regex ^[0-9]{4,8}$. Production-ben: nincs alapérték, és ha a users tábla üres ÉS nincs SEED_ADMIN_PIN → fail-fast.  
*Hiba esetén:* Dev: 1234-gyel seedel, hangos figyelmeztetéssel. Prod: exit 1 — `[bootstrap] üres adatbázis és nincs SEED_ADMIN_PIN. Adj meg egy 4-8 jegyű PIN-t az első belépéshez.` Érvénytelen formátum bármelyik módban → fail-fast (a v3 csak log.error-t adott, majd használhatatlan appot).

**`DEFAULT_AUDIT_USER`** — opcionális  
Az audit-bejegyzések szerzője, ha nincs bejelentkezett felhasználó (háttérfeladat, migráció, seed).  
*Alapérték:* system  
*Ellenőrzés:* 1..64 karakter.  
*Hiba esetén:* Üres → fail-fast (üres audit-szerző elrontja a naplót).


### Mentés és megőrzés

**`BACKUP_ENABLED`** — opcionális  
Az ütemezett mentés be/ki. Dev-ben alapból KI, hogy ne szemetelje tele a mappát, de egy kapcsolóval bekapcsolható és pontosan úgy fut, mint élesben.  
*Alapérték:* false  
*Ellenőrzés:* strict bool: kizárólag 'true' vagy 'false' (kis-nagybetű-érzéketlen). Minden más érték (True, 1, yes, igen) → indulási hiba.  
*Hiba esetén:* Fail-fast: `[config] BACKUP_ENABLED érvénytelen: 'True' — csak true vagy false`. Ez szándékos szigorítás: a v3-ban a parseBool minden elgépelést csendben false-ra vitt.

**`BACKUP_CRON`** — opcionális  
Mentési időzítés cron-kifejezéssel, a v3 setInterval+konténer-crond kettősség helyett egyetlen, a Node-folyamaton belüli ütemező.  
*Alapérték:* 0 6,18 * * *  
*Ellenőrzés:* Cron-kifejezés parse-olása induláskor (5 mező). Érvénytelen → hiba.  
*Hiba esetén:* Fail-fast, exit 1 — mert egy csendben nem futó mentés a legdrágább néma hiba. Indulási logban mindig kiírjuk a KÖVETKEZŐ futás időpontját: `[backup] következő mentés: 2026-08-29 18:00 (Europe/Budapest)`.

**`BACKUP_RETENTION_DAYS`** — opcionális  
Az automatikus mentések megőrzési ideje napokban. CSAK ez — a lomtár ürítése külön változó (v3-ban a kettő ugyanaz volt, ami rejtett adatvesztési kockázat).  
*Alapérték:* 30  
*Ellenőrzés:* pozitív egész, 1..3650.  
*Hiba esetén:* Fail-fast, exit 1. (A v3-as `parseInt(...) || 30` mintát tiltjuk: a 0 falsy, tehát csendben 30 lett belőle.)

**`TRASH_RETENTION_DAYS`** — opcionális  
A soft-delete lomtár végleges ürítésének határideje. Külön változó, mert más üzleti jelentés (adatvesztés) mint a backup-megőrzés.  
*Alapérték:* 30  
*Ellenőrzés:* pozitív egész, 1..3650.  
*Hiba esetén:* Fail-fast, exit 1. A törlés minden futásnál auditált és logolt: `[trash] 14 rekord véglegesen törölve (>30 nap)`.


### Naplózás

**`LOG_LEVEL`** — opcionális  
pino naplózási szint.  
*Alapérték:* debug (dev), info (prod)  
*Ellenőrzés:* enum: fatal|error|warn|info|debug|trace|silent — a config validálja, NEM a pino példányosítása (a v3-ban a szerver indulás közben, a config fail-fast útján kívül halt meg).  
*Hiba esetén:* Fail-fast a config-fázisban, exit 1, az engedett értékek felsorolásával.

**`LOG_FORMAT`** — opcionális  
pretty (ember) vagy json (gép). Külön változó, hogy a fejlesztő IS meg tudja nézni a pontos éles log-alakot, ne csak élesben derüljön ki.  
*Alapérték:* pretty (dev), json (prod)  
*Ellenőrzés:* enum: pretty|json. Ha pretty-t kérsz és a pino-pretty nincs telepítve → json-ra esik vissza EGY warn sorral (nem néma).  
*Hiba esetén:* Érvénytelen enum → fail-fast. A visszaesés látható WARN, nem csendes degradáció.


### PDF-motor

**`PDF_ENGINE`** — opcionális  
A PDF-motor módja: auto | chromium | off. Ez teszi láthatóvá, hogy a PDF lokálisan miért nem megy — az 'off' egy őszinte 503, nem egy rejtélyes ENOENT-500.  
*Alapérték:* auto (induláskor megkeresi a Chrome/Chromium-ot; ha nincs, 'off' módba vált EGY hangos WARN-nal és a /ready degraded-et jelez)  
*Ellenőrzés:* enum: auto|chromium|off. 'chromium' esetén a PDF_CHROMIUM_PATH-nak léteznie és futtathatónak kell lennie.  
*Hiba esetén:* PDF_ENGINE=chromium + hiányzó binárÍs → fail-fast, exit 1 (mert kifejezetten ezt kérted). 'off' módban a POST /api/v1/generate-pdf 503-at ad: `PDF-motor nincs beállítva ezen a gépen (PDF_ENGINE=off). Telepítés: npx @puppeteer/browsers install chrome@stable`. Ez az üzenet a felhasználói felületen is megjelenik.

**`PDF_CHROMIUM_PATH`** — opcionális  
A Chrome/Chromium bináris útvonala. Nincs Alpine-specifikus beégetett alapérték (a v3 /usr/bin/chromium-browser hardkódja macOS-en garantált hiba volt).  
*Alapérték:* üres → auto-detektálás sorrendben: $PDF_CHROMIUM_PATH → /Applications/Google Chrome.app/Contents/MacOS/Google Chrome → /Applications/Chromium.app/... → ~/.cache/puppeteer/chrome/*/chrome-mac-*/... → which chromium  
*Ellenőrzés:* Ha meg van adva: fs.accessSync(X_OK). Az indulási log kiírja a ténylegesen használt utat.  
*Hiba esetén:* Megadott, de nem futtatható út → fail-fast. Auto módban a sikertelen detektálás → PDF_ENGINE=off + WARN + degraded ready.

**`PDF_ARCHIVE_DIR`** — opcionális  
Ha meg van adva, a generált PDF ide is kiíródik (a v3 PDF_OUTPUT_DIR utódja, hálózati mount-függőség nélkül).  
*Alapérték:* üres (nincs lemezre írás, a PDF csak a válaszban jön vissza)  
*Ellenőrzés:* Ha meg van adva: írható mappa; path.basename + karakterszűrés a fájlnéven (path-traversal ellen).  
*Hiba esetén:* Nem írható → NEM fatális a PDF-válaszra nézve (a PDF visszamegy a kliensnek), de: ERROR log + a válasz `warnings: ['Az archiválás sikertelen: ...']` mezője + toast a UI-n. Nem néma.


### Háttérfolyamat

**`MATERIAL_CONSOLIDATION_ENABLED`** — opcionális  
A napi anyagkönyvelési háttérfolyamat be/ki.  
*Alapérték:* false dev-ben (ne írjon az adatbázisba, amíg fejlesztesz), true prod-ban  
*Ellenőrzés:* strict bool.  
*Hiba esetén:* Elgépelés → fail-fast. Kikapcsolva az indulási log egy sorban közli, hogy KI van kapcsolva — hogy ne keresd órákig, miért nem könyvel.


### Frontend (build-időben ég be)

**`VITE_DEV_API_TARGET`** — opcionális  
A Vite dev-proxy célja. Csak fejlesztéskor számít.  
*Alapérték:* http://localhost:5050 (egyezik a PORT alapértékkel)  
*Ellenőrzés:* parse-olható URL; a vite.config validálja indításkor.  
*Hiba esetén:* Érvénytelen URL → a Vite indulása hibával áll meg (nem 'csak nem működik a proxy').

**`VITE_API_BASE_URL`** — opcionális  
Az API abszolút bázisa a kliensben. Alapból ÜRES (azonos origin + dev-proxy) — a v4-ben EGY helyen olvassuk (src/lib/config.ts), nem nyolc copy-paste helyen.  
*Alapérték:* üres string  
*Ellenőrzés:* üres vagy abszolút URL. Ha nem üres és nem üres a CORS-lista sem: build-időben figyelmeztetés, hogy cross-origin cookie-hoz SameSite=None + Secure kell.  
*Hiba esetén:* Nem üres érték dev-ben megkerüli a proxyt → a session-cookie nem megy át. Ezért a kliens indulásakor konzol-ERROR: `VITE_API_BASE_URL be van állítva — a cookie-alapú belépés dev-ben így nem működik, hagyd üresen`.

**`VITE_APP_VERSION`** — opcionális  
A fejlécben megjelenő verzió és a service worker cache-kulcsa. Build-időben ég be.  
*Alapérték:* a package.json version mezőjéből automatikusan (vite.config define) — nincs helyettesítetlen %VITE_APP_VERSION% placeholder  
*Ellenőrzés:* regex ^v?\d+\.\d+\.\d+$. A build MEGÁLL, ha production build-nél az érték nem illeszkedik (a v3-ban a placeholder bennemaradt a dist/index.html-ben, így a SW cache sosem ürült).  
*Hiba esetén:* Prod build: hiba, a build leáll. Dev: '0.0.0-dev' és a SW dev-ben eleve kiregisztrálja magát.

**`VITE_DEV_AUTH_BYPASS`** — opcionális  
A frontend oldali auth-megkerülés (a v3 VITE_AUTH_OPTIONAL utódja).  
*Alapérték:* false  
*Ellenőrzés:* 'true' vagy 'false'. Production build (vite build --mode production) + true → a build fail-fast megáll.  
*Hiba esetén:* Prod build: `[build] VITE_DEV_AUTH_BYPASS=true production buildben tilos` és exit 1. Dev: bekapcsolva ugyanaz a piros sáv jelenik meg, mint a szerveroldali bypassnál.


---

## 3. Hiba-taxonómia

Tizenegy hibaosztály. Mindegyiknél ugyanaz a három kérdés: **hogyan derül ki**, **mi a válasz**, és **hol látszik**.


### Konfigurációs / indulási hiba (env)

**Példa.** LOG_LEVEL=verbose; COOKIE_SECURE=True; CORS_ORIGIN=' , ,'; production-ben hiányzó JWT_SECRET; PDF_ENGINE=chromium hiányzó binárissal.

**Detektálás.** Egyetlen Zod-séma validálja a TELJES env-et a config modulban, a folyamat legelső lépéseként (`envSchema.safeParse(process.env)`). Nincs process.env olvasás sehol máshol a kódban — ezt ESLint-szabály tartja be (`no-restricted-properties: process.env`, kivétel: config.ts, vite.config.ts). Strict bool: csak 'true'/'false'.

**Válasz.** FAIL-FAST. Nem 'az első hibánál dobunk', hanem ÖSSZEGYŰJTJÜK az összes env-hibát, kiírjuk egyben, majd exit 1. Nincs csendes default-olás elgépelt értékre.

**Hol látszik.** stderr, ember által olvasható magyar blokk a megoldással együtt (`JWT_SECRET hiányzik... Generálás: openssl rand -hex 48`). A szerver el sem indul, tehát a frontend a 'Backend nem elérhető' teljes képernyős kártyát mutatja — nem toaston múlik. A sikeres indulás logja MINDIG kiírja a feloldott konfigot redaktálva (JWT_SECRET → 'set (96 char)'), a tényleges DB-útvonalat, portot, időzónát és PDF-motort.


### Migrációs / séma-drift hiba

**Példa.** A lokális DB három migrációval le van maradva (hiányzik a tools tábla és a delivery_notes.shipped_quantities); vagy egy .sql fájl nincs a journalban, tehát sosem futna le.

**Detektálás.** Induláskor, a szerver-listen ELŐTT: (1) a migrációs mappa .sql fájljai, (2) a _journal.json bejegyzései és (3) a __drizzle_migrations tábla HÁROMIRÁNYÚ összevetése. Árva fájl (nincs journalban), hiányzó fájl (journalban van), és alkalmazatlan bejegyzés mind külön hibaosztály.

**Válasz.** FAIL-FAST minden esetben. Alkalmazatlan migráció → biztonsági másolat készítése (better-sqlite3 online .backup(), NEM cp), majd alkalmazás; ha az elszáll → exit 1, a szerver nem indul. Árva/hiányzó fájl → azonnali exit 1 (a v3-ban ez néma volt: az árva fájlról SEMMILYEN jelzés nem volt). Az 'already exists' tolerancia megmarad az idempotencia miatt, de mostantól WARN szintű log-sorral, nem csendes továbblépéssel.

**Hol látszik.** stderr + a migrációs riport minden induláskor egy sorban: `[migrate] 29 fájl / 29 journal / 29 alkalmazva — nincs drift`. Drift esetén tételes lista. Ugyanez lekérdezhető futás közben: GET /api/v1/ready → `{ migrations: { applied: 29, pending: [], orphanFiles: [] } }`. A `npm run doctor` parancs kód-futtatás nélkül is kiírja.


### Adatbázis futásidejű hiba (SQLite)

**Példa.** SQLITE_BUSY írás közben; UNIQUE constraint ütközés; 'no such table' (sosem fordulhat elő, mert a migráció indulási feltétel); sérült fájl.

**Detektálás.** A CRUD-réteg MINDEN mutáló ága (create/update/delete/tranzakció) try/catch-ben van — nem csak a create, mint a v3-ban. A SQLite hibakódot (`err.code`) osztályozzuk: constraint → 409/400, busy → retry, egyéb → 500.

**Válasz.** Constraint-ütközés → 409 vagy 400 értelmes magyar üzenettel (pl. 'Ez a rajzszám már létezik'). SQLITE_BUSY → 3 próbálkozás exponenciális várakozással (50/150/400 ms), utána 503 `retryAfter`-rel. Egyéb DB-hiba → 500, DE a nyers SQLite-üzenet SOHA nem megy ki a kliensnek (a v3 kiszivárogtatta), csak a logba, a hibaválaszban egy requestId-vel.

**Hol látszik.** Szerver: pino ERROR strukturáltan (`{ err, resource, op, reqId }`). Felhasználó: toast a hibaüzenettel + a requestId utolsó 8 karaktere ('hivatkozás: 3f9a1c02'), amit bemondhat, és ami alapján a naplósor megtalálható.


### Adatintegritás / sérült tárolt érték

**Példa.** Sérült JSON egy jsonField-ben; ' kg' utótagú szám a gross_weight_kg-ban; magyar vesszős tizedes ('3,5') a weight_per_piece-ben, ami CAST-tal némán 3.0-ra csonkul.

**Detektálás.** A deszerializáló nem esik vissza csendben üres objektumra/tömbre (v3-minta), hanem tipizált DataIntegrityError-t képez. A v3-ból örökölt adatoknál a migrációs/import szkript egy külön 'sanity' fázisban minden szám-oszlopot szigorú regexszel ellenőriz, és a konverzió sorrendje kötött: (1) egység-utótag levágása, (2) vessző → pont, (3) parse — fordítva a vesszős értékek elvesznének.

**Válasz.** Olvasáskor DEGRADÁLÁS, de láthatóan: a rekord visszamegy, a hibás mező értéke null, ÉS a válasz `_integrity: ['weightPerPiece: nem szám ("3,5")']` mezőt kap; a UI a cellát sárgára festi 'sérült érték' tooltipel. Importkor FAIL-FAST: a konverziós szkript nem ír semmit, amíg minden nem-parse-olható érték nincs jelentve és eldöntve (a csendes 30%-os súlyhiba a v3 legdrágább néma hibája volt).

**Hol látszik.** pino WARN + a válaszban lévő _integrity mező + sárga cella a UI-n + a `npm run doctor --data` parancs kiírja az összes gyanús értéket táblánként.


### Validációs hiba (kérés)

**Példa.** Rossz paging-paraméter; 3 jegyű PIN; hiányzó kötelező mező.

**Detektálás.** Zod-séma minden route-on (body, params, query egyaránt — a v3-ban a query paging-hiba HTTP 200-at adott hibatesttel).

**Válasz.** Mindig HTTP 400, egységes boríték: `{ error: { code: 'VALIDATION', message: 'Érvénytelen kérés', fields: { amountPc: 'pozitív egész szükséges' }, requestId } }`. Soha nem 200-as 'sikeres' válasz hibatesttel.

**Hol látszik.** Felhasználó: a hibás mező pirosan az űrlapon (a fields kulcsok a mezőnevekre képződnek) + toast. Szerver: INFO szint (a validációs hiba nem incidens).


### Auth / jogosultsági hiba

**Példa.** Lejárt session; Műhely szerep iroda-adatot kér; 5 hibás PIN után zárolás.

**Detektálás.** Egységes guard-réteg; a 401/403/429 kódok élesen elválnak. A guardok MINDIG `return reply...`-t használnak (a v3-ban a requireAuth return nélkül válaszolt, a requireRole return-nel — eltérő Fastify-életciklus).

**Válasz.** 401 → a globális fetch-figyelő 'session lejárt' eseményt lő, a UI azonnal a PIN-belépőre vált (ez a v3 egyetlen működő hibaútja, megtartjuk). 403 → magyar üzenet ('Ehhez nincs jogosultságod'), a menüpont eleve nem jelenik meg. 429 → a válasz `retryAfterSec` mezőt ad, a UI visszaszámol. A zárolás kulcsa userId+IP, nem csak IP; sikeres belépés CSAK a saját userId számlálóját nullázza.

**Hol látszik.** Felhasználó: teljes képernyős belépő / letiltott gomb / visszaszámláló — egyik sem toast-függő. Szerver: WARN a 401/403/429-re, benne userId (PIN soha).


### Konkurencia (elveszett módosítás)

**Példa.** Két gép ugyanazt a rendelést szerkeszti; a kliens nem küld verziófejlécet, és némán felülírja a másik módosítását.

**Detektálás.** Kötelező (nem opcionális) verzióellenőrzés minden PATCH/PUT-nál: hiányzó `If-Unmodified-Since`/version fejléc → 428 Precondition Required, nem last-write-wins (a v3-ban a fejléc feltételes volt, tehát a védelem kikapcsolható volt véletlenül).

**Válasz.** 409 → a UI 'Valaki más időközben módosította' dialógust nyit a két verzió különbségével, nem néma reload. 428 → programozói hiba, fejlesztésben azonnal látszik.

**Hol látszik.** Modális dialógus a felhasználónak (a v3 néma reloadja helyett, ami a szerkesztést nyom nélkül visszaállította). Szerver: INFO log a 409-ekről — ha sok van, az munkaszervezési jel.


### Hálózati / offline hiba (kliens)

**Példa.** Kiesik a wifi a műhelyben; az SSE-kapcsolat megszakad; az offline sorban lévő művelet visszajátszása 4xx-szel elutasítva.

**Detektálás.** A kapcsolat-figyelő a valódi API-t pingeli (`/api/v1/health`), NEM a Vite SPA-fallbackje által mindig 200-cal megválaszolt `/health`-et — így lokálisan is tesztelhető az offline mód (a v3-ban dev-ben SOHA nem lehetett offline állapotot előidézni). Az SSE-kliens állapotot közöl (connected/reconnecting/failed).

**Válasz.** DEGRADÁLÁS + RETRY, de minden esetben látható jelzéssel: offline sáv a fejlécben, SSE-újracsatlakozáskor 'Élő frissítés szünetel — újracsatlakozás…' jelző. Minden sorba tett művelet (add, update, delete EGYFORMÁN) toastot kap; a v3-ban csak az add adott. A visszajátszáskor véglegesen elutasított (4xx) művelet NEM tűnik el a konzolba: bekerül egy 'Sikertelen műveletek' panelbe, ahonnan megnézhető és újrapróbálható vagy eldobható.

**Hol látszik.** Állandó fejléc-sáv (nem eltűnő toast) az offline/lemaradt állapotra; külön panel a sikertelen műveletekkel; a SSE-állapot ikon.


### Külső eszköz hiba (Chromium / fájlrendszer / backup)

**Példa.** Nincs Chrome a Macen, a PDF-hívás ENOENT-tel száll el; a backup-mappa nem írható; a PDF-archívum útvonala nem létezik.

**Detektálás.** Induláskori próba (PDF-motor detektálás, DATA_DIR és BACKUP_DIR írhatóság-teszt), majd futás közben tipizált hiba a hívási helyen.

**Válasz.** Ismert hiányzó eszköz → 503 + KONKRÉT megoldás a hibaüzenetben, nem 500 + stack ('PDF-motor nincs beállítva. Telepítés: npx @puppeteer/browsers install chrome@stable, majd PDF_CHROMIUM_PATH=...'). A funkció-gomb a UI-n eleve letiltott és tooltipben mondja az okát (a képességeket a /api/v1/ready adja). A sikertelen ütemezett mentés nem csak logol: számlálót léptet, és 2 egymást követő hiba után a rendszer-sáv pirosra vált minden admin felületén.

**Hol látszik.** UI: letiltott gomb + tooltip, rendszer-státusz sáv, /api/v1/ready JSON. Szerver: ERROR log. Külön: a mentések naplója a fő stdout-ra megy (a v3-ban külön /data/backup.log fájlba, amit soha senki nem nézett meg).


### Programozói hiba (kezeletlen kivétel)

**Példa.** undefined property olvasása egy route-ban; elfelejtett await; React render-hiba.

**Detektálás.** Szerver: EGYETLEN `app.setErrorHandler` (a v3-ban egy sem volt) + `process.on('unhandledRejection')` és `('uncaughtException')`. Kliens: `window.onerror` + `unhandledrejection` + React ErrorBoundary.

**Válasz.** Szerver: a hibaválasz MINDIG az egységes boríték `{ error: { code: 'INTERNAL', message: 'Váratlan hiba', requestId } }` — sosem szivárog ki stack vagy belső üzenet; a teljes hiba a logba megy reqId-vel. unhandledRejection → ERROR log + kontrollált leállás (exit 1), hogy a folyamatfelügyelet újraindítsa, ne fusson tovább meghatározatlan állapotban. Kliens: ErrorBoundary MAGYAR hibakártyát mutat 'Újratöltés' gombbal ÉS dev-ben is (a v3 dev-ben újradobta a hibát, amitől fehér képernyő lett, mert a hivatkozott dev-overlay nem létezik ebben a projektben).

**Hol látszik.** Felhasználó: hibakártya a requestId-vel. Fejlesztő: pino ERROR teljes stackkel; a kliens-hiba egy POST /api/v1/client-error hívásban a szerver logjába is bekerül (fejlesztésben ez adja a legtöbb infót).


### Néma elnyelés (meta-osztály — a v3 fő gyengesége)

**Példa.** Üres `catch {}` a removeMany-ben; audit-írás hibája a 201-es válasz mellett; nem-409 update-hiba néma reloadja; 271 toast-hívás, de a <Toaster /> sehol nincs kirenderelve.

**Detektálás.** Három egyszerre érvényes szabály: (1) ESLint `no-empty` catch-re HIBA szinten, és minden szándékos elnyelés kötelezően `// ponytail: szándékos — <indok>` kommentet kap; (2) minden catch-nek pontosan egy dolgot kell tennie: újradob, felhasználónak jelent, vagy pino WARN+ szinten logol — a `console.*` a szerverkódban ESLint-tiltott (a v3-ban 8 diagnosztikailag kritikus ponton ment console-ra a log); (3) egy smoke-teszt ellenőrzi, hogy a Toaster kirenderelődik-e (`render(<App/>); expect(screen.getByTestId('toaster')).toBeInTheDocument()`).

**Válasz.** Nincs 'csendes reload' minta: minden szerver-elutasítás után vagy hibaüzenet jár, vagy egy diff-dialógus. Az audit-írás hibája a fő műveletet is visszagörgeti (egy tranzakcióban) — ha nem tudunk auditálni, nem írunk adatot sem, mert az RBAC/audit kemény invariáns.

**Hol látszik.** Fejlesztés közben: lint-hiba a CI-ban és a szerkesztőben. Futásidőben: minden hiba legalább kettőt elér a háromból (log / UI / ready-státusz).


---

## 4. Lokális futtatás

# ProduktívPro v4 — lokális futtatás macOS-en, Docker nélkül

> Cél: friss Macen, **nulla konfigurációval** elinduljon, és 10 percen belül be tudj lépni.
> Semmi Unraid, semmi Docker, semmi GHCR. Két folyamat: API (5050) + Vite (5173).

---

## 0. Előfeltételek (egyszeri)

```bash
# Node — a natív better-sqlite3 miatt a Node major verziója számít
node -v            # elvárt: v22 LTS vagy újabb (ezen a gépen most: v25.9.0 — megfelel)
npm -v             # 11.x

# Xcode Command Line Tools (a better-sqlite3 forrásból fordulhat)
xcode-select -p    # ha hibázik:  xcode-select --install
python3 --version  # node-gyp-hez kell (macOS-en gyárilag megvan)
```

Ha Node-t most telepítesz: `brew install node@22` vagy `nvm install 22 && nvm use 22`.
**Ne** válts Node-major verziót a projekt élete közben újrafordítás nélkül — lásd a Hibaelhárítás szakaszt.

---

## 1. Klónozás és telepítés

A kód ennek a repónak a gyökerébe kerül (`~/Documents/Projects/Magma v2 - 2026.08.18`) — nincs külön klónozás, a projekt már itt van.

```bash
cd "$HOME/Documents/Projects/Magma v2 - 2026.08.18"
npm install        # egyetlen gyökér-install; npm workspaces linkeli az apps/* és packages/* csomagokat
```

Ellenőrzés, hogy a workspace-linkek élnek:

```bash
ls -l node_modules/@produktivpro
# api -> ../../apps/api
# shared -> ../../packages/shared
```

> `packages/shared` **nyers TypeScriptként** fogyasztódik dev-ben (main/types/exports → `./src/index.ts`).
> **Soha ne futtasd le lokálisan a shared prod-build lépését** — az átírja a package.json exportjait `dist`-re, és attól a Vite és a tsx is eltörik.

---

## 2. Indítás — konfiguráció nélkül

```bash
npm run dev
```

Ez egyetlen paranccsal indítja mindkét folyamatot (`concurrently -k -n api,web`):

```
[api] [config] NODE_ENV=development, időzóna=Europe/Budapest (2026-08-29 09:14)
[api] [config] DATA_DIR=.../Magma v2 - 2026.08.18/data (írható)
[api] [config] DB=.../Magma v2 - 2026.08.18/data/produktivpro.sqlite
[api] [db]     ÚJ, üres adatbázis jön létre
[api] [auth]   JWT-titok generálva és elmentve: .../data/.jwt_secret (chmod 600)
[api] [migrate] 29 fájl / 29 journal / 0 alkalmazva → 29 migráció futtatása…
[api] [migrate] kész: 29 alkalmazva, nincs drift
[api] [bootstrap] FIGYELEM: fejlesztői admin létrehozva — PIN=1234 (production-ben tiltott)
[api] [pdf]    PDF_ENGINE=auto → nem találtam Chromiumot, PDF letiltva (lásd 6. pont)
[api] [backup] ütemezett mentés KIKAPCSOLVA (BACKUP_ENABLED=false)
[api] [server] http://127.0.0.1:5050  (v4.0.0-dev)
[web] VITE ready — http://localhost:5173
```

Amit ebből tudni kell:

- **Nincs `.env` szükség.** A config a saját fájlhelyéből számolja a repo-gyökeret, tehát mindegy, honnan indítod (a v3-ban a `-w @produktivpro/api` cwd-váltás miatt egy másik, üres DB jött létre és nem töltődött be a `.env` — ez v4-ben nem fordulhat elő).
- **A migráció automatikusan lefut**, dev-ben is. Nincs külön kézi lépés, nincs „elindul, de minden lekérdezés no such table".
- Az induló log **mindig kiírja a tényleges DB-útvonalat** — ha valaha üres adatokat látsz, itt nézd meg először, melyik fájlt nyitotta meg.

Külön-külön is indítható:

```bash
npm run dev:api          # csak a backend (tsx watch, :5050)
npm run dev:web          # csak a frontend (vite, :5173)
```

---

## 3. Belépés és első ellenőrzés

1. Nyisd meg: **http://localhost:5173**
2. PIN-belépő → `Admin` → **1234**
3. A fejlécben látszik a verzió (`v4.0.0-dev`).

Parancssori ellenőrzés:

```bash
# élet-jel (statikus, gyors)
curl -s localhost:5050/api/v1/health
# {"status":"ok","version":"4.0.0-dev","time":"..."}

# készenlét (ez néz bele mindenbe) — ez az igazi ellenőrzés
curl -s localhost:5050/api/v1/ready | python3 -m json.tool
```

Egészséges `ready` válasz:

```json
{
  "status": "degraded",
  "checks": {
    "db":         { "ok": true, "file": ".../data/produktivpro.sqlite", "quickCheck": "ok" },
    "migrations": { "ok": true, "applied": 29, "pending": [], "orphanFiles": [] },
    "admin":      { "ok": true, "count": 1 },
    "backupDir":  { "ok": true, "writable": true, "lastBackup": null },
    "pdf":        { "ok": false, "engine": "off", "reason": "Nem található Chromium" }
  }
}
```

**SZABÁLY:** a hiányzó PDF-motor **degradál** — a fenti példa is ezért `"degraded"`. Friss fejlesztői gépen tehát a `/ready` alapból nem zöld, és ez szándékos: a dokumentum vezérelve, hogy semmi ne maradjon csak a naplóban. A `checks` megmondja, mi hiányzik; a UI rendszer-sávja ugyanezt mutatja. Az `/api/v1/health` viszont továbbra is gyors és zöld — az élet-jel és a készenlét két külön kérdés.

---

## 4. A saját konfigurációd (opcionális)

Csak akkor kell, ha el akarsz térni az alapértékektől:

```bash
cp .env.example .env        # a .env a repo GYÖKERÉBEN van, és mindig onnan töltődik
```

Tipikus dev-beállítások:

```bash
LOG_LEVEL=debug
HOST=0.0.0.0                     # ha tabletről is el akarod érni a kioszkot
BACKUP_ENABLED=true              # ha a mentési utat is tesztelni akarod
LOG_FORMAT=json                  # ha az ÉLES log-alakot akarod látni dev-ben
PDF_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
```

Az aktuálisan feloldott konfigot bármikor kiírathatod, a szerver indítása nélkül:

```bash
npm run doctor
```

```
Konfiguráció
  NODE_ENV        development
  PORT            5050            (alapérték)
  DATA_DIR        /Users/.../data (írható)
  DATABASE_FILE   /Users/.../data/produktivpro.sqlite  (2.0 MB, SQLite 3, WAL)
  JWT_SECRET      set (96 char, forrás: data/.jwt_secret)
  CORS_ORIGIN     http://localhost:5173, http://127.0.0.1:5173
  PDF_ENGINE      auto → off  (nem található Chromium)
  TZ              Europe/Budapest

Adatbázis
  migrációk       29/29 alkalmazva, nincs drift
  quick_check     ok
  admin           1 db
  gyanús értékek  0
```

---

## 5. Meglévő (v3) adatbázissal dolgozni

```bash
# 1. MINDIG másolatot használj, sose az élő fájlt
cp "$HOME/Downloads/Magma Docker/data/produktivpro.sqlite" ./data/v3-masolat.sqlite

# 2. mutass rá
echo 'DATABASE_FILE=./data/v3-masolat.sqlite' >> .env

# 3. nézd meg, mi vár rá (ír-e bármit? nem)
npm run doctor --data
```

A `doctor --data` kiírja a konverziós kockázatokat, mielőtt bármi hozzáér:

```
Séma
  hiányzó tábla:   tools                       (0026_tools)
  hiányzó oszlop:  delivery_notes.shipped_quantities  (0028_delivery_shipped)
  alkalmazatlan:   0026, 0027, 0028

Adat — szövegként tárolt számok
  orders.gross_weight_kg          26/26 érték ' kg' utótaggal
  orders.required_material_kg     26/26 érték ' kg' utótaggal
  orders.planned_production_hours 23/23 érték ' óra' utótaggal
  products.weight_per_piece       2 érték vesszős tizedessel: '3,5', '1,1'
                                  FIGYELEM: CAST-tal 3.0 és 1.0 lenne (~30% hiba)
  konverziós sorrend: (1) egység levágása, (2) ',' → '.', (3) parse

Párosítás
  orders.product_id árva          0 / 32
  orders.customer párosítatlan    0 / 32
  customers duplikált név         1: 'Systec Pos-Technology Gmbh' (2 rekord) — kézzel eldöntendő
```

Csak ezután indítsd az appot — az induláskori migráció a **másolatot** hozza szintre, és előtte automatikusan mentést készít a `data/backups/` alá.

---

## 6. PDF-generálás lokálisan (opcionális)

Ezen a gépen jelenleg nincs Chromium-alapú böngésző, ezért a PDF alapból ki van kapcsolva (a UI-n a gomb letiltott, tooltipben az okkal — nem rejtélyes 500-as hiba).

```bash
npx @puppeteer/browsers install chrome@stable
# a kiírt útvonalat tedd a .env-be:
echo 'PDF_CHROMIUM_PATH=/Users/te/chrome/mac_arm-*/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing' >> .env
```

Vagy egyszerűen telepíts Google Chrome-ot — az `auto` detektálás megtalálja. Ellenőrzés:

```bash
curl -s localhost:5050/api/v1/ready | grep -A2 '"pdf"'
```

---

## 7. Prod-szerű futtatás Docker nélkül (érdemes hetente egyszer)

Így derül ki, ami dev-ben soha: a beégetett build-változók, a JSON-log, a statikus kiszolgálás, a fail-fast titok.

```bash
npm run build                      # frontend → dist/, shared+api → apps/api/dist

NODE_ENV=production \
JWT_SECRET=$(openssl rand -hex 48) \
DATA_DIR=./data-prodteszt \
SEED_ADMIN_PIN=1234 \
STATIC_DIR=./dist \
CORS_ORIGIN=http://localhost:5050 \
PORT=5050 \
npm start
```

Nyisd meg: **http://localhost:5050** — most már az API szolgálja ki az SPA-t is, Vite nélkül.

Ellenőrizd, hogy a fail-fast tényleg működik:

```bash
NODE_ENV=production npm start
# várt: [config] JWT_SECRET hiányzik vagy <32 karakter. Generálás: openssl rand -hex 48
# exit code 1
echo $?   # → 1
```

---

## 8. Napi ellenőrző lista

```bash
npm run doctor                              # konfig + DB állapot
curl -s localhost:5050/api/v1/ready         # futásidejű készenlét
npm test                                    # smoke: config-validáció, migrációs drift, Toaster renderelés
npm run lint                                # üres catch / console.* a szerverben → hiba
```

---

## 9. Hibaelhárítás

| Tünet | Ok | Megoldás |
|---|---|---|
| `EADDRINUSE :5050` | fut egy régi API-folyamat | `lsof -ti tcp:5050 \| xargs kill` (macOS-en **nincs** `fuser`) |
| `Error: The module ... was compiled against a different Node.js version` | Node-major váltás | `npm rebuild better-sqlite3` |
| Üres adatok, pedig van DB-d | rossz fájlt nyitott meg | nézd az indulási log `[config] DB=` sorát, majd `DATABASE_FILE=` a `.env`-ben |
| „Backend nem elérhető" kártya | az API fail-fast leállt | nézd meg az `[api]` folyamat stderr-jét — ott van a konkrét env/migrációs hiba |
| PDF gomb letiltva | nincs Chromium | 6. pont |
| Belépés után 403 mindenre | nem admin szereppel léptél be | `npm run doctor` → admin count; szükség esetén `rm data/produktivpro.sqlite*` és újraindítás (üres DB!) |
| 5000-es port furcsán viselkedik | macOS AirPlay Receiver foglalja | ne használd az 5000-et; a projekt 5050/5173-at használ |

**Tiszta lap** (mindent töröl, ne az élő adaton futtasd):

```bash
rm -rf data && npm run dev
```


---

## 5. Kockázatok — mi viselkedik lokálisan másképp

Mindegyiknél az a kérdés, hogyan tesszük **láthatóvá** már fejlesztés közben.


1. MIGRÁCIÓ-IDŐZÍTÉS: a v3-ban a migráció csak a konténer indító szkriptjében futott, tehát a séma-drift mindig csak élesen derült ki — ott viszont azonnal indulás-blokkolóként. Láthatóvá tétel: a v4-ben a migráció és a háromirányú drift-ellenőrzés DEV-ben is minden induláskor lefut, és a /api/v1/ready közli a pending listát; a CI-ban külön lépés bukik el, ha a fájlok, a journal és az alkalmazott migrációk nem esnek egybe.

2. JWT-TITOK ÉLETTARTAMA: dev-ben ephemeral kulcs mellett a fejlesztő megszokja, hogy a restart kijelentkeztet, és soha nem veszi észre, hogy élesben a titok perzisztálása kritikus. Láthatóvá tétel: a v4 dev-ben is FÁJLBA menti a titkot (data/.jwt_secret), tehát a dev-viselkedés azonos az élessel; ha a titok forrása megváltozik, az indulási log kiírja.

3. LOG-ALAK: dev-ben pino-pretty, élesben nyers JSON — a fejlesztő sosem azt a formátumot olvassa, amit üzemeltetéskor kell. Láthatóvá tétel: külön LOG_FORMAT változó, amivel dev-ben is átkapcsolhatsz JSON-ra; a prod-szerű futtatás (runbook 7. pont) heti rutin.

4. PDF-MOTOR: a Chromium csak az éles image-ben létezik, macOS-en nincs — a v3-ban ez ENOENT-500 volt, a kliensen néma `return false`. Láthatóvá tétel: PDF_ENGINE=auto detektál, off módban a végpont 503-at ad a telepítő paranccsal, a gomb letiltott és tooltipben mondja az okát, a /ready pedig degraded-et jelez. A hiányzó képesség így fejlesztés közben is látszik, nem csak felhasználói bejelentésből.

5. STATIKUS KISZOLGÁLÁS ÉS BUILD-IDEJŰ VÁLTOZÓK: dev-ben a Vite szolgálja a frontendet, élesben az API — a service worker, az útvonal-fallback és a VITE_* beégetett értékek csak build után viselkednek élesen (a v3-ban a helyettesítetlen %VITE_APP_VERSION% miatt a SW cache-kulcs sosem változott kiadásonként). Láthatóvá tétel: a prod build fail-fast megáll érvénytelen VITE_APP_VERSION-nél, és a runbook 7. pontja ugyanazon a gépen reprodukálja az éles kiszolgálást.

6. OFFLINE MÓD: a v3-ban a kapcsolat-figyelő a /health-et pingelte, amit a Vite SPA-fallbackje mindig 200-zal válaszolt meg — dev-ben az app MINDIG online-nak látszott, az offline sor visszajátszása lokálisan sosem futott. Láthatóvá tétel: a v4 a /api/v1/health-re pingel (ez a proxy-n megy át), és van egy dev-kapcsoló, ami szimulált offline állapotba visz, hogy a sor és a 'Sikertelen műveletek' panel tesztelhető legyen.

7. IDŐZÓNA ÉS DÁTUMHATÁROK: a jelenlét, a műszaknapok és a cron-mentés helyi idő szerint értelmezettek; ha a fejlesztői Mac és a későbbi szerver zónája eltér, a nap-határon néma egy napos eltolódás keletkezik. Láthatóvá tétel: a TZ explicit env (alapérték Europe/Budapest), és az indulási log minden esetben kiírja a zónát és a pillanatnyi helyi időt.

8. ADATMÉRET ÉS EGYIDEJŰSÉG: lokálisan egy felhasználó, egy böngésző, néhány MB adat — a SQLITE_BUSY, az SSE több-kliens viselkedése és az optimista-konkurencia 409-ei gyakorlatilag sosem következnek be. Láthatóvá tétel: a kötelező (nem opcionális) verzió-fejléc miatt a hiányzó ellenőrzés 428-cal AZONNAL kibukik fejlesztéskor, és egy két-böngészőablakos smoke-forgatókönyv része a kiadás előtti listának.

9. ADATKONVERZIÓS CSONKÍTÁS: a v3-ból hozott adatokban a magyar vesszős tizedes ('3,5') SQLite CAST-tal némán 3.0-ra csonkul (~30% súlyhiba), és a ' kg'/' óra' utótagos értékek JS Number()-rel NaN-t adnak. Ez lokálisan pont ugyanúgy néma, mint élesen. Láthatóvá tétel: a doctor --data minden gyanús értéket tételesen kiír, az import fail-fast, amíg minden eset el nincs döntve, és a konverzió sorrendje kötött (egység levágása → vessző cseréje → parse).

10. BACKUP-ÚT: dev-ben a mentés alapból ki van kapcsolva, tehát a mentési kód lokálisan sosem fut — a v3-ban ráadásul a shell-mentés sima cp-vel másolta a WAL-módú fájlt a -wal társfájl nélkül, és a naplója egy külön fájlba ment, amit soha senki nem nézett. Láthatóvá tétel: a v4-ben egyetlen mentési implementáció van (better-sqlite3 online .backup()), a naplója a fő stdout-ra megy, BACKUP_ENABLED=true-val dev-ben is ugyanaz fut, és két egymást követő sikertelen mentés után a UI rendszer-sávja pirosra vált.

11. JOGOSULTSÁGI VAKFOLT: dev-ben kényelmes a DEV_AUTH_BYPASS, de az RBAC pont attól kemény invariáns, hogy soha nincs kikapcsolva — a bypass alatt fejlesztett képernyőn nem derül ki a hiányzó jogosultság-ellenőrzés. Láthatóvá tétel: production-ben a bypass fail-fast (nem csak kommentben tiltott), bekapcsolva a UI tetején állandó piros sáv van, és a szerver 30 másodpercenként WARN-t logol; az RBAC-teszteket a bypass nem érinti (a guard-réteget közvetlenül tesztelik).

12. KIOSZK-VISELKEDÉS: a PIN-zárolás granularitása egy közös tableten teljesen máshogy viselkedik, mint a fejlesztő egy gépén — IP-alapú kulccsal öt hibás próba az egész műszakot kizárja. Láthatóvá tétel: a v4 userId+IP páron zárol, a 429 mindig retryAfterSec-et ad vissza, és a zárolási logika egy önálló, futtatható teszttel van lefedve (20 dolgozó, egy IP, vegyes jó/rossz PIN — a hatodik helyes PIN nem kaphat 429-et).

