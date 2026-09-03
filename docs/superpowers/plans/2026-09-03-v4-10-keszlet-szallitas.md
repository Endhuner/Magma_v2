# ProduktívPro v4 — 10. terv: Készlet + Szállítás + Dokumentumok

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Cél:** a v3 szállítás-lánca — jegy-kiállítás több rendelésből, CMR+kísérő-SZL pár, készlet-levonás, hátralék — újraépül a v4 idiómáival, EGY szerver-tranzakcióval a kiállításra; mellé a Készlet-modul (lista, polc, raktári bevét, anyaglista, alapanyag-tároló), az Etikett-áttekintő, a Cégadatok képernyő és a két hivatalos űrlap (MOHU, Intermetal).

**Architektúra:** az ADATRÉTEG ITT IS KÉSZ — a `delivery_notes` (30 migrált jegy), `inventory_items` (4 tétel), `inventory_transactions` (94 mozgás), `materials`, `filled_forms` tábla mind a sémában és migrálva van; **ebben a tervben NULLA migráció és NULLA sémaváltozás születik**. A terv API-t és felületet épít. A modul két nagy architekturális változása a v3-hoz képest: (1) a kiállítási lánc (jegy + CMR-pár + készlet-levonás + shipped_quantities) a v3-ban kliens-oldali hívássor volt — itt **egy szerver-tranzakció** (60. döntés); (2) a hátralék a jegy-alapú kumulatív modellből számol valós szállított mennyiséget (59. döntés), a mai „bármilyen jegy = teljes szállítás" heurisztika helyett.

**Kötelező háttér:** [00-dontesek.md](00-dontesek.md) **59–65. döntése** (7. kör) + az elfogadott YAGNI-feltételezések ugyanott. Kereszthivatkozások: 50. (sorszám az entitásé — a pecsét-motor NEM változik: első nyomtatás pecsétel, `lib/sequenceStamp.ts`), 53.+56. (szállítási mérföldkövet az EMBER lépteti — a kiállítás NEM ír státuszt), 19. (kézzel írt route = vékony hívó a négy építőelemmel), 24. (resource-név = URL = SSE = query-kulcs), 42. (audit nem törölhető), 44. (broadcast a commit UTÁN).

**Verziózás:** minden feladat commitja emeli az `apps/api/package.json` verzióját (13. döntés — az egyetlen forrás). Új modul-képesség = **minor**, közbeeső javítás = patch. A kiindulás 4.8.0; az 1. feladat **4.9.0**, a 8. feladat **4.16.0**.

---

## Mielőtt hozzákezdesz

