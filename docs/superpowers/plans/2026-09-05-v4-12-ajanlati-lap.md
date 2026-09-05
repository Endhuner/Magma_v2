# ProduktívPro v4 — 12. terv: Ajánlati lap (fej + tételsorok)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Cél:** megépül a ténylegesen használt **„Csaba" ajánlati lap** v4-es alakja — **egy ajánlat = egy fej + több tételsor**, mentve, jogosultsággal védve, élő újraszámolással. Több termékre kért ajánlat egy lapon fér el; a fej hordozza a KÖZÖS paramétereket (vevő, dátum, €-árfolyam, MPB, leégés, gépek), a sorok a termék-specifikusakat.

**Ez NEM a 66. döntésben elvetett ajánlat-modul.** Amit a 66. kizárt — az Ajánlatok „Quotation-PDF nyilvántartás" dialógusa (~25 mező), az angol A4 PDF-sablon, az `A20…` ajánlatszám-generátor —, az **továbbra sem épül meg**. Ami most megépül, az a tulajdonos által ténylegesen vezetett Excel-munkalap: egy kalkulációs tábla, aminek 0 köze van a PDF-hez. A 66. döntés bizonyítéka (nulla `quote` rekord) az akkori funkcióra vonatkozott; a most épülő lapnak **van** használója — az Excel maga, két valós sorral.

**Architektúra:** az ADATRÉTEG KÉSZ. A `quotes` tábla a sémában (`apps/api/src/db/schema.ts:1062`), a migrációban (`0001_torzsadat_termeles_sablonok.sql:418`) és az ETL-ben (`scripts/migrate-v1.ts:401`) él; a Zod-kontraktus generálva (`packages/contracts/src/generated/schema.ts:167–170`); az audit-entitás megvan (`AUDIT_ENTITY_TYPES` `'quote'`, `auditLabels.ts:38`). **Ebben a tervben NULLA sémaváltozás és NULLA migráció születik** — a `quotes.items` és a `quotes.calc` JSON-mező pontosan arra való, amire használjuk, és a `crudFactory` `jsonFields` mechanizmusa (`crudFactory.ts:184–214`) kész rá. A terv számítómagot, API-t és két képernyőt épít.

A modul három architekturális állítása:

1. **A fej fagyaszt.** A mentett ajánlat a saját `calc` JSON-jában viszi az árfolyamot, az MPB-t, a leégést és a gép-táblát. Egy kiadott ajánlat számai NEM változhatnak attól, hogy valaki átírja a terméktörzset vagy a kalkulátor eszköz-beállítását. Ez ugyanaz a fagyasztási tanulság, ami a `customer_name_snapshot`-ot és a jegyekre kötött sablon-verziót szülte.
2. **A számolt oszlopok NEM tárolódnak.** A `calcQuoteSheet` adja őket olvasáskor, a fej fagyasztott paramétereivel — ahogy az `ArakPage` is élőben számol. Két igazság így nem születhet.
3. **A jogosultság a MEGLÉVŐ `price-lists` sor.** Nem születik új mátrix-sor; az indoklás a 73. döntésnél.

**Kötelező háttér:** [00-dontesek.md](00-dontesek.md) **69–73. döntése** (9. kör), és a **66–68.** (8. kör), amit ez a kör részben újranyit. Kereszthivatkozások: **13.** (verzió-forrás), **19.** (crudFactory vs. kézzel írt route), **24.** (resource-név = URL = SSE-típus = query-kulcs), **34.** (globális `mutationCache.onError`), **44.** (broadcast a commit UTÁN), **50.** (sorszám-szolgáltatás — ITT NEM bővül), **52.** (eszközönként megjegyzett nézet), **58./60./68.** (a mátrix-sor 6 pontos checklistája).

**Verziózás:** minden feladat commitja emeli az `apps/api/package.json` verzióját (13. döntés — az EGYETLEN forrás; a gyökér és a contracts `package.json`-ja szándékosan más számon áll, azokhoz NEM nyúlunk). A kiindulás **4.25.0**; az 1. feladat **4.26.0**, a 2. **4.27.0**.

---

## Mielőtt hozzákezdesz

- Ág: `v4-vaz`. Minden feladat SAJÁT, ÚJ committal zárul — `--amend` TILOS.
- Négy kapu minden commit előtt: `npm test && npm run lint && npm run typecheck && npm run contracts:check`, plusz `npm run build`.
- **PORTOK — kemény szabály:** a felhasználó a `:5050` / `:5173` páron böngészi a saját adatait. Ezekhez NEM nyúlunk. Élő ellenőrzés: a 2. feladat `PORT=5111` + `--port 5112` (a terv írásakor mind a kettő szabad volt, ellenőrizve). Ha foglalt, válassz másikat a **5110–5180** sávból, és JELENTSD. Leállítás **kizárólag a saját PID-del**, névre ellenőrizve (`ps -o command= -p PID`) — a `lsof -ti:PORT` a böngésző kliens-socketjeit is listázza, és fut a gépen MÁS munkamenet szervere is. `pkill -f` mintával SOHA.
- **Forrás-adatbázisok CSAK OLVASHATÓK.** Scratch `DATA_DIR`-be MÁSOLATOT tégy: a session-scratchpad `pp-friss.sqlite` MÁSOLATÁT (az `elo-adat/produktivpro.sqlite` SÉRÜLT, azt ne használd). TILOS: `~/Documents/Projects/v4-proba-adat`, `~/Downloads/Magma Docker/data/`, a repó `./data/` mappája.
- **Formázót ne futtass** (nincs `prettier --write` az egész repóra; csak a saját diffed).
- **A TDD-piros bizonyításához NE használj `git stash`-t.** Másold a fájlt a scratchpadbe, `git checkout -- <fájl>`, mérj, majd másold vissza.
- Kommentek és felület magyarul, a meglévő házirend szerint.
- **NO-PLACEHOLDER:** nincs „TODO", nincs üres függvénytörzs, nincs `throw new Error('nem implementált')`.

### Adat-tények, amikre a kódnak készülnie kell

Az Excel-kiíratás és a műszaki feltárás mért állításai (a session-scratchpad `arajanlat-excel-kiiratas.txt`, `excel-osszevetes.ts` és `csaba-ellenorzes.ts` fájljai):

| tény | érték |
|---|---|
| Excel↔kód egyezés | **13/13 ✓** (`excel-osszevetes.ts`) + **9/9 ✓** a „Csaba" lap számolt cellái (`csaba-ellenorzes.ts`) |
| `quotes` sor az élő adatban | **0** |
| `price_lists` / `products` / `orders` / `customers` | 3 / 102 / 32 / 13 |
| terméktörzs-lefedettség (fészek + súly + ciklus + anyag EGYÜTT) | **77/102 = 75%** |
| `post_processing` / `surface_treatment` kitöltve | **1/102** / **4/102** — előtöltésre használhatatlan |
| a „Csaba" lap valós sorai | **2** — ugyanaz a `700-00039 Rasterring small`, két szerszám-változatban (4 g / 10,8 g) |

**A feltárás legfontosabb egyetlen ténye:** a „Csaba" lap számolt oszlopai (`S T W X Y Z AB`) **ugyanazzal a `calcQuote`-tal állnak elő, amit ma használunk** — csak más beállításokkal (`eurHuf: 355`, `mpbEurPerKg: 3.57`, `machineName: 'Agrati'`). **Új árképlet tehát NEM születik ebben a tervben.** Ami hiányzik: több sor, fej-szintű beállítás, tárolás, és a szerszámár bontása.

**A HÁROM ÁRFOLYAM.** Az eredeti munkafüzet három különböző €/HUF-ot használ (Csaba `AD1 = 355`, db ár kalkulátor `L2 = 370`, utómunka kalkulátor `L2 = 380`) és két MPB-t (`3,57` / `3,00`). **Ugyanaz a darab más lapon más árat ad.** Ez a terv fej-szintű, fagyasztott paraméterrel oldja fel (70. döntés) — nem választ „helyes" árfolyamot, hanem ajánlatonként EGYET kényszerít ki, és kiírja az ajánlati lapra.

