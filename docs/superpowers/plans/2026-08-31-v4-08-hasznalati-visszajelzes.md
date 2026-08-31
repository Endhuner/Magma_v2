# ProduktívPro v4 — 8. terv: használati visszajelzés (Dani, 2026-08-31)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.

**Cél:** a felhasználó a 7. terv képernyőit VALÓS adaton kipróbálta, és nyolc konkrét hiányt jelzett. Ez a terv mindet lezárja.

**A visszajelzés szó szerint:**
1. Új rendelésnél teljesen hiányoznak a keresések — vevőnél és terméknél egyaránt; legalább gombos szűkítés kell.
2. A terméknél a rajzszám is látszódjon, és arra is lehessen keresni.
3. Ugyanitt a bruttó nem fért ki, nem látszik rendesen.
4. A rendelés-listán nem lehet oszlopokat megadni — így nem kalkulálható, mennyi doboz/alapanyag kell.
5. Az alján legyen összesítő, mint a korábbinál.
6. Más állapotot más színnel jelezzen — az EGÉSZ sort; a Gyártásban és a Kész máshogy nézzen ki.
7. Jobban kelljen látni és szűrni a Kiszállítva / Számlázva és a korábbi rendeléseket (évszám-szűrés) — ez a rész hasonlítson jobban a korábbi verzióra.
8. A felhasználóknál legyen állítható, mire lásson rá az operátor és az admin; legyen alapláthatóság a két típusra.

**A 8. ponthoz kötött döntés (a felhasználó választása, 2026-08-31):** **VALÓDI hozzáférés-korlátozás** — amit elrejtünk, azt a szerver sem adja ki. Menü-kozmetika nem elég.

**Amit a v3-ból átveszünk (megvizsgálva):** a `OrdersPanel.tsx` összecsukható „Rendelésállomány összesítő"-je (státuszonként darab + mennyiség, alul végösszeg) és a `OrderColumnFilter { id, name, columns[] }` — **elnevezett, mentett oszlop-készletek**. Sor-színezés a v3-ban NEM volt; az új igény.

---

## Mielőtt hozzákezdesz

- Ág: `v4-vaz`. Feladatonként ÚJ commit, `--amend` tilos. Négy kapu + `npm run build` (fő chunk < 500 kB).
- **PORTOK — kemény szabály:** a felhasználó a `:5050` / `:5173` páron böngészi a saját adatait (`~/Documents/Projects/v4-proba-adat`). Ezekhez NEM nyúlunk. Élő ellenőrzés: a feladatnál megadott saját porton, scratch `DATA_DIR`-rel, a `/tmp/pp-munka` MÁSOLATÁN. Leállítás **kizárólag a saját PID-del** (`$!` vagy `lsof -ti:<port>`), soha `pkill -f` mintával.
- **Egyszerre EGY élő-ellenőrzéses feladat fut** — két párhuzamos böngészős szál egymás fülét navigálta el.

---

### 1. feladat: rendelés-lista — oszlopok, összesítő, színek, év-szűrő (4–7. pont)

**Fájlok:** módosít `src/pages/RendelesekPage.tsx`, `src/pages/rendelesSeged.ts` (+ tesztek), `src/styles/tokens.css`

- [ ] **1. lépés: oszlop-készletek (4. pont)**

A táblázat oszlopai választhatók. A v3 mintája: **elnevezett, mentett készletek** (`{ id, name, columns[] }`), nem csak ki-be kapcsolók — így a „Alapanyag-kalkuláció" nézet egy kattintás.
- Az elérhető oszlopok a rendelés valódi mezőiből: állapot · határidő · rendelés dátuma · átvétel · vevő · termék · megnevezés · anyag · mennyiség · **dobozok · raklapok · bruttó súly · szükséges anyag (kg) · tervezett óra** · saját rend. szám · vevő rend. száma · szállítólevél · CMR · jegyzet.
- Alapértelmezett készlet: a mai 9 oszlop.
- A készletek **eszközönként** tárolódnak (52. döntés mintája, `pp-rendelesek-nezet` mellé `pp-rendelesek-oszlopok`), a `nezetOlvas/nezetIr` validáló mintájával: ismeretlen oszlopnév kiesik, üres készlet → alapértelmezett.
- Kezelés: legördülő a mentett készletekkel + „Oszlopok…" gomb, ami egy `OldalsavPanel`-ben jelöli be/ki az oszlopokat, és menthető névvel.

