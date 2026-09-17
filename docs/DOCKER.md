# ProduktívPro v4 a Dockerben

Ez a leírás a v4-et **az Unraid szerveren, a v3 mellé** teszi ki: külön konténer,
külön port, külön adatkötet. A HTTPS-t a szerveren már futó **NginxProxyManager**
adja. A v3-hoz (`magma_folyamat`) egyetlen parancs sem nyúl.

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

### Még nincs bizonyítva (az első építésnél dől el)

- **a saját seccomp-profil** — a lenti [Seccomp-próba](#2-seccomp-próba-építés-előtt)
  egy lépésben eldönti;
- a képfájl lefordul-e a szerveren (`docker compose build`);
- a Chromium a konténerben tényleg sandboxszal indul-e (a [4. lépés](#4-építés-és-indítás) ellenőrzése);
- a PDF betűtípusai (a képfájl `fonts-dejavu-core` + `fonts-liberation` csomagjai);
- az NPM-beállítás, főleg az SSE (a [5. lépés](#5-nginxproxymanager) végi próba).

---

## A készlet fájljai

| Fájl | Mit csinál |
|---|---|
| `Dockerfile` | négylépcsős képfájl: függőségek → build → futtatási függőségek → futtatás |
| `.dockerignore` | a build-kontextus szűrője (476 MB → 2,6 MB) |
| `docker/docker-compose.yml` | a v4 szolgáltatás (a gazdagép `5480`-as portján, az NPM mögött) |
| `docker/chromium-seccomp.json` | **célzott seccomp-profil**: a Docker alapprofilja + 2 szabály a Chromium sandboxához |
| `docker/chromium-seccomp.alap.json` | a letöltött, változatlan Docker-alapprofil — ehhez képest `diff`-elhető |
| `docker/chromium-seccomp.md` | a profil pontos különbsége, eredete és indoklása |
| `docker/elozetes-ellenorzes.sh` | csak-olvasó előzetes ellenőrzés a szerveren |
| `docker/.env.example` | a kötelező környezeti változók mintája — **titok nélkül** |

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

# Írd be a .env-be: JWT_SECRET, CORS_ORIGIN, SEED_ADMIN_PIN, (V4_HTTP_PORT)
nano .env
```

- `CORS_ORIGIN` = **az NPM-es https-cím**, pontosan úgy, ahogy a böngészőbe írod
  (pl. `https://produktivpro-v4.otthon`). Nem az `5480`-as port.
- `V4_HTTP_PORT` alapból `5480`. **Nem ütközik a v3-mal**: a `magma_folyamat` a
  `br0` macvlanon **saját IP-n** (`192.168.1.5`) a 80-as porton szolgál, és
  gazdagép-port leképezése nincs. Az előzetes ellenőrző szkript 5. pontja
  (`sh elozetes-ellenorzes.sh 5480`) megmutatja, szabad-e a port.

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
docker compose exec app node -e "fetch('http://127.0.0.1:5050/api/v1/ready').then(r=>r.json()).then(d=>console.log(JSON.stringify(d,null,1)))"
```

---

## 5. NginxProxyManager

A Fastify ebben a projektben nem tud TLS-t, a `COOKIE_SECURE=true` viszont
production-ben kötelező. Secure cookie-t a böngésző csak HTTPS-en fogad el, ezért
az NPM áll a konténer elé.

### 5.1 Proxy Host

Az NPM webfelületén: **Hosts → Proxy Hosts → Add Proxy Host**.

**Details fül:**

| Mező | Érték |
|---|---|
| Domain Names | a v4 neve a helyi hálózaton, pl. `produktivpro-v4.otthon`. A névnek a helyi DNS-ben (router / Pi-hole) **az Unraid IP-jére** kell mutatnia, ahol az NPM hallgat |
| Scheme | `http` |
| Forward Hostname / IP | **az Unraid gazdagép LAN-IP-je** — nem `192.168.1.5` (az a v3), és nem a konténernév (az NPM más Docker-hálózaton van) |
| Forward Port | `5480` (vagy a `V4_HTTP_PORT` értéke) |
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

1. Nyisd meg a `https://produktivpro-v4.otthon`-t: lakat, nincs tanúsítvány-hiba, a
   belépés működik. Ha a belépés „sikeres", de rögtön kidob, a Secure cookie nem
   ragadt meg, vagyis nem HTTPS-en jöttél, vagy a `CORS_ORIGIN` nem egyezik.
2. Böngésző DevTools → **Network** → `events` kérés → **EventStream** fül: 25
   másodpercenként megjelenik egy `: ping` sor. Ha a sorok csak nagy csomagokban
   vagy egyáltalán nem jönnek, a pufferelés él: nézd meg az Advanced blokkot.
3. Két böngészőablak ugyanazzal a listával: az egyikben módosítasz, a másik 1–2
   mp-en belül frissül.

**502 Bad Gateway:** az NPM nem éri el a `<unraid-IP>:5480`-at. Ellenőrizd, hogy a
konténer fut (`docker compose ps`), és hogy az NPM konténere nem a `br0`
macvlanon van-e. Macvlanról a gazdagép saját IP-je alapból nem érhető el (Unraid:
*Settings → Docker → Host access to custom networks*).

---

## 6. Frissítés új verzióra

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

A képfájlt **verziócímkével** érdemes építeni, mert akkor a visszaállás egy sor:

```sh
docker build -t produktivpro-v4:4.31.2 ..
```

Visszaállás:

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
# .env:  V4_IMAGE_TAG=4.31.1
docker compose up -d --no-build
```

**Fontos:** a régebbi képfájl a régebbi kódot hozza vissza, az **adatbázis viszont
már az újabb séma szerint áll**. Ha az új verzió migrációt hozott, a visszaállás
önmagában nem elég — a mentést is vissza kell tölteni (8. pont), különben a régi
kód ismeretlen oszlopokkal találkozik.

Ezért: **frissítés előtt mentés, és jegyezd fel, melyik címkéről jössz.**
A meglévő címkék listája: `docker images produktivpro-v4`.

---

## 8. Az adatkötet mentése és visszatöltése

Minden perzisztens állomány egyetlen kötetben van (`produktivpro-v4_adat`,
a konténerben `/data`): a SQLite, a mentések, a `.jwt_secret` és a PDF-archívum.
A képfájlban **nincs adat** — újraépítés nem törli.

Az alkalmazás magától is ment (`BACKUP_ENABLED=true`, alapból napi kétszer),
a `/data/backups` mappába. Az alábbi a kötet **teljes** mentése, a mentések
mentését is beleértve.

### Mentés (a konténer álljon meg a konzisztens másolathoz)

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose stop app
docker run --rm \
  -v produktivpro-v4_adat:/data:ro \
  -v "$PWD":/mentes \
  alpine tar czf /mentes/v4-adat-$(date +%Y%m%d-%H%M).tar.gz -C /data .
docker compose start app
```

A `.tar.gz` menjen le a szerverről is — egy elromlott lemez a szerveren lévő
mentést is elviszi.

### Visszatöltés

```sh
cd /mnt/user/appdata/produktivpro-v4/docker
docker compose stop app
docker run --rm \
  -v produktivpro-v4_adat:/data \
  -v "$PWD":/mentes \
  alpine sh -c "rm -rf /data/* /data/.[!.]* ; tar xzf /mentes/v4-adat-ÉÉÉÉHHNN-ÓÓPP.tar.gz -C /data"
docker compose start app
docker compose logs -f app
```

A `.jwt_secret` is visszakerül, tehát a belépések is érvényben maradnak.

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
docker build --build-arg NODE_IMAGE=node:24.10.0-bookworm-slim -t produktivpro-v4:4.31.2 ..
```

**Nem-root.** A folyamat a `node` felhasználóként fut. A `/data` a képfájlban
`node:node` tulajdonban van, ezért egy **üres, névvel ellátott kötet** a jó
jogosultságokat örökli. Ha valaha bind-mountra váltanál (`/mnt/user/appdata/...`),
a mappát a gazdagépen kell a megfelelő UID-re állítani, különben a szerver
„nem írható a DATA_DIR" hibával áll meg.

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

**Az `5480`-as port sima HTTP**, és a LAN-ról közvetlenül is elérhető. Belépni
rajta nem lehet (a Secure cookie-t a böngésző HTTP-n eldobja), de a böngészőben
mindig az NPM-es https-címet használd.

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
- A `COOKIE_SECURE=true`-hoz: ha ezt kikapcsolod „mert így egyszerűbb", a
  session-cookie titkosítatlan kapcsolaton is elmegy.
- A `security_opt` sorhoz: az `unconfined` vagy a sor törlése nem „javítás". Az
  első a teljes szűrőt kikapcsolja, a második a Chromium sandboxát töri el.
