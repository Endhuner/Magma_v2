# ProduktívPro v4 a Dockerben

Ez a leírás a v4-et **az Unraid szerveren, a v3 mellé** teszi ki: külön konténer,
külön port, külön adatkötet. A v3-hoz (`magma_folyamat`) egyetlen parancs sem nyúl.

> **Amit ebből senki nem mért még le.** A Docker-készlet a fejlesztői gépen
> **nem volt lefordítva és nem volt futtatva** — azon a gépen nincs Docker.
> Ami mérve lett: a build-kontextus mérete, hogy a szűkített kontextus lefordul,
> és hogy a képfájl mappaszerkezetéből a szerver production módban elindul.
> Minden, ami a konténer belsejéről szól (Chromium, betűtípusok, sandbox, Caddy),
> **elvárás, nem tapasztalat** — az első éles építésnél ellenőrizni kell.

---

## A készlet fájljai

| Fájl | Mit csinál |
|---|---|
| `Dockerfile` | négylépcsős képfájl: függőségek → build → futtatási függőségek → futtatás |
| `.dockerignore` | a build-kontextus szűrője (476 MB → 2,6 MB) |
| `docker/docker-compose.yml` | a v4 szolgáltatás + a HTTPS-t adó Caddy proxy |
| `docker/Caddyfile` | a proxy konfigja (belső tanúsítvány, SSE-barát) |
| `docker/.env.example` | a kötelező környezeti változók mintája — **titok nélkül** |

---

## 1. Első indítás

```bash
cd docker
cp .env.example .env

# A JWT-titok — enélkül production-ben el sem indul:
openssl rand -hex 48

# Írd be a .env-be: JWT_SECRET, CORS_ORIGIN, SEED_ADMIN_PIN, V4_HTTPS_PORT
nano .env

docker compose up -d --build
docker compose logs -f app
```

A felület ezután: `https://<a-szerver-IP-je>:5443` (vagy amit a `V4_HTTPS_PORT`-ba írtál).

Az első belépés a `SEED_ADMIN_NAME` + `SEED_ADMIN_PIN` párossal megy. **Utána
cseréld le a PIN-t a felületen, és vedd ki a két sort a `.env`-ből** — a bootstrap
csak üres felhasználótáblánál fut le, tehát a továbbiakban csak kockázat.

### A tanúsítvány megbízhatóvá tétele

A Caddy saját belső CA-val írja alá a tanúsítványt, ezért a böngésző először
figyelmeztet. A gyökértanúsítványt egyszer kell a kliensekbe tenni:

```bash
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./produktivpro-v4-ca.crt
```