**A `quotes.mpb TEXT` oszlop.** Létezik, de a v4 **nem írja és nem olvassa**. Az MPB a `calc` JSON-ban él, számként — a `mpb TEXT` egy v3-maradvány, és két igazságot szülne. Az 1. feladat 4. lépése `ponytail:` kommenttel megjelöli a sémában; oszlopot nem törlünk (az `contracts:check` kapu és a migrációk miatt nem éri meg).

---

## Amit a kutatásból BEFOGADUNK — és amit ELUTASÍTUNK

Az öntészeti/szerszámgyártási árazási feltárás iparági tételsora (DFMA, NADCA, DC-CALC + 8 bérgyártói forrás konvergenciája) mellett a döntés mindig ugyanaz: **ez egy kisüzem, nem ERP.** Nulla ajánlat készült valaha; egy 60 mezős lap a 61. napon is üres lesz. A mai Excel ~12 érdemi bemenettel dolgozik, és a terv ott marad.

### BEFOGADVA

| # | tétel | miért, és mi az ára |
|---|---|---|
| 1 | **A szerszámár a BONTÁS ÖSSZEGE** (tömb + megmunkálás + csúszka + melegcsatorna + próbaöntés) | A mai Excel `G2 = J2 + L2` — a `Csúszka` (M) és a `Melegcsat.` (N) oszlop **létezik, de a képlet nem használja**. Ma mindkettő üres, ezért nem hazudik; amint valaki kitölti, a szerszámár **némán alulmarad**. Ez néma pénzügyi hiba, tehát nem replikáljuk. Ára: nulla — ugyanaz az összeadás, két taggal több. |
| 2 | **Próbaöntés (T0/T1) külön tétel a szerszám-bontásban** | Öt egymástól független forrás és a NADCA szerszám-fejezete is külön tételként ajánlja; valós, számlázható esemény. EGY szám-mező, az összegbe megy. **Ez az egyetlen tétel, amit a kutatás alapján az Excel oszlopain FELÜL veszünk fel** — a tervezés/mérnökóra, polírozás, méretjegyzőkönyv és módosítási keret NEM jön (lásd lent). |
| 3 | **A származtatott óradíj KIÍRÁSA + ciklusidő-eltérés figyelmeztetés** | A gép lövésára egy **névleges 20 s-os ciklusidőn** rögzített óradíj — ez az Excelből BIZONYÍTHATÓ: a gép-tábla `O` oszlopa `=L6*(60/$C$9)*60`, és `C9 = 20`. Ha a valós ciklusidő ettől messze van, a lövésár-alapú munkadíj félrevisz: hosszú ciklusú darabot alulárazunk (nyertes átka). A figyelmeztetés **az árat NEM változtatja** — a kutatás 2. kérdésének (b) válasza. Ára: egy konstans és egy bool a magban. |
| 4 | **Ajánlat-szintű összesítő** (szerszámár össz, éves árbevétel, éves munkadíj, éves anyagigény kg, éves gépóra) | A mai Excel az `X` („Megjegyzés" fejléc alatt!) és az `AD` oszlopban ugyanazt a `=T2*I2` képletet hordozza kétszer, rossz fejléc alatt. A szám hasznos, a helye nem. Ára: egy összegző ciklus. |
| 5 | **Az anyagár-klauzula HIVATKOZÁSA az ajánlaton** | A `materialPriceCalc` mozgó anyagáras korrekciója pontosan az iparági „metal price escalation clause" — a rendszer legerősebb pontja, és ma nem látszik. A lap kiírja: „Az ár {MPB} €/kg zamak anyagáron készült; eltérés súlyarányosan érvényesítve." Ára: egy mondat a fejlécben, a fej MPB-jéből. |

### ELUTASÍTVA — indokkal

| tétel | miért nem |
|---|---|
| **Gépóra-alapú átárazás** (`óradíj × ciklusidő ÷ fészek`) | Ez az iparági alapképlet, és a megrendelő modellje eltér tőle: nála a darabár-munkadíj **nem függ a ciklusidőtől**. Ezt a 66. döntés már kimondta és teszt őrzi. **Egy második árazási modell karbantartandó lenne**, és a tulajdonos árazási gyakorlatát írná át — nem a mi dolgunk. A kockázatot a 3. tétel (figyelmeztetés) teszi láthatóvá, nulla üzleti kockázattal. |
| **Szerszám-amortizáció a darabárba** | A tulajdonos ma külön tételként számlázza; ez a vevő-tulajdonú szerszám nemzetközi normája és a TISZTÁBB út. Amortizálva a kritikus kérdés az osztó — a szaksajtó egyértelmű: a ténylegesen lehívott, nem a prognosztizált mennyiség (60 e USD / 3 M db = 0,02, de 500 e db-nál 0,12 — hatszoros). Erre nincs mérésünk. Rejtett kockázatot vinne be. **Kijelzett** amortizáció (osztás az éves mennyiséggel) sem épül most: nulla hívója lenne, és a lap már így is elég oszlopos. |
| **Anyagveszteség / salak külön modellezése** (DC-CALC: 3% tuskó-salak + 9% visszaolvasztott) | A 6% leégés (`burnRate`) EGY számban fedi. A források 5–10%-os sávot adnak, a 6% ennek az alsó széle — **ez mérendő, nem feltételezendő**, és a `burnRate` már ma is állítható a fejen. Kettébontása (leégés% + újraolvasztási díj €/kg enguszra) +1 beállítás, +1 képlettag, és csak akkor éri meg, ha az enguszarány terméken belül erősen szór. Nyitott kérdés a tulajdonosnak, nem terv-döntés. |
| **Selejtráta, kézi munka/sorjázás, minőségellenőrzés, csomagolás, logisztika külön tételként** | Mindegyik a mai lapon az **utómunka €/db** mezőben van benne, vagy EXW miatt nem a mi költségünk. Külön oszloponként egy-egy örökké üres mező születne. Ha valaha kell, az utómunka-mező `operations[]` tömbbé bővül (ld. lent a `ponytail:` mennyezetet). |
| **Rezsi külön %-ban** | A források egybehangzóan: **vagy** az óradíjba építve, **vagy** külön %-ban — de nem mindkettő; a kettős terhelés a klasszikus hiba. Nálunk az óradíjban (a lövésárban) van benne. Külön % beírása néma dupla terhelés lenne. |
| **A DC-CALC ERP-fele** — kemenceteljesítmény, hőtartalom, szerszám-előmelegítési lövésszám, raktár-m³/hó, készletkamat, vevői fizetési késedelem kamata, értékesítési rezsi %, mozgatási költség | Mérnöki szimuláció és ERP-terület. Egy 65 mezős kalkulátor bemenetei egy kisüzemben nem kitölthetők. Ez a terv legnagyobb elutasított blokkja, és tudatosan az. |
| **Szerszám-élettartam alapú automatikus amortizáció** | Nincs mérésünk a lövésszámról (a `spru_weight` 1/102 kitöltöttsége mutatja, mennyire nincs). |
| **Ajánlati fejléc kereskedelmi mezői** — érvényesség dátuma, MOQ, Incoterms, fizetési határidő | A források erősek benne („érvényességi dátum nélkül ne fogadj el ajánlatot"), **és a `quotes` táblában mind a négy oszlop MÁR LÉTEZIK** (`validity_days`, `moq`, `incoterms`, `payment_terms`). Mégsem épül most: **nincs fogyasztójuk.** Az ajánlat-PDF a 66. döntés szerint nem épül, az ajánlat Wordben megy ki — ezek a mezők itt bekérve Wordben ÚJRA begépelendők lennének. Pontosan az a hiba, amit a `KalkulatorPage.tsx:9–11` már egyszer kizárt („egy pénzügyi mező, ami némán elnyeli az adatot, rosszabb, mint a hiánya"). **Ha az ajánlat-PDF megépül, a négy oszlop a helyén van, és EGYETLEN feladat tölti ki őket** (73. döntés). |
| **Alkalom-alapú költségek darabárba osztva** (felrakási díj 140 €/alkalom, fuvar 263 €/alkalom) | Ugyanaz az érv: darabra osztani a mennyiség ismerete nélkül nem lehet, külön tételként pedig a Word-ajánlatba írandók. A **szerszámár** az egyetlen alkalom-alapú tétel, ami bekerül — mert az Excelben is külön oszlop, és a tulajdonos ténylegesen vezeti. |

---

## Kimondott eltérések a mai Excel szerkezetétől

A tulajdonos „logikusan" kérte, tehát az Exceltől eltérni SZABAD — de minden eltérést ki kell mondani, és ahol nem szándékos a változtatás, ott a képlet-eredménynek **bitre egyeznie kell**. A `quoteSheet.test.ts` mindkét oldalt méri.

| # | Excel | v4 | miért |
|---|---|---|---|
| 1 | **A vevő oszlop** (`A`), soronként ismételve | **fej-mező**, egyszer | Egy ajánlat egy vevőnek megy. A két valós sor ugyanazt a vevőt ismétli. Ha valaha két vevőnek kell, az két ajánlat. |
| 2 | **Az árfolyam / MPB soronként vagy laponként szórva** (355 / 370 / 380 és 3,57 / 3,00) | **fej-mező, mentéskor FAGYASZTVA** | Ez a munkafüzet legsúlyosabb néma hibája: ugyanaz a darab más lapon más árat ad. (70. döntés) |
| 3 | **Lövésár (`AA`) soronként kézzel írt HUF** | **gép-NÉV soronként**, a fej gép-táblájából | A `110` kézzel írva pont az a szám, amit a `C23`-hiba is elrontott (ld. 4. sor). A gép-táblából választva a lövésár LÁTSZIK a választó mellett, és a fejben egy helyen javítható. **Az eredmény azonos:** Agrati = 110 HUF/lövés. |
| 4 | **`C23` felcserélt gép-hivatkozás** — `Műanyag→L7 (90)`, `Idra→L6 (130)`; Idránál 4,3919 €/100 db, miközben ugyanazon a lapon a `H3` összesítő 3,0405-öt ad | **NEM replikáljuk** — a helyes (`H3`) ágat követjük | A v4 ma is a helyeset követi (`quoteCalc.ts:112`, teszt `quoteCalc.test.ts:29`). Kimondva, mert aki „az Excel szerint" ellenőrzi majd a v4-et, a `C23`-nál más számot kap, és hibajelentést ír. (72. döntés) |
| 5 | **Szerszámár `G2 = J2 + L2`** — a `Csúszka` (M) és `Melegcsat.` (N) oszlop kimarad az összegből | **a bontás TELJES összege** (+ próbaöntés) | Néma alulárazás, amint M vagy N kitöltésre kerül. **Az Excel-invariáns megmarad:** M és N üresen 4000 + 4500 = 8500. (71. döntés) |
| 6 | **`X` „Megjegyzés" fejléc alatt `=T2*I2`** (éves munkadíj-bevétel); ugyanez az `AD2`-ben duplán | **ajánlat-szintű összesítő sáv**, saját néven | A szám hasznos, a fejléc hazudik, a duplikátum elcsúszhat. |
| 7 | **`Z2 = Y2/16`** — a 16 beégetve; a lap alján a mini-blokk viszont `S11 = 13` óra/nap | **`workHoursPerDay` a fejen**, egy érték | Két ellentmondó műszakóra-szám egy lapon. |
| 8 | **`K` „Tömb (EUR)"** — a `J` „Anyagár (EUR)"-ral átfedő fogalom, mindig üres | **egy mező: „Tömb / acél (€)"** | Két név ugyanarra; a `J` a szerszám acél-anyagára, nem a termék anyagára (könnyen félreolvasható). |
| 9 | **`V11 = U11*D4`** → `undefined`; a `Q10:V11` mini-blokk fejlécei fordítva (`Q11`=3 a *lövés/perc*, nem „perc"); `B32 = B31*4.3` („a hét 4,3 nap") | **nem jön át semmi belőle** | Halott hivatkozás és három elrontott fejléc. A kapacitás-adat a `calcQuote`-ból jön, helyes néven. |
| 10 | **`U8: 0,117`** — az utómunka-lap `F2`-je (0,11695906…) kézzel kerekítve, ott felejtve | **az utómunka €/db a soron él**, a Kalkulátor oldal számolja ki | Kézi átmásolás helyett egy mező. Kimondva: a Kalkulátor és az ajánlati lap közt NINCS automatikus átvitel (ld. lent a `ponytail:` mennyezetet). |

---

## Ami SZÁNDÉKOSAN nem épül (elfogadott YAGNI — ld. 00-dontesek 9. kör)

- **Ajánlat-PDF és a `QuoteDialog` ~25 mezős nyilvántartási űrlapja** (66. döntés áll). A `quote` sablonfajta és a `templateRender.ts:224` szándékosan hiányzó betöltője MARAD (zárva bukik). Az ajánlat továbbra is Wordben megy ki.
- **Ajánlatszám-generátor.** A `number` oszlop **szabad szöveges „Hivatkozás" mezővé** válik (a tulajdonos beírhatja a Word-ajánlata azonosítóját, hogy a kettő összeköthető legyen) — de **generált sorszám nincs**, a `sequenceService` készlete NEM bővül (50. döntés áll).
- **A kereskedelmi fejléc-mezők** (`validity_days`, `moq`, `incoterms`, `payment_terms`) — az oszlopok maradnak üresen; indoklás fent, a kutatás-elutasítási táblában.
- **Ajánlat → rendelés konverzió.** Nincs rá adat-nyom és nincs kérés.
- **A Kalkulátor és az ajánlati lap közti automatikus átvitel.** A Kalkulátor önálló, szerver nélküli számoló marad (66. döntés); az ajánlati lap sorai a saját mezőikkel élnek. Az utómunka €/db-t a Kalkulátoron kiszámolva ide **kézzel** kell átírni — pontosan úgy, ahogy ma az Excelben (`U8`). *Ha ez zavaróvá válik, az olcsó bővítés: a sor `postProcessEur` mezője `operations[]` tömbbé nyílik, és a meglévő `postProcessPieceEur` fut rajta soronként — a mag már kész, csak hívó kell.*
- **Ajánlat-duplikálás / sablonból indítás.** A SOR másolása megépül (a két valós Excel-sor ugyanaz a termék két változatban — ez a valódi igény); az egész ajánlat duplikálása nem.
- **Árlista-kapcsolat.** Az ajánlat MPB-je a **fejen** él, és a vevő kiválasztásakor a lap **javasolja** a vevő árlistájának `currentMpEurPerKg`-ját — de a két mező **soha nem kötődik össze**. A mérés egyértelmű: a Csaba lap `AG1 = 3,57`, ami a `price_lists.Seidel.current_mp_eur_per_kg` (3,57), **nem** a `mpb_eur_per_kg` (3,00). Az ajánlat az AKTUÁLIS piaci anyagárral kalkulál, nem a szerződéses bázissal — új ajánlatnál nincs is még szerződés. Automatikus olvasás rossz számot adna.
- **Ajánlat-lista szűrők, lapozás, export.** A `crudFactory` `?q=` keresője és a rendezés jár hozzá; külön szűrő-sáv nem épül (a várható darabszám évi néhány).

---

### 1. feladat: ajánlati-lap számítómag + `quotes` API (→ v4.26.0)

**Fájlok:**
- Létrehoz: `packages/contracts/src/quoteSheet.ts` (+ `quoteSheet.test.ts`)
- Módosít: `packages/contracts/src/index.ts` (export a `quoteCalc.ts` mintájára)
- Módosít: `packages/contracts/src/quoteCalc.ts` (a `NOMINAL_CYCLE_TIME_S` konstans + a `QuoteCalcResult` egy új mezője)
- Módosít: `packages/contracts/src/quoteCalc.test.ts` (az új mező invariánsa)
- Létrehoz: `apps/api/src/routes/quotes.ts` (+ `quotes.test.ts`)
- Módosít: `apps/api/src/index.ts` (regisztráció), `apps/api/src/lib/permissions.ts` (SSE-térkép), `apps/api/src/lib/permissions.test.ts` (KAPU_PROBA), `apps/api/src/lib/auditLabels.ts` (a `quote` mezőnevek javítása), `packages/contracts/src/permissions.ts` (a `price-lists` súgószöveg), `apps/api/src/db/schema.ts` (KOMMENT a `mpb` oszlopra)

**JOGOSULTSÁG — a felhasználó ITT bírálja felül, ha nem ért egyet (rögzített hozzáférés-szabály):**

| erőforrás | operátor | megtekintő | indok |
|---|---|---|---|
| `price-lists` (**újrahasználva**, nem új sor) | **none** | **none** | Az ajánlat a vevői darabár, a gépek lövésára, a leégés-arány és az árfolyam — **pontosan ugyanaz a kereskedelmi know-how**, amit az árlista-sor véd. Az `/arajanlat` nav-bejegyzés `resource: 'price-lists'`-je MÁR OTT VAN (`navigation.ts:181`), a mátrix-sor címkéje pedig már ma is „Árazás", a súgója „…és a darabár-kalkulátor". Egy külön `quotes` sor olyan kapcsoló lenne, amit senki nem állítana másra, mint a szomszédját — a 68. döntés YAGNI-pontja ezt már egyszer kimondta. **A kemény szabály teljesül:** operátor `none` (`permissions.ts:129`), megtekintő `none` (`:169`), és a nav-bejegyzésen ott a `resource`. |

**A checklista 6 pontja a `price-lists` soron** (58./60./68. döntés):
1. `packages/contracts/src/permissions.ts` — **új erőforrás NEM kell**; a súgószöveg bővül az ajánlati lappal.
2. `apps/api/src/lib/permissions.ts` `SSE_TYPE_RESOURCE` — **`quotes: 'price-lists'` bejegyzés KELL.** Nélküle a `broadcast('quotes')` az ismeretlen ágra esik (`:248–253`), és **csak az admin kapná meg** — egy `price-lists: read` megtekintő némán nem frissülne. (Nem jogosultsági rés: zárva bukik. Néma nem-frissülés viszont igen.)
3. `apps/api/src/lib/permissions.test.ts` — `KAPU_PROBA` bővítés valódi végponttal (`GET /quotes`).
4. `apps/api/src/routes/quotes.ts` — `registerCrudRoutes` + **`permissionResource: 'price-lists'`** (az URL-szegmens `quotes`, az erőforrás `price-lists` — pontosan a `document-templates → templates` eset, `crudFactory.ts:126–132`).
5. `apps/api/src/index.ts` — regisztráció.
6. `src/lib/navigation.ts` + `src/main.tsx` — a 2. feladatban.

**Séma-pont kihagyva:** tábla, `AUDIT_ENTITY_TYPES` (`'quote'`), `auditLabels.ts:38` és a generált kontraktus MÁR KÉSZ. **Ebből következik, hogy `npm run contracts:check` nem is buktathat** — a 10. kockázat (séma-változás → újragenerálás) elkerülve.

**Miért crudFactory (19. döntés).** A `quotes` táblának van `id` és `updatedAt` oszlopa (a gyár regisztrációs feltétele, `crudFactory.ts:299`), és MINDEN mutáció **egyetlen sor egyetlen írása** — nincs több-entitásos tranzakció, nincs származtatott mező, nincs pár-szabály. A sorok és a fej-paraméterek JSON-mezőben élnek (`items`, `calc`), amire a gyárnak KÉSZ mechanizmusa van. Verzióellenőrzés (428/409), audit, lomtár és SSE **ingyen jön** a gyárból — kézzel írt route esetén mind az öt újraírandó lenne. Számított olvasó itt NEM kell: a `calcQuoteSheet` a kliensen fut, a fagyasztott fejjel (ellentétben az árlistával, ahol a párosítás a teljes terméktörzset igényelné).

- [ ] **1. lépés: a mag bukó tesztjei** — `packages/contracts/src/quoteSheet.test.ts`.

A horgony a **„Csaba" lap 2. és 3. sora**, cellára pontosan (`arajanlat-excel-kiiratas.txt`). A fej: `eurHuf: 355` (`AD1`), `mpbEurPerKg: 3.57` (`AG1`), `burnRate: 0.06`, `sprueRate: 0.25`, `workHoursPerDay: 16`, gép: `Agrati` (110 HUF/lövés, 1000 g).

```ts
import { DEFAULT_QUOTE_CALC_SETTINGS } from './quoteCalc.ts'
import {
  calcQuoteRow, calcQuoteSheet, parseQuoteHead, quoteRowSchema, QUOTE_MAX_ROWS,
} from './quoteSheet.ts'

const FEJ = {
  ...DEFAULT_QUOTE_CALC_SETTINGS,
  eurHuf: 355,          // Csaba AD1 — NEM a 370 és NEM a 380
  mpbEurPerKg: 3.57,    // Csaba AG1
}

/** Csaba 2. sor — 700-00039 Rasterring small, 246x196, 4 g. */
const SOR2 = {
  id: 'r1', partNumber: '700-00039', name: 'Rasterring small',
  cavityCount: 8, material: 'z-410', toolSizeNote: '246x196',
  weightG: 4, cycleTimeS: 20, yearlyQty: 200000, machineName: 'Agrati',
  postProcessEur: 0, coatingEur: 0,
  toolBlockEur: 4000, toolMachiningEur: 4500,
  toolSlideEur: 0, toolHotRunnerEur: 0, toolTrialEur: 0,
  note: '',
}
/** Csaba 3. sor — UGYANAZ a rajzszám, 246x296, 10,8 g. */
const SOR3 = { ...SOR2, id: 'r2', toolSizeNote: '246x296', weightG: 10.8 }

describe('calcQuoteRow — a „Csaba" lap 2. sorának celláival', () => {
  const r = calcQuoteRow(SOR2, FEJ)

  it('S2 anyagár/db = 0,0151368 €', () =>
    expect(r.materialPerPieceEur).toBeCloseTo(0.0151368, 10))
  it('T2 öntési munkadíj/db = 0,038732394366197184 € (110/8/355)', () =>
    expect(r.laborPerPieceEur).toBeCloseTo(0.038732394366197184, 12))
  it('W2 darab ár össz = 0,05386919436619718 €', () =>
    expect(r.piecePriceEur).toBeCloseTo(0.05386919436619718, 12))
  it('X2 éves öntési munkadíj = 7746,478873239436 €', () =>
    expect(r.yearlyLaborEur).toBeCloseTo(7746.478873239436, 6))
  it('Y2 éves szükséges idő = 138,88888888888889 h', () =>
    expect(r.hoursForYearlyQty).toBeCloseTo(138.88888888888889, 9))
  it('Z2 nap = 8,680555555555555 (16 órás műszakkal)', () =>
    expect(r.daysForYearlyQty).toBeCloseTo(8.680555555555555, 9))
  it('AB2 óradíj = 55,774647887323944 € (19 800 HUF / 355)', () => {
    expect(r.machineHourlyHuf).toBeCloseTo(19800, 6)
    expect(r.machineHourlyEur).toBeCloseTo(55.774647887323944, 9)
  })
  it('lövéssúly = 8 × 4 × 1,25 = 40 g, az Agrati 1000 g-os korlátja alatt', () => {
    expect(r.shotWeightG).toBeCloseTo(40, 9)
    expect(r.shotWeightExceedsMachine).toBe(false)
  })
})

describe('calcQuoteRow — a 3. sor: UGYANAZ a rajzszám, más súly', () => {
  const r = calcQuoteRow(SOR3, FEJ)
  it('S3 anyagár/db = 0,04086936 €', () =>
    expect(r.materialPerPieceEur).toBeCloseTo(0.04086936, 10))
  it('T3 munkadíj VÁLTOZATLAN — a súly nem hat rá', () =>
    expect(r.laborPerPieceEur).toBeCloseTo(0.038732394366197184, 12))
  it('W3 darab ár össz = 0,07960175436619718 €', () =>
    expect(r.piecePriceEur).toBeCloseTo(0.07960175436619718, 12))
})

describe('szerszámár — a BONTÁS ÖSSZEGE (eltérés az Excel G2 = J2+L2-től)', () => {
  it('üres csúszkával és melegcsatornával az Excel 8500-át adja', () =>
    expect(calcQuoteRow(SOR2, FEJ).toolPriceEur).toBeCloseTo(8500, 6))

  // EZ a valódi állítás: az Excel G2 itt is 8500-at adna — némán 1400-zal
  // kevesebbet. A v4 nem replikálja.
  it('kitöltött csúszka + melegcsatorna + próbaöntés BENNE van az összegben', () => {
    const bovitett = { ...SOR2, toolSlideEur: 900, toolHotRunnerEur: 500, toolTrialEur: 300 }
    expect(calcQuoteRow(bovitett, FEJ).toolPriceEur).toBeCloseTo(10200, 6)
  })

  it('a szerszámár NEM megy bele a darabárba', () => {
    const dragabb = { ...SOR2, toolBlockEur: 999999 }
    expect(calcQuoteRow(dragabb, FEJ).piecePriceEur)
      .toBeCloseTo(calcQuoteRow(SOR2, FEJ).piecePriceEur, 12)
  })
})

describe('utómunka és bevonat — kézi €/db, a darabárba adódik (Excel U + V → W)', () => {
  it('0,117 utómunka + 0,02 bevonat pontosan 0,137-tel emeli a W-t', () => {
    const alap = calcQuoteRow(SOR2, FEJ).piecePriceEur
    const r = calcQuoteRow({ ...SOR2, postProcessEur: 0.117, coatingEur: 0.02 }, FEJ)
    expect(r.piecePriceEur).toBeCloseTo(alap + 0.137, 12)
  })
})

describe('ciklusidő-eltérés — FIGYELMEZTETÉS, az árat NEM mozdítja', () => {
  it('20 s = a névleges, nincs jelzés', () =>
    expect(calcQuoteRow(SOR2, FEJ).cycleTimeOffNominal).toBe(false))
  it('25 s: az óradíj a névleges 80%-a — a ±25%-os sávon BELÜL', () =>
    expect(calcQuoteRow({ ...SOR2, cycleTimeS: 25 }, FEJ).cycleTimeOffNominal).toBe(false))
  it('40 s: az óradíj a névleges 50%-a — JELEZ', () =>
    expect(calcQuoteRow({ ...SOR2, cycleTimeS: 40 }, FEJ).cycleTimeOffNominal).toBe(true))
  it('a jelzés az ÁRAT nem érinti — 40 s-nál is 0,038732… a munkadíj', () =>
    expect(calcQuoteRow({ ...SOR2, cycleTimeS: 40 }, FEJ).laborPerPieceEur)
      .toBeCloseTo(0.038732394366197184, 12))
})

describe('calcQuoteSheet — ajánlat-szintű összesítő a két valós sorra', () => {
  const { rows, totals } = calcQuoteSheet(FEJ, [SOR2, SOR3])

  it('mind a két sor kiszámolva', () => expect(rows).toHaveLength(2))
  it('szerszámár össz = 2 × 8500 = 17 000 €', () =>
    expect(totals.toolPriceEur).toBeCloseTo(17000, 6))
  it('éves árbevétel = 10 773,838873239436 + 15 920,350873239437 = 26 694,18974647887 €', () =>
    expect(totals.yearlyRevenueEur).toBeCloseTo(26694.18974647887, 6))
  it('éves öntési munkadíj = 2 × 7746,478873239436 = 15 492,957746478873 €', () =>
    expect(totals.yearlyLaborEur).toBeCloseTo(15492.957746478873, 6))
  it('éves anyagigény = 848 + 2289,6 = 3137,6 kg (leégéssel)', () =>
    expect(totals.yearlyMaterialKg).toBeCloseTo(3137.6, 6))
  it('éves gépóra = 2 × 138,88888888888889 = 277,77777777777777 h', () =>
    expect(totals.hoursForYearlyQty).toBeCloseTo(277.77777777777777, 6))
  it('üres ajánlaton minden összesítő 0, és nem NaN', () => {
    const ures = calcQuoteSheet(FEJ, [])
    expect(ures.totals.toolPriceEur).toBe(0)
    expect(ures.totals.yearlyRevenueEur).toBe(0)
    expect(Number.isNaN(ures.totals.yearlyMaterialKg)).toBe(false)
  })
})

describe('A FEJ FAGYASZT — ez a terv legfontosabb állítása', () => {
  it('355-ös árfolyammal 0,038732…, 370-essel 0,037162… — a fej dönt, nem a default', () => {
    expect(calcQuoteRow(SOR2, { ...FEJ, eurHuf: 370 }).laborPerPieceEur)
      .toBeCloseTo(110 / 8 / 370, 12)
    expect(calcQuoteRow(SOR2, FEJ).laborPerPieceEur).toBeCloseTo(110 / 8 / 355, 12)
  })
  it('a DEFAULT_QUOTE_CALC_SETTINGS megváltoztatása NEM hat a fejjel számolt sorra', () => {
    // A fej TELJES beállítás-készletet hordoz: a mag semmit nem olvas a defaultból.
    const r = calcQuoteRow(SOR2, { ...FEJ, machines: [{ name: 'Agrati', shotFeeHuf: 110, maxShotWeightG: 1000 }] })
    expect(r.laborPerPieceEur).toBeCloseTo(0.038732394366197184, 12)
  })
})

describe('parseQuoteHead — a tárolt `calc` blob visszaolvasása', () => {
  it('ép blobot változatlanul ad vissza', () =>
    expect(parseQuoteHead(FEJ).eurHuf).toBe(355))
  it('ÜRES string (a quotes.calc DB-alapértéke) → defaultok, nem robbanás', () =>
    expect(parseQuoteHead('').eurHuf).toBe(DEFAULT_QUOTE_CALC_SETTINGS.eurHuf))
  it('hiányos blobnál mezőnként esik vissza a defaultra', () =>
    expect(parseQuoteHead({ eurHuf: 355 }).sprueRate).toBe(0.25))
  it('szemét gép-táblánál a default gépek jönnek (nem üres lista)', () =>
    expect(parseQuoteHead({ machines: 'nem tömb' }).machines).toHaveLength(3))
  it('negatív árfolyam a defaultra esik — nullával/negatívval nem árazunk', () =>
    expect(parseQuoteHead({ eurHuf: -1 }).eurHuf).toBe(DEFAULT_QUOTE_CALC_SETTINGS.eurHuf))
})

describe('quoteRowSchema — a bizalmi határ', () => {
  it('elfogadja a valós sort', () => expect(quoteRowSchema.safeParse(SOR2).success).toBe(true))
  it('negatív súlyt elutasít (néma negatív darabár)', () =>
    expect(quoteRowSchema.safeParse({ ...SOR2, weightG: -1 }).success).toBe(false))
  it('negatív szerszám-tételt elutasít', () =>
    expect(quoteRowSchema.safeParse({ ...SOR2, toolSlideEur: -5 }).success).toBe(false))
  it('ismeretlen mezőt elutasít (`.strict()`)', () =>
    expect(quoteRowSchema.safeParse({ ...SOR2, xyz: 1 }).success).toBe(false))
  it('a sor-plafon 200', () => expect(QUOTE_MAX_ROWS).toBe(200))
})
```

**A `quoteCalc.test.ts` bővítése ugyanebben a lépésben** (a névleges ciklusidő az Excelből bizonyított):

```ts
it('NOMINAL_CYCLE_TIME_S = 20 — a gép-tábla O oszlopa ezzel képzi az óradíjat ($C$9 = 20)', () => {
  expect(NOMINAL_CYCLE_TIME_S).toBe(20)
  // Excel O7: Idra 90 HUF/lövés × (60/20) × 60 = 16 200 HUF/h
  const r = calcQuote({ ...EXCEL, cycleTimeS: 20 }, DEFAULT_QUOTE_CALC_SETTINGS)
  expect(r.machineHourlyHuf).toBeCloseTo(16200, 6)
  expect(r.cycleTimeOffNominal).toBe(false)
})
```

- [ ] **2. lépés: futtasd — buknia kell.** A pirosat így bizonyítsd (`git stash` TILOS):

```bash
cd "/Users/daniel/Documents/Projects/Magma v2 - 2026.08.18"
npx vitest run packages/contracts/src/quoteSheet.test.ts   # → "Cannot find module './quoteSheet.ts'"
npx vitest run packages/contracts/src/quoteCalc.test.ts    # → NOMINAL_CYCLE_TIME_S is not defined
```

Ezt a kimenetet **másold be a feladat jelentésébe**. Csak ezután írd meg a magot.

- [ ] **3. lépés: a mag** — `packages/contracts/src/quoteSheet.ts` + a `quoteCalc.ts` két apró bővítése.

`quoteCalc.ts`:
- `export const NOMINAL_CYCLE_TIME_S = 20` — kommentben az Excel-bizonyítékkal (`O6 = L6*(60/$C$9)*60`, `C9 = 20`).
- `export const CYCLE_DEVIATION_LIMIT = 0.25`.
- A `QuoteCalcResult` új mezője: `cycleTimeOffNominal: boolean` — `Math.abs(machineHourlyHuf - shotFeeHuf * 3600 / NOMINAL_CYCLE_TIME_S) / (shotFeeHuf * 3600 / NOMINAL_CYCLE_TIME_S) > CYCLE_DEVIATION_LIMIT`. **A visszatérési érték bővül, a meglévő mezők NEM változnak** — a 13 Excel-invariáns érintetlen.

`quoteSheet.ts`:
- `QuoteSheetHead = QuoteCalcSettings & { mpbEurPerKg: number }` — a fej a TELJES beállítás-készletet hordozza, hogy a mag semmit ne olvasson a defaultból (ez a fagyasztás lényege).
- `quoteRowSchema` (`.strict()`, minden szám `nonnegative()`), `quoteHeadSchema` (`.strict()`), `QUOTE_MAX_ROWS = 200` (a `PRICE_LIST_MAX_ITEMS` precedense).
- `calcQuoteRow(row, head)` — **a `calcQuote`-ot hívja** (nem másolja a képletet!), és ráteszi az utómunkát, a bevonatot, a szerszám-bontás összegét és az éves számokat.
- `calcQuoteSheet(head, rows)` — soronkénti eredmény + összesítő.
- `parseQuoteHead(raw: unknown)` — mezőnkénti, defaultra eső, **nem dobó** olvasó. A `raw` lehet `''` (a `quotes.calc` DB-alapértéke: a `deserializeJsonFields` az üres stringet SZÁNDÉKOSAN kihagyja, `crudFactory.ts:200`), objektum vagy szemét. Nem-pozitív árfolyam és nem-pozitív MPB a defaultra esik.

Fájl-fejléc-komment kötelező elemei: a „Csaba" lap cellahivatkozásai; a **10 kimondott eltérés** rövid listája; és a `ponytail:` mennyezet az utómunka-mezőre (egy szám, nem `operations[]` — a mennyezet és a felnyitás útja).

- [ ] **4. lépés: a séma-komment és az audit-címkék javítása.**

`apps/api/src/db/schema.ts` — a `quotes.mpb` fölé:
```ts
    /**
     * ponytail: v3-maradvány, a v4 NEM írja és NEM olvassa. Az ajánlat MPB-je
     * a `calc` JSON-ban él SZÁMKÉNT, a többi fej-paraméterrel EGYÜTT fagyasztva
     * (12. terv, 70. döntés) — két helyen tárolva elcsúszna. Az oszlop marad:
     * a törlése migrációt és kontraktus-újragenerálást kérne, nulla haszonért.
     */
    mpb: text('mpb').notNull().default(''),
```

`apps/api/src/lib/auditLabels.ts:250` — **valódi hiba, most javul.** A `quote` mezőnevek (`customerId`, `validUntil`, `total`, `currency`) egyike sem létezik a `quotes` táblában; a Változásnapló ma nyers oszlopneveket írna ki. Helyettük: `customerName: 'Vevő'`, `number: 'Hivatkozás'`, `items: 'Tételsorok'`, `calc: 'Ajánlat-paraméterek'`, `notes: 'Megjegyzés'`.

- [ ] **5. lépés: az API bukó HTTP-tesztjei** — `apps/api/src/routes/quotes.test.ts`, a `priceLists.test.ts` mintájára.

```ts
it('POST /quotes elmenti a fejet ÉS a sorokat, a calc blobbal együtt', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/v1/quotes', headers: adminFejlec,
    payload: { customerName: 'Berliger Special', items: [SOR2, SOR3],
               calc: { ...DEFAULT_QUOTE_CALC_SETTINGS, eurHuf: 355, mpbEurPerKg: 3.57 } } })
  expect(res.statusCode).toBe(201)
  const body = res.json()
  expect(body.items).toHaveLength(2)          // JSON-ként JÖN VISSZA, nem stringként
  expect(body.calc.eurHuf).toBe(355)
})

it('a 355-ös árfolyam A MENTETT SORBAN marad, akkor is, ha közben más ajánlat 370-nel megy', async () => {
  // Ez a fagyasztás HTTP-szintű bizonyítéka.
})

it('negatív súlyú tételsort ELUTASÍT (400) — a bizalmi határ a szerver', async () => {
  // a kliens is őriz, de a route a kapu
})

it('201-nél több sort elutasít (QUOTE_MAX_ROWS)', async () => { /* 400 */ })

it('szemét a calc blobban → 400, nem néma tárolás', async () => { /* .strict() */ })

it('PATCH verzió-fejléc NÉLKÜL → 428, elavult fejléccel → 409 + current', async () => { /* a gyárból */ })

it('DELETE lomtárba tesz, és visszaállítható', async () => { /* registerTrashable a gyárból */ })

it('GET /quotes megtekintőnek `price-lists: none` mellett 403', async () => { /* alapérték */ })

it('GET /quotes megtekintőnek `price-lists: read` mellett 200, de a POST 403', async () => { /* a mátrix-sor újrahasználásának bizonyítéka */ })

it('a `quotes` SSE-típus a `price-lists` erőforrás alá tartozik', () => {
  expect(canSeeSseType('admin', 'quotes')).toBe(true)
  // és `price-lists: read` megtekintőnél is true — a 2. checklista-pont bizonyítéka
})
```

- [ ] **6. lépés: futtasd — buknia kell** (nincs `routes/quotes.ts`), majd írd meg. A route-fájl a `priceLists.ts` szerkezetét követi, **számított olvasó nélkül**:

```ts
const jsonMezok = {
  items: z.array(quoteRowSchema).max(QUOTE_MAX_ROWS).optional(),
  calc: quoteHeadSchema.optional(),
}
const alapSchema = quoteInsertSchema
  .omit({ id: true, createdAt: true, updatedAt: true })
  .extend(jsonMezok)

registerCrudRoutes(app, {
  resource: 'quotes',
  table: quotes,
  insertSchema: alapSchema,
  updateSchema: alapSchema.partial(),
  auditEntity: 'quote',
  jsonFields: ['items', 'calc'],
  nameField: 'customerName',
  searchFields: ['customerName', 'number', 'notes'],
  sortable: ['customerName', 'createdAt', 'updatedAt'],
  defaultSort: '-createdAt',
  permissionResource: 'price-lists',   // az URL `quotes`, a jog `price-lists`
})
```

A `jsonMezok` séma **nem elhagyható**: a generált kontraktus az `items`-t és a `calc`-ot `z.string()`-nek látja, a `jsonFields` pedig csak (de)szerializál — séma nélkül bármilyen szemét beírható lenne egy PÉNZÜGYI mezőbe. Ugyanaz az érv, mint a `priceLists.ts:45–49`-ben.

- [ ] **7. lépés: SSE-térkép + KAPU_PROBA + súgószöveg.**

`apps/api/src/lib/permissions.ts`:
```ts
  // Ajánlati lap (12. terv 1. feladata): az ajánlat ugyanaz a kereskedelmi
  // know-how, mint az árlista — a `price-lists` sor védi mindkettőt
  // (73. döntés). E nélkül a `broadcast('quotes')` csak az adminhoz jutna el.
  quotes: 'price-lists',
```

`packages/contracts/src/permissions.ts` — a `price-lists` `hint` bővül: „…, a darabár-kalkulátor **és az ajánlati lapok** (fej + tételsorok). Írás: az aktuális anyagár átírása, a duplikátum-jelölt törlése **és az ajánlat mentése**."

- [ ] **8. lépés: kapuk + commit**

```bash
npm test && npm run lint && npm run typecheck && npm run contracts:check && npm run build
# az apps/api/package.json verzió → 4.26.0
git add packages/contracts apps/api
git commit -m "ajánlat: ajánlati-lap számítómag és quotes API, fagyasztott fejjel (69-73. döntés) — v4.26.0"
```

---

### 2. feladat: ajánlati lap képernyő (lista + szerkesztő) (→ v4.27.0)

**Fájlok:**
- Létrehoz: `src/pages/arajanlat/AjanlatokPage.tsx` (`/arajanlat` — lista)
- Létrehoz: `src/pages/arajanlat/AjanlatiLapPage.tsx` (`/arajanlat/:id` — fej + tábla)
- Létrehoz: `src/pages/arajanlat/ajanlatSeged.ts` (+ `ajanlatSeged.test.ts`)
- Módosít: `src/main.tsx` (OLDAL_PATH `/arajanlat` + az al-útvonal a `SablonSzerkesztoPage` mintájára), `src/lib/navigation.ts` (címke-pontosítás)

- [ ] **1. lépés: a segédréteg bukó tesztjei** — `src/pages/arajanlat/ajanlatSeged.test.ts`. A képlet NINCS itt (az a contractsban van); itt csak az van, amit a képernyő tesz hozzá.

```ts
import { URES_SOR, sorbolBemenet, bemenetbolSor, termekbolSor, ujSorId } from './ajanlatSeged'

describe('termekbolSor — előtöltés a terméktörzsből (75%-os lefedettség)', () => {
  it('a kitöltött termék hat mezőt tölt', () => {
    const sor = termekbolSor(URES_SOR, {
      drawingNumber: '700-00039', productName: 'Rasterring small',
      nestCount: 8, weightPerPiece: 4, cycleTime: 20, material: 'z-410',
    })
    expect(sor.partNumber).toBe('700-00039')
    expect(sor.cavityCount).toBe('8')
    expect(sor.weightG).toBe('4')
  })

  it('a HIÁNYOS terméknél a hiányzó mező ÜRESEN marad — nem 0', () => {
    // A 102-ből 25 termék hiányos. Egy "automatikusnak látszó, de 0-t író"
    // mező rosszabb, mint a nyíltan üres.
    const sor = termekbolSor(URES_SOR, {
      drawingNumber: 'X', productName: 'Y', nestCount: null,
      weightPerPiece: null, cycleTime: null, material: 'z-410',
    })
    expect(sor.cavityCount).toBe('')
    expect(sor.weightG).toBe('')
  })

  it('az előtöltés JAVASLAT, nem zár: a súly felülírható marad', () => {
    // A két valós Excel-sor UGYANAZ a termék, 4 g és 10,8 g súllyal.
    const a = termekbolSor(URES_SOR, TERMEK)
    const b = { ...a, weightG: '10.8' }
    expect(bemenetbolSor(b).weightG).toBeCloseTo(10.8, 9)
  })
})

describe('a sor AZONOSSÁGA nem a rajzszám', () => {
  it('két sor ugyanazzal a rajzszámmal két KÜLÖNBÖZŐ id-t kap', () => {
    expect(ujSorId()).not.toBe(ujSorId())
  })
})

describe('bemenetbolSor — szöveg → szám a mentéshez', () => {
  it('magyar tizedesvesszőt is elfogad', () =>
    expect(bemenetbolSor({ ...URES_SOR, weightG: '10,8' }).weightG).toBeCloseTo(10.8, 9))
  it('negatívot 0-ra vág (a szerver is elutasítaná)', () =>
    expect(bemenetbolSor({ ...URES_SOR, toolSlideEur: '-5' }).toolSlideEur).toBe(0))
  it('a félkész sor is menthető — üres mező = 0, nem NaN', () =>
    expect(Number.isNaN(bemenetbolSor(URES_SOR).weightG)).toBe(false))
})
```

- [ ] **2. lépés: futtasd — buknia kell**, majd írd meg a `ajanlatSeged.ts`-t. A `szam()` és a `hu()` **a `kalkulatorSeged.ts`-ből jön** (`import`, nem másolat) — ott már ott van a negatív-őr és a magyar tizedesvessző.

- [ ] **3. lépés: az Ajánlatok lista** — `src/pages/arajanlat/AjanlatokPage.tsx` (`/arajanlat`).

`useList<Quote>('quotes')`. Oszlopok: **Vevő · Hivatkozás · Dátum · Tételsorok (db) · Éves árbevétel (€) · Szerszámár össz (€) · Módosítva**. A két összeg soronként a `calcQuoteSheet`-ből, a **sor SAJÁT fagyasztott fejével** (`parseQuoteHead(q.calc)`) — ez a listán is bizonyítja, hogy nem a mai árfolyammal számolunk.

- **„Új ajánlat" gomb** (`useCanWrite('price-lists')`) → `useCreate('quotes')` üres sorlistával, a fej a **`kalkulatorSeged` `beallitasBetolt()`** eszköz-beállításából (ez a `localStorage` EGYETLEN szerepe innentől: az ÚJ ajánlat kezdőértéke), majd navigálás a `/arajanlat/{id}`-re.
- `TablaAllapotSor` a három állapotra; üres ág: „Még nincs ajánlat. Az »Új ajánlat« gombbal indíthatsz egyet."
- Sor-törlés = lomtár (`useRemove('quotes')`, megerősítéssel) — a gyárból jön, visszaállítható.

- [ ] **4. lépés: az ajánlati lap** — `src/pages/arajanlat/AjanlatiLapPage.tsx` (`/arajanlat/:id`).

`useItem<Quote>('quotes', id)` + `useUpdate<Quote>('quotes')`. **Helyi állapot, kifejezett „Mentés" gombbal** — az árlista MP-mezőjétől ELTÉRŐEN: ott egy szám élt egy soron, itt egy egész tábla, és a billentyűnkénti PATCH egy pénzügyi dokumentumon zajos audit-nyomot és felesleges ütközés-esélyt szülne. A nem mentett változás jelzést kap („Nem mentett módosítás"), a mentés a `useUpdate` verzió-fejlécével megy (428/409 + `UtkozesDialog` a gyárból).

