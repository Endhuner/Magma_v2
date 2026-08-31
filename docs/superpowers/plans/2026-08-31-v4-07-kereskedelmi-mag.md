# ProduktívPro v4 — 7. terv: kereskedelmi mag (Vevők, Termékek, Rendelések)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Cél:** a migrált adat végre láthatóvá és szerkeszthetővé válik — 13 vevő, 102 termék, 32 rendelés. Ez a három képernyő fedi a napi kereskedelmi munkát.

**Architektúra:** a backend CRUD-ja mindháromra KÉSZ és felülvizsgált (keresés, rendezés, státusz- és dátumszűrés, lapozás, verzióellenőrzés, audit, lomtár, SSE). A munka túlnyomó része felület; egyetlen backend-változás az állapot-készlet cseréje (53. döntés).

**Kötelező háttér:** [00-dontesek.md](00-dontesek.md) **51–54. döntése** (5. kör).

---

## Mielőtt hozzákezdesz

- Ág: `v4-vaz`. Minden feladat SAJÁT, ÚJ committal zárul — `--amend` tilos.
- Négy kapu minden commit előtt: `npm test && npm run lint && npm run typecheck && npm run contracts:check`, plusz `npm run build` (a fő chunk maradjon 500 kB alatt; az oldalak lazy-k).
- **Élő ellenőrzés portjai:** a felhasználó a `:5050` / `:5173` páron böngészik a saját adataival — azokhoz NE nyúlj. Használj `PORT=5081` + `--port 5191` párost, scratch `DATA_DIR`-rel.
- **Valós próbaadat:** a `~/Documents/Projects/v4-proba-adat/produktivpro.sqlite` a felhasználó migrált adatbázisa (13 vevő, 102 termék, 32 rendelés). MÁSOLD egy scratch mappába, és azon dolgozz — az eredetit ne írd.

---

### 1. feladat: az állapot-készlet cseréje (53. döntés)

A séma ma TÍZ állapotot enged (a v3 specből örökölve), a valóságban NÉGY fordul elő, a felhasználó pedig HATOT választott — köztük három új nevet (`Gyártásban`, `Kész`, `Számlázva`).

**Fájlok:**
- Módosít: `apps/api/src/db/schema.ts`, `src/styles/tokens.css`
- Létrehoz: `apps/api/src/db/migrations/0003_rendeles_allapotok.sql`, `apps/api/src/db/orderStatus.test.ts`
- Módosít: `apps/api/src/db/migrations/meta/_journal.json`, `scripts/migrate-v1.ts` (ETL-képzés)

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/db/orderStatus.test.ts` — a `migrations.test.ts` `freshDatabase()` mintájával:

```ts
describe('rendelés-állapotok (53. döntés)', () => {
  it('a hat engedett állapot beszúrható', () => {
    for (const s of ['Felvéve', 'Gyártásban', 'Kész', 'Kiszállítva', 'Számlázva', 'Szünetel']) {
      // insert egy rendelés az adott állapottal → nincs hiba
    }
  })

  it('a v3 régi állapotai ELUTASÍTÁSRA kerülnek (nincs néma átírás)', () => {
    // 'Kiszállítva/Számlázva' és 'Folyamatban' → CHECK-hiba
  })

  it('a migráció a MEGLÉVŐ sorokat átképezi', () => {
    // a 0002 utáni állapotban beszúrt régi értékek a 0003 után az új nevekre állnak
  })
})
```

- [ ] **2. lépés: futtasd — buknia kell**

Elvárt: a `Gyártásban` beszúrása CHECK-hibát ad (a mai készlet nem ismeri).

- [ ] **3. lépés: a migráció**

SQLite-ban a CHECK a tábla definíciójában él, tehát **tábla-újraépítés** kell (12 lépéses minta). A migráció sorrendje KÖTÖTT:

```sql
-- 0003_rendeles_allapotok — a 10 elemű, v3-ból örökölt állapot-készlet helyett
-- a felhasználó által választott hat (53. döntés).
--
-- MIÉRT a másoló SELECT-ben képzünk (és NEM külön UPDATE-ekkel előtte):
-- SQLite-ban a CHECK a tábla definíciójában él. Egy `UPDATE … 'Gyártásban'`
-- a RÉGI tábla CHECK-jébe ütközne (az nem ismeri az új nevet), egy képzetlen
-- régi érték pedig az ÚJ tábláéba. Egyetlen pont van, ahol a sor legálisan
-- léphet át a régi szabályból az újba: a másoló SELECT. (Mérve: az UPDATE-es
-- változat `CHECK constraint failed: orders_status_check`-kel bukik.)
CREATE TABLE `orders_uj` ( /* … a 0001 TELJES oszloplistája, bájtra … */
  CONSTRAINT `orders_status_check` CHECK(status IN ('Felvéve','Gyártásban','Kész','Kiszállítva','Számlázva','Szünetel'))
);
--> statement-breakpoint
INSERT INTO `orders_uj` (/* mind a 33 oszlop, névvel */) SELECT
  /* … a többi oszlop változatlanul … */,
  CASE `status`
    WHEN 'Kiszállítva/Számlázva' THEN 'Számlázva'
    WHEN 'Folyamatban'           THEN 'Gyártásban'
    WHEN 'Elkészült'             THEN 'Kész'
    WHEN 'Csomagolás alatt'      THEN 'Kész'
    WHEN 'Előkészítve'           THEN 'Gyártásban'
    WHEN 'Javítás alatt'         THEN 'Gyártásban'
    WHEN 'Részben szállítva'     THEN 'Gyártásban'
    ELSE `status`  /* Felvéve, Szünetel, Kiszállítva — mind az új készlet tagja */
  END