- Ág: `v4-vaz`. Minden feladat SAJÁT, ÚJ committal zárul — `--amend` tilos.
- Négy kapu minden commit előtt: `npm test && npm run lint && npm run typecheck && npm run contracts:check`, plusz `npm run build` (fő chunk < 500 kB; az oldalak lazy-k).
- **PORTOK — kemény szabály:** a felhasználó a `:5050` / `:5173` páron böngészi a saját adatait. Ezekhez NEM nyúlunk. Élő ellenőrzés: `PORT=5094` + `--port 5204` (feladatonként a megadott pár), scratch `DATA_DIR`-rel. Ha a megadott port foglalt, válassz másikat és JELENTSD — idegen folyamatot leállítani tilos. Leállítás **kizárólag a saját PID-del** (`$!` vagy `lsof -ti:<port>`), soha `pkill -f` mintával.
- **Egyszerre EGY élő-ellenőrzéses feladat fut.**
- **Forrás-adatbázisok CSAK OLVASHATÓK.** Scratch `DATA_DIR`-be MÁSOLATOT tégy. **FIGYELEM: a `/tmp/pp-munka` AVULT (a 0003-as migrációnál áll) — ne használd.** Friss forrás kettő van: a feltárás 0009-es másolata (`<scratchpad>/elo-adat/produktivpro.sqlite` — a feltáró jelentés „pp-friss.sqlite" néven hivatkozza, a fájl valódi neve ez) vagy a valódi forrás FRISS másolata (`~/Documents/Projects/v4-proba-adat/produktivpro.sqlite`). A v3 élő DB (`~/Downloads/Magma Docker/data/produktivpro.sqlite`) szintén csak olvasható.
- **Formázót ne futtass** (nincs `prettier --write` az egész repóra; csak a saját diffed).
- Kommentek és felület magyarul, a meglévő házirend szerint.

**Adat-tények, amikre a kódnak készülnie kell** (a feltárásból):

- **30 örökölt jegy pillanatkép nélkül** (`customer_snapshot_at = ''`, 0 sablon-kötés, 0 fagyott feladó): nyomtatásuk törzs-fallback + mai sablon/feladó — SZÁNDÉKOS (a betöltő már így működik); a lista-UI „örökölt" jelzőt tesz rájuk (4. feladat). `issue_date` 9 jegyen üres; `shipped_quantities` mind NULL → a hátralék-matek „régi jegy = teljes szállítás" szabálya kötelező (3. feladat).
- **9 örökölt CMR párosítatlan** (`linked_note_id` mind NULL): NEM linkeljük vissza őket — a `shippedForOrder` a CMR-t amúgy is kihagyja, tehát a hátralék jó; a lista-UI ezeknél egyszerűen nem mutat párt. Kimondva, nem elfelejtve.
- **76 árva készlet-tranzakció** (a v3 törlése nem lomtárazott): a tételenkénti mozgás-lista sosem éri el őket (tétel-oldalról indul); a `netDeductedForOrder` viszont rendelés-oldalról összegez, és beleszámolja őket — ez a BIZTONSÁGOS irány (a plafon csak kisebb levonást enged, dupla levonást nem). A mozgás-lista join-ja tűrje a hiányzó tételt („— törölt tétel").
- **`orders.delivery_note` / `orders.cmr` mezők ELAVULNAK:** v3-ból migrált héjak (17/32 kitöltve). Semmi új nem írja őket (a v4-ben a sorszám csak az első nyomtatáskor születik, a kiálláskor nincs mit beírni); az 5. feladat után semmi nem is olvassa őket — az Etikett SZL/CMR pipája a `delivery_notes`-ból SZÁRMAZTATOTT (6. feladat). A mezők maradnak a sémában (adat-átjárás).
- **`materials`: 0 sor a valós adatban** — az anyag-ág a 63. döntés szerint ENNEK ELLENÉRE megépül; a UI üres-állapota (`TablaAllapotSor`) az első benyomás.
- **ZÁRVA BUKÁS élesítéskor:** a most felvett `inventory`, `materials`, `delivery-notes` resource minden MÁR ELMENTETT jogosultság-mátrixban `none` (ami nincs kimondva, az none) — élesítés után az admin kézzel osztja ki a szinteket a Jogosultságok képernyőn. Ez nem hiba, hanem a rendszer kimondott szabálya; itt kimondjuk, hogy senki ne lepődjön meg.

**Ami SZÁNDÉKOSAN nem épül** (elfogadott YAGNI, ld. 00-dontesek 7. kör): Eszközlista (64. döntés — a route „hamarosan" marad, a `tools` séma marad); egyéni (rendelés nélküli) szállítólevél és `extraItems` (0/30 használat — a séma-mezők maradnak); jegy-email és Excel-újraexport (mailto + xlsx-utak, 0 adat-nyom); vevőnkénti sorszámozás (v3-ban is halott); fuvarozó-mezők (61. döntés — kézi kitöltés marad); napi anyagfogyás-KÖNYVELŐ háttérfolyamat (`materialConsolidation` — csak az ÉLŐ becslés épül meg; a napi összesítő 'out' könyvelés külön döntés, ha az anyag-ág tényleg használatba áll); jegy-törléskori készlet-visszatöltés és státusz-visszaállítás (a v3-ban sem volt, 6 hét alatt 0 törlés — a törlés lomtárba tesz, ennyi); sorszám-hézag kezelés (a pecsét-modell hézagtűrő).

---

### 1. feladat: Készlet alap — két erőforrás-sor, service-kiemelés, API (→ v4.9.0)

A 6 pontos resource-checklista (a gyártás-terv 1. feladatának precedense) az `inventory` és `materials` sorokra. Séma-pont kihagyva: tábla, `AUDIT_ENTITY_TYPES` (`inventoryItem`, `inventoryTransaction`, `material`) és `CONTRACT_NAMES` már kész — **0 migráció**.

**Fájlok:**
- Módosít: `packages/contracts/src/permissions.ts` (két erőforrás, alapértékek, címkék — CODED_CAPS-sor NEM kell, ld. lent)
- Módosít: `apps/api/src/lib/permissions.ts` (SSE_TYPE_RESOURCE), `apps/api/src/lib/permissions.test.ts` (KAPU_PROBA)
- Létrehoz: `apps/api/src/lib/inventoryService.ts` (+ `inventoryService.test.ts`), `apps/api/src/routes/inventory.ts` (+ `inventory.test.ts`)
- Módosít: `apps/api/src/lib/productionService.ts` (a kiemelt segédek importja + inventory-broadcast), `apps/api/src/index.ts` (regisztráció), `src/lib/navigation.ts` (resource a /keszlet elemekre)

**JOGOSULTSÁG-JAVASLAT — a felhasználó ITT bírálja felül, ha nem ért egyet (rögzített hozzáférés-szabály, a terv-review tárgya):**

| erőforrás | operátor | megtekintő | indok |
|---|---|---|---|
| `inventory` | **read** ⚠ | **read** ⚠ | a v3 /keszlet MINDEN szerepnek látszott; a műhely a polcot nézi. Írás (bevét/leltár/anyag-művelet/hely) alapból csak admin, a mátrixban megnyitható. |
| `materials` | **read** ⚠ | none | a v3 Anyaglista admin+operátor (AO) volt, megtekintőnek nem. Írás alapból admin. |

⚠ **FIGYELEM (eltérés-jelzés):** az operátor `inventory: read` és `materials: read`, valamint a megtekintő `inventory: read` alapértéke ELTÉRÉS a kereskedelmi „zárva indul" elvtől — az indok a v3 tényleges láthatóságának megőrzése (mint az 58. döntés `machines: read` sora). Ha a felhasználó szigorúbbat akar, itt `none`-ra állítandó, és a KAPU_PROBA teszt-értékei vele fordulnak.

**Miért NEM crudFactory az `inventory`.** Két kényszerítő ok: (1) az `inventory_items` táblának NINCS `updatedAt` oszlopa (`last_updated` + `created_at` van) — a gyár a regisztrációnál dobna (`crudFactory.ts:299`); oszlopot nem veszünk fel egy név-szinonimáért. (2) Minden érdemi mutáció több-írásos tranzakció: bevét = tétel-upsert + tranzakció-sor; anyag-művelet = tétel + tranzakció + beállítás-kulcs. A 19. döntés szerint ezek kézzel írt, vékony route-ok a négy építőelemmel (`assertVersionMatches`, `recordAudit`, `moveToTrash`, `broadcast`). A verzió-horgony a `last_updated`: a GET-ek a sort `updatedAt` aliasszal adják vissza (SELECT `last_updated AS updatedAt`), így a kliens `useUpdate` gépezete változatlanul működik, a PATCH pedig `assertVersionMatches(req, { ...row, updatedAt: row.lastUpdated })`-dal ellenőriz. A `materials` viszont tiszta CRUD `updatedAt`-tal → crudFactory.

**Lomtár:** `registerTrashable('inventoryItem', { table: 'inventory_items', nameColumn: 'product_name' })` — a v3 törlése NEM lomtárazott (ebből lett a 76 árva tranzakció), a v4-ben lomtárazik. Az `inventory_transactions` **append-only**: nincs `registerTrashable`, nincs DELETE/PATCH végpontja, kizárólag a szerver írja a mutáló tranzakciókon belül (a `production_logs` precedense). A `materials` lomtárát a gyár adja.

- [ ] **1. lépés: bukó tesztek** — `apps/api/src/lib/permissions.test.ts` (a contracts-ból importál, külön contracts-tesztfájl nem születik):

```ts
describe('készlet-erőforrások (60+63. döntés)', () => {
  it('operátor: inventory read, materials read; megtekintő: inventory read, materials none', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.operator.inventory).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.operator.materials).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.inventory).toBe('read')
    expect(DEFAULT_ROLE_PERMISSIONS.viewer.materials).toBe('none')
  })
})
```

```ts
// KAPU_PROBA bővítés (a meglévő minta szerint, valódi végpontokon mérve):
//  - operátor (alapértékekkel): GET /api/v1/inventory → 200,
//    POST /api/v1/inventory/receive → 403 (read), GET /api/v1/materials → 200
//  - megtekintő: GET /api/v1/inventory → 200, GET /api/v1/materials → 403 (none)
//  - canSeeSseType('viewer', 'materials') === false
//  - canSeeSseType('operator', 'inventory') === true
```

- [ ] **2. lépés: futtasd — buknia kell** (ismeretlen erőforrás-kulcsok, nem létező route-ok), majd a contracts-bővítés:

`PERMISSION_RESOURCES` + két sor: `'inventory'`, `'materials'` (a `'machines'` után). Alapértékek a fenti táblázat szerint. Címkék:

```ts
inventory: {
  label: 'Készlet',
  hint: 'Késztermék-készlet, polc-nézet, raktári bevét, alapanyag-tároló. Olvasás: a lista és a polc. Írás: bevét, leltár, anyag-műveletek, hely és tétel szerkesztése — alapból csak admin, itt megnyitható.',
},
materials: {
  label: 'Anyaglista',
  hint: 'Alapanyagok és granulátumok törzslistája (név, típus, beszállító, egységár). Írás alapból csak admin, itt megnyitható.',
},
```

CODED_CAPS-sor NINCS: a készletnél a mátrix az EGYETLEN kapu (mint az `orders`-nél) — a kapcsoló valódi jogot ad, a fájl záró felsorolása bővül a két névvel.

- [ ] **3. lépés: SSE-térkép** — `apps/api/src/lib/permissions.ts`:

```ts
inventory: 'inventory',
materials: 'materials',
```

- [ ] **4. lépés: a service-kiemelés bukó tesztjei** — `apps/api/src/lib/inventoryService.test.ts` (freshDatabase-minta):

```ts
describe('inventoryService — kiemelés + audit-pótlás', () => {
  it('findInventoryItem háromlépcsős: productId → vevő+rajzszám → vevő+terméknév; üres string nem találat', () => {
    // 3 tétel előkészítve; order product_id='' + customer+drawing egyezés → a 2. lépcső talál;
    // order minden mezője üres → undefined
  })
  it('bookInventory auditot ír (a gyártás-terv adóssága): inventoryItem/update sor a quantity-diffel', () => {
    bookInventory(order, product, 200, 100, 'in', shiftId, actor)
    const audit = auditRowsFor('inventoryItem', item.id)
    expect(audit.at(-1)?.action).toBe('update')
    expect(JSON.stringify(audit.at(-1)?.changes)).toContain('quantity')
  })
  it('receiveInventory: meglévő tételnél quantity += és location frissül; új terméknél tétel születik totalShots=0-val; tranzakció-sor "Raktári bevét" notes-szal, shift_id NULL, order_id NULL', () => {
    const r = receiveInventory({ productId, quantity: 50, location: 'A-1-1', supplier: 'BASF', notes: '' }, actor)
    expect(itemQty(r.itemId)).toBe(50)
    expect(lastTx(r.itemId)).toMatchObject({ type: 'in', quantity: 50, shift_id: null, order_id: null })
    expect(lastTx(r.itemId).notes).toContain('Raktári bevét')
  })
  it('quantity <= 0 bevét → ValidationError (fields.quantity)', () => {})
})
```

- [ ] **5. lépés: a `inventoryService.ts`** — a `productionService.ts`-ből ÁTKÖLTÖZIK (nem másolódik) a `findInventoryItem` és a `bookInventory` (exportálva, a `OrderRow`/`ProductRow` szűkített interfészekkel együtt); a `productionService` importálja őket. Két bővítés költözés közben:
  1. **Audit-pótlás:** a `bookInventory` a tétel-UPDATE után `recordAudit({ entityType: 'inventoryItem', entityId: item.id, entityName: <product_name>, action: 'update', changes: diffChanges('inventoryItem', { quantity: régi }, { quantity: új }), actor }, sqlite)` — a hívó tranzakcióján belül (a keszlet-feltárás kimondott adóssága: „a bookInventory AUDITOT SEM ÍR — pótolni").
  2. **Broadcast:** a `bookInventory` maga NEM broadcastol (tranzakción belül fut) — a HÍVÓK adnak ki `broadcast('inventory', 'update', itemId)`-t a commit UTÁN. A `productionService.saveShift`/`deleteShift`/selejt-ágak most kapják meg ezt a sort (a fejléc-komment „a Készlet-terv dolga" mondata törlendő). Ehhez a `bookInventory` adja vissza az érintett `itemId`-t.
  Új export: `receiveInventory(input, actor)` — raktári bevét EGY tranzakcióban (v3 9.3): ha a termékhez van `inventory_items` sor (`productId` egyezés), `quantity += n` és `location` frissül; ha nincs, új tétel (`totalShots: 0`, `nestCount` a termékből, `location` = megadott vagy `product.warehouse`); notes: `Beszállító: {supplier} · {notes}` (üresen „Raktári bevét"); tranzakció-sor `type 'in'`, `shift_id NULL`, `order_id NULL`; audit + a hívó broadcastol.

- [ ] **6. lépés: a route-fájl bukó HTTP-tesztjei** — `apps/api/src/routes/inventory.test.ts`:

```ts
describe('/api/v1/inventory', () => {
  it('GET lista: minden tétel, updatedAt aliasszal (last_updated) és a termék lowStockThreshold-jával', async () => {
    const res = await get('/api/v1/inventory')
    expect(res.statusCode).toBe(200)
    expect(res.json().items[0]).toHaveProperty('updatedAt')
    expect(res.json().items[0]).toHaveProperty('lowStockThreshold')
  })
  it('GET /inventory/transactions?itemId= : a tétel mozgásai created_at csökkenő; törölt tételre mutató sor nem hibázik', async () => {})
  it('POST /inventory/receive → 201; tétel + tx + audit; broadcast a commit után', async () => {})
  it('PATCH /inventory/:id (location): verziófejléc nélkül → 428; elavult (régi last_updated) → 409 current-tel; jó fejléccel a location és a last_updated frissül + audit', async () => {})
  it('DELETE /inventory/:id: lomtárba (trash-sor entity_type=inventoryItem), a tranzakciói MARADNAK (append-only napló)', async () => {})
  it('inventory_transactions-nak nincs mutáló végpontja: DELETE /inventory/transactions/x → 404', async () => {})
  it('írás inventory:write szinttel; alapból az operátor POST /inventory/receive → 403, mátrixban write-ra állítva → 201', async () => {})
})
```

- [ ] **7. lépés: a route-ok** — `apps/api/src/routes/inventory.ts`:

```
GET    /api/v1/inventory                  (inventory:read)  — items + total; ?q= a product_name/drawing_number/customer_name_snapshot/location mezőkre; a sorok updatedAt = last_updated aliasszal + LEFT JOIN products (low_stock_threshold, warehouse)
GET    /api/v1/inventory/transactions     (inventory:read)  — ?itemId= vagy ?orderId= szűrő, created_at DESC, limit alap 100; LEFT JOIN inventory_items (product_name — hiányzónál '— törölt tétel' a kliensen)
POST   /api/v1/inventory/receive          (inventory:write) — receiveInventory; 201
PATCH  /api/v1/inventory/:id              (inventory:write) — CSAK { location?, notes? } (zod .strict()); assertVersionMatches (last_updated); audit; broadcast
DELETE /api/v1/inventory/:id              (inventory:write) — moveToTrash + audit + broadcast; 204
```

Mind `[requireAuth, requirePermission('inventory', ...)]` mögött. Ugyanebben a fájlban a `materials` a gyárral:

```ts
registerCrudRoutes(app, {
  resource: 'materials',
  table: materials,
  insertSchema: materialInsertSchema.omit({ id: true, createdAt: true, updatedAt: true, createdBy: true }),
  updateSchema: materialInsertSchema.omit({ id: true, createdAt: true, updatedAt: true, createdBy: true }).partial(),
  auditEntity: 'material',
  searchFields: ['name', 'type', 'supplier'],
  sortable: ['name', 'createdAt'],
  defaultSort: 'name',
})
```

A v3 `createdBy`-alapú törlési szabálya („a sajátját bárki törölheti") NEM jön át — a mátrix `materials: write` szintje dönt (a gépek-precedens); a `createdBy` oszlopot semmi nem írja. Regisztráció az `apps/api/src/index.ts`-ben (`inventoryRoutes`).

- [ ] **8. lépés: navigáció** — `src/lib/navigation.ts` (a 4.1.1 szabály: `roles: ALL`, a mátrix dönt):

```ts
{ path: '/keszlet', label: 'Készlet', roles: ALL, resource: 'inventory' },
{ path: '/keszlet/anyaglista', label: 'Anyaglista', roles: ALL, resource: 'materials' },
{ path: '/keszlet/eszkozlista', label: 'Eszközlista', roles: AO },   // marad „hamarosan" (64. döntés) — resource-ot majd a saját terve ad
```

- [ ] **9. lépés: kapuk + commit**

```bash
git add packages/contracts/src apps/api/src src/lib/navigation.ts
git commit -m "készlet: két erőforrás-sor, inventoryService-kiemelés audittal, API-váz — v4.9.0"
```

Élő bizonyíték e feladathoz nem kell (a 2. feladat élő ellenőrzése fedi); a HTTP-tesztek a valós útvonalakon futnak.

---

### 2. feladat: Készlet UI — lista + polc + bevét + anyag-ág (→ v4.10.0)

**Fájlok:**
- Létrehoz: `packages/contracts/src/materialCalc.ts` (+ `materialCalc.test.ts`); módosít `packages/contracts/src/index.ts` (export, a `productionCalc` mintájára)
- Módosít: `apps/api/src/lib/appSettings.ts` (warehouse-racks + material-booked-through kulcsok), `apps/api/src/routes/settings.ts` (SETTINGS map: warehouse-racks), `apps/api/src/routes/inventory.ts` (+ material-status, material-action), `apps/api/src/routes/inventory.test.ts`
- Létrehoz: `src/pages/keszlet/KeszletPage.tsx`, `src/pages/keszlet/RaktariBevetDialog.tsx`, `src/pages/keszlet/AnyagTarolo.tsx`, `src/pages/keszlet/AnyagMuveletDialog.tsx`, `src/pages/keszlet/AnyaglistaPage.tsx`, `src/pages/keszlet/keszletSeged.ts` (+ teszt)
- Módosít: `src/main.tsx` (OLDAL_PATH `/keszlet`, `/keszlet/anyaglista`), `src/pages/gyartas/GyartasPage.tsx` (kompakt anyag-sáv — a 9. terv kimondott ígérete)

- [ ] **1. lépés: a tiszta anyag-számítómag bukó tesztjei** — `packages/contracts/src/materialCalc.test.ts`. A v3 `@produktivpro/shared/materialCalc.ts` portja, EGYSZERŰSÍTVE a v4 alakjaira: a számok már valódi számok (nem magyar-vesszős stringek), a rendelés→termék párosítás a `product_id`-n át megy (a v4-ben NOT NULL), tehát a `findProductLike` mező-egyezéses tartaléka nem jön át. A képlet változatlan: **fogyás(kg) = lövés × (fészek × darabsúly[g] + beömlő[g]) / 1000**.

```ts
import { materialNameMatches, shotConsumptionKg, computeConsumptionKg } from './materialCalc'

it('név-párosítás kétirányú tartalmazás, ékezet- és kisbetű-érzéketlen; 2 karakter alatt sosem', () => {
  expect(materialNameMatches('Z410 tömb', 'Z410')).toBe(true)
  expect(materialNameMatches('z410', 'Z410 TÖMB')).toBe(true)
  expect(materialNameMatches('Z', 'Z410')).toBe(false)
})

it('lövésenkénti fogyás: fészek × darabsúly + beömlő, kg-ban; hiányzó fészek = 1', () => {
  expect(shotConsumptionKg({ nestCount: 4, weightPerPieceG: 10, spruWeightG: 5 }, 1000)).toBe(45)
  expect(shotConsumptionKg({ nestCount: null, weightPerPieceG: 10, spruWeightG: 0 }, 100)).toBe(1)
  expect(shotConsumptionKg({ nestCount: 4, weightPerPieceG: 10, spruWeightG: 5 }, 0)).toBe(0)
})

it('összfogyás: csak az afterDate UTÁNI (>) műszakok, csak párosuló anyagú termékek; egy tizedesre kerekít', () => {
  const shifts = [
    { productId: 'p1', date: '2026-09-01', shotsCount: 1000 },
    { productId: 'p1', date: '2026-09-02', shotsCount: 1000 },
    { productId: 'p2', date: '2026-09-02', shotsCount: 500 },   // másik anyag — kimarad
  ]
  const products = [
    { id: 'p1', material: 'Z410', nestCount: 2, weightPerPieceG: 10, spruWeightG: 0 },
    { id: 'p2', material: 'PA66', nestCount: 1, weightPerPieceG: 10, spruWeightG: 0 },
  ]
  expect(computeConsumptionKg('Z410 tömb', shifts, products, { afterDate: '2026-09-01' })).toBe(20)
})
```

- [ ] **2. lépés: implementáld** (`materialCalc.ts`), futtasd zöldre; export az `index.ts`-ből.

- [ ] **3. lépés: beállítás-kulcsok** — `appSettings.ts`:

```ts
export const WAREHOUSE_RACKS_KEY = 'warehouse-racks'
export const warehouseRacksSchema = z.array(z.object({
  id: z.string().min(1), name: z.string().min(1),
  levels: z.number().int().min(1).max(20), binsPerLevel: z.number().int().min(1).max(50),
}))
// alapérték: [] — a valós adatban a kulcs testreszabva ÁT VAN migrálva (A/B/C, 4×3)
export function getWarehouseRacks(log?) { return readSetting(WAREHOUSE_RACKS_KEY, warehouseRacksSchema, [], log) }
export function saveWarehouseRacks(value, actor?) { return writeSetting(WAREHOUSE_RACKS_KEY, warehouseRacksSchema, value, actor) }

export const MATERIAL_BOOKED_THROUGH_KEY = 'material-booked-through'
export const materialBookedThroughSchema = z.record(z.string(), z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
// BELSŐ kulcs: a routes/settings SETTINGS map-jébe NEM kerül be (ismeretlen kulcs 404 marad) —
// kizárólag a material-status/material-action végpont olvassa/írja.
```

A `warehouse-racks` a `routes/settings.ts` SETTINGS map-jébe IS bekerül (`get: getWarehouseRacks, save: saveWarehouseRacks`) — a GET-hez a meglévő `settings: read` elég (operátor/megtekintő alapból megkapja), a PUT admin. Polc-szerkesztő UI nem épül (YAGNI — a rack-konfig egyszer lett beállítva a v3-ban; adminnak ott a PUT).

- [ ] **4. lépés: anyag-státusz + anyag-művelet végpontok bukó tesztjei** — `inventory.test.ts` bővítés:

```ts
describe('alapanyag-tároló (63. döntés)', () => {
  it('GET /inventory/material-status: alapanyagonként bookedKg/unbookedConsumptionKg/estimatedKg/lastStocktakeAt', async () => {
    // előkészítés: alapanyag-tétel 'Z410 tömb' quantity=100; termék material='Z410'
    // (fészek 2, darabsúly 10 g); műszak tegnapi dátummal 1000 lövéssel;
    // material-booked-through üres → afterDate = MA → a tegnapi műszak NEM számít
    expect(row.bookedKg).toBe(100)
    expect(row.unbookedConsumptionKg).toBe(0)   // „új tétel nem megy azonnal mínuszba" szabály
    // a kulcsot tegnapelőttre állítva a tegnapi műszak már számít: 1000×(2×10)/1000 = 20 kg
  })
  it('POST /inventory/material-action bevét/visszaolvasztás: type in, quantity += kg, v3 notes-formátum', async () => {
    // notes: '[bevét] Anyag bevételezés: 25 kg' ill. '[visszaolvasztás] Visszaolvasztás bevét: 5 kg'
  })
  it('leltár ABSZOLÚT: a mért kg lesz a quantity; type adjustment; notes tartalmazza az eltérést; a material-booked-through a MAI napra áll', async () => {
    // quantity=100, leltár 80 → quantity=80, tx.quantity=-20 előjellel a diff a notes-ban:
    // '[leltár] Mért készlet: 80 kg (eltérés a könyvelthez: -20 kg)'
  })
  it('nem-alapanyag tételre material-action → 400', async () => {})
})
```

- [ ] **5. lépés: a két végpont** — `routes/inventory.ts`:

```
GET  /api/v1/inventory/material-status  (inventory:read)  — SZERVEREN számol (képesség-jog:
     a műszak/termék-olvasás a művelet része, nem kell orders/products lista-jog):
     alapanyag-tételenként { itemId, name: product_name, bookedKg, unbookedConsumptionKg,
     estimatedKg, lastStocktakeAt, matchedProductCount } a computeConsumptionKg-vel;
     afterDate = material-booked-through[itemId] ?? MA (isoDate).
     lastStocktakeAt = a tétel '[leltár]'-ral kezdődő tranzakcióinak legkésőbbi created_at-ja.
POST /api/v1/inventory/material-action  (inventory:write) — { itemId, kind: 'bevet'|'visszaolvasztas'|'leltar', kg }
     EGY tranzakcióban: tétel-update + tx-sor (v3 notes-formátum) + leltárnál a
     material-booked-through[itemId] = MA + audit; broadcast('inventory') a commit után.
     Validáció: bevét/visszaolvasztás kg > 0; leltár kg >= 0.
```

- [ ] **6. lépés: a segédréteg bukó tesztje** — `src/pages/keszlet/keszletSeged.test.ts`:

```ts
it('helykód-értelmezés: ÁLLVÁNY-SZINT-REKESZ; nem illeszkedő → null („hely nélküli")', () => {
  expect(polcHely('A-2-3')).toEqual({ allvany: 'A', szint: 2, rekesz: 3 })
  expect(polcHely('raktár hátul')).toBeNull()
  expect(polcHely('')).toBeNull()
})
it('készlet-státusz fix küszöbökkel: 0 → nincs, <50 → alacsony, <200 → közepes, különben megfelelő', () => {
  expect(keszletStatusz(0)).toBe('nincs')
  expect(keszletStatusz(49)).toBe('alacsony')
  expect(keszletStatusz(199)).toBe('kozepes')
  expect(keszletStatusz(200)).toBe('megfelelo')
})
it('lowStock-banner: csak beállított küszöbű terméknél, quantity < küszöb', () => {
  expect(alacsonyTetelek([{ quantity: 10, lowStockThreshold: 20 }, { quantity: 10, lowStockThreshold: null }])).toHaveLength(1)
})
it('kereső: terméknév/rajzszám/vevő/hely, ékezet-érzéketlen', () => {})
```

- [ ] **7. lépés: az oldalak.**

`KeszletPage.tsx` (`/keszlet`): két nézet váltóval, eszközönként megjegyezve (52. döntés mintája, `nezetOlvas/nezetIr`, kulcs `pp-keszlet-nezet`):
- **Lista:** oszlopok: termék (+rajzszám) · vevő · mennyiség (num) · össz lövés · hely · státusz-badge (fix küszöbök) · utolsó frissítés. Kereső; lábléc: „N tétel 50 db alatt". LowStock-banner a termék-küszöbösekre. Sorra kattintva `OldalsavPanel`: tétel-részletek + mozgás-lista (`GET /inventory/transactions?itemId=`, törölt-tétel-tűrő), hely/megjegyzés szerkesztés (`useUpdate('inventory')` — 428/409 ingyen), törlés (lomtárba) — írás-vezérlők `useCanWrite('inventory')` mögött.
- **Polc nézet:** a `GET /settings/warehouse-racks` rack-konfigjából rajzolt rács (állvány × szint × rekesz), a tételek a `polcHely` szerint elhelyezve; nem illeszkedő helykódú + hely nélküli tételek külön „Hely nélkül" sávban. A valós adat: 1 tételnek van helykódja, A/B/C állvány 4×3 — erre kell jól kinéznie.
- **„Raktári bevét" gomb** (`useCanWrite('inventory')`): `RaktariBevetDialog` — termék-választó (`useList('products')` — ha a hívónak nincs `products: read` joga, a dialógus a tétel-lista termékeit kínálja fel tartaléknak; adminnak mindegy), mennyiség (>0), hely, beszállító, megjegyzés → `POST /inventory/receive`.
- Alul az **`AnyagTarolo`** blokk (v3 9.2: „a panel alján mindig ott").

`AnyagTarolo.tsx`: kártyánként alapanyag-tétel a `GET /inventory/material-status`-ból: könyvelt kg · becsült fogyás · **becsült készlet** (≤ 0 → destructive keret), utolsó leltár, párosuló termékek száma; három gomb (`useCanWrite('inventory')`): Bevételezés / Visszaolvasztás / Leltár → `AnyagMuveletDialog` (kg-mező, leltárnál „mért készlet" felirat) → `POST /inventory/material-action`. Üres állapot: rövid felvételi útmutató (a valós adatban 0 alapanyag — ez az első benyomás). `compact` prop: a `GyartasPage` tetejére kerülő egysoros sáv (becsült készlet tételenként, piros ha ≤ 0) — a 9. terv YAGNI-jegyzéke ígérte, egy mount, semmi több.

`AnyaglistaPage.tsx` (`/keszlet/anyaglista`): sima crudFactory-lista a `useList('materials')`-szal — oszlopok: név · típus · beszállító · egységár (num) · egység · megjegyzés; `OldalsavPanel` űrlap (név kötelező, egység select: kg/g/db/l/m); törlés lomtárba. Írás `useCanWrite('materials')`. `TablaAllapotSor` üres-ága: „Még nincs felvett anyag."

`main.tsx`: OLDAL_PATH `/keszlet` → KeszletPage, `/keszlet/anyaglista` → AnyaglistaPage. (Az eszközlista NEM kerül be — UresOldal marad, 64. döntés.)

- [ ] **8. lépés: élő ellenőrzés** — `PORT=5094` / `--port 5204`, a 0009-es másolat MÁSOLATÁN. A 4 valós tétel listázódik koherens mennyiséggel (stored == Σ tx); a polc nézet az A/B/C állványt rajzolja, 1 tétel a helyén, 3 a „Hely nélkül" sávban; raktári bevét után a mennyiség és a mozgás-lista nő, SSE-n a második fül is frissül; egy alapanyag felvétele (bevét dialógus a settings-rack mellett) után az AnyagTarolo kártya él, leltár után a becslés tiszta lapról indul; operátorként (alapértékekkel) a lista látszik, az írás-gombok nem; megtekintőként az Anyaglista menüpont sem látszik.

- [ ] **9. lépés: kapuk + commit**

```bash
git add packages/contracts apps/api/src src
git commit -m "készlet: lista + polc + raktári bevét + anyag-ág élő becsléssel (63. döntés) — v4.10.0"
```

---

### 3. feladat: delivery-notes erőforrás + kiállítás-service (→ v4.11.0)

A terv súlypontja. A jegy-CRUD a gyárral, a kiállítás kézzel írt service-ben — EGY tranzakció (60. döntés), kétfázisú hiánykezeléssel (65.) és a Kiszállítva-FELAJÁNLÁS adataival (59.).

**Fájlok:**
- Módosít: `packages/contracts/src/permissions.ts` (delivery-notes sor), `apps/api/src/lib/permissions.ts` (SSE-átírás!), `apps/api/src/lib/permissions.test.ts`
- Létrehoz: `packages/contracts/src/shipmentCalc.ts` (+ teszt); módosít `packages/contracts/src/index.ts`
- Létrehoz: `apps/api/src/lib/deliveryService.ts` (+ `deliveryService.test.ts`), `apps/api/src/routes/deliveryNotes.ts` (+ `deliveryNotes.test.ts`)
- Módosít: `apps/api/src/lib/inventoryService.ts` (netDeductedForOrder), `apps/api/src/lib/templateRender.ts` (CMR „Kitöltendő" — 61. döntés), `apps/api/src/index.ts`, `src/lib/navigation.ts` (/szallitas resource)

**JOGOSULTSÁG-JAVASLAT (a felhasználó bírálja):**

| erőforrás | operátor | megtekintő | indok |
|---|---|---|---|
| `delivery-notes` | none | **read** ⚠ | a jegy kereskedelmi papír (vevő-cím, adószám) → operátornak zárva. A megtekintő a v3-ban látta a /szallitas listát, és a vevő-adatokat ma is olvassa (`customers: read`) — a read csak a saját adatai új vetülete. |

⚠ **FIGYELEM (eltérés-jelzés):** a megtekintő `read` alapértéke eltérés a szigorú zárva-indul elvtől — ha a felhasználó zárva akarja, `none`-ra állítandó (a lista ettől csak adminnak él, amíg a mátrixban ki nem nyitják).

**KIÁLLÍTÁS-JOG = `delivery-notes: write`.** A kiállító végpont belső olvasásait (orders, customers) a képesség engedi (KIND_READS-minta). Gyakorlatban viszont a kiállító DIALÓGUS rendelés-listát mutat (`orders: read` kell a kliensnek), és az ELSŐ NYOMTATÁS pecsétje `orders: write`-ot követel (`mayAllocate`, 50. döntés) — tehát a teljes szállítás-munkafolyamathoz a szerepnek `delivery-notes: write` + `orders: write` + `customers: read` + `templates: read` + `pdf-document: read` kell. Alapból ez CSAK az admin. Ezt a Jogosultságok-képernyő hintje mondja ki (címke lent).

**SSE-ÁTÍRÁS (kimondott migráció):** az `apps/api/src/lib/permissions.ts` térképében a `'delivery-notes': 'orders'` sor `'delivery-notes': 'delivery-notes'`-ra vált, a mellette álló „a szállítójegy a rendelés papírja" komment törlendő. KÖVETKEZMÉNY: aki eddig `orders: read`-del kapta a jegy-eseményeket (pecsét-broadcast), annak mostantól `delivery-notes` jog kell — a megtekintő a javasolt alapértékkel tovább látja, az operátor eddig sem látta. A `sequenceStamp.ts` broadcast-hívása változatlan (a típusnév ugyanaz maradt).

**Miért NEM (csak) crudFactory.** A jegy-lista/olvasás/szerkesztés/törlés tiszta CRUD → gyár. A KIÁLLÍTÁS viszont több-entitásos tranzakció: 1–2 jegy-INSERT (CMR-nél pár!), készlet-levonás tételenként, shipped_quantities, audit — a 19. döntés szerint kézzel írt vékony route, a négy építőelemmel. A CMR–SZL pár „vagy mindkettő, vagy egyik sem" szabályát (séma-komment, `schema.ts:615-627`) KIZÁRÓLAG ez a service tartja be.

- [ ] **1. lépés: a tiszta hátralék-mag bukó tesztjei** — `packages/contracts/src/shipmentCalc.test.ts` (tiszta függvények — a szerver ÉS a kliens ugyanazt a képletet futtatja):

```ts
import { shippedForOrder, backlogForOrder } from './shipmentCalc'

const notes = [
  // örökölt jegy: nincs shippedQuantities → TELJES szállításnak számít (v3-kompatibilitás — 30 ilyen él)
  { type: 'delivery', orderIds: ['r1'], shippedQuantities: null },
  // részjegy: a tárolt qtyPc számít
  { type: 'delivery', orderIds: ['r2', 'r3'], shippedQuantities: { r2: { qtyPc: 100 }, r3: { qtyPc: 50 } } },
  // CMR: KIMARAD (a kísérő SZL viszi a mennyiséget — különben duplázna)
  { type: 'cmr', orderIds: ['r2'], shippedQuantities: { r2: { qtyPc: 100 } } },
]

it('örökölt (shippedQuantities nélküli) jegy = teljes szállítás', () => {
  expect(shippedForOrder(notes, 'r1', 500)).toBe(500)
})
it('részjegy: a jegyenkénti qtyPc kumulálódik; a CMR kimarad', () => {
  expect(shippedForOrder(notes, 'r2', 500)).toBe(100)
})
it('hátralék = rendelt − szállított, sosem negatív', () => {
  expect(backlogForOrder(notes, 'r2', 500)).toBe(400)
  expect(backlogForOrder(notes, 'r1', 500)).toBe(0)
  expect(backlogForOrder([], 'rX', 300)).toBe(300)
})
it('az összeg NEM plafonozódik (a túlszállítás látszódjon) — a hátralékot a max(0,…) védi', () => {
  const ketto = [notes[0], { type: 'delivery', orderIds: ['r1'], shippedQuantities: null }]
  expect(shippedForOrder(ketto, 'r1', 500)).toBe(1000)   // két örökölt jegy = 2 × amountPc
  expect(backlogForOrder(ketto, 'r1', 500)).toBe(0)
})
```

- [ ] **2. lépés: implementáld** (`shipmentCalc.ts`). A szabály, szó szerint a v3 `partialShipment.ts:12-32` portja: `shippedForOrder(notes, orderId, amountPc)` = a `type === 'delivery'` jegyek összege, jegyenkénti érték `shippedQuantities?.[orderId]?.qtyPc ?? amountPc` (örökölt jegy = teljes szállítás); az összeg NEM plafonozódik — a túlszállítás látható marad. `backlogForOrder = Math.max(0, amountPc − shippedForOrder(…))`. Export az `index.ts`-ből.

- [ ] **3. lépés: a service bukó tesztjei** — `apps/api/src/lib/deliveryService.test.ts` + `apps/api/src/routes/deliveryNotes.test.ts` (freshDatabase/inject minta). A lényeg HTTP-szinten:

```ts
describe('POST /api/v1/delivery-notes/issue — a kiállítás EGY szerver-tranzakció (60. döntés)', () => {
  it('SZL több rendelésből: jegy-sor orderIds+shippedQuantities+issueDate mezőkkel, sorszám NÉLKÜL (a pecsét az első nyomtatásé)', async () => {
    const res = await post('/api/v1/delivery-notes/issue', {
      type: 'delivery', orderIds: [rA, rB], issueDate: '2026-09-03',
      shipped: { [rA]: { qtyPc: 200, boxes: 2, pallets: 1, grossWeightKg: '48.5' },
                 [rB]: { qtyPc: 100, boxes: 1, pallets: null, grossWeightKg: '' } },
    })
    expect(res.statusCode).toBe(201)
    const { note } = res.json()
    expect(note.sequenceNumber).toBe('')
    expect(JSON.parse(noteRow(note.id).shipped_quantities)[rA].qtyPc).toBe(200)
    expect(noteRow(note.id).customer).toBe('Seidel')   // vevő-név a kiálláskor
  })

  it('vegyes vevőjű kijelölés → 400 („Több vevő rendelése van kijelölve."), semmi nem íródik', async () => {})

  it('CMR: a pár EGY tranzakcióban — CMR + kísérő SZL, linked_note_id MINDKÉT irányban, azonos shippedQuantities; a levonás EGYSZER fut', async () => {
    const res = await post('/api/v1/delivery-notes/issue', { type: 'cmr', orderIds: [rA], issueDate: '2026-09-03', shipped: { ... } })
    const { note, linkedNote } = res.json()   // note = a CMR, linkedNote = a kísérő SZL
    expect(noteRow(note.id).linked_note_id).toBe(linkedNote.id)
    expect(noteRow(linkedNote.id).linked_note_id).toBe(note.id)
    expect(txCountFor(itemId)).toBe(1)        // nem duplázott
  })

  it('teljes fedezet: csendes commit — tétel-quantity csökken, tx type=out, shift_id NULL, order_id kitöltve, notes "Szállítólevél — levonás"', async () => {
    // készlet 500, kérés 200 → quantity 300; a tx a szállítás-forrás jelölőjével (shift_id IS NULL)
  })

  it('a levonás plafonja a rendelés nettója: amountPc − netDeductedForOrder — második jegy nem von le duplán', async () => {
    // amountPc=300, első jegy 200-at vont; második jegy 200 kéréssel → csak 100 vonódik
    // (cap = 300−200), a shipped_quantities viszont a KÉRT 200-at tárolja (túlszállítás engedett)
  })

  it('HIÁNY confirmShortage NÉLKÜL: 200 + requiresConfirmation + hiány-részletek, és SEMMI nem commitolódik (65. döntés)', async () => {
    // készlet 50, kérés 200 → válasz: { requiresConfirmation: true, shortages: [{ orderId,
    //   orderNumber, productName, requested: 200, available: 50, shortage: 150 }] }
    expect(noteCount()).toBe(elozoDarab)      // jegy sem született
    expect(itemQty(itemId)).toBe(50)          // készlet érintetlen
  })

  it('HIÁNY confirmShortage=true-val: részleges levonás commitolódik, a tx notes hordozza a hiányt, az audit changes-e is', async () => {
    // tx.notes: 'Szállítólevél — részleges levonás (hiány: 150 db)'; quantity → 0
    // audit_log deliveryNote/create sor changes-ében szerepel a hiány
  })

  it('túligénylés (kért > hátralék) NEM hiba: a szerver engedi, a levonást a plafon védi (7.4 spec-szabály)', async () => {})

  it('NINCS státusz-írás (53. döntés): a rendelés státusza a kiállítás után változatlan; a válasz fullyShipped mezője mondja meg, mit AJÁNLJON FEL a kliens (59.)', async () => {
    const { orders } = res.json()
    expect(orders).toEqual([expect.objectContaining({ id: rA, fullyShipped: true, updatedAt: expect.any(String) })])
    expect(orderStatusOf(rA)).toBe('Kész')    // ami volt — a Kiszállítva-t az EMBER kattintja
  })

  it('minden-vagy-semmi: kényszerített audit-hiba esetén jegy, pár és készlet-mozgás SEM születik', async () => {})

  it('nincs auto_update_inventory=0 kivétel a levonásnál? DE VAN: kikapcsolt termékű rendelésnél nincs levonás, nincs hiány-dialógus, a jegy megszületik', async () => {})

  it('készlet-tétel NÉLKÜLI rendelés (failedItem): hiány-megerősítésbe esik (available: 0), megerősítve levonás nélkül commitol', async () => {})
})

describe('delivery-notes CRUD (gyár) + kiegészítők', () => {
  it('GET /delivery-notes: a 30 örökölt jegy listázódik; PATCH csak issueDate/fileName mezőt fogad (.strict())', async () => {})
  it('DELETE lomtárba tesz; készletet NEM tölt vissza (kimondott v3-viselkedés, 0 törlés/6 hét)', async () => {})
  it('GET /delivery-notes/shipped-summary (orders:read): rendelésenkénti szállított összeg a shippedForOrder-rel — az örökölt jegyes rendelésnél amountPc, CMR kihagyva', async () => {})
  it('írás delivery-notes:write szinttel: operátor (alapértékekkel) POST issue → 403; megtekintő GET lista → 200', async () => {})
})
```

- [ ] **4. lépés: contracts + SSE.** `PERMISSION_RESOURCES` + `'delivery-notes'`; alapértékek (operator none, viewer read); címke:

```ts
'delivery-notes': {
  label: 'Szállítólevelek',
  hint: 'Szállítólevél és CMR: lista, kiállítás, törlés. Írás: a kiállítás — a teljes folyamathoz emellett rendelés-írás (sorszám-pecsét), vevő-, sablon- és pdf-document-olvasás is kell. Alapból csak az admin állít ki.',
},
```

SSE-térkép átírása a fenti „SSE-ÁTÍRÁS" blokk szerint. KAPU_PROBA: megtekintő `GET /api/v1/delivery-notes` → 200, operátor → 403; `canSeeSseType('operator', 'delivery-notes') === false`.

- [ ] **5. lépés: `netDeductedForOrder`** — `inventoryService.ts` (a v3 `partialShipment.ts:38-46` képlete):

```ts
/** A rendelésre EDDIG levont nettó (out − in) a műszak NÉLKÜLI tranzakciókon.
 *  A shift_id IS NULL a szállítás-forrás jelölője. Az árva (törölt tételre
 *  mutató) sorok BELESZÁMÍTANAK — a plafon így csak kisebb lehet, dupla
 *  levonás nem születhet (biztonságos irány; a v3 is így számolt). */
export function netDeductedForOrder(orderId: string): number {
  const row = getSqlite().prepare(
    `SELECT COALESCE(SUM(CASE type WHEN 'out' THEN quantity WHEN 'in' THEN -quantity ELSE 0 END), 0) AS n
       FROM inventory_transactions WHERE order_id = ? AND shift_id IS NULL`,
  ).get(orderId) as { n: number }
  return Math.max(0, row.n)
}
```

- [ ] **6. lépés: a `deliveryService.ts`** — a kiállítás EGYETLEN helye. Vázlat:

```ts
export function issueDeliveryNote(input: IssueInput, actor: AuditActor): IssueResult {
  const sqlite = getSqlite()
  const run = sqlite.transaction((): IssueResult => {
    // 1. rendelések betöltése (orders JOIN customers) — hiányzó rendelés → 404;
    //    egynél több különböző customer_id → ValidationError('Több vevő rendelése van kijelölve.')
    // 2. LEVONÁSI TERV (csak olvasás): rendelésenként
    //      shipNow  = input.shipped[orderId].qtyPc ?? backlog
    //      required = min(shipNow, max(0, amountPc − netDeductedForOrder(orderId)))
    //      item     = findInventoryItem(order, product)   // a közös service-ből
    //      available = item?.quantity ?? 0  (több rendelés ugyanarra a tételre: remaining-map,
    //                                        hogy ne ígérjük el kétszer ugyanazt a készletet)
    //      deduct   = min(required, available); shortage = required − deduct
    //      auto_update_inventory=0 → a rendelés kimarad a levonásból (v3-viselkedés)
    // 3. KÉTFÁZISÚ HIÁNY (65. döntés): ha van shortage>0 vagy failed (nincs tétel, required>0)
    //    ÉS !input.confirmShortage → throw new ShortageNeedsConfirmation(plan)
    //    (belső kontroll-hiba: a tranzakció visszagörbül — SEMMI nem íródott; a route elkapja
    //    és 200-at ad { requiresConfirmation: true, shortages } törzzsel)
    // 4. ÍRÁS: jegy-INSERT (id=randomUUID, type, customer=vevőnév, order_ids, issue_date,
    //    shipped_quantities=JSON, export_date=now; sequence_number '' — a pecsét az első
    //    nyomtatásé, 50. döntés). CMR-nél MÁSODIK insert (kísérő SZL, type='delivery',
    //    azonos orderIds/shipped/issueDate), majd linked_note_id KERESZTBE mindkét sorra
    //    (a „vagy mindkettő, vagy egyik sem" séma-szabály — schema.ts:615).
    // 5. LEVONÁS a terv szerint (CSAK egyszer, a CMR-pár sem duplázza): tétel-quantity =
    //    max(0, q − deduct); tx-sor type 'out', quantity=deduct, order_id, shift_id NULL,
    //    user_id, notes = 'Szállítólevél — levonás' ill.
    //    'Szállítólevél — részleges levonás (hiány: N db)' (v3-formátum, sorszám nélkül —
    //    kiálláskor még nincs szám). bookInventory NEM jó ide (az upsertel és lövést könyvel) —
    //    közvetlen UPDATE + tx-INSERT + recordAudit(inventoryItem, update, quantity-diff).
    // 6. recordAudit(deliveryNote, create, entityName: vevőnév + N rendelés; changes-ben a
    //    hiány-összegzés, ha volt) — CMR-párnál mindkét jegyre.
    // 7. FELAJÁNLÁS-ADAT (59. döntés): rendelésenként fullyShipped =
    //    shippedForOrder(a rendelés ÖSSZES delivery-jegye, orderId, amountPc) >= amountPc
    //    — státuszt NEM írunk (53.); a válasz orders[] sora {id, orderNumber, updatedAt,
    //    fullyShipped} — az updatedAt a kliens Kiszállítva-PATCH-ének verziófejléce.
  })
  const result = withBusyRetry(() => run.immediate())
  // broadcast a tranzakción KÍVÜL (44. döntés): 'delivery-notes' create (párnál kettő),
  // 'inventory' update az érintett tételekre
  return result
}
```

- [ ] **7. lépés: a route-fájl** — `apps/api/src/routes/deliveryNotes.ts`:

```ts
export async function deliveryNotesRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'delivery-notes',
    table: deliveryNotes,
    insertSchema: deliveryNoteInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
    // PATCH SZŰKÍTVE: a pecsét-mezőkhöz (sequence_number, customer_*, sender_*, template_*)
    // és a készlet-konzisztens mezőkhöz (shipped_quantities, order_ids) a gyáron át NEM
    // lehet nyúlni — a fagyasztás így marad sérthetetlen.
    updateSchema: z.object({ issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), fileName: z.string().max(200) }).partial().strict(),
    auditEntity: 'deliveryNote',
    jsonFields: ['orderIds', 'exportData', 'extraItems', 'recipient', 'shippedQuantities'],
    nameField: 'sequenceNumber',
    searchFields: ['sequenceNumber', 'customer', 'fileName'],
    dateField: 'issueDate',
    sortable: ['createdAt', 'issueDate', 'sequenceNumber'],
    defaultSort: 'createdAt',
  })

  // POST /delivery-notes/issue  (delivery-notes:write) — issueBody zod (type, orderIds 1..20,
  //   issueDate, shipped record {qtyPc>=0, boxes|null, pallets|null, grossWeightKg}, confirmShortage?)
  //   → issueDeliveryNote; ShortageNeedsConfirmation → 200 { requiresConfirmation, shortages }
  // GET /delivery-notes/shipped-summary  (orders:read — ez rendelés-adat: a Rendelések képernyő
  //   hátralék-oszlopa fogyasztja, delivery-notes jog nélkül is) → Record<orderId, shippedPc>
  //   a shippedForOrder-rel, minden jegyes rendelésre.
}
```

MEGJEGYZÉS az útvonal-ütközésről: a Fastify routerében a statikus szegmens (`/issue`, `/shipped-summary`) megelőzi a paramétereset (`/:id`), a regisztrációs sorrendtől függetlenül — de a teszt EZT IS mérje le (`GET /delivery-notes/shipped-summary` → 200, nem a gyár „jegy nem található" 404-e), hogy a feltevés ne néma hiedelem legyen.

- [ ] **8. lépés: CMR „Kitöltendő" (61. döntés)** — `templateRender.ts` `loadNoteJob` CMR-ágában a `carrierName` üres string helyett `'Kitöltendő'`-t kap (a többi fuvarozó-mező marad üres/kötőjel); a mellette álló komment frissül: az overrides-os fuvarozó-dialógus NEM épül meg (61. döntés — kézi kitöltés marad, mint a v3 6 hetében mind a 9 CMR-nél). Teszt: a meglévő templateRender/pdf tesztek közé egy állítás — CMR-job `fields.carrierName === 'Kitöltendő'`.

- [ ] **9. lépés: navigáció** — `/szallitas` elem: `{ path: '/szallitas', label: 'Szállítás', roles: ALL, resource: 'delivery-notes' }` (eddig resource NÉLKÜL mindenki látta — a mátrix veszi át). A `/dokumentumok/szallitolevel` elem TÖRLENDŐ a navigációból: a v3-ban ez ugyanannak a listának admin-példánya volt (DocumentsPanel) — a v4-ben EGY lista van a /szallitas alatt, a mátrix dönt a láthatóságról; két menüpont ugyanarra a képernyőre csak zavart szülne. (A levelezés-fül a YAGNI-listán.)

- [ ] **10. lépés: kapuk + commit**

```bash
git add packages/contracts apps/api/src src/lib/navigation.ts
git commit -m "szállítás: delivery-notes erőforrás + kiállítás EGY tranzakcióban, kétfázisú hiánnyal (59-61+65. döntés) — v4.11.0"
```

---

### 4. feladat: Kiállítás UI + /szallitas lista (→ v4.12.0)

**Fájlok:**
- Létrehoz: `src/pages/szallitas/SzallitasPage.tsx`, `src/pages/szallitas/UjJegyDialog.tsx`, `src/pages/szallitas/szallitasSeged.ts` (+ teszt)
- Módosít: `src/main.tsx` (OLDAL_PATH `/szallitas`)

- [ ] **1. lépés: a segédréteg bukó tesztjei** — `szallitasSeged.test.ts`:

```ts
it('szűrés: típus (mind/SZL/CMR), dátumtartomány (ma/7/30 nap/egyéni), szabadszöveg (sorszám/vevő/fájlnév)', () => {
  const sorok = szurtJegyek(minta, { tipus: 'cmr', szoveg: 'seidel' })
  expect(sorok.every((j) => j.type === 'cmr')).toBe(true)
})
it('statisztika a SZŰRT halmazra: össz jegy, SZL, CMR, e havi darab', () => {
  expect(statisztika(minta, '2026-09')).toEqual({ ossz: 30, szl: 21, cmr: 9, eHavi: 0 })
})
it('örökölt-jelző: customerSnapshotAt üres → örökölt (a 30 migrált jegy mind az)', () => {
  expect(orokolt({ customerSnapshotAt: '' })).toBe(true)
  expect(orokolt({ customerSnapshotAt: '2026-09-03T10:00:00Z' })).toBe(false)
})
it('túligénylés-jelzés: kért > hátralék → figyelmeztetés-szöveg, de nem tiltás (7.4)', () => {
  expect(tuligenyles(250, 200)).toContain('túl')
  expect(tuligenyles(200, 200)).toBeNull()
})
it('sorszám nélküli jegy felirata: „(nincs sorszám — az első nyomtatás adja)"', () => {})
```

- [ ] **2. lépés: implementáld**, futtasd zöldre.

- [ ] **3. lépés: a lista-oldal.** `SzallitasPage.tsx` (`useList('delivery-notes')`):

- **Statisztika-kártyák** (4 db, a szűrt halmazra — a felirat mondja is ki): össz jegy · szállítólevél · CMR · e havi.
- **Szűrők:** kereső (sorszám/vevő/fájlnév), típus-választó, dátum-gyorsgombok (ma/7/30 nap) + egyéni tartomány; eszközönként megjegyezve (`pp-szallitas-nezet`).
- **Tábla:** sorszám (üresnél a „nincs sorszám" felirat) · típus-badge · vevő · rendelés-darab (`orderIds.length`) · kiállítás dátuma · létrehozva · **„örökölt" badge** (pillanatkép nélküli jegy — nyomtatása a MAI törzsből és sablonból megy, ezt a badge-tooltip mondja ki) · pár-link (linked_note_id — a 9 örökölt CMR-nél nincs, és ez így marad).
- **Sor-műveletek:** *Nyomtatás/Előnézet* — `POST /generate-pdf { kind: note.type, entityId }` (a meglévő pdf-út; első nyomtatásnál a szerver pecsétel — a válasz `sequenceNumber`-e és az SSE-frissítés a listát is frissíti; a base64-ből Blob-letöltés, a meglévő kliens-minta szerint); *Törlés* (`useRemove('delivery-notes')`, megerősítéssel: „Lomtárba kerül. A készletet NEM tölti vissza."). Írás-műveletek `useCanWrite('delivery-notes')` mögött; a nyomtatás-gomb aktívságát a `pdf-document` jog dönti (a szerver úgyis méri — a gomb csak ne hazudjon).
- `TablaAllapotSor` a három állapotra.

- [ ] **4. lépés: az Új jegy dialógus.** `UjJegyDialog.tsx` („Új szállítólevél / CMR" gomb, `useCanWrite('delivery-notes')`):

1. **Típus-választó** (SZL / CMR — a CMR felirata mondja: „kísérő szállítólevél automatikusan készül").
2. **Rendelés-kijelölés:** `useList('orders')` az aktív státuszokra szűrve (Felvéve · Gyártásban · Kész · Szünetel) + kereső; többes kijelölés checkboxszal; NEM egyvevős kijelölésnél a dialógus tilt és magyarázza („Több vevő rendelése van kijelölve — egy jegy egy vevőé."); a `shipped-summary`-ből hátralék-oszlop. (A dialógushoz `orders: read` kell — a kiállító munkafolyamat kimondott előfeltétele, ld. 3. feladat jog-blokkja.)
3. **Kiállítási adatok** (a v3 IssueDateDialog mása): kiállítás dátuma (`<input type="date">`, alap ma); rendelésenként sor: szállított db (előtöltve a HÁTRALÉKKAL) · doboz (előtöltve `boxesCount`) · raklap (`palletsCount`) · bruttó súly (`grossWeightKg`); túligénylésnél sárga figyelmeztetés a sor alatt (nem tilt — 7.4).
4. **Mentés** → `POST /delivery-notes/issue`. Ha a válasz `requiresConfirmation`: **hiány-megerősítő dialógus** (65. döntés) — táblázat: rendelés · kért · készleten · hiány; „Mégse" / „Levonás a készlet erejéig — folytatás" → ugyanaz a hívás `confirmShortage: true`-val.
5. Siker után, ha van `fullyShipped: true` rendelés: **Kiszállítva-FELAJÁNLÁS** (59. döntés, a gyártás „Kész"-dialógus mintája): „A(z) <rendelésszám> teljes mennyisége kiszállítva. Átállítod Kiszállítva-ra?" — megerősítésre `useUpdate('orders')` PATCH `{ status: 'Kiszállítva' }` a válaszban kapott `updatedAt` verziófejléccel. A gomb CSAK `useCanWrite('orders')` mellett látszik (a pecsét úgyis ezt a jogot kéri a nyomtatáshoz). Elutasítás = semmi nem íródik — 53. döntés: az ember lépteti, a rendszer csak felajánl.

- [ ] **5. lépés: élő ellenőrzés** — `PORT=5095` / `--port 5205`, a 0009-es másolat MÁSOLATÁN. A 30 örökölt jegy listázódik „örökölt" badge-dzsel, a szűrők és a statisztika követik egymást; egy örökölt jegy újranyomtatása a tárolt sorszámmal jön (nem foglal újat); új SZL kiállítása két azonos vevőjű rendelésből (a másolatban Kész nincs — a 8 Felvéve közül válassz): a hátralék előtöltődik, mentés után a jegy sorszám nélkül jelenik meg, a készlet-tétel mennyisége csökken (a /keszlet fülön SSE-n frissül), első nyomtatásra SZL0022 pecsételődik; hiány-forgatókönyv (kérés > készlet): a dialógus megjelenik, Mégse után semmi nem változott, megerősítve részleges levonás; teljes hátralékot fedő jegynél a Kiszállítva-felajánlás megjelenik, elfogadva a rendelés státusza vált, elutasítva marad.

- [ ] **6. lépés: kapuk + commit**

```bash
git add src
git commit -m "szállítás: lista + kiállító dialógus hiány-megerősítéssel és Kiszállítva-felajánlással — v4.12.0"
```

---

### 5. feladat: Hátralék-átállás a Rendelések képernyőn (→ v4.13.0)

A mai heurisztika — „bármilyen jegy = TELJES szállítás" — cserélődik a valós szállított összegre (59. döntés). A kód kommentjei pontosan megjelölik a cserepontokat: `src/pages/RendelesekPage.tsx:614-619` (a `szallitottDb` sor) és `src/pages/rendelesSeged.ts:100-113` (a `hatralek` fejléc-kommentje — a FÜGGVÉNY marad, csak a komment frissül).

**Fájlok:**
- Módosít: `src/pages/RendelesekPage.tsx`, `src/pages/rendelesSeged.ts` (komment), `src/pages/rendelesSeged.test.ts` (ha új segéd születik)

- [ ] **1. lépés: bukó komponens-teszt** — a `rendelesDbDoboz.test.tsx` mintájára (`RendelesekPage` RTL-teszt, mockolt fetch):

```ts
it('a panel hátraléka a shipped-summary-ból számol, nem a deliveryNote-mező meglétéből', async () => {
  // rendelés amountPc=500, orders.delivery_note='SZL0003' (örökölt héj!),
  // shipped-summary: { [orderId]: 200 } → a hátralék 300 (nem 0)
  expect(await screen.findByText(/300/)).toBeInTheDocument()
})
it('szállított/rendelt oszlop a listában: „200 / 500"; summary nélkül (403) kötőjel, nem heurisztika', async () => {})
```

- [ ] **2. lépés: az átállás.**

- Új lekérdezés a `RendelesekPage`-ben: `useQuery({ queryKey: ['delivery-notes', 'shipped-summary'], queryFn: () => apiFetch('/delivery-notes/shipped-summary') })` — a kulcs a `delivery-notes` resource-prefixszel kezdődik, így az SSE-invalidálás (24. döntés kulcs-konvenciója) kiállításkor automatikusan frissíti. 403-nál (nincs `orders: read`? akkor az egész oldal sincs) / hibánál a térkép üres → kötőjel.
- A `szallitottDb` sor cseréje: `const szallitottDb = summary?.[panel.sor.id] ?? 0` — az `orders.delivery_note` mező innentől SEMMIRE nem használatos (a ponytail-komment törlendő, a `hatralek` fejléc-kommentje a valós forrásra frissül: „a szállított forrása a GET /delivery-notes/shipped-summary").
- **Új lista-oszlop** „Szállított" (59. döntés): `{szallitott} / {amountPc}` num-formázással; summary-érték nélküli rendelésnél `0 / {amountPc}`. Az év-szűrő és az összesítő sor LOGIKÁJA nem változik (az összesítő továbbra is a szűrt halmaz rendelt darabjait összegzi — a szállított oszlop nem kerül bele, amíg a felhasználó nem kéri).

- [ ] **3. lépés: futtasd a teljes web-tesztkört** — a meglévő RendelesekPage-tesztek (év-szűrő, összesítő, db/doboz) zöldek maradnak: ez a bizonyíték, hogy az átállás nem tört semmit.

- [ ] **4. lépés: élő ellenőrzés** — `PORT=5096` / `--port 5206`. A 17 jegyes rendelés hátraléka 0 (örökölt jegy = teljes — ugyanaz az eredmény, mint a heurisztikáé: NEM változott a felhasználó által látott szám, és pont ez a helyes); egy új RÉSZ-jegy kiállítása után (4. feladat dialógusa) a rendelés szállított-oszlopa a részmennyiséget mutatja, a hátralék a különbséget — a heurisztika 0-t mutatott volna.

- [ ] **5. lépés: kapuk + commit**

```bash
git add src
git commit -m "rendelések: hátralék a valós szállított összegből (59. döntés) — v4.13.0"
```

---

### 6. feladat: Etikett-áttekintő (→ v4.14.0)

Dokumentum-készültségi mátrix rendelésenként (v3 11.2.1): Etikett · Raklapcímke · SZL · CMR. A műhelyé — a KÉPESSÉG-jog modell szerint a `pdf-label` engedi az áttekintő olvasását is (az operátornak nincs `orders` lista-joga, de a címkén amúgy is látja a rendelés/termék/vevő-nevet — a `KIND_READS` indoklása).

**Fájlok:**
- Létrehoz: `apps/api/src/routes/labels.ts` (+ `labels.test.ts`)
- Létrehoz: `src/pages/dokumentumok/EtikettPage.tsx`, `src/pages/dokumentumok/etikettSeged.ts` (+ teszt)
- Módosít: `apps/api/src/index.ts`, `src/main.tsx`

- [ ] **1. lépés: bukó HTTP-teszt** — `labels.test.ts`:

```ts
describe('GET /api/v1/labels/overview', () => {
  it('pdf-label:read elég hozzá (képesség-jog) — az operátor alapértékkel 200-at kap, orders-jog nélkül', async () => {})
  it('soronként: rendelés-mezők + labelDoneAt/palletLabelDoneAt + SZÁRMAZTATOTT szl/cmr jelző a delivery_notes-ból', async () => {
    // rendelés, amit egy delivery-jegy order_ids-e tartalmaz → szl: true; cmr-jegy → cmr: true;
    // az ELAVULT orders.delivery_note mező ÜRESEN is true jön, ha van jegy (a mező már nem forrás)
    const sor = rows.find((r) => r.id === orderId)
    expect(sor.szl).toBe(true)
    expect(sor.updatedAt).toBeDefined()   // a pipa-PATCH verziófejlécéhez
  })
})
```

- [ ] **2. lépés: a végpont** — `routes/labels.ts`:

```
GET /api/v1/labels/overview   ([requireAuth, requirePermission('pdf-label', 'read')])
```

SZERVEREN joinolt sorok minden nem-Számlázva rendelésre (a szűrés többi része kliens-oldali): `id, orderNumber, ownOrderNumber, customerName, productName, designation, status, requiredDate, boxesCount, palletsCount, labelDoneAt, palletLabelDoneAt, updatedAt`, plusz származtatva: `szl` / `cmr` = létezik-e `delivery_notes` sor a megfelelő `type`-pal, aminek `order_ids`-ében a rendelés szerepel (`EXISTS … WHERE instr(dn.order_ids, '"' || o.id || '"')` — 30 jegynél bőven elég; ha valaha lassul, join-tábla külön döntés). Az `orders.delivery_note`/`cmr` mezőt NEM olvassa (elavult héj).

- [ ] **3. lépés: a segéd + oldal.** `etikettSeged.test.ts`: szűrés (státusz, év, keresés, „kész elrejtése"), pipa-állapot származtatás. `EtikettPage.tsx`:

- Tábla a Rendelésekéhez hasonló szűrőkkel (státusz-választó, év, kereső, „Kiszállítva/Számlázva elrejtése" kapcsoló — alapból be); oszlopok: rendelés · termék · vevő · 4 doksi-oszlop zöld pipával + dátummal.
- **Etikett/Raklap pipa kézzel váltható** — `useUpdate('orders')` PATCH `{ labelDoneAt: new Date().toISOString() }` ill. `''` (a mezők LÉTEZNEK a sémában — `schema.ts:588,590` —, migráció NEM kell); a kapcsoló csak `useCanWrite('orders')` mellett kattintható (alapból admin — a v3-ban is admin váltotta). Verziófejléc az overview `updatedAt`-jából.
- **SZL/CMR pipa csak jelző** (származtatott — nem kattintható).
- **Nyomtatás-gombok soronként** (doboz-etikett, raklapcímke): `POST /generate-pdf { kind: 'box-label' | 'pallet-label', entityId: orderId }` — a meglévő út, `pdf-label` jog, az operátornak alapból JÁR. Sikeres generálás után a pipa automatikus kirakása CSAK `useCanWrite('orders')` mellett fut (v3-viselkedés admin-ágon; operátornál a nyomtatás megy, a pipát az admin igazítja — kimondva a UI-tooltipben).
- `main.tsx`: OLDAL_PATH `/dokumentumok/etikett`.

- [ ] **4. lépés: élő ellenőrzés** — `PORT=5097` / `--port 5207`. A jegyes rendelések SZL/CMR pipája zöld (a 17 jegyes rendelés); operátorként az oldal betölt `orders`-jog nélkül, a doboz-etikett nyomtatás PDF-et ad, a pipa-kapcsoló letiltott; adminként a kézi pipa váltható és SSE-n frissül a másik fülön.

- [ ] **5. lépés: kapuk + commit**

```bash
git add apps/api/src src
git commit -m "dokumentumok: etikett-áttekintő származtatott SZL/CMR jelzőkkel és kézi pipával — v4.14.0"
```

---

### 7. feladat: Cégadatok képernyő (→ v4.15.0)

A `company` app_settings-kulcs ÍRÁSI ÚTJA — a `templateRender.ts` kommentje kimondottan ide tartozik: „ha lesz írási út, OTT validáljon". A pecsételt jegyeket a fagyasztás védi (`sender_*` mezők — 0008): a cégadat-módosítás CSAK a jövőbeli pecsétekre hat.

**Fájlok:**
- Módosít: `apps/api/src/lib/appSettings.ts` (companySchema + get/save), `apps/api/src/lib/templateRender.ts` (companyInfo átköltözik), `apps/api/src/lib/sequenceStamp.ts` (import-igazítás, ha kell), `apps/api/src/routes/settings.ts` (SETTINGS map), `apps/api/src/routes/settings.test.ts`
- Létrehoz: `src/pages/beallitasok/CegadatokPage.tsx`
- Módosít: `src/lib/navigation.ts` (Beállítások-elem), `src/main.tsx`

- [ ] **1. lépés: bukó tesztek** — `settings.test.ts` bővítés:

```ts
describe('GET/PUT /api/v1/settings/company', () => {
  it('GET beállítatlan kulcsnál a beégetett alapértéket adja (Magma Kft, HU10368152-2-43)', async () => {
    expect((await get('/api/v1/settings/company')).json()).toMatchObject({ name: 'Magma Kft', taxNumber: 'HU10368152-2-43' })
  })
  it('PUT validál: ismeretlen mező → 400 (strict); üres name → 400 fields.name', async () => {})
  it('PUT után a companyInfo() az újat adja; egy KORÁBBAN pecsételt jegy sender_name-je változatlan (fagyasztás)', async () => {
    // jegy pecsételve a régi névvel → PUT { name: 'Új Kft' } → companyInfo().name==='Új Kft',
    // de a jegy sora és a loadNoteJob feladó-mezője a régit mondja
  })
  it('PUT adminjog; settings:read szerep GET-je 200 (a feladó a nyomtatott papíron úgyis publikus)', async () => {})
})
```

- [ ] **2. lépés: a mag.** A `DEFAULT_COMPANY` + `companyInfo()` az `appSettings.ts`-be KÖLTÖZIK (egy forrás; a `templateRender.ts` importálja és — a meglévő hívók kedvéért — újraexportálja; a `sequenceStamp.ts` importja változatlan maradhat). Mellé:

```ts
export const COMPANY_KEY = 'company'
export const companySchema = z.object({
  name: z.string().min(1).max(200),
  address: z.string().max(200),
  city: z.string().max(100),
  country: z.string().max(100),
  taxNumber: z.string().max(50),
}).strict()
export function getCompany(log?) { return companyInfo() }              // hatályos = default-merge
export function saveCompany(value, actor?) { return writeSetting(COMPANY_KEY, companySchema, value, actor) }
```

`routes/settings.ts` SETTINGS map: `[COMPANY_KEY]: { get: getCompany, save: saveCompany }` — a GET/PUT jog-modellt a meglévő route adja (GET: settings:read; PUT: admin), a mentés last-write-wins audittal (36. döntés — kulcs-szintű blob).

- [ ] **3. lépés: az oldal.** `CegadatokPage.tsx` (`/beallitasok/cegadatok`): öt mezős űrlap (név* / cím / város / ország / adószám), mentés PUT-tal; a lap alján kimondott magyarázat: **„A már kiállított (sorszámozott) bizonylatokat nem érinti — a feladó adata a kiállításkor a jegyre fagy."** Navigáció: `{ path: '/beallitasok/cegadatok', label: 'Cégadatok', roles: A, resource: 'settings' }` a Beállítások-csoportba; OLDAL_PATH-bejegyzés.

- [ ] **4. lépés: élő ellenőrzés** — `PORT=5098` / `--port 5208`. A képernyő a defaultokat mutatja; átírás után egy ÚJ jegy első nyomtatásán az új feladó áll, egy örökölt/már-pecsételt jegy újranyomtatásán a régi (ill. öröklöttnél a fallback) — a fagyasztás élőben bizonyítva.

- [ ] **5. lépés: kapuk + commit**

```bash
git add apps/api/src src
git commit -m "beállítások: cégadatok képernyő — a company kulcs írási útja validálással — v4.15.0"
```

---

### 8. feladat: Űrlapok — MOHU + Intermetal (→ v4.16.0)

Az EREDETI hivatalos fájlok kitöltése (62. döntés, v3-mechanizmus): MOHU xlsx cella-térképpel (ExcelJS — már telepített szerver-függőség), Intermetal PDF koordinátás ráírással (**pdf-lib — ÚJ függőség az apps/api-ban**; indokolt: meglévő PDF-re rajzolni sem az exceljs, sem a puppeteer nem tud, és a v3 is ezt használta). A kitöltés a v3-ban kliens-oldali volt — itt SZERVER-oldali: a v4 dokumentum-idióma (attendanceExport/pdf-route precedens), a sablonfájl nem publikus asset, és a FilledForm-mentés + fájl-visszaadás egy kézben van.

**Fájlok:**
- Létrehoz: `apps/api/assets/forms/mohu.xlsx`, `apps/api/assets/forms/intermetal.pdf` (MÁSOLAT a v3-ból — ld. 1. lépés)
- Módosít: `apps/api/package.json` (pdf-lib)
- Létrehoz: `apps/api/src/routes/forms.ts` (+ `forms.test.ts`)
- Módosít: `apps/api/src/lib/permissions.ts` (SSE: filled-forms), `apps/api/src/index.ts`
- Létrehoz: `src/pages/dokumentumok/UrlapokPage.tsx`, `src/pages/dokumentumok/urlapokSeged.ts` (+ teszt)
- Módosít: `src/main.tsx`

- [ ] **1. lépés: asset-átvétel.** Másold be a repóba a v3 EREDETI fájljait (a forrás csak olvasható):

```bash
cp ~/Downloads/Magma\ Docker/public/templates/mohu.xlsx "apps/api/assets/forms/mohu.xlsx"
cp ~/Downloads/Magma\ Docker/public/templates/intermetal.pdf "apps/api/assets/forms/intermetal.pdf"
```

A `Cmr.xls` NEM jön át (a CMR-Excel-export a v4-ben halott út — 0 használat). Az elérési út a szerveren: `path.join(repoRoot, 'apps', 'api', 'assets', 'forms', …)` — a `repoRoot` a configból (a `migrationsDir` pontosan így képződik, `config.ts:32`); dev és `dist` alatt is ugyanoda mutat. `git add`-dal a bináris bekerül (pár száz KB — vállalt ár, ez maga a hivatalos nyomtatvány).

- [ ] **2. lépés: bukó HTTP-tesztek** — `forms.test.ts`:

```ts
describe('/api/v1/forms', () => {
  it('POST /forms/mohu: kitöltött xlsx-et ad vissza (content-type + attachment), és filled_forms sor születik audittal', async () => {
    const res = await post('/api/v1/forms/mohu', { date: '2026-09-03', transportMode: 'Begyűjtés', vehiclePlate: 'ABC-123', netQuantity: '1250' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('spreadsheetml')
    expect(res.headers['content-disposition']).toContain('MOHU_szallitolevel_2026-09-03.xlsx')
    expect(filledFormCount('mohu')).toBe(1)
    // ExcelJS-szel visszaolvasva: C5 dátum, N23 'ABC-123', T33 1250, H27 tartalmaz '☒ Begyűjtés'
  })
  it('POST /forms/intermetal: PDF-et ad vissza; ismeretlen kategória → 400 fields.category', async () => {})
  it('a kitöltés pdf-document:write jog — alapból csak admin; operátor → 403', async () => {})
  it('filled-forms CRUD a gyárral, pdf-document jog alatt: lista/olvasás/törlés megy, a data JSON-ként jön vissza', async () => {})
})
```

- [ ] **3. lépés: a route** — `routes/forms.ts`. A kitöltő-magok a v3 `src/lib/formFill.ts` HŰ portjai (a cella-térkép és a koordináták az eredeti fájlokból kimértek — NE találd ki újra, portold):

```
MOHU (exceljs, 'Szállítólevél' munkalap):
  C5  = dátum (Date.UTC(y, m-1, d, 12) — a dél kizárja a TZ-napcsúszást)
  C33 = megrendelés száma · N23 = jármű rendszám · N24 = pótkocsi rendszám
  T33 = nettó mennyiség (szám, ha az) · J33 = hulladék megnevezés
  H27 = '☒ Begyűjtés    ☐ Áttárolás' (Unicode ballot-box, a törékeny Wingdings helyett)

Intermetal (pdf-lib, 1. oldal, Helvetica; draw(text, x, top): y = H − top − size + 1;
  a magyar ő/ű → ö/ü csere a WinAnsi miatt — toWinAnsi):
  okmányszám  x=345, top=174 · aláíró  x=112, top=221 · 'Kelt: {d}'  x=64, top=690 (size 10)
  kategória-'X'  x=89, top a kategória-táblából (9 sor: 418, 429, 454, 468, 480, 548, 559, 571, 584
  — a labelek a v3 INTERMETAL_CATEGORIES tömbjéből, szó szerint)
```

Végpontok: `POST /forms/mohu` és `POST /forms/intermetal` — `[requireAuth, requirePermission('pdf-document', 'write')]` (a kitöltés rekordot ír); zod-törzsek a v3 `MohuFillData`/`IntermetalFillData` mezőivel; mindkettő: kitöltés → `filled_forms`-INSERT (`form_type`, `title` = fájlnév, `data` = a beküldött mezők JSON-ja) + `recordAudit('filledForm', 'create')` EGY tranzakcióban → bináris válasz `content-disposition: attachment`-tel (az `attendanceExport.ts` mintája) → `broadcast('filled-forms', 'create', id)`. Mellette a történet a gyárral:

```ts
registerCrudRoutes(app, {
  resource: 'filled-forms',
  table: filledForms,
  insertSchema: filledFormInsertSchema.omit({ id: true, createdAt: true, updatedAt: true }),
  updateSchema: z.object({}).strict(),          // szerkesztés nincs — a történet olvasó+törlő
  auditEntity: 'filledForm',
  jsonFields: ['data'],
  nameField: 'title',
  searchFields: ['title'],
  sortable: ['createdAt'],
  defaultSort: 'createdAt',
  permissionResource: 'pdf-document',           // NEM önálló erőforrás — az űrlap a dokumentum-ág része
})
```

SSE-térkép: `'filled-forms': 'pdf-document'`.

- [ ] **4. lépés: az oldal.** `UrlapokPage.tsx` (`/dokumentumok/urlapok`) két kártyával:

- **MOHU:** dátum, Begyűjtés/Áttárolás választó, megrendelésszám, jármű + pótkocsi rendszám, nettó kg, hulladék-megnevezés → POST, a bináris válaszból Blob-letöltés.
- **Intermetal:** okmányszám — **datalist** az elmúlt 10 nap szállítóleveleiből (`useList('delivery-notes')`-ból szűrve: type delivery, createdAt ≥ ma−10 nap, felirat `{sorszám} · {vevő} · {dátum}`; ha a hívónak nincs `delivery-notes` joga, a datalist üres és a mező sima szabad szöveg — kimondott, kecses leépülés), aláíró neve, dátum, kategória-választó (a 9 kategória) → POST.
- **Történet-lista** alul (`useList('filled-forms')`): típus · cím · dátum; sorra kattintva a `data` visszatöltése az űrlapba (másolat-alap); törlés (lomtárba). A 3 valós rekord (2026-07-12, jórészt üres mezők) itt listázódik.
- `urlapokSeged.test.ts`: a datalist-szűrés (10 nap, csak delivery, felirat-formátum) + a MOHU-kötelezők (dátum + szállítás módja).
- `main.tsx`: OLDAL_PATH-bejegyzés.

- [ ] **5. lépés: élő ellenőrzés** — `PORT=5099` / `--port 5209`. MOHU-kitöltés letölt egy xlsx-et, amit Excel/Numbers hibátlanul nyit, a dátum és a ☒ a helyén; Intermetal-kitöltés PDF-et ad, az X a választott kategória golyója mellett; a történetben megjelenik mindkettő, a 3 örökölt rekorddal együtt; a datalist a friss SZL-számokat kínálja.

- [ ] **6. lépés: kapuk + commit**

```bash
git add apps/api src package-lock.json
git commit -m "dokumentumok: MOHU + Intermetal űrlap-kitöltés az eredeti fájlokra, történettel (62. döntés) — v4.16.0"
```

---

## Végállapot

```bash
npm run lint && npm run typecheck && npm test && npm run contracts:check && npm run build
```

Ami ekkor **működik**: a raktár látja és mozgatja a készletet (lista, polc, bevét, anyag-ág élő becsléssel); a szállítólevél és a CMR kiállítása egyetlen szerver-tranzakció — pár-jeggyel, készlet-levonással, kétfázisú hiány-megerősítéssel —, a sorszámot továbbra is az első nyomtatás pecsételi; a Rendelések hátraléka a valós szállított mennyiségből számol, és teljes szállításnál a rendszer FELAJÁNLJA a Kiszállítva-t; az Etikett-áttekintő a műhelyé, a Cégadatok az adminé, a két hivatalos űrlap kitölthető és visszakereshető. Minden új képernyő mögött szerver által kikényszerített mátrix-sor áll.

Ami **még nincs** (kimondva): Eszközlista (64.), árajánlat-modul (a `quote` sablonfajta betöltője továbbra sincs — ettől a modul nem függ), napi anyagfogyás-könyvelő háttérfolyamat, jegy-email/Excel-export, egyéni jegy + extraItems — ezek külön tervek/döntések.