**FEJ (közös paraméterek, egy sávban):**
- **Vevő** — `KeresoValaszto` a `customers` listából (13 sor). A választás **javasolja** a vevő árlistájának `currentMpEurPerKg`-ját az MPB-mezőbe (felülírható, egyszeri javaslat — soha nem kötés; ld. a YAGNI-listát).
- **Hivatkozás** — szabad szöveg (a `number` oszlop). Melletti súgó: „Szabad szöveg — a rendszer NEM generál ajánlatszámot."
- **Dátum** — a `createdAt`, csak kiírva.
- **€-árfolyam · MPB (€/kg) · Leégés (%) · Engusz (%) · Műszakóra/nap** — szerkeszthető mezők.
- **Gép-tábla** — név / lövésár (HUF) / kiönthető (g), sorokban szerkeszthető.
- **A fagyasztás KIMONDVA a felületen:** „Ezek a paraméterek ehhez az ajánlathoz tartoznak, és mentés után nem változnak — akkor sem, ha a Kalkulátor beállítását vagy a terméktörzset később átírják."
- **Anyagár-klauzula sor:** „Az ár {MPB} €/kg zamak anyagáron készült; eltérés súlyarányosan érvényesítve."

**TÁBLA (soronként), a Csaba-lap oszlop-sorrendjében:**

