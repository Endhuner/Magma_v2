# Egygombos frissítés GitHubról — terv

**Cél:** a változás felmegy a GitHubra, és onnan a ProduktívPro felületén **egy
gombbal** élesíthető. Ma két kézi lépés van: a forrás átmásolása a Macről az
SMB-megosztásra, majd egy parancs az Unraid webes termináljában.

**A gerinc már megvan.** A `docker/frissites.sh` a szerveren fut, és pontosan a
helyes sorrendben dolgozik: megnézi mi fut → **megcímkézi a leváltandó képfájlt**
(visszaállás) → épít, miközben a régi konténer még szolgál → megállít, **adatot
ment**, cserél → `/api/v1/health`-ből ellenőrzi, hogy tényleg az új fut. Ez a
terv ezt a scriptet **nem írja újra**: két új módot ad neki, és egy figyelőt,
ami meghívja.

---

## A mechanizmus

```
[MAC]  git push                                   → GitHub (privát, ág: v4-vaz)
                                                        │
[UNRAID] frissítő konténer, fél percenként:  git fetch ─┘
         kiírja:  data/frissites/allapot.txt    (mi fut · mi elérhető · új commitok)
                                                        │
[BÖNGÉSZŐ] Beállítások → Frissítés:  „4.48.0 → 4.49.0 (2 új commit)  [Frissítés]"
                                                        │
[APP]    POST /api/v1/frissites {commit}  →  data/frissites/kerelem   (ennyi!)
                                                        │
[UNRAID] a figyelő meglátja a fájlt → ellenőrzi, hogy a commit az ág ősében van
         → git reset --hard <commit> → frissites.sh → napló a data/frissites/naplo.txt-be
```

### Miért nem az app végzi el

A szerver a konténerben fut, nem-rootként, célzott seccomp-profillal. A saját
képfájlját nem tudja újraépíteni és kicserélni: ahhoz a `/var/run/docker.sock`
kellene neki, ami **gazdagép-root** — egy PIN-nel védett műhelyi appnak. És a
cserét kiszolgáló folyamat a csere pillanatában megölné magát.

Ezért az app dolga **egyetlen fájl letétele a saját adatmappájába**. Nulla új
jogosultság, nulla új kimenő hálózati hívás, nincs GitHub-token a konténerben.

---

## 1. A szerver mappája git-klón legyen

Ma `/mnt/user/appdata/produktivpro-v4` egy kibontott `git archive`. Ez a mai
ismert hibát is hordozza: *a gitből törölt fájlokat nem törli* (a v4.31.2
`docker/Caddyfile`-ja ott maradt holtan).

A figyelő az első induláskor **magától** átalakítja klónná — kézi lépés nincs:

```sh
if [ ! -d /repo/.git ]; then
  git init -q /repo
  git -C /repo remote add origin "$V4_REPO_URL"
  git -C /repo fetch -q origin "$V4_BRANCH"
  git -C /repo reset --hard "origin/$V4_BRANCH"
fi
```

**Miért biztonságos ez a `reset --hard` egy tele mappán:** a `.gitignore`
kizárja a `data/`-t és a `.env`-et, tehát az adatbázist, a mentéseket, a
`.jwt_secret`-et és a `docker/.env`-ben lévő titkokat a git **nem követi** —
nem írja felül és nem törli őket.

A holt fájlokat `git clean -fd` viszi el. **`-x` SOHA**: azzal a kizárt fájlokat
is törölné, vagyis a teljes adatmappát.

### Hitelesítés a privát repóhoz

Csak olvasó **deploy key** (GitHub → repó → Settings → Deploy keys, a *Allow
write access* kikapcsolva). Nem jár le, és egyetlen repóra szól — ellentétben
egy személyes tokennel.

A privát kulcs **a repón KÍVÜL** él: `/mnt/user/appdata/produktivpro-v4-frissito/deploy_key`,
read-only csatolva. Ha a repó mappájában lenne, a `git clean -fd` törölné.

