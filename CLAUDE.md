# CLAUDE.md — a ProduktívPro v4 kemény szabályai

Ez a projekt **éles**: 2026-10-29 óta a Magma Kft. ezen vezeti a termelést.
Egy hibás bizonylat vagy egy elveszett műszak valódi kár. Az alábbiak nem
stílus-kérdések, hanem invariánsok.

Az induláshoz, a parancsokhoz és a szerkezethez: [README.md](README.md).

## 1. Ami a kódból nem derül ki

**A verzió az `apps/api/package.json` `version` mezője.** Ez a hiteles hely —
a fejléc és a `/api/v1/health` is innen jön. **Minden érdemi kódváltozás
verziót kap**: minor = valóban új funkció vagy panel, patch = kisebb tweak,
mezőbővítés, hibajavítás. Kétségnél patch.

**Minden magyar.** A felületi szöveg, a kódkommentek, a commit-üzenetek és a
teszt-nevek is. A domain-szavakat megtartjuk: rendelés, szállítólevél, műszak,
hátralék, selejt, raklap, rajzszám. Ez nem fordítás kérdése — a műhelyben
ezekkel a szavakkal beszélnek a dologról.

**A termék azonosítója a RAJZSZÁM**, a megnevezés csak akkor, ha nincs
rajzszám. A rendelésbe is a rajzszám mentődik (`termekAzonosito()` a
`src/pages/rendelesSeged.ts`-ben). A 102 termékből 14-nek üres a neve, tehát a
sorrend megfordítása nem opcionális.

**A kommentek a projekt emlékezete.** Itt szándékosan hosszú, indoklós
kommentek vannak a nehéz helyeken (`permissions.ts`, `deliveryService.ts`,
`rendelesSeged.ts`, `templateRender.ts`). Ne tömörítsd és ne töröld őket: egy
„miért" sor többet ér, mint a kód, amit magyaráz. A `git log` ugyanígy
archívum — a commit-üzenetek elmondják, mi dőlt el és miért.

## 2. Kiállított bizonylat (FGY-01)

**Egy kiállított, sorszámozott dokumentum a befagyasztott pillanatképét
nyomtatja, nem az élő rendelés-sort.** A minta mindenhol
`str(sq.X ?? order.X)`: a jegy kiállításkori adata nyer, és a rendelés
utólagos szerkesztése nem írhatja át a kiadott papírt.

Ebből következik: **kiállított jegyet nem PATCH-elünk.** Hibás jegyet
**törölni kell és újat kiállítani** — a sorszám, a vevő-pillanatkép és a
mennyiségek együtt tartoznak össze.

Vigyázz a `??`-ra: a `0` **nem** esik vissza az alapértékre. Ez volt a
„második szállítólevélre 0 darab került" hiba gyökere (lásd
`jegyElotoltesDb` a `src/pages/szallitas/szallitasSeged.ts`-ben). Ugyanígy az
`escapeTemplateValue` csak `null`/`undefined`/`''` helyére ír `-`-t; a `0`
`"0"`-ként nyomtatódik.

## 3. Számított mezők: mérés, nem találgatás

Ebben a projektben **egy képletet nem szabad kitalálni**. A mértékegység, a
kerekítés és a tára mind a cég tényleges gyakorlatából jön. A bevett módszer:
az éles adat egy **másolatán** levezetni a képletet, és leírni, **hány sor
egyezik**.

Példa a `src/pages/rendelesSeged.ts` doc-blokkjából:
`bruttó súly = anyagigény + 20 kg × raklapszám — 26/26 sor egyezik`.
A mért sorok bekerülnek a teszt-táblákba (`rendelesSeged.test.ts`
`ELES_SOROK`), tehát a bizonyíték a repóban marad, az adat nélkül is.

Ha nincs elég adat a levezetéshez, az eredmény **`null`**, nem `0`. A `0` hamis
állítás: „nulla kiló" ≠ „nem tudjuk".

## 4. Szerep-alapú hozzáférés — KEMÉNY

A védés **két rétegű és ÉS-kapcsolatban áll**: kézzel írt szerep-őr
(`requireRole`, a `crudFactory` `permissions` blokkja) ÉS az adminban
állítható mátrix (`packages/contracts/src/permissions.ts`). A menü ugyanabból
a mátrixból számol, tehát nem lehet olyan kapcsoló, ami az API-t megnyitja, de
a felületen néma.

- Az `admin` nem konfigurálható: mindig `write` mindenre. Senki nem tudja
  kizárni magát a saját rendszeréből.
- Sérült beállítás → **zárva bukás**: minden `none`, nem az alapérték.
- A műhely ne lásson iroda-adatot (ár, vevő, pénzügy).

**Hozzáférést érintő változtatásnál előre jelezni kell a hatását** a
tulajdonosnak, és meg kell várni a jóváhagyást. A `permissions.test.ts`
végpontonként megméri a határokat — ha az pirosodik, a határ mozdult el.

## 5. Adatbázis és migráció

- A migrációk **idempotensek és kizárólag additívak**. Soha nem törölnek adatot.
- **Deployolt migrációt soha nem szerkesztünk.** Új séma-igény = új
  sorszámozott fájl + journal-bejegyzés.
- Induláskor a rendszer **előbb mentést készít**, csak utána migrál.
- Új rendelés-státuszhoz **nincs** migráció: Zod enum + TS union + UI szín.
- Minden érdemi adatváltozás auditált (`appendAudit`), mező-szintű before/after.

## 6. A v3-hoz nem nyúlunk

