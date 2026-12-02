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
         kiírja:  data/frissites/allapot.json   (mi fut · mi elérhető · új commitok)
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
      V4_REPO_URL: ${V4_REPO_URL:?a .env-ben kötelező (git@github.com:Endhuner/Magma_v2.git)}
      V4_BRANCH: ${V4_BRANCH:-v4-vaz}
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /mnt/user/appdata/produktivpro-v4:/repo
      - ${V4_FRISSITO_TITKOK:?pl. /mnt/user/appdata/produktivpro-v4-frissito}:/titkok:ro
```

`docker/frissito.Dockerfile` — négy sor, hogy induláskor ne kelljen internet
csomagtelepítéshez (áramkimaradás utáni indulás):

```dockerfile
FROM docker:29-cli
RUN apk add --no-cache git openssh-client docker-cli-compose
ENTRYPOINT ["/repo/docker/frissito.sh"]
```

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

1. **Git-forrás.** Ha `/repo/.git` létezik, a mai `.smbdelete*`-ellenőrzés
   helyére `git fetch` + `git reset --hard` kerül. Ettől a **kézi út is
   egyszerűbb lesz**: az Unraid termináljában `bash …/frissites.sh` már magától
   lehúzza a GitHubról a forrást, a Mac-es SMB-másolás kiesik.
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

`allapot.json` — **a figyelő írja, az app csak olvassa**:

```json
{ "ellenorizve": "2026-12-02T09:31:04Z",
  "allapot": "keszen",
  "fut":      { "verzio": "4.48.0", "commit": "f9d76b7" },
  "elerheto": { "verzio": "4.49.0", "commit": "a1b2c3d" },
  "ujCommitok": [ { "sha": "a1b2c3d", "uzenet": "rendelés: …" } ] }
```

Az `allapot` négy értéke: `keszen` · `frissit` · `hiba` · `nincs-figyelo` (ez
utóbbit nem a fájl mondja, hanem az app, ha a fájl nincs vagy több mint 5 perce
nem frissült). Az elérhető verziót a figyelő a lehúzott commitból olvassa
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
| `GET /api/v1/frissites` | visszaadja az `allapot.json`-t és a `naplo.txt` utolsó ~80 sorát. Ha a fájl nincs, `{"allapot":"nincs-figyelo"}` — nem hiba, csak nincs beüzemelve |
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

---

## 7. Egyszeri beüzemelés

1. **[MAC]** `ssh-keygen -t ed25519 -f ~/.ssh/v4-deploy -N ""` — a `.pub`
   tartalma a GitHubra: repó → Settings → Deploy keys → **write access NÉLKÜL**.
2. **[UNRAID]** `mkdir -p /mnt/user/appdata/produktivpro-v4-frissito`, a privát
   kulcs ide `deploy_key` néven, `chmod 600`.
3. **[UNRAID]** a `docker/.env` három új sora: `V4_REPO_URL`, `V4_BRANCH=v4-vaz`,
   `V4_FRISSITO_TITKOK=/mnt/user/appdata/produktivpro-v4-frissito`.
4. **[UNRAID]** `docker compose up -d --build frissito`, majd
   `docker logs -f produktivpro-v4-frissito` — itt látszik, ahogy a mappát
   klónná alakítja. **Ez az első frissítés, amit végig kell nézni.**
5. A `docs/DOCKER.md` 6. szakasza (Frissítés) megkapja a gombos utat elsőként, a
   terminálos parancsot tartalékként.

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
  látja; a csere előtti `tar` a mai helyére megy
  (`/mnt/user/appdata/v4-adat-<dátum>.tar.gz`).
- **A `.env`**: szintén gitignore-olt, a titkok a szerveren maradnak.

## 9. Hiba és visszaállás

Változatlan a mai útvonal, csak most a naplóba íródik: a `docker/.env`-ben
`V4_IMAGE_TAG=<a napló kiírta címke>`, majd `docker compose up -d --no-build`.
**Automatikus visszaállás nincs, és nem is lesz** — ha a frissítés migrációt
hozott, a régi képfájl az új sémára ülne, amihez az adatmentést is vissza kell
tölteni. Ez emberi döntés.

Lemez: minden építés nő a gyorsítótárral. A figyelő sikeres csere után az
**utolsó háromnál régebbi `produktivpro-v4` címkéket** törli (csak ezt a nevet,
más képfájlt nem). A `docker builder prune` szándékosan **nem** kerül bele: az
a v3 és a tir3 építési gyorsítótárát is elvinné.

## 10. Az ellenőrzés

`apps/api/src/routes/frissites.test.ts` — három állítás, a meglévő vitest-szel:
nem-admin → 403; rossz formátumú SHA → 400; `frissit` állapotban → 409.

A figyelő SHA-ellenőrzése **bizalmi határ**, ezért nem szemrevételezésre
bízzuk: a `frissito.sh` validáló része külön függvény, és a `frissito.sh
--onteszt` egy eldobható git-repót gyárt a `/tmp`-ben, majd `assert`-tel
kimondja, hogy egy **mellékágon lévő** commitot elutasít, az ág ősében lévőt
elfogadja. Ez a második (és utolsó) futtatható check — keretrendszer nélkül,
egyetlen `sh`-fájlban.

## 11. Amit kihagytunk

- **A GitHub Actions + GHCR út** (a szerver ne építsen, csak húzzon le). Akkor
  kell, ha az építés 3–6 perce vagy a 20 GB-os lemez szűk lesz.
- **Kapu a törött commit elé.** A gomb az ág **legfrissebb commitját** élesíti,
  tehát amit felpusholunk, az egy kattintással éles. Ha ez egyszer megégetett
  minket: csak git-címkével (`v4.49.0`) ellátott commitot engedjen a figyelő.
- **Automatikus frissítés.** Nem kérte senki, és egy műhelyben futó app ne
  cserélje magát magától, műszak közben.
