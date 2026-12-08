# ProduktívPro v4 a Dockerben

Ez a leírás a v4-et **az Unraid szerveren, a v3 mellé** teszi ki, **a v3
mintájára**: saját IP a `br0` hálózaton (`192.168.1.7`, a v3 a `192.168.1.5`),
gazdagép-port leképezés nélkül, külön konténer, külön adatkönyvtár. A v3-hoz
(`magma_folyamat`) egyetlen parancs sem nyúl.

**A bemásolható parancsok sorrendje: [Létrehozás nulláról](#létrehozás-nulláról--a-teljes-parancssor).**
Az azt követő számozott szakaszok ugyanazt részletezik, az indoklásokkal.

---

## Mi dőlt el, és mi nincs még bizonyítva

A fejlesztői gépen nincs Docker. Az alábbi tényeket a tulajdonos **az Unraid
terminálján mérte** (`docker/elozetes-ellenorzes.sh` és kézi próbák).

### Eldőlt (a szerveren mérve)

| Kérdés | Eredmény |
|---|---|
| Architektúra | `x86_64`, Linux `6.18.38-Unraid` — natív amd64 építés, nincs emuláció |
| Docker | `29.5.3`, tároló: btrfs |
| Compose | `v5.5.0`, **plugin** alak (`docker compose`) — a compose-fájl minden kulcsát ismeri |
| Hely | **7,6 GB szabad** a 20 GB-os Docker-lemezen (takarítás után) |
| Alap-képfájl | `node:24-bookworm-slim` letölthető (amd64/linux, 230 MB) |
| Chromium-csomag | bookwormban elérhető: `152.0.7977.82-1~deb12u1` |
| Kernel: user-névterek | engedélyezve, `max_user_namespaces = 62873` |
| **Ki tiltja a sandboxot?** | `docker run --rm --user 1000:1000 node:24-bookworm-slim sh -c 'unshare -U true'` → alapprofillal **`Operation not permitted`**, `seccomp=unconfined`-dal **siker**. Tehát **kizárólag a Docker alap seccomp-szűrője**, nem a kernel |
| Fordított proxy | **NginxProxyManager már fut** (`jlesage/nginx-proxy-manager`) — saját proxy nem kell |
| v3 | `magma_folyamat` fut, healthy — érinthetetlen |
| `br0` | `driver: macvlan`, alhálózat `192.168.1.0/24`, átjáró `192.168.1.1`; a v3 rajta: `192.168.1.5` |
| **Hoszt-elérés** | **BE van kapcsolva** — a `shim-br0` illesztő létezik a gazdagépen. Tehát a gazdagép és a `bridge`-en lévő NPM is eléri a saját IP-s konténert |
| NginxProxyManager | a **`bridge`** hálózaton van (`172.17.0.3`), nem a `br0`-n — a fenti hoszt-elérés miatt ez megengedett |
| **`192.168.1.6`** | **FOGLALT** (2026-10-29): válaszol a pingre, ARP: `32:a2:fc:8a:e1:35` a `shim-br0`-n. **NEM használható** |

### Még nincs bizonyítva (az első építésnél dől el)

- **a saját seccomp-profil** — a lenti [Seccomp-próba](#2-seccomp-próba-építés-előtt)
  egy lépésben eldönti;
- **a `br0`-s saját IP** — hogy a Docker a `V4_IP`-t (`192.168.1.7`) tényleg
  odaadja a konténernek. A v3 ugyanezen a hálózaton ül saját IP-vel, tehát a
  **módszer** bizonyított; az, hogy a mi compose-fájlunk így kéri, nem. (Hogy
  melyik cím legyen, az **eldőlt és mérve van** — ld. a
  [0. lépést](#0-előzetes-ellenőrzés).)
- a képfájl lefordul-e a szerveren (`docker compose build`), és meddig tart
  (a becsült 5–15 perc **feltevés**, nem mérés);
- a Chromium a konténerben tényleg sandboxszal indul-e (a [4. lépés](#4-építés-és-indítás) ellenőrzése);
- a PDF betűtípusai (a képfájl `fonts-dejavu-core` + `fonts-liberation` csomagjai);
- az NPM-beállítás, főleg az SSE (a [5. lépés](#5-nginxproxymanager) végi próba).

---

## A készlet fájljai

| Fájl | Mit csinál |
|---|---|
| `Dockerfile` | négylépcsős képfájl: függőségek → build → futtatási függőségek → futtatás |
| `.dockerignore` | a build-kontextus szűrője (476 MB → 2,6 MB) |
| `docker/docker-compose.yml` | a v4 szolgáltatás: saját IP a `br0`-n (`192.168.1.7`, 80-as port), gazdagép-port nélkül |
| `docker/chromium-seccomp.json` | **célzott seccomp-profil**: a Docker alapprofilja + 2 szabály a Chromium sandboxához |
| `docker/chromium-seccomp.alap.json` | a letöltött, változatlan Docker-alapprofil — ehhez képest `diff`-elhető |
| `docker/chromium-seccomp.md` | a profil pontos különbsége, eredete és indoklása |
| `docker/elozetes-ellenorzes.sh` | csak-olvasó előzetes ellenőrzés a szerveren |
| `docker/.env.example` | a kötelező környezeti változók mintája — **titok nélkül** |

---

## Létrehozás nulláról — a teljes parancssor

Ez a szakasz a **bemásolható parancsok** sorrendje, a Mac-oldali átvitelről a futó
konténerig. Minden lépésnél ott van, **mi a VÁRT KIMENET** — ha más jön, ne menj
tovább. A *miért*-eket az ezt követő számozott szakaszok tartalmazzák.

A v4 a **v3 mintájára** megy: saját IP a `br0`-n (`192.168.1.7`), gazdagép-port
leképezés nélkül. A v3 (`192.168.1.5`, `magma_folyamat`) **érintetlen** — alább
egyetlen parancs sem nyúl hozzá.

> **Jelölés:** `[MAC]` = a fejlesztői gépen, a repó gyökerében. `[UNRAID]` = az
> Unraid webes termináljában (Terminal ikon a jobb felső sarokban), rootként.

---

### 0. Előzetes ellenőrzés

> **ELŐSZÖR AZ 1. LÉPÉS, HA EZ AZ ELSŐ TELEPÍTÉS.** Az ellenőrző szkript a
> **repóban** van, tehát a szerveren csak a kód átvitele UTÁN létezik. Ha a
> `cd` azt írja, hogy `No such file or directory`, akkor pontosan ez a helyzet:
> menj az [1. lépésre](#1-a-kód-átvitele), majd gyere vissza ide.

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker
sh elozetes-ellenorzes.sh 192.168.1.7 br0
```

(A szkript csak olvas és próbál; `--rm`-es próba-konténereken kívül semmit nem
hagy maga után.)

#### A CÍM: `192.168.1.7` — eldőlt, mérve

| | |
|---|---|
| **A v4 címe** | **`192.168.1.7`** — a tulajdonos döntése, 2026-10-29-én **mérve szabad** |
| Mivel mérve | a fejlesztői gép ugyanezen a LAN-on van (`192.168.1.203`, átjáró `192.168.1.1`), és a `.6`-on **ugyanazt a MAC-et látja** (`32:a2:fc:8a:e1:35`), amit az Unraid — tehát **ugyanaz az L2-szegmens**, a mérés érvényes |
| A `.7` eredménye | ICMP: 4 csomagból 0 válasz. **ARP: `(incomplete)`** — ez az erősebb bizonyíték, mert ARP-ra egy ICMP-t eldobó gépnek is kötelező válaszolnia |
| Ellenpróba | ugyanezzel a módszerrel a `.5` (v3) → `82:54:5d:75:90:40` és a `.6` → `32:a2:fc:8a:e1:35` **azonnal feloldott**, tehát a módszer működik, nem csak hallgat |
| A `.6` | **FOGLALT** — ezért nem azt használjuk. A MAC helyileg kiosztott bitje be van állítva, tehát nem gyári NIC: jó valószínűséggel egy másik konténer vagy VM ezen a szerveren |

**AMI EBBŐL NEM KÖVETKEZIK, és egyetlen hálózati próbából sem tud:** hogy a
router **DHCP-kiosztása** nem tartalmazza-e a `.7`-et. Ha tartalmazza, a cím ma
szabad, de egy jövő héten bekapcsolt laptop megkaphatja — és akkor két gép
verekszik egy címen, ami *mindkettőt* elrontja, és nem a v4-re fog gyanakodni
senki. A fejlesztői gép `.203`-at kapott a `.1`-es routertől 24 órás bérlettel,
ami **valószínűsíti**, hogy a kiosztás a magas sávban van — de ez nem mérés.
**Ezért: a `.7`-et a routerben tartsd fenn** (statikus foglalás vagy a
DHCP-sávból kizárt cím). Ez az egyetlen lépés ebben a telepítésben, amit nem az
Unraidon, hanem a routeren kell elvégezni.

#### Ha egyszer másik címre kell váltani

A cím **NEM egy helyen** van megadva, és ez a leggyakoribb félig-sikeres csere:

| Hol | Melyik üzemmódban |
|---|---|
| `.env` → `V4_IP` | mindig |
| `.env` → `CORS_ORIGIN` | **csak az (a), sima HTTP üzemmódban** — ott a cím a böngészőben látott origó is. Ha ez marad a régin, a konténer elindul, a felület betölt, és a BEJELENTKEZÉS hasal el „nem engedélyezett origin"-nal |
| NPM Proxy Host → *Forward Hostname/IP* | **csak a (b), NPM-HTTPS üzemmódban** — ha itt marad a régi cím: 502 Bad Gateway |

A próbák pedig ezek:

```sh
# [UNRAID] — mi ül a br0-n, és melyik cím válaszol a környéken
docker ps -q | xargs -r docker inspect \
  --format '{{.Name}} | {{range $n,$c := .NetworkSettings.Networks}}{{$n}}={{$c.IPAddress}} {{end}}' \
  | grep br0
echo "--- VM-ek (ha a VM-szolgáltatás be van kapcsolva) ---"
virsh list --all 2>/dev/null || echo "(nincs virsh / nincs VM)"
echo "--- melyik cím válaszol 192.168.1.6-20 között ---"
for i in $(seq 6 20); do
  ping -c 1 -W 1 "192.168.1.$i" >/dev/null 2>&1 \
    && echo "  192.168.1.$i  FOGLALT" \
    || echo "  192.168.1.$i  nem válaszol"
done
```

**A választott cím három feltétele:** a `192.168.1.0/24`-be essen, a router
DHCP-kiosztásán KÍVÜL legyen (ezt csak a routeren lehet megnézni — a ping
hallgatása nem bizonyíték: egy kikapcsolt gép is hallgat), és a fenti lista
szerint ne válaszoljon. Amit választasz, azt a routerben érdemes **fenntartani**
(statikus vagy kizárt címként), hogy a DHCP soha ne adja ki másnak. Ez a cím
megy a `.env` `V4_IP` sorába, és ezzel kell a szkriptet is hívni.

**Várt kimenet — a lényeges sorok:**

| Pont | Várt |
|---|---|
| 1. Docker és Compose | `compose: ... [plugin — EZ KELL]` |
| 2. Alap-képfájl | `OK — letölthető`, `arch: amd64/linux` |
| 3. Chromium-csomag | `Candidate: 152.0...` (nem `(none)`) |
| 4. Névterek | `SIKER — a Chromium sandboxa működni fog` **vagy** `ELHASALT` (ez utóbbi normális az alapprofillal: a 4. lépés saját profilja ezt oldja meg) |
| 5. Hely | legalább **3 GB** szabad (az építés átmenetileg többet eszik, mint a kész képfájl) |
| 7. `br0` | `driver: macvlan` (mérve), az alhálózat tartalmazza a választott címet, és: `... ezen a hálózaton nincs konténerhez kötve`, `nem válaszol`, nincs ARP-bejegyzés |
| 8. Hoszt-elérés | `a "shim-br0" illesztő LÉTEZIK → a beállítás BE van kapcsolva` (már mérve) |

**Ne menj tovább, ha:** a 7. pont szerint a választott cím foglalt (válassz
másikat, és mindenhol azt használd), vagy nincs `br0` nevű hálózat (akkor a neve
más, pl. `br0.3` — azt kell a `.env`-be és a compose-ba írni).

---

### 1. A kód átvitele

A forrás **magán az Unraidon** épül (natív amd64) — a fejlesztői gép ARM.
A nulláról-telepítés az SMB-megosztáson megy át; a Finderben: Ugrás →
Kapcsolódás szerverhez → `smb://<unraid-név-vagy-IP>/appdata`.

Egy KÉSŐBBI frissítésnél az átvitel ugyanez, a szerveren viszont egyetlen
parancs fut ([8. szakasz](#8-frissítés-új-verzióra-és-visszaállás)).

```bash
# [MAC] a repó gyökerében
git log -1 --oneline                       # jegyezd fel, melyik verzió megy át
mkdir -p "/Volumes/appdata/produktivpro-v4"
git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4"
```

**Várt kimenet:** a `git archive` **semmit nem ír ki** — ez a siker. Ellenőrzés:

```bash
# [MAC]
ls -a "/Volumes/appdata/produktivpro-v4/docker"
# várt: .env.example  chromium-seccomp.json  docker-compose.yml  elozetes-ellenorzes.sh  (és a többi)
# A `-a` KELL: a `.env.example` pontjelzéssel kezdődik, azt az `ls` e nélkül
# SOHA nem írja ki — nélküle a fájl átmegy, de úgy látszik, mintha hiányozna.
```

A `git archive` csak a **commitolt** fájlokat viszi: a `node_modules`, a `dist`, a
`./data` és a `docker/.env` **nem** megy át — az utóbbi tehát a szerveren
megmarad, nem írjuk felül a titkokat. Amit nem csinál: a gitből törölt fájlokat
nem törli a megosztásról.

---

### 2. Az adatkönyvtár és a tulajdonjoga

**Ez a leggyakoribb ok, amiért egy konténer nem indul el Unraidon.** A konténer
`uid 1000` (`node`) felhasználóval fut, az új appdata-mappa viszont a gazdagépen
`99:100` (nobody:users) tulajdonban születik.

```sh
# [UNRAID]
mkdir -p /mnt/user/appdata/produktivpro-v4/data
chown -R 1000:1000 /mnt/user/appdata/produktivpro-v4/data
ls -ld /mnt/user/appdata/produktivpro-v4/data
```

**Várt kimenet** (a dátum és a pontos mód eltérhet, a `1000 1000` a lényeg):

```
drwxr-xr-x 2 1000 1000 6 Oct 29 10:00 /mnt/user/appdata/produktivpro-v4/data
```

**Hiba, ha** `99 100` vagy `nobody users` áll ott — akkor a `chown` nem futott le.

---

### 3. A `.env` és a JWT-titok

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker
cp .env.example .env
openssl rand -hex 48
```

**Várt kimenet:** egy 96 karakteres hexa sor, pl.
`3f9a...` — ez megy a `.env` `JWT_SECRET` sorába. (Ha ezt később lecseréled,
mindenki kijelentkezik, de az adat sértetlen.)

```sh
# [UNRAID]
nano .env      # szerkesztés; mentés: Ctrl+O, Enter, kilépés: Ctrl+X
```

**Amit ki kell tölteni:**

| Sor | Érték |
|---|---|
| `JWT_SECRET` | a fenti generált hexa sor |
| `V4_IP` | **már ki van töltve: `192.168.1.7`** (a 0. lépés méréséből). Itt NINCS kommentjel, amit le kellene venni — a `SEED_ADMIN_*`-gal ellentétben. Csak akkor írd át, ha a szkript 7. pontja szerint mégis foglalt |
| `V4_DATA_DIR` | `/mnt/user/appdata/produktivpro-v4/data` |
| `SEED_ADMIN_NAME` / `SEED_ADMIN_PIN` | **vedd le a kommentjelet**, és adj egy 4–8 jegyű PIN-t. Üresen hagyni TILOS: az üres érték érvénytelen, és a szerver MINDEN induláskor elhasal rajta |
| `CORS_ORIGIN` + `COOKIE_SECURE` | **a két üzemmód közül válassz** — lásd mindjárt |

#### A két üzemmód: (a) sima HTTP vagy (b) HTTPS az NPM-mel

A v4 a saját IP-jén **sima HTTP-t** szolgál a `http://192.168.1.7` címen
(a 80-as port megoldását a [9. szakasz](#9-amit-tudni-kell-a-konténerről) „Port" pontja
mondja ki). Innen két út van, és **a `.env` két sora együtt dönt**:

**(a) sima HTTP, pontosan mint a v3** — a `.env`-ben:

```sh
#CORS_ORIGIN=https://produktivpro.ironicon.local
#COOKIE_SECURE=true
CORS_ORIGIN=http://192.168.1.7
COOKIE_SECURE=false
```

- A böngésző közvetlenül a `http://192.168.1.7`-et nyitja. Nincs
  tanúsítvány, nincs NPM, nincs macvlan-elérési kérdés.
- **ÁRA:** a munkamenet-süti és minden adat **titkosítatlanul utazik a helyi
  hálózaton**. Aki a hálózatra (wifire!) fel tud csatlakozni, kiolvashatja a
  sütit, és azzal be tud lépni. Tudatos kompromisszum, nem hiba — a v3 ma így megy.
- A szerver **elindul**, és induláskor egy **napló-figyelmeztetést** ír
  (`COOKIE_SECURE=false production-ben`). A `/api/v1/ready` ettől **nem** lesz
  `degraded`, ott `ok` marad: a készenlét az adatbázist, a migrációkat, az
  admint, az adat- és a mentés-könyvtárat és a PDF-motort nézi, a sütit nem.
  A figyelmeztetés tehát **csak az indulási naplóban** látszik — olvasd el
  egyszer (`docker compose logs --tail 40 app`).

**(b) HTTPS az NginxProxyManagerrel** — ez a `.env.example` alapértéke:

```sh
CORS_ORIGIN=https://produktivpro.ironicon.local
COOKIE_SECURE=true
```

- Az NPM egy **névre** állít ki tanúsítványt, és a `http://192.168.1.7`-re
  továbbít (NPM *Forward Hostname/IP* = `192.168.1.7`, *Forward Port* = `80`).
  A beállítás részletei: [5. szakasz](#5-nginxproxymanager).
- A `CORS_ORIGIN` **az NPM https-címe**, pontosan úgy, ahogy a böngészőbe írod.
- **FELTÉTEL:** az NPM-nek el kell érnie a saját IP-s konténert. Ha az NPM a
  gazdagép `bridge` hálózatán van, ehhez az Unraidon be kell kapcsolni:
  *Settings → Docker → „Host access to custom networks" = Enabled* (a Docker
  leállítását kéri, ami **a v3-at is újraindítja** — ne műhelyidőben). E nélkül
  **502 Bad Gateway**. A 0. lépés 8. pontja megmutatta, hogy ez most be van-e.

**`COOKIE_SECURE=true` + sima HTTP = BELÉPNI SEM LEHET.** A böngésző a `Secure`
sütit nem-HTTPS kapcsolaton **el sem tárolja**: a bejelentkezés „sikerül", aztán a
következő kérésnél azonnal kidob. Ezért tartozik a két sor párban össze.

---

### 4. Seccomp-próba a MI profilunkkal

A Chromium sandboxa jogosulatlan user-névteret nyit, amit a Docker alapprofilja
tilt (ez a szerveren **mérve** van). A megoldás a célzott
`docker/chromium-seccomp.json`. Ez a blokk egy lépésben bizonyít kettőt: a
feltétel teljesül, és a szűrő **nincs** kikapcsolva.

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker
P="$PWD/chromium-seccomp.json"; K=node:24-bookworm-slim
docker run --rm --user 1000:1000 --security-opt seccomp="$P" $K sh -c 'unshare -U true' \
  && echo "1. SIKER" || echo "1. HIBA"
docker run --rm --user 1000:1000 --security-opt seccomp="$P" $K sh -c 'unshare -U -m true' \
  && echo "2. HIBA (túl laza)" || echo "2. TILTVA"
```

**Várt kimenet — pontosan ez a két sor:**

```
1. SIKER
2. TILTVA
```

A teljes, négy próbából álló változat és az eredmények olvasata:
[2. szakasz](#2-seccomp-próba-építés-előtt). **Ne építs, ha az 1. HIBA** vagy a
2. átment — küldd vissza a kimenetet.

---

### 5. Építés és indítás

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose up -d --build

# A most telepített verzió megcímkézése: EZ lesz az, amire egy későbbi
# frissítésről visszaállhatsz (a `latest` címkét minden építés felülírja).
# A verziószámot NE írd be kézzel — az ÁTVITT FORRÁSBÓL olvassuk ki, így soha
# nem csúszik el. (Csak az 1. lépés gazdagép-eszközeit használja, node nélkül.)
VERZIO=$(grep -m1 '"version"' /mnt/user/appdata/produktivpro-v4/apps/api/package.json | cut -d'"' -f4)
echo "verzió: $VERZIO"        # várt: egy x.y.z szám, pl. 4.32.4 — ha ÜRES, ne menj tovább
docker tag produktivpro-v4:latest produktivpro-v4:"$VERZIO"
```

**Az első építés 5–15 perc** (FELTEVÉS: nem mértük; `npm ci` kétszer, egy Vite- és
egy tsc-build, plusz a Chromium-csomag apt-ből — kb. 400 MB letöltés). Nem fagyott
le: a kimenet lépcsőnként halad. A későbbi építések a gyorsítótárból pár percesek.

**Várt kimenet a végén:**

```
 ✔ Container produktivpro-v4  Started
```

Majd:

```sh
# [UNRAID]
docker compose ps
```

**Várt:** egy sor, `produktivpro-v4`, státusz `Up ... (health: starting)`, és
40–60 másodperc múlva `Up ... (healthy)`. A `PORTS` oszlop **üres** — ez így
helyes: saját IP-n nincs gazdagép-port.

**Ha `Restarting` vagy `Exited`:** `docker compose logs app` — és a
[9. lépés](#9-hibaelhárítás-az-első-indításnál) táblája.

---

### 6. Ellenőrzés

Mind a négy parancs a konténeren **BELÜLRŐL** hív (`127.0.0.1`). Ez szándékos: a
gazdagép a saját IP-s konténert alapból nem éri el, tehát a gazdagépről `curl`-lel
akkor sem jönne válasz, ha minden rendben van.

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker

# a) napló — az utolsó 40 sor
docker compose logs --tail 40 app

# b) a seccomp-profil tényleg rajta van (NEM unconfined, NEM üres)
docker inspect produktivpro-v4 --format '{{json .HostConfig.SecurityOpt}}' | cut -c1-60

# c) a szűrő él a folyamaton
docker compose exec app grep '^Seccomp:' /proc/1/status

# d) élet-jel
docker compose exec app node -e "fetch('http://127.0.0.1/api/v1/health').then(r=>r.text()).then(console.log)"

# e) készenlét — ez a részletes
docker compose exec app node -e "fetch('http://127.0.0.1/api/v1/ready').then(r=>r.json()).then(d=>console.log(JSON.stringify(d,null,1)))"

# f) a Chromium sandboxszal elindul-e (a PDF-nyomtatás ezen áll)
docker compose exec app sh -c 'chromium --headless --disable-gpu --dump-dom about:blank >/dev/null 2>/tmp/cr.log && echo OK || { echo HIBA; grep -i sandbox /tmp/cr.log; }'

# g) a konténer tényleg a tervezett IP-t kapta
docker inspect produktivpro-v4 --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'
```

**Várt kimenet:**

| | Várt |
|---|---|
| a) | a végén `szerver figyel`-szerű sor; `[auth] JWT-titok` figyelmeztetés rendben van. **Hiba:** bármilyen `errors` + azonnali leállás |
| b) | `["seccomp={\"defaultAction\":\"SCMP_ACT_ERRNO\"` — a `\"` jelek a docker írásmódja, **nem** hiba. **Hiba:** `[]`, `null` vagy `unconfined` |
| c) | `Seccomp: 2` (a `0` azt jelentené: nincs szűrő) |
| d) | `{"status":"ok", ...}` |
| e) | `"status": "ok"` — **mindkét üzemmódban** (a `COOKIE_SECURE=false` nem degradál, csak az indulási naplóban figyelmeztet). Ha `"degraded"`: olvasd el a `checks` mezőt, az megmondja, melyik ellenőrzés bukott |
| f) | `OK`, és **nincs** „No usable sandbox" |
| g) | `192.168.1.7` |

Ha a hoszt-elérés be van kapcsolva (0. lépés, 8. pont), **ráadásként** a
gazdagépről is próbálható: `curl -sS http://192.168.1.7/api/v1/health`.
Ha ez időtúllépéssel elhal, de a d) pont `ok`-ot ad, akkor **nem az alkalmazás a
hibás**, hanem a macvlan-elérés.

---

### 7. Az első belépés

A cím attól függ, melyik üzemmódot választottad a 3. lépésben:

- **(a)** `http://192.168.1.7`
- **(b)** az NPM https-címe (pl. `https://produktivpro.ironicon.local`)

Belépés: a `.env`-ben megadott `SEED_ADMIN_NAME` + `SEED_ADMIN_PIN`. A bootstrap
**csak üres felhasználótáblánál** fut le, tehát ez egyszeri alkalom.

**Amit RÖGTÖN a belépés után:**

1. **Cseréld le az admin PIN-t a felületen.** A `.env`-ben lévő PIN
   titkosítatlan szövegként a lemezen van.
2. Utána **vedd ki a `.env`-ből** a `SEED_ADMIN_NAME` és `SEED_ADMIN_PIN` sorokat
   (kommentezd ki), és `docker compose up -d`. Innentől a két sor csak kockázat:
   ha az adatbázis valaha kiürülne, visszahozná a régi PIN-t.
3. Ellenőrizd a **PDF-nyomtatást** egy valódi szállítólevéllel. A 6. f) pont csak
   azt bizonyítja, hogy a Chromium elindul — azt nem, hogy a nyomtatott oldalon jó
   a magyar ékezet (`ő`, `ű`). Ha négyzetek jönnek, a betűtípus hiányzik, nem a
   sandbox a baj.
4. Ellenőrizd az **élő frissítést**: két böngészőablak ugyanazzal a listával, az
   egyikben módosíts. (b) üzemmódban ehhez az NPM-ben kell az SSE-pufferelés
   kikapcsolása — [5.3 szakasz](#53-advanced-fül-az-sse-pufferelésének-kikapcsolása).
5. Nézd meg, hogy a **mentés** elkészült-e (alapból napi kétszer):
   `ls -l /mnt/user/appdata/produktivpro-v4/data/backups`.

---

### 8. Frissítés új verzióra, és visszaállás

**A megszokott út egy gomb: Beállítások → Frissítés → „Frissítés élesítése".**
A lap megmutatja, mi fut, mi van a GitHubon, és mely commitok kerülnek be. A gomb
mögött a `frissito` konténer áll (8.0): lehúzza a kért commitot, ellenőrzi, hogy
az ág őse-e, és lefuttatja ugyanazt a `docker/frissites.sh`-t, amit alább kézzel
is lehet — címkéz, épít, ment, cserél, ellenőriz. Az app maga semmilyen új jogot
nem kap; a miért: `apps/api/src/routes/frissites.ts` fejléce. A terv:
`docs/superpowers/specs/2026-12-02-egygombos-frissites-design.md`.

#### 8.0 A figyelő beüzemelése — EGYSZER

**A gombot hozó verziót (v4.49.x) még a kézi úton (8.1) kell kivinni** — a
figyelő addig nem létezik a szerveren. Utána:

Minden parancs külön blokkban áll, hogy egyenként bemásolható legyen.

1. **[MAC]** csak olvasó deploy key a repóhoz — készítés, majd bejegyzés a
   GitHubon:

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/produktivpro-v4-deploy -N "" -C "produktivpro-v4-frissito"
   ```

   ```bash
   gh repo deploy-key add ~/.ssh/produktivpro-v4-deploy.pub --repo Endhuner/Magma_v2 --title "produktivpro-v4-frissito"
   ```

   A `gh` `--allow-write` NÉLKÜL csak olvasó kulcsot jegyez be — **írási jogot ne
   adj neki**. (`gh` nélkül: a `.pub` fájl tartalma a GitHubon a repó →
   Settings → Deploy keys → Add deploy key alá, az „Allow write access"
   kikapcsolva.) A deploy key nem jár le, és egyetlen repóra szól — egy
   személyes tokennel ellentétben.

2. **[MAC]** a privát kulcs a szerverre, a megosztáson át — **a repó mappáján
   KÍVÜLRE**: a figyelő `git clean -fd`-je a repó mappájából mindent elvisz, ami
   nincs a gitben, egy ott hagyott kulcsot is.

   Ha a megosztás nincs felcsatolva (`ls /Volumes` nem mutat `appdata`-t):

   ```bash
   open "smb://ironicon.local/appdata"
   ```

   ```bash
   mkdir -p "/Volumes/appdata/produktivpro-v4-frissito" && cp ~/.ssh/produktivpro-v4-deploy "/Volumes/appdata/produktivpro-v4-frissito/deploy_key"
   ```

3. **[UNRAID]** a jogosultság (az SMB-n átment fájl mindenki számára olvasható
   lenne, és az `ssh` az ilyen kulcsot elutasítja):

   ```sh
   chown root:root /mnt/user/appdata/produktivpro-v4-frissito/deploy_key && chmod 600 /mnt/user/appdata/produktivpro-v4-frissito/deploy_key
   ```

   A `docker/frissito.sh` futtatási jogával **nem kell törődni**: a konténer
   `sh`-val indítja (v4.49.2 óta), mert az SMB-n átment fájl futtatási joga nem
   garantált. **Ha a szerveren v4.49.0 vagy v4.49.1 van**, ott még közvetlenül
   indul — akkor előbb:
   `chmod +x /mnt/user/appdata/produktivpro-v4/docker/frissito.sh`.

4. **[UNRAID]** indítás, és a napló végignézése — itt látszik, ahogy a mappát
   git-klónná alakítja:

   ```sh
   cd /mnt/user/appdata/produktivpro-v4/docker && docker compose up -d --build frissito
   ```

   ```sh
   docker logs -f produktivpro-v4-frissito
   ```

   **Várt kimenet:** `A mappa még nem git-klón — átalakítás…`, majd
   `Klón kész: <commit>`. (Ctrl+C-vel kilépsz a naplóból; a figyelő fut tovább.) A `reset --hard` az adathoz és a `docker/.env`-hez
   **nem nyúl** (mindkettő `.gitignore`-olt), a gitből törölt holt fájlokat
   viszont elviszi.

5. A felületen: **Beállítások → Frissítés** — fél percen belül a „Most fut"
   sorban a futó verzió és az ág látszik. A `.env`-be új sor **nem kötelező**: a figyelő
   változóinak alapértéke van (a listájuk a `docker/.env.example` végén).

**Honnan látszik, hogy van új verzió:** a menüben pötty jelzi — csukott
menünél a „Beállítások" sorában, kinyitva a „Frissítés" menüponton. Csak admin
látja (a végpont is csak adminnak válaszol), és legfeljebb öt perc késéssel
jelenik meg. **Magától semmi nem települ** — a pötty hír, nem művelet.

**Ha a figyelő nem fut**, a lap piros sávval mondja ki, és a gomb nem tud
dolgozni — a kézi út (8.1) ettől függetlenül mindig működik.

#### 8.1 Kézi út — ha a gomb nem elérhető

Két lépés, SSH nélkül.

1. **[MAC]** a forrás átvitele — a Finderben felcsatolva `smb://ironicon.local/appdata`,
   a repó gyökeréből. Az utolsó sor a megosztáson lévő verziót írja ki; ha nem az
   új szám jön, a második lépés értelmetlen:

   ```bash
   test -d /Volumes/appdata && git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4" && grep '"version"' "/Volumes/appdata/produktivpro-v4/apps/api/package.json"
   ```

   Ez a helyi `HEAD`-et viszi. Többen dolgozunk a repón, a helyi mappa
   lemaradhat vagy más ágon állhat — ha **pontosan azt** akarod kivinni, ami a
   GitHubon van, a `HEAD` helyett `origin/v4-vaz` megy, friss `fetch` után:

   ```bash
   test -d /Volumes/appdata && git fetch origin && git archive --format=tar origin/v4-vaz | tar -x -C "/Volumes/appdata/produktivpro-v4" && grep '"version"' "/Volumes/appdata/produktivpro-v4/apps/api/package.json"
   ```

2. **[UNRAID]** a webes terminálban (jobbra fent a `>_` ikon), **miután az 1. végzett**:

   ```sh
   bash /mnt/user/appdata/produktivpro-v4/docker/frissites.sh
   ```

A script megcímkézi a leváltandó képfájlt (az építés ELŐTT), felépíti az újat,
**miközben a régi konténer még szolgál**, majd mentés után cserél — a leállás
pár másodperc, és ha az építés elbukik, a régi verzió fut tovább érintetlenül.
A végén megmondja, tényleg az új verzió válaszol-e. Ha a másolás még tart
(`.smbdelete*` a mappában), vagy a forrás ugyanaz, ami fut, előbb megáll.

A lenti kézi parancssor ugyanezt teszi lépésenként — **tartalék**, ha a script
valamiért nem futtatható.

```bash
# [MAC] az új commit átvitele — ugyanaz, mint az 1. lépés
git log -1 --oneline
git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4"
```

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker

# 1. A MOST FUTÓ verzió száma — ezzel címkézzük meg a leváltandó képfájlt
docker compose exec app node -e "fetch('http://127.0.0.1/api/v1/health').then(r=>r.json()).then(d=>console.log(d.version))"

# 2. MENTÉS ELŐBB — a migrációkat nem lehet visszafelé görgetni
docker compose stop app
mkdir -p /mnt/user/appdata/produktivpro-v4-mentesek
tar czf /mnt/user/appdata/produktivpro-v4-mentesek/v4-adat-$(date +%Y%m%d-%H%M).tar.gz \
  -C /mnt/user/appdata/produktivpro-v4/data .

# 3. a LEVÁLTANDÓ képfájl megcímkézése — MÉG AZ ÉPÍTÉS ELŐTT.
#    (A `latest` címkét az építés felülírja: ha utána címkézel, a címke az ÚJ
#    képfájlra kerül, a leváltott pedig név nélkül marad, és nincs mire
#    visszaállni.) A VERZIO az 1. pontban kiírt szám.
docker tag produktivpro-v4:latest produktivpro-v4:VERZIO
docker images produktivpro-v4

# 4. építés és indítás
docker compose build
docker compose up -d
docker compose logs -f app       # a migrációk induláskor futnak le
```

**Várt kimenet:** az 1. pont egy verziószámot ír ki (pl. `4.32.1`); a 3. pont után
a `docker images` listájában ott van a `latest` **és** az a verziószám; a naplóban
a migrációk sorai, majd a szokásos indulás. Utána a 6. lépés e) pontja `ok`-ot ad.

**Visszaállás az előzőre:**

```sh
# [UNRAID]
cd /mnt/user/appdata/produktivpro-v4/docker
docker images produktivpro-v4            # a meglévő címkék
nano .env                                # V4_IMAGE_TAG=<a FENTI listában szereplő címke>
docker compose up -d --no-build
```

Csak olyan címkére lehet visszaállni, amit korábban **te magad** adtál az
5. lépésben vagy a fenti 3. pontban. Ha a `docker images` csak `latest`-et mutat,
nincs mire visszaállni: a `--no-build` ilyenkor `pull access denied`-del megáll
(a Dockernek nincs honnan letöltenie, a képfájl csak itt épül).

**Fontos:** a régebbi képfájl a régebbi **kódot** hozza vissza, az adatbázis
viszont már az újabb **séma** szerint áll. Ha az új verzió migrációt hozott, a
visszaállás önmagában nem elég — a mentést is vissza kell tölteni:

```sh
# [UNRAID]  VISSZATÖLTÉS — a meglévő adatot FELÜLÍRJA
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose stop app
cd /mnt/user/appdata/produktivpro-v4/data
rm -rf ./* ./.[!.]*
tar xzf /mnt/user/appdata/produktivpro-v4-mentesek/v4-adat-ÉÉÉÉHHNN-ÓÓPP.tar.gz -C .
chown -R 1000:1000 /mnt/user/appdata/produktivpro-v4/data
cd /mnt/user/appdata/produktivpro-v4/docker && docker compose start app
```

A belépések csak akkor maradnak érvényben, ha a `docker/.env` `JWT_SECRET`
sora UGYANAZ, mint a mentés idején — a titok **nem** az adatmappában van, ld. a
[8. szakaszt](#8-az-adat-mentése-és-visszatöltése). A `.tar.gz` menjen le a
szerverről is — egy elromlott lemez a szerveren lévő mentést is elviszi.

---

### 9. Hibaelhárítás az első indításnál

| Amit látsz | Mi az oka | A javítás |
|---|---|---|
| `docker compose ps` → `Restarting`, a naplóban **„a DATA_DIR nem írható"** vagy `EACCES /data` | a 2. lépés `chown`-ja kimaradt, vagy a mappa `99:100` tulajdonban van | `chown -R 1000:1000 /mnt/user/appdata/produktivpro-v4/data`, majd `docker compose up -d` |
| a konténer el sem indul, a naplóban **„SEED_ADMIN_PIN érvénytelen"** | a `.env`-ben ott a `SEED_ADMIN_PIN=` sor, **üres értékkel**. Az üres érték nem „nincs megadva", hanem érvénytelen (mérve) | írj be egy 4–8 jegyű számot, **vagy** kommentezd ki a sort teljesen |
| `docker compose up` → **„network br0 declared as external, but could not be found"** | a hálózat neve nem `br0` (VLAN esetén `br0.3`), vagy nincs létrehozva | `docker network ls` → a tényleges nevet írd a `docker-compose.yml` `networks:` blokkjába (két helyen: a szolgáltatásnál és a fájl végén) |
| `up -d` → **„Address already in use"** vagy a `V4_IP`-n (`192.168.1.7`) más gép válaszol | a `V4_IP` foglalt | a 0. lépés 7. pontja megmutatja, mi ül rajta; válassz másik szabad címet, és írd át a `.env` `V4_IP`-jét **és** a `CORS_ORIGIN`-t |
| a belépés „sikerül", aztán **azonnal kidob** | `COOKIE_SECURE=true`, de sima HTTP-n jöttél (vagy a `CORS_ORIGIN` nem **pontosan** az a cím, amit a böngészőbe írtál — a port is számít) | vagy a (b) utat vidd végig (NPM + https), vagy állj át az (a)-ra: `COOKIE_SECURE=false` + `CORS_ORIGIN=http://192.168.1.7` |
| az NPM-es cím **502 Bad Gateway** | az NPM nem éri el a saját IP-s konténert (macvlan) | *Settings → Docker → „Host access to custom networks" = Enabled* (a Docker leállítását kéri, a v3-at is újraindítja), **vagy** tedd az NPM-et is a `br0`-ra saját IP-vel, **vagy** válaszd az (a) utat |
| `up -d` → **„invalid argument"** / a sysctl nevét tartalmazó hiba | az Unraid Dockere nem engedi a `net.ipv4.ip_unprivileged_port_start` sysctlt ezen a hálózaton (NEM MÉRTÜK, hogy engedi-e) | TARTALÉK: vedd ki a `sysctls:` blokkot, a `PORT`-ot állítsd vissza `5050`-re, és a cím újra `http://192.168.1.7:5050`. Ha a port nélküli cím kell, a másik út a `setcap`: a Dockerfile futtatási lépcsőjébe `libcap2-bin`, majd `setcap cap_net_bind_service=+ep /usr/local/bin/node` — ez a `node` binárisnak adja meg a kis portokat, minden felhasználó számára |
| a PDF-nyomtatás 503, a naplóban **„No usable sandbox"** | a seccomp-profil nem jutott érvényre | 6. b)–c) pont. **Ne** nyúlj a `--no-sandbox`-hoz, az `unconfined`-hoz, a `SYS_ADMIN`-hoz — küldd vissza a kimenetet |
| az építés **„no space left on device"**-szal áll meg | a Docker-lemez megtelt (7,6 GB volt szabad) | `docker system df`, majd `docker builder prune`. A **más** képfájlokhoz (v3, tir3) ne nyúlj: az `image prune -a` azokat is elvinné |

---

## 1. A kód átvitele a helyi megosztáson

Git-távoli nincs. A forrás a helyi hálózaton, az Unraid-megosztáson megy át, és
**magán az Unraidon épül** (natív amd64).

A Macen csatold fel a megosztást (Finder → Ugrás → Kapcsolódás szerverhez →
`smb://<unraid-név-vagy-IP>/appdata`), majd a repó gyökeréből:

```bash
# CSAK a gitben lévő fájlok mennek át: node_modules, data/, dist/ és a .env NEM.
mkdir -p "/Volumes/appdata/produktivpro-v4"
git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4"
```

Miért `git archive`, és nem a mappa bemásolása:

- a `./data` (a helyi próbaadatbázis) és a `node_modules` (476 MB) **nem kerül
  át** — a képfájl úgyis tisztán, `npm ci`-vel épít;
- pontosan az a verzió megy át, ami commitolva van (`git log -1` mutatja, melyik);
- a szerveren lévő `docker/.env` **megmarad**: nincs a gitben, tehát a kicsomagolás
  nem írja felül.

Egy dolgot nem csinál: **a gitből törölt fájlokat nem törli** a megosztásról.
Ha egy verzió fájlt töröl (a v4.31.2 például a `docker/Caddyfile`-t), az ott marad
halott fájlként. Ártalmatlan, de ha tiszta mappát akarsz, töröld kézzel.

A szerveren a mappa: `/mnt/user/appdata/produktivpro-v4`.

### 1.1 Az adatkönyvtár és a tulajdonjoga — EGYSZER, az első indítás előtt

Az adat **csatolt könyvtárban** él (nem Docker-kötetben), hogy az Unraid
appdata-mentése is lássa. Ide kerül a SQLite-adatbázis, a napi mentések és a
munkamenet-titok — a képfájl üres, minden adat itt van.

> **Ez a leggyakoribb ok, amiért egy konténer nem indul el Unraidon.** A konténer
> az `uid 1000` (`node`) felhasználóval fut, az újonnan létrehozott appdata-mappa
> viszont a gazdagépen `99:100` (nobody:users). Ha a tulajdonos nem stimmel, a
> szerver „a DATA_DIR nem írható" hibával **el sem indul**.

```sh
mkdir -p /mnt/user/appdata/produktivpro-v4/data
chown -R 1000:1000 /mnt/user/appdata/produktivpro-v4/data
ls -ld /mnt/user/appdata/produktivpro-v4/data      # várt: drwxr-xr-x ... 1000 1000
```

A `docker/.env`-ben ennek a mappának az útvonala a `V4_DATA_DIR`. Ha kimarad, a
compose **szándékosan hibával megáll** — nem indítunk el konténert „valahova"
mentett adattal.

Fordítva **nem** csináljuk (a konténert állítani `99:100`-ra, ahogy az Unraidon
szokás): a Chromium nyomtatáskor a saját `/home/node` könyvtárába ír, azt a
képfájl a `node` felhasználónak adta, és egy uid-csere ott törne el — némán, csak
az első nyomtatásnál.

---

## 2. Seccomp-próba (építés előtt)

A Chromium sandboxa jogosulatlan user-névteret nyit, amit a Docker alapprofilja
tilt (mérve, ld. fent). A megoldás a **célzott** `docker/chromium-seccomp.json`.
Nem megoldás a `--no-sandbox`, a `seccomp=unconfined`, a `--cap-add SYS_ADMIN` és
a `privileged`. A pontos különbség: `docker/chromium-seccomp.md`.

Ez a blokk az Unraid terminálján egy lépésben bizonyít két dolgot: **a sandbox
feltétele teljesül**, és **a szűrő nincs kikapcsolva**. Semmit nem telepít, minden
próba-konténer `--rm`, a v3-hoz nem nyúl.

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
P="$PWD/chromium-seccomp.json"; K=node:24-bookworm-slim
echo "1. PRÓBA  saját profil, unshare -U   (várt: SIKER)"
docker run --rm --user 1000:1000 --security-opt seccomp="$P" $K sh -c 'unshare -U true' \
  && echo "   SIKER — a Chromium sandboxa névteret nyithat" || echo "   HIBA — a profil nem engedi a user-névteret"
echo "2. ELLENPRÓBA  saját profil, unshare -U -m   (várt: TILTVA)"
docker run --rm --user 1000:1000 --security-opt seccomp="$P" $K sh -c 'unshare -U -m true' \
  && echo "   HIBA — átment, a szűrő túl laza" || echo "   TILTVA — a szűrő él"
echo "3. ALAPPROFIL  unshare -U -m   (várt: TILTVA)"
docker run --rm --user 1000:1000 $K sh -c 'unshare -U -m true' \
  && echo "   váratlan: átment" || echo "   TILTVA — ugyanúgy, mint a mienk"
echo "4. KALIBRÁCIÓ  unconfined, unshare -U -m   (várt: SIKER — csak mérés, NEM megoldás)"
docker run --rm --user 1000:1000 --security-opt seccomp=unconfined $K sh -c 'unshare -U -m true' \
  && echo "   SIKER — a 2. pont tehát a seccompon bukott, a profil NEM unconfined" \
  || echo "   HIBA — a kernel is tiltja, így a 2. pont nem bizonyít"
```

**Mit jelent az eredmény:**

- **1. SIKER + 2. TILTVA + 4. SIKER** → rendben. A profil engedi a user-névteret,
  és a 2. hívást, amit az `unconfined` átenged, a mi szűrőnk tiltja. Tehát a
  szűrő él.
- **1. HIBA** → a profil nem jutott érvényre (rossz útvonal? a `$P` abszolút
  kell legyen), vagy a kernel/Docker másként viselkedik. **Ne építs**, küldd vissza
  a kimenetet.
- **2. átment** → a profil túl laza. **Ne használd.**

Miért épp `unshare -U -m` az ellenpróba: ugyanaz az `unshare` hívás, csak a user-
mellé **mount-névteret** is kér. A kernel ezt jogosulatlan felhasználónak megengedi
(a 4. pont méri), az alapprofil és a mi profilunk viszont egyaránt tiltja: a mi
`unshare`-szabályunk kizárólag a pontosan `CLONE_NEWUSER` argumentumot engedi át.

---

## 3. A `.env` kitöltése

```bash
cd /mnt/user/appdata/produktivpro-v4/docker
cp .env.example .env

# A JWT-titok — enélkül production-ben el sem indul:
openssl rand -hex 48

# Írd be a .env-be: JWT_SECRET, V4_IP, V4_DATA_DIR, SEED_ADMIN_PIN,
#                   CORS_ORIGIN + COOKIE_SECURE (a kettő PÁRBAN — ld. lent)
nano .env
```

- `CORS_ORIGIN` **és** `COOKIE_SECURE` együtt dönti el az üzemmódot. A két út
  pontos leírása, az árukkal együtt: [a 3. lépés](#a-két-üzemmód-a-sima-http-vagy-b-https-az-npm-mel).
  Röviden: **(b)** `https://<npm-név>` + `COOKIE_SECURE=true`, vagy **(a)**
  `http://192.168.1.7` + `COOKIE_SECURE=false`. A `true` és a sima HTTP
  együtt azt jelenti, hogy **belépni sem lehet**.
- `V4_IP` alapból `192.168.1.7`. **Nem ütközik a v3-mal**: a `magma_folyamat` a
  `br0` macvlanon a `192.168.1.5`-ön ül, és gazdagép-portot egyik sem foglal. Az
  előzetes ellenőrző szkript 7. pontja (`sh elozetes-ellenorzes.sh 192.168.1.7`)
  megmutatja, szabad-e a cím.
- `V4_DATA_DIR` = `/mnt/user/appdata/produktivpro-v4/data` — e nélkül a compose
  szándékosan hibával megáll.

Az első belépés a `SEED_ADMIN_NAME` + `SEED_ADMIN_PIN` párossal megy. **Utána
cseréld le a PIN-t a felületen, és vedd ki a két sort a `.env`-ből** — a bootstrap
csak üres felhasználótáblánál fut le, tehát a továbbiakban csak kockázat.

---

## 4. Építés és indítás

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose up -d --build
docker compose logs -f app
```

A seccomp-profilt a compose a **compose-fájl mappájához** képest oldja fel
(`security_opt: - seccomp=./chromium-seccomp.json`), tehát a `docker` mappából
indítva jó.

**Indulás utáni ellenőrzés** — a profil tényleg a konténeren van, és a Chromium
sandboxszal indul:

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
# a) a konténer a MI profilunkat kapta. Várt kimenet-eleje, a \" jelekkel együtt
#    (a docker így írja ki, ez NEM hiba):  ["seccomp={\"defaultAction\":\"SCMP_ACT_ERRNO\"
#    Hiba, ha üres ([] vagy null), vagy ha "seccomp=unconfined" áll benne.
docker inspect produktivpro-v4 --format '{{json .HostConfig.SecurityOpt}}' | cut -c1-60
# b) a szűrő él a folyamaton (várt: "Seccomp: 2" — a 0 azt jelentené: nincs szűrő)
docker compose exec app grep '^Seccomp:' /proc/1/status
# c) a Chromium sandboxszal elindul (várt: OK, és NINCS „No usable sandbox")
docker compose exec app sh -c 'chromium --headless --disable-gpu --dump-dom about:blank >/dev/null 2>/tmp/cr.log && echo OK || { echo HIBA; grep -i sandbox /tmp/cr.log; }'
# d) készenlét (a cél: "status": "ok")
docker compose exec app node -e "fetch('http://127.0.0.1/api/v1/ready').then(r=>r.json()).then(d=>console.log(JSON.stringify(d,null,1)))"
```

---

## 5. NginxProxyManager

Ez a szakasz **csak a (b) úthoz** kell; az (a) (sima HTTP, mint a v3) úton hagyd
ki. A Fastify ebben a projektben nem tud TLS-t, a `COOKIE_SECURE=true` pedig a
**(b) úton kötelező** (a két üzemmód: [3. lépés](#a-két-üzemmód-a-sima-http-vagy-b-https-az-npm-mel)).
Secure cookie-t a böngésző csak HTTPS-en fogad el, ezért az NPM áll a konténer elé.

### 5.1 Proxy Host

Az NPM webfelületén: **Hosts → Proxy Hosts → Add Proxy Host**.

**Details fül:**

| Mező | Érték |
|---|---|
| Domain Names | a v4 neve a helyi hálózaton, pl. `produktivpro.ironicon.local`. A névnek a helyi DNS-ben (router / Pi-hole) **az Unraid IP-jére** kell mutatnia, ahol az NPM hallgat |
| Scheme | `http` |
| Forward Hostname / IP | **`192.168.1.7`** — a v4 konténer SAJÁT IP-je a `br0`-n (a `V4_IP`). Nem a gazdagép IP-je, nem `192.168.1.5` (az a v3), és nem a konténernév (az NPM más Docker-hálózaton van) |
| Forward Port | `80` — a konténeren belüli port (a `PORT`): ld. a [9. szakasz](#9-amit-tudni-kell-a-konténerről) „Port" pontját |
| Cache Assets | ki |
| Block Common Exploits | be |
| Websockets Support | ki — az SSE nem websocket, ez nem segít rajta |

### 5.2 A https-tanúsítvány

**SSL fül:**

- **SSL Certificate** — a tulajdonos **belső nevet vagy IP-t** választott, tehát a
  **Custom** út a miénk:

  1. Készíts tanúsítványt a belső névre (a legegyszerűbb a `mkcert`: létrehoz egy
     saját hitelesítőt, és arra állít ki tanúsítványt) — vagy használd a meglévő
     belső hitelesítőtöket, ha van.
  2. *SSL Certificates → Add SSL Certificate → Custom*, és töltsd fel a
     tanúsítványt és a kulcsot.
  3. **A hitelesítő gyökértanúsítványát minden kliensre telepíteni kell**, különben
     a böngésző minden megnyitásnál figyelmeztet:
     - Windows: „Megbízható legfelső szintű hitelesítésszolgáltatók" tároló
     - Android (a műhelyi tabletek): Beállítások → Biztonság → Tanúsítvány telepítése
     - macOS: Kulcskarika → a tanúsítványra kattintva „Mindig megbízom benne"

  > **IP-címre kiállított tanúsítvány**: nem minden eszköz fogadja el. Ha a
  > tabletek hibát adnak, adj a szervernek belső **nevet** (a routeren vagy a
  > kliensek `hosts` fájljában), és arra állítsd ki a tanúsítványt — a név minden
  > eszközön működik.

  **Alternatíva, ha egyszer lesz saját domain:** *Let's Encrypt* **DNS-challenge**-dzsel
  (a „Use a DNS Challenge" kapcsoló, a DNS-szolgáltatód API-kulcsával) belső,
  internetről nem elérhető gépre is kiállít tanúsítványt — és akkor a kliensekre
  semmit nem kell telepíteni. A `CORS_ORIGIN`-t ilyenkor át kell írni az új címre.
- **Force SSL:** be.
- **HTTP/2 Support:** be.
- **HSTS:** csak akkor, ha a tanúsítvány már biztosan jó. A HSTS-t a böngésző
  megjegyzi, és hibás tanúsítványnál nem enged tovább.

### 5.3 Advanced fül: az SSE pufferelésének kikapcsolása

Az alkalmazás a `/api/v1/events`-en **Server-Sent Events** folyamot küld. Az nginx
alapból **puffereli** a választ, így az események csak akkor érnének a böngészőbe,
amikor megtelik a puffer vagy lezárul a kapcsolat. Az élő frissítés ettől meghal.

Az **Advanced** fül *Custom Nginx Configuration* mezőjébe másold be szó szerint:

```nginx
location /api/v1/events {
    proxy_pass         $forward_scheme://$server:$port$request_uri;
    proxy_http_version 1.1;
    proxy_set_header   Connection "";
    proxy_set_header   Host $host;
    proxy_set_header   X-Forwarded-Scheme $x_forwarded_scheme;
    proxy_set_header   X-Forwarded-Proto $x_forwarded_proto;
    proxy_set_header   X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header   X-Real-IP $remote_addr;
    proxy_buffering    off;
    proxy_cache        off;
    gzip               off;
    proxy_read_timeout 1h;
}
```

| Direktíva | Miért |
|---|---|
| `location /api/v1/events` | csak az SSE-útvonalra vonatkozik; a többi kérés az NPM saját `location /`-ján megy, pufferelve, ahogy eddig |
| `proxy_pass $forward_scheme://$server:$port$request_uri` | a három változót az NPM a Details fülből állítja be a `server` blokkban, tehát az IP/port nincs kétszer beírva |
| `proxy_buffering off` | **ez a lényeg**: minden esemény azonnal továbbmegy |
| `proxy_cache off` | a folyam soha ne kerüljön gyorsítótárba |
| `gzip off` | a tömörítés maga is pufferel |
| `proxy_http_version 1.1` + `Connection ""` | tartós kapcsolat a konténer felé, `Connection: close` fejléc nélkül |
| `proxy_read_timeout 1h` | az NPM alapértéke 90 s. Az alkalmazás 25 mp-enként pinget küld, tehát ez csak tartalék, hogy egy lassú ping ne bontsa a folyamot |
| `proxy_set_header …` | egy `location`-ben megadott `proxy_set_header` felülírja a külső szintekét, ezért a szokásos fejléceket itt újra meg kell adni |

Két megjegyzés:

- Az alkalmazás az SSE-válaszon **maga is küld `X-Accel-Buffering: no`** fejlécet
  (`apps/api/src/routes/events.ts`), amit az nginx figyelembe vesz. A fenti blokk
  ennek a kifejezett, fejléctől független párja.
- Ha a Proxy Hosthoz **Access List**-et teszel, az az NPM `location /`-jára
  vonatkozik, erre a blokkra nem. Az SSE-végpont ettől nem nyílik ki: belépés
  nélkül 401-et ad.

**Save** után a Proxy Host állapota **Online** legyen. Ha **Offline**, akkor az
nginx elutasította a konfigurációt (elgépelés az Advanced mezőben). Az NPM
naplójában ott a sor.

### 5.4 Próba

1. Nyisd meg a `https://produktivpro.ironicon.local`-t: lakat, nincs tanúsítvány-hiba, a
   belépés működik. Ha a belépés „sikeres", de rögtön kidob, a Secure cookie nem
   ragadt meg, vagyis nem HTTPS-en jöttél, vagy a `CORS_ORIGIN` nem egyezik.
2. Böngésző DevTools → **Network** → `events` kérés → **EventStream** fül: 25
   másodpercenként megjelenik egy `: ping` sor. Ha a sorok csak nagy csomagokban
   vagy egyáltalán nem jönnek, a pufferelés él: nézd meg az Advanced blokkot.
3. Két böngészőablak ugyanazzal a listával: az egyikben módosítasz, a másik 1–2
   mp-en belül frissül.

**502 Bad Gateway:** az NPM nem éri el a `192.168.1.7`-et. Ez a saját IP-s
(macvlan) felállás **legvalószínűbb első hibája**. Ellenőrizd:

1. fut-e a konténer (`docker compose ps` → `healthy`), és belülről válaszol-e
   (a [6. lépés](#6-ellenőrzés) d) pontja). Ha igen, nem az alkalmazás a hibás;
2. **melyik hálózaton van az NPM** —
   `docker inspect <npm-konténer> --format '{{json .NetworkSettings.Networks}}'`.
   Ha `bridge`-en van, akkor a macvlanos `192.168.1.7`-ot alapból **nem látja**;
3. a megoldás ekkor: *Settings → Docker → „Host access to custom networks" =
   Enabled* (a Docker leállítását kéri, ami **a v3-at is újraindítja** — ne
   műhelyidőben), **vagy** tedd az NPM-et is a `br0`-ra saját IP-vel, **vagy**
   hagyd el a proxyt, és menj sima HTTP-vel, ahogy a v3
   ([(a) üzemmód](#a-két-üzemmód-a-sima-http-vagy-b-https-az-npm-mel)).

---

## 6. Frissítés új verzióra

**A megszokott út a felület gombja** — Beállítások → Frissítés; a beüzemelése a
fenti 8.0 pontban. Az alábbi parancssor a **tartalék**, lépésenként.

```sh
# a Macen: az új commit átvitele (1. pont)
git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4"

# az Unraidon:
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose build
docker compose up -d
docker compose logs -f app    # a migrációk induláskor futnak le
```

**Frissítés előtt mindig legyen friss mentés** (ld. 8. pont). A séma-migrációk
induláskor automatikusan lefutnak (`MIGRATE_ON_START` alapból `true`), és egy
lefutott migrációt **nem lehet visszafelé görgetni** — a visszaállás útja az
adatmentés visszatöltése, nem a séma visszabontása.

Ha a frissítés a `chromium-seccomp.json`-t is érinti, futtasd újra a
[Seccomp-próbát](#2-seccomp-próba-építés-előtt). A profil a konténer
létrehozásakor töltődik be, tehát az `up -d` újra létrehozza a konténert, ha a
profil változott. Ha kétséges: `docker compose up -d --force-recreate app`.

A készenlét a 4. pont d) parancsával ellenőrizhető. A `status: "ok"` a cél. A
`degraded` nem leállás, de mindig van oka: a `checks` mezőben ott a konkrét ok
(leggyakrabban a PDF-motor vagy a mentési mappa).

### Hely

A Docker-lemezen **7,6 GB** szabad (mérve, takarítás után). A fő fogyasztó a
képfájl és az építési gyorsítótár, ami minden `build`-del nő. Időnként:

```sh
docker system df              # mi mennyit foglal
docker builder prune          # az építési gyorsítótár — a futó konténereket nem érinti
docker image ls produktivpro-v4
```

A régi `produktivpro-v4` címkéket csak akkor töröld, ha nem akarsz rájuk
visszaállni (7. pont). **Más képfájlokhoz (v3, tir3, …) ne nyúlj** — az
`image prune -a` a nem futó konténerek képfájljait is elviszi.

---

## 7. Visszaállás az előző verzióra

A leváltandó képfájlt **verziócímkével** kell ellátni, **még az építés előtt** —
akkor a visszaállás egy sor. A `latest` címkét minden építés felülírja, ezért a
címkézés sorrendje nem mindegy:

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
# A MOST FUTÓ verzió száma kell ide — és ezt NEM a forrásból kell venni, mert
# azt az előző lépésben épp felülírtad az ÚJ verzióval. A futó szám a
# `/api/v1/health` `version` mezője (7. pont), és a felület bal alsó sarka.
# Szándékosan ÜRESEN hagyva: üres értékkel a docker hangosan elhasal
# („invalid reference format"), nem pedig hamis címkét gyárt.
VERZIO_ELOTTE=                                      # <- ide a most futó verzió
docker tag produktivpro-v4:latest produktivpro-v4:"$VERZIO_ELOTTE"
docker compose build                                # csak EZUTÁN
```

Visszaállás:

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
docker images produktivpro-v4            # mely címkék vannak meg
# .env:  V4_IMAGE_TAG=  <- a FENTI `docker images` listájában szereplő címke
docker compose up -d --no-build
```

**Fontos:** a régebbi képfájl a régebbi kódot hozza vissza, az **adatbázis viszont
már az újabb séma szerint áll**. Ha az új verzió migrációt hozott, a visszaállás
önmagában nem elég — a mentést is vissza kell tölteni (8. pont), különben a régi
kód ismeretlen oszlopokkal találkozik.

Ezért: **frissítés előtt mentés, és jegyezd fel, melyik címkéről jössz.**
A meglévő címkék listája: `docker images produktivpro-v4`.

---

## 8. Az adat mentése és visszatöltése

Minden perzisztens ADAT **egyetlen gazdagép-mappában** van
(`/mnt/user/appdata/produktivpro-v4/data`, a konténerben `/data`): a SQLite, a
mentések és a PDF-archívum. A képfájlban **nincs adat** — újraépítés nem törli.
Mivel ez az Unraid appdata-mappája, a beépített appdata-mentés is látja.

> **A MUNKAMENET-TITOK NEM EBBEN A MAPPÁBAN VAN.** A `config.ts`
> `resolveJwtSecret()` production-ben **kizárólag a `JWT_SECRET` környezeti
> változóból** veszi a titkot; a `${DATA_DIR}/.jwt_secret` fájl **csak dev/test
> módban** jön létre, production-ben a szerver hozzá sem nyúl (`config.ts`:
> „Production: KIZÁRÓLAG env-ből — a fájl-fallback elfedné a hiányzó titkot").
> Vagyis a titok egyetlen példánya a **`docker/.env`** fájlban van, ami **nincs
> a gitben** (a `git archive` nem viszi) és **nincs az adatmappában sem**.
> Ha elveszik, az adat sértetlen, de **új titkot kell generálni, és mindenki
> kijelentkezik**. Ezért a lenti mentés a `docker/.env`-et IS becsomagolja,
> külön néven.

Az alkalmazás magától is ment (`BACKUP_ENABLED=true`, alapból napi kétszer),
a `/data/backups` mappába. Az alábbi a **teljes** mentés, a mentések mentését is
beleértve. Csatolt könyvtár, tehát nem kell hozzá segéd-konténer: sima `tar`.

### Mentés (a konténer álljon meg a konzisztens másolathoz)

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose stop app
# Az ADAT mellé a `.env` is kell: abban van a JWT_SECRET, ami NEM az
# adatmappában él. Külön néven (`docker-env`) megy be, hogy a visszatöltés ne
# írja felül vakon a szerver telepítésfüggő értékeit (V4_IP, CORS_ORIGIN).
cp /mnt/user/appdata/produktivpro-v4/docker/.env \
   /mnt/user/appdata/produktivpro-v4/docker-env
mkdir -p /mnt/user/appdata/produktivpro-v4-mentesek
tar czf /mnt/user/appdata/produktivpro-v4-mentesek/v4-adat-$(date +%Y%m%d-%H%M).tar.gz \
  -C /mnt/user/appdata/produktivpro-v4 docker-env \
  -C /mnt/user/appdata/produktivpro-v4/data .
rm -f /mnt/user/appdata/produktivpro-v4/docker-env
docker compose start app
ls -lh /mnt/user/appdata/produktivpro-v4-mentesek/v4-adat-*.tar.gz      # várt: nem nulla méretű fájl
```

A `.tar.gz` **a produktivpro-v4 mappán KÍVÜL** készül, különben a következő
mentés a sajátjába csomagolná bele magát. És menjen le a szerverről is — egy
elromlott lemez a szerveren lévő mentést is elviszi.

**Minden v4-mentés egy mappában van:** `/mnt/user/appdata/produktivpro-v4-mentesek/`. A frissítés
(a gombos és a kézi `frissites.sh` is) a csere előtt ugyanide ment. A **v4.49.0
előtti** mentések a `/mnt/user/appdata/v4-adat-*.tar.gz` fájlok — azok a régi
helyükön maradtak; egy ilyen visszatöltésénél a lenti parancsban azt az
útvonalat kell megadni.

### Visszatöltés

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose stop app
cd /mnt/user/appdata/produktivpro-v4/data
rm -rf ./* ./.[!.]*                            # a meglévő adat ELVESZIK
# A `--exclude=docker-env` KELL: az archívum a munkamenet-titkot is tartalmazza
# (ld. a szakasz elején), és annak az ADATMAPPÁBAN semmi keresnivalója.
tar xzf /mnt/user/appdata/produktivpro-v4-mentesek/v4-adat-ÉÉÉÉHHNN-ÓÓPP.tar.gz -C . --exclude=docker-env
chown -R 1000:1000 /mnt/user/appdata/produktivpro-v4/data
cd /mnt/user/appdata/produktivpro-v4/docker && docker compose start app
docker compose logs -f app
```

A `chown` azért van benne, mert a `tar` a gazdagépen rootként futott: a
visszatöltött fájlok tulajdonosa különben `root` lenne, és a konténer (uid 1000)
nem tudna írni.

**A belépések akkor maradnak érvényben, ha a `docker/.env` `JWT_SECRET` sora is
ugyanaz.** A titok nem az adatmappában él, hanem a `.env`-ben, és a fenti
visszatöltés azt szándékosan NEM írja vissza — mert a `.env` telepítésfüggő
értékeket is tartalmaz (`V4_IP`, `CORS_ORIGIN`), amiket vakon felülírni rosszabb
lenne. Ha a `docker/.env` is elveszett, a titkot az archívumból **kibontás
nélkül** lehet kiolvasni, és kézzel visszaírni:

```sh
tar xzOf /mnt/user/appdata/produktivpro-v4-mentesek/v4-adat-ÉÉÉÉHHNN-ÓÓPP.tar.gz docker-env | grep '^JWT_SECRET='
```

**Várt kimenet:** egyetlen `JWT_SECRET=...` sor. Ezt kell a `docker/.env`-be
beírni (a `V4_IP`-t és a `CORS_ORIGIN`-t viszont a MOSTANI telepítés szerint
töltsd ki, ne az archívumból).

---

## 9. Amit tudni kell a konténerről

**Architektúra.** A szerver x86-64, és a képfájl magán az Unraidon épül, tehát
natívan. A compose `platforms: linux/amd64` sora ezt rögzíti. ARM-os Macen ugyanez
QEMU-emulációval épülne, sokszor lassabban: ezért megy a forrás a megosztásra, és
nem a kész képfájl.

A képfájl alapja `node:24-bookworm-slim` (a szerveren letölthető, mérve). **Miért
24 LTS**, és miért nem kisebb:

- a `better-sqlite3` 13 `engines` mezője `>=22`;
- az `apps/api/dist` futásidőben a `@produktivpro/contracts` workspace-csomagot
  importálja, ami **nyers `.ts`-t** exportál — ezt kapcsoló nélkül csak az a Node
  futtatja, amiben a típus-lehántás alapból be van kapcsolva (22.18+ / 24+);
- a 24 az aktív LTS, hosszabb támogatással, mint a 22.

A pontos javítás-verzió nincs beégetve. Ha rögzíteni akarod:

```sh
docker build --build-arg NODE_IMAGE=node:24.10.0-bookworm-slim -t produktivpro-v4:node-24.10.0 ..
```

**Nem-root.** A folyamat a `node` felhasználóként fut (uid 1000). Az adat
**csatolt könyvtárban** (bind mount) van, nem Docker-kötetben, ezért a
jogosultságot a képfájl NEM tudja megadni: a gazdagép-mappát kell `1000:1000`-re
állítani ([2. lépés](#2-az-adatkönyvtár-és-a-tulajdonjoga)), különben a szerver
„nem írható a DATA_DIR" hibával áll meg. (Egy üres, névvel ellátott kötet örökölte
volna a képfájl `node:node` tulajdonát — de akkor az Unraid appdata-mentése nem
látná az adatot, ezért nem azt választottuk.)

**A Chromium sandboxa bekapcsolva marad.** A nyomtatott HTML a kliens törzséből
jön, tehát nem megbízható tartalom (ezt a `pdfEngine.ts` ki is mondja). A
sandboxhoz szükséges user-névteret a **célzott** `docker/chromium-seccomp.json`
engedi (2. pont). Ha a PDF-nyomtatás mégis sandbox-hibával áll le:

1. futtasd a 4. pont a)–c) ellenőrzését: ott látszik, hogy a profil rajta van-e,
   és mi a Chromium konkrét hibája;
2. **ne** nyúlj a `--no-sandbox`-hoz, az `unconfined`-hoz, a `SYS_ADMIN`-hoz vagy a
   `privileged`-hez. Küldd vissza a kimenetet, és a profilt a konkrét hívásra kell
   szűkíteni vagy bővíteni (`docker/chromium-seccomp.md` „Frissítés");
3. a `cap_drop: ALL` **eltörné** a sandboxot: a Chromium a `/proc/self/fdinfo`-ba
   `chroot`-ol, amit a profil a `CAP_SYS_CHROOT` mögött enged;
4. a PDF nélkül a rendszer működik: a `/ready` degraded lesz, a PDF-végpont pedig
   őszinte 503-at ad. **Ez rosszabb, de nem adatvesztés.**

**Betűtípusok.** A felület három betűtípusa (IBM Plex Sans, JetBrains Mono,
Source Serif 4) a lebuildelt `dist`-ből megy a böngészőbe, hálózat nélkül. A
**PDF** viszont a sablon saját `styles` mezőjéből épül, és abban ma egyetlen
`font-family` sincs — ott a konténer fontconfig-alapértelmezése rajzol. Ezért van
a képfájlban `fonts-dejavu-core` és `fonts-liberation`: ezek adják a teljes
magyar ékezetet (`ő`, `ű` is). Ha a nyomtatott szállítólevélen mégis négyzetek
jelennének meg, az a jel, hogy egy sablon olyan betűtípust kér, ami nincs a
képfájlban — vagy tedd be, vagy írd át a sablon `styles` mezőjét.

**Hálózat: saját IP a `br0`-n, mint a v3.** A konténer a `192.168.1.7`-ot kapja
(`V4_IP`), gazdagép-port leképezés **nincs**. Két következménye van:

- a LAN-ról közvetlenül elérhető (`http://192.168.1.7`), semmilyen Unraid-
  porttal nem ütközik;
- a **gazdagép** viszont alapból **nem** éri el (macvlan — Unraid: *Settings →
  Docker → „Host access to custom networks"*). Ezért hív minden ellenőrzésünk
  `docker compose exec`-kel, a konténeren belülről, és ezért lehet 502 az NPM-es
  út, ha az NPM a `bridge`-en van.

**Port: `80`, mint a v3-ban — és hogyan lehet az.** A folyamat nem-root
felhasználóként fut (`USER node`, uid 1000), és 1024 alatti portot alapból csak
root vagy `CAP_NET_BIND_SERVICE` nyithat. Három út volt: rootként futtatni az
egész alkalmazást, `setcap`-pel képességet adni a `node` binárisnak, vagy a
`net.ipv4.ip_unprivileged_port_start=0` sysctl. **A harmadik lett**, mert ez a
HÁLÓZATI NÉVTÉRRE szól: kizárólag ebben a konténerben hat, se a gazdagépre, se
a v3-ra, se más konténerre nincs hatása — nem ad képességet, és nem futtat
semmit rootként. Egy sor a compose-ban, és a visszavétele is egy sor. Ennek
köszönhetően a cím `http://192.168.1.7`, **port nélkül**. (Korábban 5050 volt,
és a dokumentáció azt írta, hogy a 80 ára nem éri meg a hasznát — a tulajdonos
döntése felülírta ezt, és a namespace-elt sysctl a legkisebb árú út hozzá.)

**A 80-as port sima HTTP.** `COOKIE_SECURE=true` mellett közvetlenül rajta **belépni
sem lehet** (a böngésző a Secure sütit HTTP-n el sem tárolja) — akkor a böngésző
mindig az NPM https-címét kapja. Ha a sima HTTP-s **(a) üzemmód** megy
(`COOKIE_SECURE=false`), akkor ez az egyetlen cím, és a süti titkosítatlanul
utazik: a két út összevetése [a 3. lépésnél](#a-két-üzemmód-a-sima-http-vagy-b-https-az-npm-mel).

**Napló.** Konténerenként legfeljebb 3 × 10 MB (`json-file` korlát), tehát a
napló nem tudja megenni a lemezt.

```sh
docker compose logs -f app          # élő napló
docker compose ps                   # állapot + health
```

**Health.** A képfájl 30 másodpercenként hívja a `/api/v1/health`-et (indulásra
40 másodperc türelem). A `docker compose ps` `healthy`/`unhealthy` oszlopában
látszik. Ez az **élet**-jel; az üzemi **készenlét** a `/api/v1/ready` (4. pont d).

---

## 10. Amihez ne nyúlj

- A v3 konténeréhez (`magma_folyamat`), portjához, köteteihez semmilyen parancs.
- A `docker/.env` fájlhoz gitben: titkot tartalmaz, a `.gitignore` kizárja.
- A `COOKIE_SECURE`-hoz **félvállról**. Két jogos üzemmód van, és mindkettőnek
  megvan az ára (ld. [a 3. lépés](#a-két-üzemmód-a-sima-http-vagy-b-https-az-npm-mel)):
  `true` + NPM-es HTTPS, vagy `false` + sima HTTP, ahol a munkamenet-süti
  **titkosítatlanul utazik a LAN-on**. Amit nem szabad: `true`-t hagyni sima
  HTTP-s címmel (akkor belépni sem lehet), vagy `false`-ra állítani azért, hogy
  egy *más* okból nem működő bejelentkezés „elinduljon".
- A `V4_IP`-hez a v3 címével (`192.168.1.5`): az a `magma_folyamat`.
- A `security_opt` sorhoz: az `unconfined` vagy a sor törlése nem „javítás". Az
  első a teljes szűrőt kikapcsolja, a második a Chromium sandboxát töri el.