FROM `orders`;
--> statement-breakpoint
DROP TABLE `orders`;
--> statement-breakpoint
ALTER TABLE `orders_uj` RENAME TO `orders`;
--> statement-breakpoint
/* … a 0001 MIND AZ ÖT orders-indexe, bájtra … */
```

A `PRAGMA foreign_keys=OFF/ON` **nem kell**: a migrációk tranzakcióban futnak, ahol ez a pragma némán hatástalan (ld. `migrate.ts`), és egyetlen tábla sem hivatkozik idegen kulccsal az `orders`-re.

**A 33 oszlop nevesített felsorolása új kockázat** — egy elcsúszott oszlop néma adatrontás. Ezért kötelező egy teszt, ami minden oszlopot megkülönböztethető értékkel tölt fel, és a teljes sort összeveti az átépítés előtti állapottal: csak a `status` változhat.

**FIGYELEM:** az `orders_uj` oszloplistáját és a táblára mutató ÖSSZES indexet a `0001`-ből másold át bájtra — egy kifelejtett index néma teljesítmény-romlás, egy kifelejtett oszlop adatvesztés. A migráció után a `migrations.test.ts` séma↔SQL összevetése ezt ellenőrzi is.

- [ ] **4. lépés: séma és színek**

`schema.ts` — az `ORDER_STATUSES` a hat értékre, a fejkomment kiegészítve az 53. döntés hivatkozásával és a képzési táblával.

`src/styles/tokens.css` — a `.pp-status[data-status=…]` szabályok a hat új névre. Javaslat (a meglévő paletta újrafelhasználásával): `Felvéve` szürke `#6e6a60` · `Gyártásban` agyag `#c15f3c` · `Kész` zöld `#4f6f52` · `Kiszállítva` kék `#4a5c72` · `Számlázva` sötétkék `#3a4a5e` · `Szünetel` homok `#7a7060`. A `.dark` blokk `color-mix` receptje változatlanul működik.

- [ ] **5. lépés: az ETL képzése**

`scripts/migrate-v1.ts` — a rendelés-átvétel a `status` mezőt a fenti táblázat szerint képezze át, és a riport írja ki, melyik régi értékből hány sor lett melyik újjá. Ismeretlen forrás-állapot → `schemaIssue` (kapu-bukás), nem néma átírás.

- [ ] **6. lépés: kapuk + commit**

```bash
git add apps/api/src/db src/styles/tokens.css scripts/migrate-v1.ts
git commit -m "rendelések: hatelemű állapot-készlet a v3 tízese helyett (53. döntés)"
```

---

### 2. feladat: Vevők képernyő

A legegyszerűbb a három közül — jó helyen kezdeni, mert a rendelés-panel vevő-választója erre épül.

**Fájlok:** létrehoz `src/pages/VevokPage.tsx`; módosít `src/main.tsx` (OLDAL_PATH, lazy)

- [ ] **1. lépés: valósítsd meg**

Lista: név · város · ország · adószám · nyelv · e-mail. Keresés (`?q=` — a backend a név/város/adószám/e-mail mezőkben keres), rendezés (név, város). `TablaAllapotSor` a töltés/hiba/üres állapotra. Új vevő + sor-kattintásra **oldalsáv-panel** (51. döntés) a teljes űrlappal; mentés `useUpdate('customers')`-szel (verziófejléc jár hozzá), törlés `useRemove`-val.

A panel mezői a séma szerint: név, ország, irányítószám, város, utca, adószám, e-mail, nyelv (hu/en/de választó — ez vezérli a sablon-fordítást, 46. döntés).