A v3 (`magma_folyamat` konténer, `192.168.1.5`) **fut és írható**. A v3 → v4
migráció **egyszeri, teljes újraépítés**, nem összefésülés: a v3 adatát „újra
behozni" csak úgy lehet, hogy a v4-ben azóta végzett **minden** munka elvész.
Ha ez szóba kerül, ezt ki kell mondani.

A tiltás az **adatra és a futó konténerre** vonatkozik. A v3 forrása
olvasható, de **előbb kérdezd meg**, és csak olvasásra, külön könyvtárba
kicsomagolva.

A `ProduktivPro-Rebuild-Spec.md` a v3-ból írt újraépítési brief. Hasznos
háttér, de **helyenként elavult**: `packages/shared` helyett
`packages/contracts`, és a benne szereplő `192.168.1.5` a v3 IP-je. Ahol a
spec és a kód ütközik, **a kód és a tesztek az igazság**.

## 7. Telepítés és frissítés

A hiteles leírás a [docs/DOCKER.md](docs/DOCKER.md).

### Így kerül élesbe egy változás

1. **A változás felkerül a GitHubra, a `v4-vaz` ágra** (`Endhuner/Magma_v2`).
   Ezt az ágat követi a szerver.
2. **A felület jelzi:** a menüben pötty (csak adminnak), a Beállítások →
   Frissítés lapon pedig a futó és az elérhető verzió, a bekerülő commitok
   listájával.
3. **Egy admin megnyomja a „Frissítés élesítése" gombot.** A szerver épít
   (közben a régi verzió szolgál), adatot ment, cserél, és ellenőrzi, hogy
   tényleg az új verzió válaszol.

A gombos út a szerveren futó `frissito` konténeren áll; egyszeri beüzemelése a
DOCKER.md **8.0** pontja. Ha a Frissítés lap piros sávval azt írja, hogy a
figyelő nem fut, a kézi út (DOCKER.md **8.1**) ettől függetlenül működik.

### Ami ebből következik

- **Ami a `v4-vaz`-ra felkerül, az egy kattintásra van az élestől.** Félkész
  vagy nem tesztelt munka oda nem mehet — annak külön ág és PR a helye.
- **PR-t a `v4-vaz`-ba nyiss, NE a `main`-be.** A `main`-en csak a régi
  tervdokumentumok vannak; a `gh` és több eszköz mégis azt ajánlja alapból, és
  az egy 219 commitos, értelmetlen PR lenne.
- **Magától soha semmi nem települ — és ne is építs ilyet.** A műhelyben futó
  rendszer ne cserélje magát műszak közben, a migrációk pedig nem görgethetők
  vissza. Az élesítés emberi döntés: a gombot admin nyomja meg.
- **A verzió itt gyakorlati kérdés** (1. pont): a felület a futó és az elérhető
  verzió eltéréséből is dönt arról, hogy felajánlja-e a frissítést.
- **Többen dolgozunk a repón, emberek és AI-k is.** Munka előtt `git fetch`. A
  `v4-vaz` történetét soha ne írd újra (`push --force`, `rebase`, `commit
  --amend` a már feltolt commiton) — más munkája veszne el.
- **Az appnak nincs docker-socketje és GitHub-tokenje, és ne is legyen.** A
  gomb csak egy kérelem-fájlt tesz le; a miért:
  `apps/api/src/routes/frissites.ts` fejléce.

### Amit a szerverről tudni kell

- A fejlesztői gép ARM Mac, az Unraid x86-64 — **a build a szerveren fut**.
- **Más képfájlokhoz (v3, `tir3`) soha ne nyúlj.** Egy `docker image prune -a`
  azokat is elvinné.
- **Build-csapda (csak a kézi, SMB-s úton):** ha a másolás még tart, amikor a
  build indul, a `tar` egy félig kiírt fájlt olvas. Felismerése: friss
  `.smbdelete*` fájlok a repo gyökerében. Mindig várd meg a másolás végét, és a
  szerveren ellenőrizd a verziót.
- A Chromium-sandbox **be van kapcsolva** (célzott seccomp-profil, nem-root
  felhasználó). Ne cseréld `--no-sandbox`-ra.

## 8. Munkamódszer

- **Teszt és typecheck commit előtt.** `npm test && npm run typecheck`. A
  teszt-készlet nem formalitás: a mért képletek és a jogosultsági határok élnek
  benne.
- **Nincs repo-szintű formázó.** Ne futtass semmit, ami az egész fájlfát
  átírja — a diffnek olvashatónak kell maradnia.
- **Commitolni és pusholni csak kérésre.**
- **Adat nem kerül a repóba.** A `data/` és a `produktivpro-backup-*.json`
  kizárva; éles mentést csak külön könyvtárban, csak olvasásra nyiss meg.
- **Aggályt egyszer kell jelezni, utána be kell fejezni.** Ha a tulajdonos a
  szabályt már kimondta, félkész állapotot ne tegyél félre „külön döntés"
  címén.

## 9. Elnapolt döntések (ne építsd újra a vitát)

- **Androidos app: elvetve** (2026-10-30). Helyette Chrome „Hozzáadás a
  kezdőlapra". Csak akkor merül fel újra, ha lesz HTTPS, vagy ha kiderül, hogy
  kell offline hidegindítás. PWA-t HTTP-n ne javasolj.
- **TIR 3.1 ↔ v4 egységes admin-felület: elnapolva**, de az irány eldőlt — a
  TIR **szervere** hívja a v4-et egy dedikált admin-jogú `users` sorral, nulla
  v4-kódváltozással. Gép-gép hitelesítés nincs, és új API-kulcs-réteg nem kell.
