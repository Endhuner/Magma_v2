# ProduktívPro v4 — Váz és Jelenlét (tervdokumentum)

**Dátum:** 2026-08-29 · **Verzió:** v4.0.0 (major — szerkezeti újraépítés)
**Forrás:** `ProduktivPro-Rebuild-Spec.md` (a v3.5.1 éles rendszer 1:1 specifikációja) + a TIR 3.1 jelenlét-modulja
**Dizájn:** [ProduktívPro — Váz és Jelenlét canvas](https://claude.ai/code/artifact/aab27c70-1dba-4220-935e-3ba3cb4d6faf)

---

## 1. Cél és hatókör

A ProduktívPro v3.5.1 újraépítése tisztított sémával, egyetlen adatréteggel és új dizájn-rendszerrel, az éles adat teljes átvételével.

Ez a dokumentum az **első szeletet** specifikálja:

| Réteg | Ebben a szeletben |
|---|---|
| **Séma + migráció** | **TELJES** — minden tábla, minden éles rekord átmigrálva |
| **Backend** | Váz: auth, RBAC, audit, lomtár, SSE, backup, sorszám-kiosztás + a Jelenlét végpontjai |
| **Frontend** | Váz: shell, navigáció, dizájn-rendszer + a Jelenlét négy oldala |
| **Többi modul UI-ja** | Későbbi szeletek (rendelések, gyártás, készlet, szállítás, sablonok, árajánlat) |

**SZABÁLY:** a séma és az ETL teljes, a felület nem. Az éles rendszer addig fut a régin, amíg minden modul UI-ja el nem készül; a v4 párhuzamosan épül, és egy dátumon vált át.

### 1.1 Rögzített döntések

| Kérdés | Döntés |
|---|---|
| Dizájn-nyelv | Claude-nyelv: meleg semleges alapok, agyag/réz kiemelés, serif címsor, IBM Plex Sans törzs |
| Jelenlét időmodell | **Sávos (punch)** — naponta több be/ki sáv, a TIR 3.1 modellje |
| TIR `jelenlet.json` átvétele | **Nem** — a jelenlét üres adatbázissal indul |
| ProduktívPro éles adat | **Teljes migráció** az új sémára |
| Első szelet | Váz + Jelenlét |
| Üres modulok (árajánlat, üzenetek, adatlapok, karbantartás) | **Mind marad** — a karbantartás egyesítve |
| Éjszakai pótlék | **Igen** — külön sáv és szorzó (22:00–06:00, ×1,30) |
| Kioszk-azonosítás | **PIN-es** — be/kijelentkezés csak PIN-nel |
| Havi ív az operátornak | **Igen** — a sajátját láthatja |
| Futtatási környezet | **Lokális, teljesen független** — nincs Unraid, nincs `magma_folyamat`, nincs GHCR |

---

## 2. Architektúra

### 2.1 Ami marad a v3.5.1-ből (bevált, nem nyúlunk hozzá)

- **Stack:** React 19 + Vite 7 + TypeScript + Tailwind 4 · Fastify 5 + Drizzle ORM + better-sqlite3 · npm workspaces monorepo.
- **Egy folyamat mindent kiszolgál:** a Fastify adja a `/api/v1` REST+SSE-t, a SQLite-ot, és — ha a `STATIC_DIR` be van állítva — a lebuildelt SPA-t is. Ez a v3.5.1 legjobb szerkezeti döntése, csak most nem konténerhez kötve.
- **Indulási sorrend:** adatmappa-ellenőrzés → JWT-titok betöltése/generálása → mentés a migráció előtt → migrációk (bukásnál `exit 1`) → önteszt → szerver. Ez a `startup.sh` sorrendje, de **shell-szkript helyett a Node-folyamatban**, hogy dev-ben és éles kiszolgálón is ugyanaz fusson (ld. 2.2.0).
- **Auth:** 4–8 jegyű PIN → bcrypt · JWT httpOnly cookie (`pp_session`) · 8 órás session · konstans idejű login. *(A brute-force zárolás kulcsa változik — ld. 5.4.)*
- **Migrációk:** sorszámozott, idempotens, **kizárólag additív** SQL-fájlok; deployolt migrációt soha nem szerkesztünk.
- **PDF:** `puppeteer-core` — de a Chromium útvonala **detektált**, nem beégetett (ld. 2.2.0).
- **Soft delete / Lomtár:** 30 napos visszaállítási ablak, teljes payload a `trash`-be.

### 2.2 Ami változik

#### 2.2.0 Futtatási modell — lokális és független

**SZABÁLY:** a v4 semmilyen ponton nem köt egy konkrét szerverhez. Nincs Unraid, `magma_folyamat`, `br0`, fix IP, GHCR-workflow és `update-magma.sh`. A fejlesztés és a próbálgatás lokálisan, két folyamattal megy (`API :5050` + `Vite :5173`), és a rendszer **nulla konfigurációval elindul** egy friss gépen.

**SZABÁLY:** a shell-szkriptbe zárt indulási logika (volume-ellenőrzés, titok-kezelés, mentés, migráció) **a Node-folyamatba költözik**. A v3.5.1-ben ez a `deploy/unraid/startup.sh`-ban élt, ezért az `apps/api/src/index.ts` **nem futtat migrációt** — lokálisan a szerver elindul, de minden lekérdezés hiányzó táblára fut. Ez a rendszer legnagyobb lokális vakfoltja, és a v4-ben megszűnik.

A teljes környezeti-változó készlet, a hiba-taxonómia és a lépésről lépésre lokális futtatás külön dokumentumban: **[futtatás, konfiguráció, hibakiszűrés](2026-08-29-produktivpro-v4-futtatas-es-hibakiszures.md)**.

#### 2.2.1 Egyetlen séma-forrás

**Most:** három párhuzamos forrás — `apps/api/src/db/schema.ts`, `src/lib/types.ts` és `packages/shared/src/types.ts` —, a spec maga nyolc helyen ír „Divergencia"-t. A validáció az elavult shared-sémával megy, ami nem `passthrough`: amit nem ismer, azt némán eldobja.

**Új:** `apps/api/src/db/schema.ts` az egyetlen kézzel karbantartott forrás. Ebből `drizzle-zod` **generálja** a `packages/contracts` csomagot (Zod-sémák + TS-típusok), amit a frontend és a backend egyaránt importál. A `packages/shared` és a `src/lib/types.ts` entitás-típusai megszűnnek.

**SZABÁLY:** a `packages/contracts` generált — kézzel nem szerkesztjük. A generálás a buildben és a CI-ban is fut, és az eredményt diffeli: eltérés = build-hiba.

#### 2.2.2 Egyetlen adatréteg

**Most:** négy réteg egymás mellett — `useServerCrud` (saját optimista CRUD), Dexie/IndexedDB repók, `kvStore` localStorage, `useLiveQuery` —, plusz a `makeSyncSetter` JSON-diffelő adapter a régi `setX(prev => next)` mintához.

**Új:** **TanStack Query** (már telepített függőség) + **egy megosztott SSE-kapcsolat**, ami `queryClient.invalidateQueries`-t hív. Ami kikerül: `useServerCrud`, `createCrudHook`, `useCrudKV`, `useLiveQuery`, Dexie, `makeSyncSetter`, a `dexie` és `fake-indexeddb` függőség.

Megmarad az optimista konkurencia (`x-if-unmodified-since` fejléc → `409` → csendes reload + figyelmeztetés), csak a TanStack `onMutate`/`onError` rollbackjével.

**Offline:** csak a **Kioszk** dolgozik offline sorral (üzemi tablet, megbízhatatlan wifi) — egy be/ki rögzítés soha ne vesszen el. Minden más nézet online. A többi offline út (`useOfflineSync`, `dexie`, a globális enqueue) törölve.

**localStorage:** kizárólag UI-preferencia (oldalsáv nyitva/csukva, sűrűség, mentett oszlopszűrők). **SZABÁLY:** üzleti adat, audit-napló és backup soha nem kerül localStorage-ba (a mostani `backups` kulcs a teljes mentést tárolja 5 MB-os kvótában).

#### 2.2.3 Szerver-oldali listák

**Most:** induláskor 22 `useServerCrud` betölti minden entitás teljes listáját.

**Új:** a nagy táblákra (`orders`, `audit_log`, `production_shifts`, `delivery_notes`, `attendance_punches`, `inventory_transactions`) szerver-oldali szűrés/rendezés/lapozás: `GET /api/v1/<resource>?q=&from=&to=&status=&sort=&limit=&offset=` → `{ items, total }`. A kis törzstáblák (vevők, termékek, gépek, anyagok, felhasználók) maradhatnak teljes listán.

#### 2.2.4 SSE-események

**Most:** a `delivery-notes`, `saved-templates` és `label-templates` mind az `'order'` eseményre iratkozik fel, a `production-logs` a `'shift'`-re. Ezért minden rendelés-mentés újratölti a sablonlistákat, egy másik gépen kiállított szállítólevél viszont nem biztos, hogy megjelenik.

**Új:** **minden resource a saját esemény-típusát adja ki és arra iratkozik fel.** A típusnév = a resource neve.

#### 2.2.5 Sorszám-kiosztás a szerveren

**Most:** a kliens számolja a `SZL####` / `CMR####` sorszámot az összes jegy maximumából (+1). Két gép egyidejű exportja ugyanazt a számot adja. Mellette él egy `customer_sequences` tábla (0 sor, halott) és a `DeliverySettingsDialog` harmadik, `SZL-2025-0001` formátuma, ami sosem generálódik.

**Új:** `POST /api/v1/delivery-notes` **tranzakcióban foglal** sorszámot (`document_sequences` tábla: `kind` PK, `next` integer). Egy formátum: `SZL0001` / `CMR0001`. A `customer_sequences` és a dialógus prefix-mezője törölve.

#### 2.2.6 Audit csak a backenden

**Most:** ugyanaz az esemény három helyre írhat — backend `audit_log` tábla, frontend `appendAudit` → `useKV('audit-log')` localStorage (10 000 sor, 5 MB kvóta), és a Dexie `auditLogRepo`. Két különböző id-formátum, gépenként eltérő tartalom.

**Új:** kizárólag a backend `recordAudit` ír. A frontend olvas (`GET /api/v1/audit-log`, lapozva). A `appendAudit`, `useKV('audit-log')`, `pruneAuditLog` és a Dexie-repo törölve. A magyar mező- és entitáscímkék (`FIELD_LABELS`, `entityLabelFor`, `actionLabelFor`) a szerverre költöznek, hogy a napló mindenhol ugyanaz legyen.

#### 2.2.6b Megerősített élő hibák — ezek a v4-ben nem születhetnek újra

A v3.5.1 kódját átvizsgáltuk. Az alábbiak **ellenőrzött tények**, nem gyanúk:

| # | Hiba | Következmény |
|---|---|---|
| 1 | **A `<Toaster />` sehol nincs kirenderelve.** 298 `toast.*` hívás van a kódban, a `Toaster` komponens viszont a `src/components/ui/sonner.tsx`-en kívül egyetlen fájlban sem szerepel. | **A felhasználó egyetlen visszajelzést sem lát** — sem sikert, sem hibát, sem figyelmeztetést. A rendszer „némán" működik és némán hibázik. |
| 2 | **Nincs `app.setErrorHandler`.** | Minden kezeletlen kivétel a Fastify alapértelmezett `{statusCode, error:'Internal Server Error', message}` alakjában jön vissza, a kliens `apiFetch` viszont a `body.error`-t olvassa üzenetnek → **a valódi hibaüzenet mindig elveszik.** |
| 3 | **Nincs `unhandledRejection` / `uncaughtException` kezelő.** | A folyamat meghatározatlan állapotban futhat tovább. |
| 4 | **A `/health` statikus objektum**, nem néz bele az adatbázisba. | Sérült DB mellett is „egészséges". |
| 5 | **Az `index.ts` nem futtat migrációt** (csak a `startup.sh`). | Lokálisan a szerver elindul, de minden lekérdezés hiányzó táblára fut. |
| 6 | **A `DATABASE_FILE`-nak két különböző alapértéke van** (`./data/...` a `config.ts`-ben, `/data/...` a `routes/backup.ts`-ben). | Dev-ben a mentés-letöltő végpont más fájlt keres, mint amit az app ír. |
| 7 | **A PORT három helyen három érték** (`config.ts` 5050, Dockerfile/compose 80, Unraid-sablon 5050→8080). | |
| 8 | **Nyolc env-változó megkerüli a `config.ts`-t** és közvetlenül `process.env`-ből olvas. | Ezért lehet egy fogalomnak két alapértéke (6.). |
| 9 | **A `useServerCrud` nem-409 hibái némán reloadolnak**, a `removeMany` `catch`-e üres. | A szerkesztés nyom nélkül visszaáll, a törölt sor visszatér, üzenet nincs. |
| 10 | **15 `console.*` hívás a szerverkódban** a strukturált pino-napló helyett. | Diagnosztikailag kritikus pontok kimaradnak a naplóból. |

Az 1. tétel önmagában megmagyarázza, miért tűnik a rendszer „csendben elromlónak": a hibakezelés nagy része megvan, csak **sosem jut el a képernyőig**.

**SZABÁLY:** a v4-ben egy smoke-teszt ellenőrzi, hogy a `<Toaster />` kirenderelődik-e. Egy hibaüzenet-út, amit nem véd teszt, elveszik.

#### 2.2.7 Build

**Most:** `tsc -b --noCheck` (frontend) és `tsc --noCheck` (API) — a TypeScript build-időben semmit nem ellenőriz.

**Új:** a `--noCheck` marad a transzpiláláshoz (gyors), de **külön `typecheck` lépés** (`tsc --noEmit`) fut a CI-ban és pre-commitban, és hiba esetén bukik a build.

#### 2.2.8 Függőség-tisztítás

Törölve: `three` (3D — nincs valódi használat), `d3` (a `recharts` fedi), `xlsx` (az `exceljs` marad, két Excel-lib helyett egy), `dexie`, `fake-indexeddb`, `lucide-react`.
**SZABÁLY:** egyetlen ikonkészlet — **Phosphor**. A shadcn-primitívekbe beégetett lucide-ikonok Phosphorra cserélve.

---

## 3. Séma-tisztítás

### 3.1 Táblaszintű változások

| v3.5.1 | v4 | Miért |
|---|---|---|
| `employees` | **törölve** | 0 sor; a spec maga jelöli „HASZNÁLATON KÍVÜL" — a jelenlét a `users.id`-hoz köt |
| `customer_sequences` | **törölve** | 0 sor; a tényleges sorszámozás globális (ld. 2.2.5) |
| `attendance_entries` | **`attendance_punches`** | sávos modell (ld. 5.) |
| `saved_templates` + `label_templates` | **`document_templates` + `template_bindings`** | ld. 3.4 |
| `machines.repairs` (JSON) + `machine_maintenance` | **`machine_maintenance`** (egyesítve) | ugyanaz a fogalom két helyen |
| — | **`document_sequences`** | szerver-oldali sorszám-foglalás |

### 3.2 Kapcsolatok: névről azonosítóra

**Most:** `orders.customer`, `products.customer`, `inventory_items.customer` a vevő **neve** stringként. Ezért kell a „cégnév-átgyűrűztetés" szabály (átnevezéskor kézzel átírni minden hivatkozót) és a háromszintű készlet-tételkeresés (`productId` → `customer+drawingNumber` → `customer+productName`).

**Új:** `customer_id TEXT REFERENCES customers(id)` + `customer_name_snapshot TEXT` (a dokumentumokra nyomtatott, kiállításkori név). Az átnevezés így egy sort érint. `orders`-nél és `products`-nál **NOT NULL**; `inventory_items`-nél **nullable**, mert az alapanyag- és szerszám-tételekhez nem tartozik vevő.

Ugyanígy: `orders.product_id` **kötelezővé** válik (`NOT NULL`). A háromszintű fallback-keresés törölve.

### 3.3 Számok számként

**Most:** `nestCount`, `weightPerPiece`, `cycleTime`, `postProcessingTime`, `piecesPerBox`, `boxesPerPallet`, `spruWeight`, `grossWeightKg`, `requiredMaterialKg`, `plannedProductionHours`, `materials.unitPrice` — mind `TEXT`. Innen a `Number()` / `num()` / `Math.round` konverzió mindenhol (egy hiányzó `Math.round` okozta a spec által említett 400-as hibát).

**Új:** valódi `real` / `integer` oszlopok. Az ETL konvertál; **ami nem konvertálható, az `*_raw` oszlopba kerül és riportba** — nem nullázódik némán.

### 3.4 Sablonrendszer

**Most:** két tábla, öt hozzárendelési hely (`active-templates` kv, `customers.deliveryTemplateId` / `cmrTemplateId` / `labelTemplateId`, `products.labelTemplateId`, `active-label-template` localStorage), négylépcsős fallback-lánc, a `templatesFor()` tömb-átrendezős hackje, és a beismert kivétel: *„recipient esetén mindig a beégetett sablonra megy, mert a mentett sablon elnyelné a szabad tételeket."* A generátorok fallbackként **localStorage-ból** olvasnak — gépenként más sablonnal nyomtat.

**Új (a séma most készül el, a UI egy későbbi szeletben):**

```
document_templates
  id, kind ('delivery'|'cmr'|'box-label'|'pallet-label'|'quote'),
  name, body (sablonszöveg), styles (css), layout (JSON: lapméret, margó, rács),
  translations (JSON: {kulcs: {hu, en, de}} — a {{t.kulcs}} szótára),
  supports_items (boolean — a SZERVER számolja a body-ból, nem kézi kapcsoló),
  created_at, updated_at

document_template_versions
  id, template_id (SZÁNDÉKOSAN FK nélkül — a lomtár-kompatibilitás miatt, ld. 45. döntés),
  version (sablononként növekvő), name, body, styles, layout, translations,
  supports_items, saved_by, created_at
  UNIQUE (template_id, version)

template_bindings
  id, kind, scope ('default'|'customer'|'product'), scope_id (NULL a default-nál),
  template_id, created_at, updated_at
  UNIQUE (kind, scope, scope_id)
```

**SZABÁLY (feloldás):** `customer` > `product` > `default`. Determinisztikus, egyetlen lekérdezés. Nincs „első egyező a tömbben", nincs átrendezés, nincs localStorage-fallback.
**SZABÁLY (validáció):** a sablon mentése validál a mezőkatalógus ellen — ismeretlen helyőrző **hiba**, nem néma üres string. A `supports_items` váltja ki a „recipient" kivételt.
**SZABÁLY (renderelés):** a sablon kitöltése és a PDF is a **backenden** fut. Minden gép ugyanazt kapja, és a készültség-pipa (`labelDoneAt`) a szerver válaszából jön, nem abból, hogy kinyílt-e egy böngészőablak.
**SZABÁLY (nyelvtan — 47. döntés):** a sablonnyelv zárt: `{{mező}}`, legfeljebb **egy** `{{#items}}…{{/items}}` szint, `{{index}}` csak a cikluson belül, `{{t.kulcs}}` a szótárhoz. Feltétel, formázás, beágyazás nincs. A mezőkatalógus a `packages/contracts`-ban él, fajtánként; a validálás a mentéskor fut.
**SZABÁLY (verziótörténet — 45. döntés):** minden tartalmi mentés előbb elteszi a régi állapotot a `document_template_versions`-be, a mentéssel egy tranzakcióban. A visszaállítás nem külön végpont: a kliens a verzió tartalmát PATCH-eli vissza (428/409, audit és automatikus verzió-mentés ingyen).
**SZABÁLY (nyelv — 46. döntés):** a renderelés nyelve a vevő `language` mezője, fallback `hu`. Nyelvenként külön sablon helyett `{{t.kulcs}}` + `translations`.
**SZABÁLY (sorszám — 50. döntés):** a sorszám az **entitásé**, nem a nyomtatásé. Első generáláskor foglalás + pecsételés a `delivery_notes.sequence_number`-re egy tranzakcióban, a render utána; újranyomtatás nem foglal újat; render-hiba nem adja vissza a számot.
**SZABÁLY (átvétel — 49. döntés):** az ETL a **használatban lévő** 7 sablont hozza át (4 aktív + 3 kötött), helyes `kind`-dal; a v3 három kötési mechanizmusa (`active-templates` kv, `customers.*_template_id`, `products.label_template_id`) egységesen `template_bindings`-sorokká válik. A 2 leváltott (hibás helyőrzőjű) sablon és az árva `label_templates`-sor kimarad.

**Szerkesztő (48. döntés):** űrlap-fülek — *Elrendezés* (lapméret, margók, címkerács → `layout` JSON → generált CSS), *Tartalom* (helyőrző-beszúrók a katalógusból), *Szótár*, *Haladó* (nyers HTML/CSS) — élő előnézettel, a katalógus mintaértékeiből.

### 3.5 Egyéb rögzített hibák

- **`orderStatusSchema.catch('Felvéve')` törölve.** Ismeretlen státusz `400`-at ad, nem néma átírást. (Az importőr külön, olvasható hibalistát ad.)
- **Audit entitás-enum egységesítve** — a DB-hint, a TS-union és a shared-készlet ma három különböző halmaz.
- **`TAB_TO_PATH` legacy fül→útvonal híd törölve**, a `?tab=` query-s Sablonok-fülek valódi útvonalakká válnak.
- **PORT:** egyetlen alapérték az egész rendszerben: **`5050`**. A v3.5.1-ben három érték élt egyszerre (`config.ts` 5050, Dockerfile/compose 80, Unraid-sablon 5050→8080). A 80 a konténer-világ maradványa — konténer nélkül macOS-en root-jogot igényelne, ezért az 5050 marad. A Vite dev-proxy alapértéke (`VITE_DEV_API_TARGET`) ugyanerre mutat.
- **CMR ↔ szállítólevél — nem hiba, de törékeny.** A korábbi gyanú, hogy a CMR által auto-létrehozott szállítólevél nem kapja meg a `shippedQuantities`-t, **megdőlt**: az `App.tsx:2234` átadja (`shippedQuantities: shipped ?? undefined`), a `pendingShippedRef` a validációs elágazás előtt áll be, és a `partialShipment.test.ts` teszttel is fedve van. A két mechanizmus (a delivery-jegy viszi a mennyiséget, a CMR-jegyet a `shippedForOrder` kihagyja) pontosan lefedi egymást.
  **Ami viszont valódi kockázat:** ha valaki **kitörli az auto-létrehozott szállítólevelet** és meghagyja a CMR-t, a szállított mennyiség nyoma elveszik — a mennyiség nélküli CMR-jegyet a `shippedForOrder` kihagyja, így a hátralék visszaugrik a teljes rendeltre.
  **SZABÁLY (v4):** a CMR-jegy és a hozzá auto-létrehozott szállítólevél **kölcsönösen hivatkozik egymásra** (`delivery_notes.linked_note_id`), és a párja nélkül egyik sem törölhető — a törlés vagy mindkettőt viszi, vagy elutasításra kerül. A `shippedQuantities` **mindkét rekordba** bekerül; a `shippedForOrder` továbbra is kihagyja a CMR-t a duplázás ellen, de a mennyiség így a CMR-jegyből is rekonstruálható.

---

## 4. Migráció (ETL)

**Forrás:** a v3.5.1 SQLite fájl **másolata** — sosem az élő fájl.
**Eszköz:** `scripts/migrate-v1.ts` — egyszeri, újrafuttatható (a cél-DB-t nulláról építi).

**SZABÁLY:** az ETL **soha nem nyúl éles adathoz.** A jelenlegi cél a lokális próbálgatás; a rendszer nem vált le semmit. Ha egyszer éles adatot érintene, az külön, kifejezett engedéllyel megy.

*A rendelkezésre álló másolat (`~/Downloads/Magma Docker/data`, 2026-07-29) **három migrációval le van maradva**: hiányzik belőle a `tools` tábla (0026), a `tools.currency` (0027) és a `delivery_notes.shipped_quantities` oszlop (0028). Az ETL-nek ezt fel kell ismernie és jelentenie, nem feltételeznie.*

### 4.1 Lépések

1. Forrás-DB megnyitása **csak olvasásra**; a cél v4 séma migrációi lefuttatva egy üres fájlra.
2. **Vevők** először (ők adják az id-ket a névfeloldáshoz).
3. **Névfeloldás:** `orders` / `products` / `inventory_items` `customer` mezője → `customer_id`. Ékezet- és kisbetű-érzéketlen, trimmelt egyezés. Ami nem párosul: `unmatched_customers` riport.
   *Felmért állapot:* mind a 32 `orders.customer` érték pontosan megtalálható a `customers.name` között — a párosítási kockázat gyakorlatilag nulla. **Egy kivétel:** a `customers`-ben duplikált a `"Systec Pos-Technology Gmbh"` név (2 rekord), ezt kézzel kell eldönteni, mielőtt a névfeloldás fut.
4. **Termék-párosítás:** `orders.product_id`; üresnél a `customer_id` + `productName`/`designation` páros. Ami nem párosul: `unmatched_products` riport. Mivel a cél-oszlop `NOT NULL`, az ETL **hibával áll meg**, ha a lista nem üres.
   *Felmért állapot:* mind a 32 rendelésnek van érvényes `product_id`-ja — a `NOT NULL` kikényszerítése biztonságos.
5. **Szám-konverzió** (3.3). **SZABÁLY — kötött sorrend:** (1) egység-utótag levágása, (2) `,` → `.`, (3) parse. Fordított sorrendben a vesszős értékek elvesznének. Ami így sem szám: `*_raw` + `unconvertible_numbers` riport.

   A júliusi másolaton felmért, **valódi** konverziós kockázatok:

   | Oszlop | Mit talál | Naiv konverzió eredménye |
   |---|---|---|
   | `orders.gross_weight_kg` | 26/26 érték `" kg"` utótaggal | `Number()` → `NaN` |
   | `orders.required_material_kg` | 26/26 érték `" kg"` utótaggal | `Number()` → `NaN` |
   | `orders.planned_production_hours` | 23/23 érték `" óra"` utótaggal | `Number()` → `NaN` |
   | `products.weight_per_piece` | 2 érték vesszős tizedessel (`"3,5"`, `"1,1"`) | SQLite `CAST` → **3.0 és 1.0 — némán ~30% súlyhiba** |

   Az utolsó sor a legveszélyesebb: nem hibázik, csak rossz értéket ad. Ezért fail-fast az import, amíg minden nem-parse-olható érték nincs jelentve és eldöntve.
6. **Sablonok:** `saved_templates` + `label_templates` → `document_templates`; a `customers.*TemplateId`, `products.labelTemplateId` és az `active-templates` kv → `template_bindings`.
7. **Karbantartás:** `machine_maintenance` + a `machines.repairs` JSON-tételek → egyesített `machine_maintenance`.
8. **Jelenlét:** `attendance_entries` (jelenleg 1 sor) → `attendance_punches` (soronként egy sáv). A TIR `jelenlet.json`-t **nem** hozzuk át.
9. **Sorszám-számláló:** `document_sequences` feltöltése a meglévő `SZL####`/`CMR####` maximumából.
10. `audit_log`, `trash`, `machine_planning_log`, `app_settings` → 1:1.

### 4.2 Ellenőrző riport (élesítési kapu)

A szkript `migration-report.md`-t ír:

- táblánként **forrás-darabszám vs. cél-darabszám** (eltérés = bukás),
- párosítatlan vevőnevek listája,
- párosítatlan rendelés→termék párok listája,
- konvertálhatatlan számértékek (tábla, id, mező, nyers érték),
- a nem migrált táblák és a kihagyás oka.

**SZABÁLY:** az élesítés csak akkor mehet, ha a darabszámok egyeznek és a párosítatlan listák üresek (vagy a maradékot kézzel rendezted). A régi DB érintetlen marad; visszaállás = a régi konténer visszaindítása.

---

## 5. Jelenlét modul

### 5.1 Miért sávos modell

A v3.5.1 `attendance_entries` táblája **naponta egy sort** enged (`inTime` / `outTime`). Ez nem tudja kezelni az ebédszünetet, a megszakított műszakot és az éjfélen átnyúló éjszakázást. A TIR 3.1 (`jelenlet.json` + `attendance.py`) naponta több sávot tárol, nyitott sávval („Még bent") — ez a valóságot leképező modell.

### 5.2 Adatmodell

```sql
CREATE TABLE attendance_punches (
  id          TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES users(id),
  work_date   TEXT NOT NULL,                       -- YYYY-MM-DD: a BELÉPÉS napja
  in_at       TEXT NOT NULL,                       -- ISO, UTC, ms
  out_at      TEXT,                                -- NULL = még bent
  source      TEXT NOT NULL DEFAULT 'kiosk',       -- kiosk | kiosk-offline | manual | import
  note        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  CHECK (out_at IS NULL OR out_at > in_at)
);
CREATE INDEX attendance_emp_date_idx ON attendance_punches (employee_id, work_date);
CREATE UNIQUE INDEX attendance_one_open_idx ON attendance_punches (employee_id) WHERE out_at IS NULL;
```

**SZABÁLY:** dolgozónként **legfeljebb egy nyitott sáv** — adatbázis-szinten kikényszerítve (részleges unique index), nem alkalmazás-szinten. Ez zárja ki a TIR duplán-belépés hibáját.
**SZABÁLY:** a `work_date` a **belépés** napja; az `out_at` átnyúlhat a következő napra. A sáv **egészben** a `work_date` napjához tartozik — az éjszakai műszak nem hasad két sorra a havi íven.

**SZABÁLY (két külön kérdés, ne keverd):** *melyik naphoz tartozik a sáv* → a `work_date` dönti el (a belépés napja). *Melyik pótlék-sávba esik egy perc* → a **perc saját naptári napja és órája** dönti el (ld. 5.3). Egy péntek 22:00 → szombat 06:00 műszak tehát a **péntek** sorában jelenik meg, de a szombatra eső hat órája hétvégi pótlékkal számol.
**SZABÁLY:** nyitott sáv **nem záródik automatikusan.** 16 óránál régebbi nyitott sáv figyelmeztetést kap a Napi listán (elfelejtett kijelentkezés), de az adatot csak ember javíthatja — automatikus lezárás adathamisítás lenne.

A `leave_requests` tábla változatlan (`pending` / `approved` / `rejected`).

### 5.3 Számítási mag — `packages/contracts/src/attendanceCalc.ts`

Tiszta függvények, React nélkül, unit-tesztelve:

| Függvény | Jelentés |
|---|---|
| `openPunch(punches)` | a nyitott sáv, vagy `null` |
| `dayMinutes(punches, now)` | a nap összes perce (nyitott sáv `now`-ig) |
| `dayBreakdown(punches, workdayFn, settings)` | `{ normal, afternoon, night, weekend }` percben |
| `weightedMinutes(breakdown, settings)` | pótlékolt óraegyenérték |
| `monthlySummary(punches, workdayFn, settings)` | `{ normal, afternoon, weekend, weighted, daysWorked }` |
| `workdaysBetween(from, to, workdayFn)` | szabadság-munkanapszám |
| `usedLeaveWorkdays(requests, year, workdayFn)` | felhasznált keret |

**SZABÁLY (bontás — négy egymást kizáró sáv).** Minden perc pontosan egy sávba esik, és a besorolás a **perc saját naptári napja és órája** szerint történik (nem a `work_date` szerint). Ezért kap a `dayBreakdown` munkanap-függvényt és nem egy logikai értéket: egy péntek 22:00 → szombat 06:00 műszak első két órája éjszakai, a maradék hat órája hétvégi.

Sorrend, az első illeszkedő nyer:

| # | Feltétel | Sáv | Szorzó |
|---|---|---|---|
| 1 | a perc napja nem munkanap (hétvége vagy ünnep) | `weekend` | ×1,50 |
| 2 | a perc a 22:00–06:00 ablakban van | `night` | ×1,30 |
| 3 | a perc 14:00 után van | `afternoon` | ×1,15 |
| 4 | egyébként | `normal` | ×1,00 |

**SZABÁLY:** a szorzók **nem halmozódnak** — egy hétvégi éjszakai perc `weekend` (×1,50), nem `weekend × night`. Ha később halmozott elszámolás kell, az új `settings` mezővel kapcsolható be, a sávbontás nem változik.

`DEFAULT_ATTENDANCE_SETTINGS`: `afternoonStartHour: 14`, `afternoonMultiplier: 1.15`, `nightStartHour: 22`, `nightEndHour: 6`, `nightMultiplier: 1.30`, `weekendMultiplier: 1.5`, `yearlyLeaveDays: 25`. Az `app_settings` `attendance-settings` kulcsán él, a Beállításokból szerkeszthető. A 22:00–06:00 ablak és a +30% a magyar gyakorlatot követi, de **minden érték beállítás**, nem beégetett konstans.

**Munkanaptár** (`work-calendar` kulcs) változatlan a v3.5.1-ből: `workdays[]`, `observeHolidays`, `extraWorkdays[]`, `extraOffdays[]`; magyar ünnepek fix + mozgó (nagypéntek, húsvéthétfő, pünkösdhétfő) a Meeus–Jones–Butcher algoritmussal. Döntési sorrend: `extraOffdays` → `extraWorkdays` → hétnap → ünnep.

### 5.4 Nézetek

**`/jelenlet` — Kioszk** (üzemi tablet, `Üzem` sűrűség alapból)
Operátor-kártyák rácsban. Állapotok prioritási sorrendben: *Szabadságon* (jóváhagyott kérelem fedi a mai napot) → *Bent van* (van nyitott sáv) → *Végzett* (van lezárt sáv, nyitott nincs) → *Még nem érkezett*. A kártya mutatja a mai sávokat és az eddigi összeget. Egy gomb: nincs nyitott sáv → **Érkezés** (új sáv), van → **Távozás** (`out_at` beírása). Fejlécben „Bent: N fő" és a mai összóra.

**SZABÁLY (PIN):** a kioszk **nem** rögzít PIN nélkül. A gomb megnyomása érintőbarát PIN-panelt nyit, és a rögzítés csak a saját PIN helyes megadása után történik meg. A PIN-t a meglévő `users.pin_hash` bcrypt-hasheléssel ellenőrizzük.

**SZABÁLY (a `TouchNumpad` nem használható változtatás nélkül):** a meglévő komponens **maszkolatlanul** jeleníti meg a beírt értéket, és **levágja a vezető nullákat** — egy `0123` PIN-t `123`-má tenne. A PIN-panel maszkolt, karakter-pontos beviteli mező; a projektben már telepítve, de sehol nem használva ott a shadcn `InputOTP`, ez a kiindulás.

*A jelenlegi kioszk a kódban SEMMILYEN azonosítást nem kér:* kilistázza az összes `operator` szerepű felhasználót, és egy kattintás bárkinek rögzíti az érkezését. Az egyetlen védelem az, hogy az app az `AuthGate` mögött van — vagyis a tableten bejelentkezik egy ember, és utána bárki bárki nevére üthet.

**SZABÁLY (a kioszk nem nyit session-t):** a `POST /api/v1/attendance/punch` **egyszeri** művelet — `{ employeeId, pin }` bemenet, és **nem** állít be `pp_session` sütit. A kioszk-tablet így nem marad bejelentkezve senki nevében.

**SZABÁLY (kioszk-zárolás):** a brute-force védelem kulcsa a **`userId` + IP páros**, nem a puszta IP és nem is a puszta `userId`. 5 hibás PIN → 60 mp zárolás, csak arra a dolgozóra, arról a gépről. A kioszk-végpont ezen felül külön, laza IP-limitet kap a teljes elárasztás ellen.

Miért páros:
- **Csak IP:** egy közös tabletről húsz ember jelentkezik ugyanarról a címről — az első ember öt elgépelése az egész műszakot kizárná.
- **Csak `userId`:** bárhonnan öt rossz PIN-nel célzottan ki lehetne zárni egy dolgozót a saját kioszkjáról (kizárás-DoS).
- **Páros:** mindkettőt kizárja, és a kötelező teszt (20 dolgozó, egy IP, a hatodik **helyes** PIN nem kaphat `429`-et) ezzel is zöld.

**Offline:** a be/ki rögzítés helyi sorba kerül és visszajátszódik — ez az egyetlen offline út a rendszerben. Offline a PIN-t nem tudjuk ellenőrizni, ezért a sor a **beírt PIN-t nem tárolja**: offline módban a rögzítés `source: 'kiosk-offline'` jelöléssel megy be, és a Napi listán külön jelölést kap, hogy utólag ellenőrizhető legyen.

**`/jelenlet/napi` — Napi lista** (ÚJ, a TIR 3.1 „Termelési jelenlét" táblája)
Oszlopok: Név · Dátum · Belépés · Kilépés · Időtartam · Nap össz. · Forrás · Megjegyzés · Művelet.
Szűrők: `Minden / Bent / Lezárt`, névkeresés, dátumtól–ig; „Bent: N fő" jelző; **Excel-export** (a TIR `export-excel` végpontjának megfelelője, `exceljs`-szel).
**SZABÁLY:** a szerkesztés és törlés **`id` alapján** megy, nem lista-index alapján (a TIR `PUT /{index}` / `DELETE /{index}` a lista rendezésétől függ — versenyhelyzetes és törékeny). Ezt nem vesszük át.

**`/jelenlet/havi-iv` — Havi ív** (nyomtatható álló A4)
Egy dolgozó egy hónapja. Az „Érkezés / Távozás" két oszlopa helyett **egy „Munkaidő-sávok" oszlop** (a napra eső sávok, `(+1)` jelöléssel az átnyúlóra), mellette Óra, Egyenért. és Megjegyzés. Sorháttér: nem-munkanap halvány, jóváhagyott szabadság zöldes, függő kérelem borostyán. Lábléc: normál / délutáni / **éjszakai** / hétvégi bontás + összóra + súlyozott össz + szabadság- és ledolgozott napszám. Nyomtatásnál csak az ív látszik, aláírás-sorokkal.

**`/jelenlet/szabadsagok` — Szabadságok**
Kérelem-beadás (dolgozó, -tól, -ig, megjegyzés) élő munkanap-előnézettel és éves keret-sávval. **SZABÁLY:** a keret túllépése csak **figyelmeztet**, nem tilt. Lista `requestedAt` szerint csökkenően; jóváhagyás/elutasítás **adminjog**; operátor csak magának adhat be.

### 5.5 Hozzáférés

| Útvonal | v3.5.1 | v4 | Miért |
|---|---|---|---|
| `/jelenlet` Kioszk | admin + operator | **változatlan** | |
| `/jelenlet/napi` Napi lista | *(nem létezett)* | **admin** | mások munkaideje HR-adat |
| `/jelenlet/havi-iv` Havi ív | admin | **admin: bárkié · operator: csak a sajátja** | a dolgozó lássa a saját ívét |
| `/jelenlet/szabadsagok` | admin + operator | **változatlan** | |

**A Havi ív sor hozzáférés-lazítás** (operátor eddig egyáltalán nem látta) — **jóváhagyva 2026-08-29-én.** A lazítás szigorúan önmagára korlátozódik: az operátornak az operátor-választó nem jelenik meg, és a backend a `employeeId`-t a JWT-ből veszi, nem a kérésből. Más dolgozó ívét operátorként nem lehet lekérni, még kézzel írt URL-lel sem.

**SZABÁLY (kétrétegű védés) változatlan:** `RequireRole` a route-on ÉS `permissions` a backend CRUD-on; a NAV `roles` halmaza és a route-guard `allowed` halmaza egyeznie kell.

---

## 6. Dizájn-rendszer

**Most:** három egymásra rétegzett token-réteg „az utolsó nyer" alapon (`main.css` shadcn-alap → `theme.css` 30 Radix-színcsalád a `#spark-app` scope-on, GitHub Spark-örökség → `index.css` az igazi), plusz négy skin (`prime`, `ipari`, `minimal`, `uzemi`) és egy halott `darkMode: [data-appearance="dark"]` beállítás.

**Új:** **egyetlen `tokens.css`.** A `theme.css`, a `#spark-app` scope, a Radix-színimportok, a skin-rendszer (`skins.css`, `SkinSelect`, `users.skin`) és a halott `darkMode` beállítás törölve.

### 6.1 Tokenek

| | Világos | Sötét |
|---|---|---|
| Alap | `#FAF9F5` | `#1A1815` |
| Felület | `#FFFFFF` | `#232019` |
| Panel | `#F3F1EA` | `#201D17` |
| Szöveg | `#1F1E1B` | `#F1EDE3` |
| Halvány szöveg | `#6E6A60` | `#A69F91` |
| Keret | `#E4E0D4` | `#332F26` |
| Kiemelés (agyag) | `#C15F3C` | `#E0876A` |

Státusz: siker `#4F6F52` · figyelem `#B0722F` · hiba `#A63D2F` (sötétben világosított párjaik). A sötét téma **külön hangolt**, nem invertálás.

**Tipográfia:** Source Serif 4 (címsor) · IBM Plex Sans (törzs) · JetBrains Mono + `tabular-nums` (**minden szám**).
**Forma:** radius 8–12 px, 1 px lágy keret, halk árnyék.

### 6.2 Sűrűség négy skin helyett

| Mód | Sormagasság | Betű | Gomb |
|---|---|---|---|
| **Iroda** | 34 px | 13–14 px | 38 px |
| **Üzem** | 46 px | 15 px | 52 px |

**SZABÁLY:** `@media (pointer: coarse)` automatikusan `Üzem`-re vált, de a fejlécből kézzel felülbírálható. A választás **eszközönként** él (localStorage), nem felhasználónként — az üzemi tablet így akkor is `Üzem` marad, ha admin lép be rajta.

**SZABÁLY (rendelés-státusz színek):** a tíz státusz egy harmonikus, meleg skálán ül (ld. a canvas „Dizájn-rendszer" lapján) — nem tíz egymástól független szín.

**SZABÁLY (memória-preferencia):** ha a rendszerbe bármikor szín-választó UI kerül, azt a v1.3.0 színválasztó-sémával kell megvalósítani.

---

## 7. Amit ez a szelet NEM tartalmaz

Rendelések, gyártás, készlet, szállítás/CMR, sablonszerkesztő, árajánlat, riportok UI-ja. A **sémájuk és a migrációjuk elkészül**, a felületük későbbi szeletekben:

**1.** Törzsadat (vevő / termék / rendelés) → **2.** Gyártás → **3.** Készlet → **4.** Szállítás + sablonrendszer → **5.** Árajánlat / árlisták → **6.** Űrlapok, üzenetek, adatlapok, riportok

---

## 8. Ellenőrzés

**Egy futtatható teszt-készlet a jelenlét-magra** (`attendanceCalc.test.ts`, vitest):

1. Napi összeg több sávval (ebédszünet).
2. Nyitott sáv `now`-ig számol.
3. Éjfélen átnyúló sáv a belépés napjához tartozik, és nem hasad.
4. Nem-munkanapon minden perc `weekend`.
5. Munkanapon a 14:00-s határ helyesen vág `normal` / `afternoon` közt.
6. Súlyozás: `normal + afternoon×1.15 + weekend×1.5`.
7. Havi összesítő: hiányos nap (nyitott sáv az előző hónapban) kimarad.
8. `workdaysBetween` évhatáron vág.

**Váz-szintű futtatható ellenőrzések** — mindegyik egy megerősített v3.5.1-hibát fed le (2.2.6b):

| Teszt | Mit véd |
|---|---|
| `render(<App/>)` → a `Toaster` a DOM-ban van | a 298 toast-hívás tényleg lát képernyőt |
| Hibás env-készlet → a config **minden** hibát összegyűjtve jelent, majd `exit 1` | nincs „az első hibánál dobunk", nincs csendes default-olás |
| Migrációs drift háromirányú összevetése (fájl ↔ journal ↔ `__drizzle_migrations`) | árva és alkalmazatlan migráció nem maradhat észrevétlen |
| `/api/v1/ready` sérült DB-vel `503`-at ad | a statikus `/health` hazugsága nem ismétlődik |
| Kioszk-zárolás: 20 dolgozó, egy IP, vegyes jó/rossz PIN — a hatodik **helyes** PIN nem kaphat `429`-et | a közös tablet nem zárolható ki egy ember hibájából |
| Szám-konverzió: `"12,5 kg"` → `12.5`, `"3,5"` → `3.5`, `"—"` → hiba (nem `0`) | a néma ~30%-os súlyhiba |
| ESLint: üres `catch`, `console.*` a szerverkódban → **hiba** | a néma elnyelés meta-osztálya |

**Migrációs kapu:** a `migration-report.md` darabszám-egyezése (4.2).
**Smoke:** `npm run doctor` + `GET /api/v1/ready` + belépés + egy PIN-es be/ki rögzítés.

---

## 9. Döntések és nyitott pontok

### 9.1 Lezárva (2026-08-29)

| # | Kérdés | Döntés |
|---|---|---|
| 1 | Éjszakai pótlék | **Igen.** Négy egymást kizáró sáv, 22:00–06:00 ×1,30, nem halmozódik (5.3) |
| 2 | Kioszk-azonosítás | **PIN-es.** Session nélküli egyszeri művelet, dolgozónkénti zárolás (5.4) |
| 3 | Havi ív hozzáférés | **Az operátor a sajátját láthatja**, `employeeId` a JWT-ből (5.5) |
| 4 | CMR rész-szállítás | **Nem hiba** — ellenőrizve. A valódi kockázat a jegypár szétesése; kölcsönös hivatkozás + együttes törlés (3.5) |
| 5 | Futtatási környezet | **Lokális és teljesen független.** Nem vált le semmit, nincs Unraid/GHCR-kötés (2.2.0) |

### 9.2 Maradék kérdések

1. **Élesítés.** A jelen terv lokális próbálgatásra szól, és semmit nem vált le. Ha a v4 egyszer éles környezetbe kerül, az külön döntés — addig sem az éles adatbázishoz, sem a `magma_folyamat` konténerhez nem nyúlunk.
2. **Duplikált vevőnév.** A `customers`-ben két rekord viseli a `"Systec Pos-Technology Gmbh"` nevet. Az ETL névfeloldása előtt el kell dönteni, melyik marad — vagy össze kell vonni őket.
3. **Halmozott pótlék.** A jelenlegi modell egy percre egy szorzót ad (hétvégi éjszakai = ×1,50, nem ×1,50×1,30). Ha a bérszámfejtés halmozott elszámolást vár, ez beállítássá tehető.
4. **Import-hibás számok.** A `" kg"` / `" óra"` utótagú és vesszős tizedesű értékeknél az ETL megáll. Ha a lista hosszú lesz, kérdés, hogy javítjuk-e őket a régi rendszerben, vagy az ETL írja át automatikusan naplózva.