Ezt a fájlt kell a tabletekre/gépekre megbízhatóként telepíteni (Windows:
„Megbízható legfelső szintű hitelesítésszolgáltatók", Android: Beállítások →
Biztonság → Tanúsítvány telepítése, macOS: Kulcskarika → „Mindig megbízom benne").

Ha a Caddy kötete (`caddy_adat`) elvész, **új CA jön létre**, és a telepítést
meg kell ismételni. Ezért van külön kötete.

### Ha már van fordított proxyd az Unraidon (SWAG / Nginx Proxy Manager)

Akkor a mi Caddynk fölösleges — ne legyen két proxy egymás mögött:

1. a `docker-compose.yml`-ben töröld (vagy kommenteld ki) a teljes `proxy`
   szolgáltatást és a `caddy_adat` / `caddy_config` köteteket;
2. az `app` szolgáltatásnál vedd ki a kommentet a `ports:` blokkról
   (`"${V4_HTTP_PORT:-5480}:5050"`);
3. a meglévő proxyban vegyél fel egy bejegyzést, ami a `https://…`-ról
   a `http://<unraid-IP>:5480`-ra továbbít;
4. a `.env`-ben a `CORS_ORIGIN` **a proxy nyilvános címe** legyen, ne a 5480-as port;
5. a `COOKIE_SECURE=true` **marad** — a böngésző felől HTTPS jön, az számít.

A HTTPS nem elhagyható: a Fastify ebben a projektben nem tud TLS-t, a Secure
cookie-t pedig a böngésző csak titkosított kapcsolaton fogadja el.

---

## 2. Építés amd64-re (a fejlesztői Mac ARM)

A cél x86-64 (Unraid), a fejlesztői gép ARM. A compose `platforms: linux/amd64`
sorral már a jó architektúrát kéri, kézzel ugyanez:

```bash
docker build --platform linux/amd64 -t produktivpro-v4:4.31.0 .
```

**ARM gépen ez emulációval (QEMU) épül, tehát lassú** — az `npm ci` és a
`vite build` sokszorosa lehet a natívnak. Két kimenekülési út:

- **építs magán az Unraidon** (ott natív amd64), vagy
- `docker buildx build --platform linux/amd64 --push …` egy registrybe, és az
  Unraidon csak `pull`.

A képfájl alapja `node:24-bookworm-slim`. **Miért 24 LTS**, és miért nem kisebb:

- a `better-sqlite3` 13 `engines` mezője `>=22`;
- az `apps/api/dist` futásidőben a `@produktivpro/contracts` workspace-csomagot
  importálja, ami **nyers `.ts`-t** exportál — ezt kapcsoló nélkül csak az a Node
  futtatja, amiben a típus-lehántás alapból be van kapcsolva (22.18+ / 24+);
- a 24 az aktív LTS, hosszabb támogatással, mint a 22, és a fejlesztői gép
  25-öséhez ez a legközelebbi LTS.

A pontos javítás-verzió nincs beégetve. Ha rögzíteni akarod:

```bash
docker build --build-arg NODE_IMAGE=node:24.10.0-bookworm-slim -t produktivpro-v4:4.31.0 .
```

---

## 3. Frissítés új verzióra

```bash
cd docker
git pull                      # vagy amivel az új forrást hozod
docker compose build
docker compose up -d
docker compose logs -f app    # a migrációk induláskor futnak le
```

**Frissítés előtt mindig legyen friss mentés** (ld. 5. pont). A séma-migrációk
induláskor automatikusan lefutnak (`MIGRATE_ON_START` alapból `true`), és egy
lefutott migrációt **nem lehet visszafelé görgetni** — a visszaállás útja az
adatmentés visszatöltése, nem a séma visszabontása.

Az indulás után a készenlét egy paranccsal ellenőrizhető:

```bash
docker compose exec app node -e "fetch('http://127.0.0.1:5050/api/v1/ready').then(r=>r.json()).then(d=>console.log(JSON.stringify(d,null,1)))"
```

A `status: "ok"` a cél. A `degraded` nem leállás, de mindig van oka — a `checks`
mezőben ott a konkrét ok (leggyakrabban a PDF-motor vagy a mentési mappa).

---

## 4. Visszaállás az előző verzióra

A képfájlt **verziócímkével** érdemes építeni, mert akkor a visszaállás egy sor:

```bash
docker build --platform linux/amd64 -t produktivpro-v4:4.31.0 .
```

Visszaállás:

```bash
cd docker
# .env:  V4_IMAGE_TAG=4.30.0
docker compose up -d --no-build
```

**Fontos:** a régebbi képfájl a régebbi kódot hozza vissza, az **adatbázis viszont
már az újabb séma szerint áll**. Ha az új verzió migrációt hozott, a visszaállás
önmagában nem elég — a mentést is vissza kell tölteni (5. pont), különben a régi
kód ismeretlen oszlopokkal találkozik.

Ezért: **frissítés előtt mentés, és jegyezd fel, melyik címkéről jössz.**
A meglévő címkék listája: `docker images produktivpro-v4`.

---

## 5. Az adatkötet mentése és visszatöltése

Minden perzisztens állomány egyetlen kötetben van (`produktivpro-v4_adat`,
a konténerben `/data`): a SQLite, a mentések, a `.jwt_secret` és a PDF-archívum.
A képfájlban **nincs adat** — újraépítés nem törli.

Az alkalmazás magától is ment (`BACKUP_ENABLED=true`, alapból napi kétszer),
a `/data/backups` mappába. Az alábbi a kötet **teljes** mentése, a mentések
mentését is beleértve.

### Mentés (a konténer álljon meg a konzisztens másolathoz)

```bash
cd docker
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

```bash
cd docker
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

## 6. Amit tudni kell a konténerről

**Nem-root.** A folyamat a `node` felhasználóként fut. A `/data` a képfájlban
`node:node` tulajdonban van, ezért egy **üres, névvel ellátott kötet** a jó
jogosultságokat örökli. Ha valaha bind-mountra váltanál (`/mnt/user/appdata/...`),
a mappát a gazdagépen kell a megfelelő UID-re állítani, különben a szerver
„nem írható a DATA_DIR" hibával áll meg.

**A Chromium sandboxa bekapcsolva marad.** A nyomtatott HTML a kliens törzséből
jön, tehát nem megbízható tartalom (ezt a `pdfEngine.ts` ki is mondja). A
`--no-sandbox` nem megoldás, hanem a védelem kikapcsolása. Ha a PDF-nyomtatás a
konténerben sandbox-hibával áll le, a helyes sorrend:

1. `docker compose exec app /usr/bin/chromium --headless --dump-dom about:blank`
   — ez megmutatja a konkrét hibát;
2. ha a hiba a user namespace-ekre panaszkodik, a **seccomp-profil** enyhítése a
   megoldás (`security_opt: - seccomp:./chrome-seccomp.json`), nem a sandbox
   kikapcsolása;
3. a PDF nélkül a rendszer működik: a `/ready` degraded lesz, a PDF-végpont pedig
   őszinte 503-at ad. **Ez rosszabb, de nem adatvesztés** — ne siess a
   `--no-sandbox`-szal.

**Betűtípusok.** A felület három betűtípusa (IBM Plex Sans, JetBrains Mono,
Source Serif 4) a lebuildelt `dist`-ből megy a böngészőbe, hálózat nélkül. A
**PDF** viszont a sablon saját `styles` mezőjéből épül, és abban ma egyetlen
`font-family` sincs — ott a konténer fontconfig-alapértelmezése rajzol. Ezért van
a képfájlban `fonts-dejavu-core` és `fonts-liberation`: ezek adják a teljes
magyar ékezetet (`ő`, `ű` is). Ha a nyomtatott szállítólevélen mégis négyzetek
jelennének meg, az a jel, hogy egy sablon olyan betűtípust kér, ami nincs a
képfájlban — vagy tedd be, vagy írd át a sablon `styles` mezőjét.

**Napló.** Konténerenként legfeljebb 3 × 10 MB (`json-file` korlát), tehát a
napló nem tudja megenni a lemezt.

```bash
docker compose logs -f app          # élő napló
docker compose ps                   # állapot + health
```

**Health.** A képfájl 30 másodpercenként hívja a `/api/v1/health`-et (indulásra
40 másodperc türelem). A `docker compose ps` `healthy`/`unhealthy` oszlopában
látszik. Ez az **élet**-jel; az üzemi **készenlét** a `/api/v1/ready` (4. pont).

---

## 7. Amihez ne nyúlj

- A v3 konténeréhez, portjához, köteteihez semmilyen parancs.
- A `docker/.env` fájlhoz gitben: titkot tartalmaz, a `.gitignore` kizárja.
- A `COOKIE_SECURE=true`-hoz: ha ezt kikapcsolod „mert így egyszerűbb", a
  session-cookie titkosítatlan kapcsolaton is elmegy.