*Valós adat, amin látszik majd:* 13 vevő, mind kitöltött címmel és adószámmal; e-mail csak egynél van.

- [ ] **2. lépés: ellenőrizd élőben** (PORT=5081 / --port 5191, a próba-adat MÁSOLATÁN)

A 13 vevő listázódik, a keresés szűkít, a panel megnyílik és ment, az ütközés (két fül) dialógust hoz.

- [ ] **Commit:** `vevők képernyő: lista, keresés és oldalsáv-szerkesztő`

---

### 3. feladat: Termékek képernyő

**Fájlok:** létrehoz `src/pages/TermekekPage.tsx`; módosít `src/main.tsx`

- [ ] **1. lépés: valósítsd meg**

Lista: rajzszám · megnevezés · vevő · anyag · db/doboz · doboz/raklap · súly/db. Keresés (megnevezés, rajzszám, cikkszám), **vevő szerinti szűrő** (a 102 termékből 50 egyetlen vevőé — e nélkül a lista használhatatlan), rendezés.

Oldalsáv-panel a teljes űrlappal. A számmezőknél **`IntegritasCella`** (6. terv): ha a migrációból `*_raw` érték maradt, a cella sárga és a tooltip mutatja az eredetit. *(A jelen adatban nulla ilyen van — de a komponens ettől még a helyén kell legyen, ha egyszer friss mentésből jön be hibás érték.)*

*Valós adat:* 102 termék; a `pieces_per_box` csak 27-nél, a `boxes_per_pallet` 26-nál van kitöltve — a lista ezt üres cellaként mutassa, ne nullaként.

- [ ] **2. lépés: ellenőrizd élőben** — a vevő-szűrő tényleg leszűkít 50-re; a hiányos mezők üresek, nem nullák.

- [ ] **Commit:** `termékek képernyő: lista vevő-szűrővel és oldalsáv-szerkesztő`

---

### 4. feladat: Rendelések képernyő

A terv súlypontja.

**Fájlok:** létrehoz `src/pages/RendelesekPage.tsx`, `src/pages/rendelesSeged.ts` (+ teszt); módosít `src/main.tsx`

- [ ] **1. lépés: a tiszta segédréteg (teszttel)**

`rendelesSeged.ts`: állapot-címkék és -sorrend, a lista-nézet állapotának mentése/olvasása (52. döntés — localStorage, a `density.ts` try/catch mintájával), a „hátralék" számítás (rendelt − szállított), dátum-formázás. Tesztek a repó idiómájával.

- [ ] **2. lépés: a lista**

Oszlopok: állapot (színes jelvény, `pp-status`) · határidő · vevő · termék · mennyiség · saját rendelési szám · vevő rendelési száma · szállítólevél · CMR.
Szűrők: állapot (több is), vevő, határidő-tartomány (`?from=&to=` — a backend `dateField` a `requiredDate`), szabad szöveg.
**A nézet állapota eszközönként megjegyezve** (52. döntés); első nyitáskor az aktív állapotok (nem `Kiszállítva`/`Számlázva`).
**Kézi sorrend NINCS** (54. döntés) — csak oszlop szerinti rendezés.

- [ ] **3. lépés: az oldalsáv-panel**

Csoportosított űrlap: *Alapadatok* (vevő, termék, megnevezés, saját és vevői rendelési szám, anyag) · *Mennyiség és határidő* (db, rendelés dátuma, határidő, átvétel) · *Csomagolás* (dobozok, raklapok, bruttó súly) · *Gyártás* (tervezett óra, szükséges anyag) · *Állapot és jegyzet*.
A **termék-választó a vevőre szűr** (a termék a vevőhöz tartozik) — ha a vevő változik, a termék-mező ürül és figyelmeztet.
Mentés `useUpdate('orders')`, verziófejléccel; a 409 a közös ütközés-dialógusra megy.

- [ ] **4. lépés: ellenőrizd élőben**

A 32 rendelés listázódik; az alapnézet 10 aktívat mutat; a szűrők működnek és újranyitáskor megmaradnak; a panelben átállított állapot azonnal látszik a listán; két fülből szerkesztve ütközés-dialógus jön.

- [ ] **Commit:** `rendelések képernyő: szűrhető lista és oldalsáv-szerkesztő (51-54. döntés)`

---

## Végállapot

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

Ami ekkor **működik**: a migrált 13 vevő, 102 termék és 32 rendelés listázható, kereshető, szűrhető és szerkeszthető; az állapot-készlet a valós munkafolyamatot követi; minden mentés verzióellenőrzött, auditált és lomtárazható.

Ami **még nincs**: készlet, gyártás, szállítás, dokumentumok, árajánlat — ezek a következő tervek.