```sh
GIT_SSH_COMMAND="ssh -i /titkok/deploy_key -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/tmp/known_hosts"
```

`accept-new`: az első kapcsolódásnál elfogadja a GitHub gazdakulcsát. Ára, hogy
a konténer újragyártásakor újra elfogadja — ez a TOFU-ablak. A gazdakulcs
beégetése a képfájlba megszüntetné, de a GitHub kulcscseréjekor (2023-ban volt
ilyen) a frissítés állna le. A tudatos választás az `accept-new`.

---

## 2. A frissítő konténer

Új szolgáltatás a `docker/docker-compose.yml`-ben — **kifelé semmit nem nyit**:
se port, se saját IP, se bejövő kapcsolat. A `br0`-ra **nem** kerül rá: a
compose a projekt alap bridge-hálózatát gyártja neki
(`produktivpro-v4_default`), amin a kimenő internet megvan a `git fetch`-hez.
A `br0` és vele a v3 érintetlen.

```yaml
  frissito:
    build:
      context: ..
      dockerfile: docker/frissito.Dockerfile
    container_name: produktivpro-v4-frissito
    restart: unless-stopped
    environment:
      V4_REPO_URL: ${V4_REPO_URL:-git@github.com:Endhuner/Magma_v2.git}
      V4_BRANCH: ${V4_BRANCH:-v4-vaz}
      FRISSITES_MENTES_DIR: ${V4_MENTES_DIR:-/mnt/user/appdata/produktivpro-v4-mentesek}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - ${V4_REPO_DIR:-/mnt/user/appdata/produktivpro-v4}:/repo
      - ${V4_DATA_DIR}:/adat
      - ${V4_FRISSITO_TITKOK:-/mnt/user/appdata/produktivpro-v4-frissito}:/titkok:ro
      - ${V4_MENTES_DIR:-…-mentesek}:${V4_MENTES_DIR:-…-mentesek}   # azonos útvonal kívül-belül
```

**A figyelő változói alapértékkel jönnek, NEM `:?`-lel.** A compose a TELJES
fájlt kiértékeli, akkor is, ha csak az `app`-ot célozzuk: egy kötelező jelölés
azt jelentené, hogy amíg a szerver `.env`-jébe nem került be az új sor, a kézi
frissítés (`docker compose build app`) is elhasal.

`docker/frissito.Dockerfile` — három sor, hogy induláskor ne kelljen internet
csomagtelepítéshez (áramkimaradás utáni indulás):

```dockerfile
FROM docker:29-cli
RUN apk add --no-cache git openssh-client bash
ENTRYPOINT ["sh", "/repo/docker/frissito.sh"]
```

- Az entrypoint **`sh`-val** indít (v4.49.2), nem közvetlenül: az első
  telepítésnél a forrás SMB-n megy át, ahol a futtatási jog nem garantált, és a
  közvetlen indítás pont az első indulásnál állna meg „permission denied"-del.
  Ez a szerveren NINCS MÉRVE — a beüzemelési parancsok összeírásakor vettük
  észre, és a javítás olcsóbb volt, mint megvárni, hogy kiderül-e.

- A `docker compose` és a `buildx` **a képfájlban már benne van** (ellenőrizve:
  docker-library/docker `29/cli/Dockerfile` — compose v5.8.1). Az alpine
  `docker-cli-compose` csomagja egy második docker-klienst húzna be.
- A `bash` azért kell, mert a `frissites.sh` bashre íródott (`#!/usr/bin/env bash`,
  `set -o pipefail`). A `dash` a Macen ezen el is bukott; a busybox ash ismeri,
  de a script szerződése a bash, nem a kompatibilitás szerencséje.

A scriptet **nem égetjük a képfájlba**: a csatolt mappából indul, tehát a
`git pull` után már az új változat a soron következő. A képfájlt a beüzemelés
után soha nem kell újraépíteni.

### Amit tudni kell róla