- [ ] **2. lépés: összesítő (5. pont)**

A lista ALJÁN (a v3-ban felül volt — a felhasználó alulra kérte) összecsukható összesítő:
- státuszonként: darabszám és összes mennyiség (db);
- **a látható, szűrt halmazra** számolva (ne az egész táblára — a szűrő értelmét vesztené), és mondja is ki a felirat, hogy a szűrt sorokra vonatkozik;
- ha a **dobozok / raklapok / szükséges anyag** oszlop látszik, azok összege is jelenjen meg — ez a 4. pont kalkulációs igénye;
- alul végösszeg-sor.
- Tiszta függvény + teszt (`osszesito(sorok, oszlopok)`).

- [ ] **3. lépés: sor-színezés (6. pont)**

Az EGÉSZ sor kapjon halvány állapot-hátteret, ne csak a jelvény. A `tokens.css` `.pp-status` tintái már megvannak — vezess be melléjük `--row-<allapot>` halvány háttereket (a `color-mix` mintájával, ahogy a sötét téma is dolgozik), és a sor `data-status`-t kapjon.
**Kiemelten:** a `Gyártásban` és a `Kész` vizuálisan HATÁROZOTTAN térjen el (a felhasználó ezt külön kérte) — ne két hasonló árnyalat.
Ügyelj: a halvány háttér ne rontsa a szövegkontrasztot egyik témában sem; sötét témában külön hangolt értékek kellenek.

- [ ] **4. lépés: év-szűrés és a lezárt rendelések (7. pont)**