| csoport | oszlopok |
|---|---|
| azonosítás | **Termék** (`KeresoValaszto` a `products`-ból — előtölti a rajzszámot, megnevezést, fészket, súlyt, ciklusidőt, anyagot), Rajzszám, Megnevezés, Anyag |
| gyártás | Fészekszám, db súly (g), Ciklusidő (s), **Gép** (választó — **mellette KIÍRVA a lövésár: „Agrati · 110 HUF/lövés"**), Éves mennyiség |
| kézi árak | Utómunka €/db, Bevonat €/db |
| **számolt** | Anyagár/db, Öntési munkadíj/db, **DARABÁR ÖSSZ** (kiemelve) |
| szerszám (nyitható blokk) | Méret-jegyzet, Tömb/acél €, Megmunkálás €, Csúszka €, Melegcsatorna €, Próbaöntés € → **Szerszámár össz** (számolt, a bontás összege) |
| kapacitás (számolt) | Óradíj €/h, Éves gépóra, Nap |
| — | Megjegyzés, sor-műveletek |

**A sor műveletei:** **Másolás** (a két valós Excel-sor ugyanaz a termék két súllyal — ez a leggyakoribb művelet lesz), **Törlés**, és sorrend-mozgatás nem épül (YAGNI).

**HÁROM FIGYELMEZTETÉS a soron** (egyik sem blokkol, egyik sem mozdítja az árat):
1. **Lövéssúly-túllépés** — `shotWeightExceedsMachine`: „a lövéssúly 1080 g > az Agrati 1000 g-os korlátja". *(Meglévő mező, ma is számolódik.)*
2. **Ciklusidő-eltérés** — `cycleTimeOffNominal`: „a ciklusidő (40 s) messze van a lövésár mögötti névlegestől (20 s) — a származtatott óradíj 9 900 HUF a névleges 19 800 helyett. **Az ár nem változik**, de hosszú ciklusú darabnál a lövésár-alapú munkadíj alulárazhat." *(72. döntés, a kutatás 2/b válasza.)*
3. **Hiányos sor** — ha a fészek, súly vagy ciklusidő üres: a számolt cellák kötőjelet mutatnak, nem 0-t.

**ÖSSZESÍTŐ SÁV a tábla alatt:** Szerszámár össz · Éves árbevétel · Éves öntési munkadíj · Éves anyagigény (kg) · Éves gépóra. *(A Csaba-lap `X`/`AD` oszlopa, helyes néven, egyszer.)*

`main.tsx`:
```tsx
'/arajanlat': AjanlatokPage,   // az OLDAL_PATH-ba
```
és az al-útvonal a `/beallitasok/sablonok/:id` mintájára, a `<Route element={<AppShell />}>` belsejében:
```tsx
{/* Mélylinkelhető al-útvonal, menüpont nélkül — a jogosultsága az
    „Ajánlatok" menüponté (`price-lists`). */}
<Route path="/arajanlat/:id" element={
  <RequireRole allowed={ALL} resource="price-lists"><AjanlatiLapPage /></RequireRole>
} />
```

`navigation.ts`: az `/arajanlat` bejegyzés **kommentje javul** (ma azt írja, „a route »hamarosan« marad" — ez már nem igaz); a `resource: 'price-lists'` és a `roles: ALL` **változatlan**. Az `/arajanlat/anyagarak` marad `UresOldal` (67. döntés áll).

- [ ] **5. lépés: élő ellenőrzés** — `PORT=5111` + `--port 5112`, a scratch `pp-friss.sqlite` MÁSOLATÁN.

Amit bizonyítani kell:
1. Új ajánlat, vevő „Berliger Special", fej: 355 / 3,57 / 6% / 25% / 16 h, gép Agrati. Két sor a Csaba-lap adataival (8 fészek, 4 g és 10,8 g, 20 s, 200 000 db, szerszám 4000 + 4500). A képernyőn: **0,0151368 · 0,038732 · 0,053869** és **0,040869 · 0,038732 · 0,079602** €/db, szerszámár **8 500 €** soronként — bitre a Csaba-lap `S T W` és `G` cellái, élőben.
2. Az összesítő sáv: **17 000 €** szerszámár, **26 694,19 €** éves árbevétel, **15 492,96 €** éves munkadíj, **3 137,6 kg** anyagigény, **277,78 h** gépóra.
3. **Mentés, majd a fej árfolyamát 355-ről 370-re írva a lap újraszámol; a lapot ELHAGYVA mentés NÉLKÜL és visszatérve újra 355 áll** — a mentett fej nyert.
4. **A fagyasztás bizonyítéka:** a Kalkulátor oldalon az eszköz-beállítás árfolyamát 370-ről 400-ra írva, majd a MENTETT ajánlatot újranyitva a számok **változatlanok** (355-tel). Ugyanekkor egy ÚJ ajánlat 400-zal indul.
5. **A szerszámár-eltérés:** a csúszka mezőbe 900-at, a melegcsatornába 500-at írva a szerszámár **9 900 €** lesz. (Az Excel `G2` képlete itt is 8500-at adna — a különbség a 71. döntés.)
6. **A ciklusidő-figyelmeztetés:** a ciklusidőt 20-ról 40-re írva megjelenik a jelzés, a **darabár változatlan** (0,053869), a gépóra viszont 138,89 → 277,78 h.
7. **A C23-hiba nem replikálódik:** a gépet Idrára váltva a lövésár-kiírás **90 HUF/lövés**, és a munkadíj **90/8/355 = 0,031690 €/db** — nem a `C23` felcserélt hivatkozásából jövő 130-as érték.
8. **Termék-előtöltés:** egy TELJES adatú terméket választva öt mező töltődik; egy hiányos terméknél (a 25-ből egy) a hiányzó mezők **üresen** maradnak, nem nullázódnak, és a számolt cellák kötőjelet mutatnak.
9. **Sor-másolás:** a 4 g-os sort másolva és a súlyt 10,8-ra írva a második sor a 3. Excel-sort adja — ugyanaz a rajzszám, más ár.
10. **Verzióütközés:** két böngészőfülön ugyanazt az ajánlatot megnyitva, az egyikben mentve, a másikban is mentve → `UtkozesDialog` (409 + `current`), nem néma felülírás. SSE-n a lista frissül.
11. **Operátorként és megtekintőként** (alapértékekkel): az „Árajánlat" csoport NEM látszik, az `/arajanlat` és az `/arajanlat/{id}` mélylink visszapattan, a `GET /quotes` **403**. A mátrixban `price-lists: read`-re állítva a megtekintőnek megjelenik a lista és a lap, de az „Új ajánlat" és a „Mentés" nem; `write`-ra állítva igen.
12. A Változásnaplóban a `quote/create` és `quote/update` sorok **magyar mezőnevekkel** (Vevő, Tételsorok, Ajánlat-paraméterek) — nem nyers oszlopnevekkel (4. lépés).
13. Egy ajánlatot törölve az a Lomtárba kerül, és onnan **visszaállítható**.

- [ ] **6. lépés: kapuk + commit**

```bash
npm test && npm run lint && npm run typecheck && npm run contracts:check && npm run build
# az apps/api/package.json verzió → 4.27.0
git add src apps/api/package.json
git commit -m "ajánlat: többsoros ajánlati lap fejjel, szerszám-bontással és termék-előtöltéssel (69-73. döntés) — v4.27.0"
```

---

## Végállapot

```bash
npm run lint && npm run typecheck && npm test && npm run contracts:check && npm run build
```

Ami ekkor **működik**: egy ajánlat több termékre, egy lapon; a fej hordozza a vevőt és a KÖZÖS árazási paramétereket (árfolyam, MPB, leégés, engusz, műszakóra, gép-tábla), és a mentéssel **befagy** — a kiadott ajánlat számai nem változnak sem termék-, sem beállítás-módosítástól. A soronkénti darabár az anyagár és a lövésár-alapú öntési munkadíj összege, plusz a kézi utómunka és bevonat; a szerszámár **külön tétel, a bontás teljes összegeként** (tömb + megmunkálás + csúszka + melegcsatorna + próbaöntés) — nem az Excel két kiválasztott tagjaként. A képlet-eredmények ott, ahol nem szándékos az eltérés, **cellára pontosan** egyeznek a „Csaba" lappal (11 invariáns). A terméktörzs hat mezőt tölt elő 75%-os lefedettséggel, javaslatként, felülírhatóan. Mindezt a **meglévő `price-lists` mátrix-sor** védi, ami mindkét nem-admin szerepnél zárva indul, és amit a szerver kényszerít ki.

Ami **még nincs** (kimondva): ajánlat-PDF és a hozzá tartozó kereskedelmi fejléc-mezők (érvényesség, MOQ, Incoterms, fizetési határidő) — az oszlopok a helyükön, a sablonfajta katalógusban, a betöltő szándékosan hiányzik (66. döntés áll, 73. döntés írja le a felnyitás útját); generált ajánlatszám (a „Hivatkozás" szabad szöveg); ajánlat → rendelés konverzió; ajánlat-duplikálás; a Kalkulátor és az ajánlati lap közti automatikus átvitel; gépóra-alapú árazási modell, szerszám-amortizáció a darabárba, és a DC-CALC ERP-tételei (készletkamat, raktár-m³, salak-modell) — mind indokkal elutasítva a kutatás-táblában.