- **A socket miatt ez a konténer gazdagép-root.** Ezt a tervet ezzel az árral
  fogadtuk el. Amit csökkent: nincs bejövő felülete, és az apptól **egyetlen
  adatot** kap, egy commit-azonosítót, amit ellenőriz (lásd 4.).
- **Önmagát nem gyártja újra menet közben.** A `frissites.sh` `docker compose
  up -d` sora `docker compose up -d app`-ra változik, különben a figyelő a munka
  közepén megölné magát. A **saját scriptjét** viszont ingyen cseréli: sikeres
  frissítés után egyszerűen **kilép**, a `restart: unless-stopped` újraindítja,
  és az entrypoint a csatolt mappából már az új `frissito.sh`-t olvassa. (Az
  `unless-stopped` a 0-s kilépési kódnál is újraindít — csak az `on-failure`
  nézi a kódot.) Egyedül a `docker-compose.yml` változása kér embert:
  `cd /mnt/user/appdata/produktivpro-v4/docker && docker compose up -d frissito`.
- A futó verziót a konténeren **belülről** kérdezi (`docker compose exec -T app
  …127.0.0.1…`), ahogy a mai script is: a gazdagép a macvlan miatt nem biztos,
  hogy eléri a 192.168.1.7-et.
- **Idegen képfájlhoz nem nyúl.** Minden parancsa nevesítve a
  `produktivpro-v4`-re szól; `prune` nincs benne.

---

## 3. A `frissites.sh` két új módja

A script marad a gerinc, a meglévő öt szakasza érintetlen. Két dolog kerül bele:

1. **A forrás három úton jöhet.** `FRISSITES_FORRAS=kesz` — a figyelő már a
   kért commitra állította a munkafát, a script NEM húz újra (különben az ág
   csúcsát élesítené, nem azt, amire kattintottak). Git-klón + van git a
   gépen — maga húzza le az ág csúcsát. Egyébként a régi SMB-s ellenőrzés.
   **A kézi út csak akkor egyszerűsödik, ha a gazdagépen van git** — az Unraid
   alapból git nélkül jön, ilyenkor a script megmondja a két működő utat
   (a gomb, vagy `docker exec produktivpro-v4-frissito git …`).
   A repó gyökerét a script **a saját helyéből** számolja, nem beégetve: ugyanez
   a fájl fut a gazdagépen és a konténerben (`/repo`) is.
2. **Nem-interaktív mód.** A „ugyanaz a verzió, biztos átment?" kérdést
   `FRISSITES_NEMINTERAKTIV=1` esetén nem kérdezi, hanem a naplóba írja és
   folytatja. (A figyelő csak akkor indítja, ha tényleg új commit van, tehát ez
   az ág ott nem is fut le.)

A régi SMB-os bekezdés a súgójában megjegyzésként marad: ha a GitHub nem
elérhető, az az út még mindig járható.

---

## 4. Az állapotfájl és a kérelem

Mindkettő a `data/frissites/` alatt, tehát az app adatmappájában — az app
`DATA_DIR`-en kívülre nem ír, ez a szabály így is marad.

`allapot.txt` — **a figyelő írja, az app csak olvassa**. `kulcs=ertek` sorok,
**nem JSON**: a commit-üzenetek idézőjelet és visszaperjelet is tartalmaznak, és
a shellből gyártott JSON pont ezen hasal el. Így nincs escape-elés, a fájl az
Unraid termináljában is olvasható, az értelmezés pedig a TypeScript-oldalon,
típusosan történik. Az `=`-t az ELSŐ előfordulásnál kell vágni:

```
ellenorizve=2026-12-08T10:09:52Z
allapot=keszen
agy=v4-vaz
fut_commit=7e8f539a12fd6b6d204ce461ab3bd5a333619ff3
elerheto_verzio=4.50.0
elerheto_commit=77c1e50…   (teljes SHA — ezt küldi vissza a gomb)
commit=77c1e50 gyártás: új = régi + 1 & "más"
```