- **Év-választó** a szűrősorba (a `requiredDate` alapján; az adatban 2026 az egyetlen év, de a szerkezet legyen általános: az évek a rendelésekből származzanak, plusz „Minden év").
- A lezárt állapotok (`Kiszállítva`, `Számlázva`) elérése legyen egy kattintás: az állapot-chipek mellé egy „Lezártak" gyorsgomb, ami e kettőt kapcsolja be (és a jelenlegi aktív-alapnézetet váltja).
- A `?from=&to=` határidő-szűrő maradjon; az év-választó ezt állítsa be (jan. 1. – dec. 31.), hogy a szerver szűrjön, ne a kliens.

- [ ] **5. lépés: élő ellenőrzés** — PORT=5088 / --port 5198, scratch másolat.
A 32 valós rendelésen: oszlop-készlet mentése és visszatöltése újranyitás után; az összesítő a szűrt halmazra számol; a Gyártásban és a Kész sor ránézésre elkülönül; az év-választó és a „Lezártak" gomb a szerveren szűr (nézd a kéréseket).

- [ ] **Commit:** `rendelések: oszlop-készletek, összesítő, sor-színezés és év-szűrés (használati visszajelzés)`

---

### 2. feladat: kereshető választók és panel-elrendezés (1–3. pont)

**Fájlok:** létrehoz `src/components/KeresoValaszto.tsx` (+ teszt); módosít `src/pages/RendelesekPage.tsx`

- [ ] **1. lépés: kereshető választó komponens**

Egy újrafelhasználható, gépeléssel szűkítő választó (combobox), a projekt idiómájával — nem külső könyvtár:
- beírásra szűkít, listából választható, billentyűvel is (fel/le/Enter/Escape), `role="combobox"` + `aria-activedescendant`;
- a szűrés **ékezet- és kisbetű-érzéketlen** (a contracts `normalizeName`-je már ezt tudja — használd, ne írj újat);
- minden elemhez fő- és mellék-felirat (pl. termék: megnevezés + **rajzszám**), és a szűrés MINDKETTŐRE illeszkedjen (2. pont);
- üres találat esetén beszédes üzenet.

- [ ] **2. lépés: bekötés a rendelés-panelbe (1–2. pont)**

A vevő- és a termék-választó erre cserélődik. A termék-elemek felirata: `megnevezés — rajzszám` (a 14 névtelen terméknél a rajzszám a fő felirat, ahogy a `termekCimke` már csinálja), és a keresés a rajzszámra is talál.

- [ ] **3. lépés: a bruttó elrendezése (3. pont)**

A „Csomagolás" csoport három mezője egy `flex` sorban szorong, és a „Bruttó súly (kg)" a leghosszabb felirat. Javítsd: a `Mezo` kapjon `flex-1 min-w-0`-t, vagy a csoport váltson kétoszlopos rácsra, hogy a felirat és a szám is kiférjen. Nézd át a többi csoportot is ugyanezzel a szemmel (a „Gyártás" és a „Mennyiség és határidő" is többmezős).

- [ ] **4. lépés: élő ellenőrzés** — PORT=5089 / --port 5199.
Új rendelés: a vevő-választóba gépelve szűkül; a termék-választó a **rajzszámra** is talál; a Bruttó súly felirata és mezője teljesen látszik.

- [ ] **Commit:** `rendelés-panel: kereshető vevő- és termékválasztó rajzszámmal, javított mezőelrendezés`

---

### 3. feladat: konfigurálható, SZERVER ÁLTAL KIKÉNYSZERÍTETT hozzáférés (8. pont)

Ez a terv legkényesebb darabja. A felhasználó **valódi korlátozást** kért — a menü elrejtése önmagában biztonsági látszat lenne.

**Fájlok:** létrehoz `apps/api/src/lib/permissions.ts` (+ teszt), `src/pages/beallitasok/JogosultsagokPage.tsx`; módosít `apps/api/src/lib/crudFactory.ts`, az érintett route-ok, `src/lib/navigation.ts`, `src/main.tsx`, `apps/api/src/lib/appSettings.ts`

- [ ] **1. lépés: a modell**

A jogosultság **erőforrás-szintű**, nem képernyő-szintű — mert a szerver erőforrásokat véd, és egy képernyő többet is használhat.
- Kulcs az `app_settings`-ben: `role-permissions`, alak: `{ operator: { customers: 'none'|'read'|'write', … }, viewer: {…} }`. Az **admin nem konfigurálható** — mindig teljes jogú (különben ki lehetne zárni magunkat; ezt a szabályt a séma és a UI is kényszerítse ki).
- **Alapértékek**: a mai kódolt szerep-mátrix (ez adja az „alapláthatóság a két típusra" igényt).
- Ismeretlen erőforrás vagy szint → a beállítás mentése 400.

- [ ] **2. lépés: a szerver kikényszeríti**

A `crudFactory` `permissions` opciója mellé egy `resource`-alapú ellenőrzés: minden kérésnél a felhasználó szerepéhez tartozó szint dönt (`none` → 403, `read` → csak GET, `write` → minden). A kézzel írt route-ok (jelenlét, sablonok, beállítások, pdf) ugyanezt a segédfüggvényt hívják.
**Teszt kötelező:** operátor `none`-ra állítva → a GET is 403; `read`-en → GET 200, PATCH 403; és hogy az admin sosem zárható ki.

- [ ] **3. lépés: a kliens ugyanabból dolgozik**

A navigáció a szervertől kapott mátrixból számolja a láthatóságot (egy `GET /api/v1/permissions/me` a saját szintjeivel), nem külön kliens-listából — így nem csúszhat el a kettő. A `RequireRole` marad, de a mátrixot is nézi.

- [ ] **4. lépés: a beállító képernyő**

`/beallitasok/jogosultsagok` (admin): erőforrásonként egy sor, szerepenként (operátor, megtekintő) egy hármas választó (nincs / olvasás / írás), „Vissza az alapértelmezettre" gombbal. Mentés a `PUT /settings/role-permissions`-re, verziófejléccel.

- [ ] **5. lépés: élő ellenőrzés** — PORT=5090 / --port 5200.
Operátorként belépve: a letiltott erőforrás menüpontja eltűnik, ÉS a végpont kézzel hívva is 403-at ad. Az admin jogosultságai nem szerkeszthetők.

- [ ] **Commit:** `jogosultságok: szerver által kikényszerített, szerepenként állítható hozzáférés (8. pont)`

---

## Végállapot

A felhasználó mind a nyolc visszajelzése lezárva; a hozzáférés-korlátozás valódi, nem kozmetikai.