**A „mi fut" két forrásból jön, és egyik sem a munkafa.** A VERZIÓT a válaszoló
API a saját `APP_VERSION`-jéből adja — az egyetlen forrás, ami nem tévedhet
arról, mi fut. A COMMITOT a `telepitett` jelölőfájl, amit **csak a figyelő sikeres
frissítése** ír. A munkafa azért nem bizonyíték, mert az első induláskor a figyelő
az ág csúcsára állítja, miközben a régi képfájl fut tovább. Jelölő nélkül a
felület a verziók eltéréséből dönt (CLAUDE.md: minden érdemi változás verziót
kap), és a commit-lista üres. A tévedés iránya így mindig biztonságos:
legfeljebb egy fölösleges újraépítést ajánl fel, frissítést soha nem rejt el.

Az `allapot` négy értéke: `keszen` · `frissit` · `hiba` · `nincs-figyelo` (ez
utóbbit nem a fájl mondja, hanem az app: ha a fájl nincs, vagy elavult). Az
avulás **állapotfüggő**: a `keszen`-t a figyelő félpercenként újraírja, tehát 5
perc csend már leállást jelent; a `frissit` viszont egyszer íródik, utána jön a
3–6 perces építés — ott 30 perc a határ. A **`hiba` ragadós** a következő
kérelemig, különben a következő kör fél percen belül `keszen`-re írná, és egy
elbukott frissítés nyom nélkül tűnne el a lapról. Az elérhető verziót a figyelő a lehúzott commitból olvassa
(`git show origin/$V4_BRANCH:apps/api/package.json`) — így **nincs GitHub-token
az appban**, és az app nem hív ki az internetre.

A figyelő rootként ír, az app `uid 1000` — írás után `chown 1000:1000`.

A `data/frissites/` mappát mindkét fél `mkdir -p`-vel létrehozza, ha nincs —
így a sorrend nem számít, és a `POST` nem bukik el azon, hogy a figyelő még
soha nem futott.

`kerelem` — **az app írja, a figyelő fogyasztja**: egyetlen sor, a telepítendő
commit SHA-ja. A figyelő a feldolgozás **elején** törli, majd ellenőrzi:

```sh
git merge-base --is-ancestor "$sha" "origin/$V4_BRANCH" || { hiba; }
```

**Ez bizalmi határ**, ezért kötelező: nélküle egy bármilyen úton bejuttatott
SHA-val a saját ágon kívülről is lehetne kódot élesíteni. A SHA-t a figyelő
`^[0-9a-f]{7,40}$`-ra is illeszti, mielőtt git-parancsba adja.

---

## 5. A két végpont

Új `apps/api/src/routes/frissites.ts`, a `backup.ts` mintájára —
**mind `requireRole('admin')`**:

| | |
|---|---|
| `GET /api/v1/frissites` | értelmezi az `allapot.txt`-t, hozzáteszi a saját `APP_VERSION`-t és a `naplo.txt` utolsó 80 sorát. Ha a fájl nincs, `allapot: "nincs-figyelo"` — nem hiba, csak nincs beüzemelve |
| `POST /api/v1/frissites` | `{ commit }`. 400, ha a SHA nem `^[0-9a-f]{7,40}$`; 409, ha az állapot már `frissit`; különben leteszi a `kerelem` fájlt. `auditActorFrom(req)`-kel **naplózza, ki élesített** |

A 409 nem kozmetika: két egyszerre indított építés a 20 GB-os Docker-lemezen
(7,6 GB szabad) elfogyasztja a helyet.

---

## 6. A felület

Új `src/pages/beallitasok/FrissitesPage.tsx`, a `MentettPage.tsx` szomszédja —
ugyanaz az admin-terület.

- **Fej:** „Most fut: 4.48.0 · Elérhető: 4.49.0" — ha egyeznek: „A legfrissebb
  verzió fut." és a gomb inaktív.
- **Az új commitok listája**, üzenettel. Ez a tartalom dönti el, hogy a gombot
  érdemes-e megnyomni — ezért van ott.
- **`[Frissítés élesítése]`** + egy mondat mellé: *a csere előtt automatikus
  adatmentés készül; a séma-migrációkat nem lehet visszafelé görgetni.*
- **Futás közben:** a napló élőben (3 másodpercenként `GET`), és amikor az app
  újraindul, a lekérés hibáit „Újraindul…" állapotként kell kezelni, nem
  hibaként. A munkamenet túléli: a JWT-titok a `/data/.jwt_secret`-ben él, nem
  a képfájlban.
- **Végén:** „Kész — 4.49.0 fut." + emlékeztető a `Cmd+Shift+R`-re, hogy a
  böngésző a régi SPA-t elfelejtse.

**Jelzés a menüben (v4.49.1).** A lapot magától senki nem nyitja meg, ezért ha
van élesíthető verzió, a menüben pötty jelzi: csukott csoportnál a „Beállítások"
fejlécén (különben a jelzés egy becsukott menü mögött maradna), nyitottnál a
„Frissítés" menüponton. Márkaszín, nem piros — ez hír, nem hiba. Csak adminnak
kérdez (`enabled`), ötpercenként; a lap és a menü ugyanazt a gyorsítótár-
bejegyzést olvassa. A közös darabok (`vanUjVerzio`, a hook, a típusok) a
`src/lib/frissites.ts`-ben vannak, mert a lap lusta-töltött: ha az oldalsáv a
lapból importálna, a lap egésze a fő csomagba kerülne.

**Amit a böngészős próba fogott meg (v4.49.1).** A lap első változata
`body: JSON.stringify({ commit })`-ot adott az `apiFetch`-nek, ami a kész
szöveget `content-type` nélkül küldi — a szerver 400-zal dobta vissza, a gomb
élesben némán nem csinált volna semmit. A típusellenőrzés és a végpont tesztje
ezt nem láthatta: a hiba a kettő között volt. A `frissitesPage.test.tsx` azóta a
valódi kimenő kérést méri (fejléc + törzs), és a hibás sorral igazoltan elbukik.

---

## 7. Egyszeri beüzemelés

A bemásolható parancsok: `docs/DOCKER.md` **8.0**. Röviden: a v4.49.0-t még kézzel
kell kivinni; csak olvasó deploy key (write access NÉLKÜL); a privát kulcs a repón
KÍVÜLRE, `root:root` + `chmod 600` (az SMB-n átment fájlt az `ssh` túl nyíltnak
találná); `docker compose up -d --build frissito`, és a napló végignézése. A
`.env`-be új sor nem kötelező.

Kulcs nélkül a figyelő **nem omlik össze**: naplózza, hogy vár, és ötpercenként
újranéz. Hálózati hibánál ugyanígy — egy áramkimaradás utáni, net nélküli
indulás nem pörgeti újra a konténert.

A sorrend szándékos: a beüzemelés **semmit nem cserél és nem épít újra** —
csak klónná alakítja a mappát és figyelni kezd. Az első igazi frissítés az,
amikor a gombot megnyomod.

---

## 8. Mi nem változik

- **A v3 (`magma_folyamat`) és a `tir3`**: egyetlen parancs sem nevezi meg őket,
  `prune` nincs.
- **A seccomp-profil, a nem-root futás, a `sysctls`** — az `app` szolgáltatás
  leírása egy sorban sem módosul.
- **Az adat**: a `data/` gitignore-olt, a `reset --hard` és a `clean -fd` nem
  látja. A csere előtti `tar` **új, saját mappába** megy
  (`/mnt/user/appdata/produktivpro-v4-mentesek/`): a figyelő konténere a teljes
  appdata-mappát nem látja (a v3 és a tir3 adatához semmi köze), ezért ez a mappa
  azonos útvonalon van csatolva kívül-belül. A kézi mentés a `DOCKER.md`-ben
  ugyanide került, hogy visszatöltéskor ne két helyen kelljen keresni; a v4.49.0
  előtti mentések a régi helyükön maradtak.
- **A `.env`**: szintén gitignore-olt, a titkok a szerveren maradnak.

## 9. Hiba és visszaállás

Változatlan a mai útvonal, csak most a naplóba íródik: a `docker/.env`-ben
`V4_IMAGE_TAG=<a napló kiírta címke>`, majd `docker compose up -d --no-build`.
**Automatikus visszaállás nincs, és nem is lesz** — ha a frissítés migrációt
hozott, a régi képfájl az új sémára ülne, amihez az adatmentést is vissza kell
tölteni. Ez emberi döntés.

Lemez: minden építés nő a gyorsítótárral. A `frissites.sh` — a közös gerinc,
tehát a gombos és a kézi út is — **sikeres** csere után az **utolsó háromnál
régebbi `produktivpro-v4` címkéket** törli: csak ezt a nevet (pontos egyezés, a
`produktivpro-v4-frissito` sem jön elő), `latest` nélkül, és `rmi -f` NÉLKÜL — egy
futó konténer képfájlját a Docker magától megtagadja. A `docker builder prune` szándékosan **nem** kerül bele: az
a v3 és a tir3 építési gyorsítótárát is elvinné.

## 10. Az ellenőrzés

`apps/api/src/routes/frissites.test.ts` — a meglévő vitest-szel: az állapotfájl
értelmezése (`=` a commit-üzenetben, több commit-sor, üres jelölő → `null`), az
állapotfüggő avulás, az ismeretlen állapot-szó → `hiba`; a `POST`-nál a rossz SHA
→ 400 és nem születik kérelem-fájl, `frissit`-nél és figyelő nélkül → 409. A
szerep-őrt itt nem teszteljük — a ház szabálya szerint az az auth-mag tesztje
(ld. `backup.test.ts` fejléce).

A figyelő SHA-ellenőrzése **bizalmi határ**, ezért nem szemrevételezésre
bízzuk: a `frissito.sh` validáló része külön függvény, és a `frissito.sh
--onteszt` egy eldobható git-repót gyárt a `/tmp`-ben, majd `assert`-tel
kimondja, hogy egy **mellékágon lévő** commitot elutasít, az ág ősében lévőt
elfogadja. Ez a második (és utolsó) futtatható check — keretrendszer nélkül,
egyetlen `sh`-fájlban.

A teljes figyelőt a **Macen, docker nélkül** is végigpróbáltuk: helyi csupasz
repó volt a „GitHub", csonk `frissites.sh` az építés. Igazolva: kulcs nélkül vár;
a klónná alakítás megtartja az adatot és a `.env`-et, a holt fájlt elviszi; a
mellékági kérelmet elutasítja, és a `hiba` megmarad; a jó kérelem után a
jelölő a kért commitra áll, és a figyelő kilép (újraindulás); a figyelő a gombbal
**a saját javított változatát** is élesítette; elbukó építésnél a jelölő a futó
verzión marad, a munkafa visszaáll. Ami így NEM bizonyított: maga a Docker —
`compose build` a konténerből, a seccomp-fájl beolvasása, a `docker.sock`. Az a
8.0 pont 4. lépésénél, a szerveren dől el.

## 11. Amit kihagytunk

- **A GitHub Actions + GHCR út** (a szerver ne építsen, csak húzzon le). Akkor
  kell, ha az építés 3–6 perce vagy a 20 GB-os lemez szűk lesz.
- **Kapu a törött commit elé.** A gomb az ág **legfrissebb commitját** élesíti,
  tehát amit felpusholunk, az egy kattintással éles. Ha ez egyszer megégetett
  minket: csak git-címkével (`v4.49.0`) ellátott commitot engedjen a figyelő.
- **Automatikus frissítés.** Nem kérte senki, és egy műhelyben futó app ne
  cserélje magát magától, műszak közben.
