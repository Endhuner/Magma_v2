#!/bin/sh
# ---------------------------------------------------------------------------
# ProduktívPro v4 — ELŐZETES ELLENŐRZÉS az Unraid szerveren
#
# MIT CSINÁL: kizárólag OLVAS és próbál. Nem telepít, nem indít szolgáltatást,
# nem módosít semmit, és a futó konténerekhez (köztük a v3 `magma_folyamat`-hoz)
# HOZZÁ SEM NYÚL. Minden próba-konténer `--rm`-mel indul, tehát nyomtalanul
# eltűnik.
#
# MIÉRT KELL: a v4 Docker-készlete meg van írva, de soha nem futott le. Ez a
# szkript azt a néhány dolgot méri le ELŐRE, ami az első építésnél tipikusan
# elhasal — hogy ne egyesével, építésenként derüljenek ki.
#
# HASZNÁLAT (az Unraid termináljában):
#   sh elozetes-ellenorzes.sh
# A teljes kimenetet másold vissza — abból már tudom, mit kell igazítani.
# ---------------------------------------------------------------------------

ALAP_KEP="node:24-bookworm-slim"
# A v4 gazdagép-portja (sima HTTP, az NPM mögött) — a compose V4_HTTP_PORT-ja.
HTTPS_PORT="${1:-5480}"

echo "==========================================================="
echo " ProduktívPro v4 — előzetes ellenőrzés"
echo " idő: $(date '+%Y-%m-%d %H:%M:%S')   gép: $(uname -srm)"
echo "==========================================================="
echo

# --- 1. Docker és Compose -------------------------------------------------
echo "--- 1. Docker és Compose ---"
if command -v docker >/dev/null 2>&1; then
  echo "docker:        $(docker --version 2>&1)"
  echo "szerver:       $(docker info --format '{{.ServerVersion}} | arch: {{.Architecture}} | tároló: {{.Driver}}' 2>&1 | head -1)"
else
  echo 'HIBA: nincs "docker" a PATH-on — innen nem tudunk továbbmenni.'
  exit 1
fi

# A compose KÉT alakban létezhet; a v4 fájlja a modern (plugin) alakot várja.
if docker compose version >/dev/null 2>&1; then
  echo "compose:       $(docker compose version 2>&1) [plugin — EZ KELL]"
  COMPOSE_OK=1
elif command -v docker-compose >/dev/null 2>&1; then
  echo "compose:       $(docker-compose --version 2>&1) [RÉGI, önálló bináris]"
  echo "  FIGYELEM: a régi változat nem ismeri a compose-fájlunk néhány kulcsát."
  COMPOSE_OK=0
else
  echo "compose:       NINCS — a compose-fájl így nem használható, csak kézi `docker run`."
  COMPOSE_OK=0
fi
echo

# --- 2. Az alap-képfájl léte ---------------------------------------------
echo "--- 2. Alap-képfájl: $ALAP_KEP ---"
if docker pull "$ALAP_KEP" >/tmp/pp-pull.log 2>&1; then
  echo "OK — letölthető."
  docker image inspect "$ALAP_KEP" --format '  méret: {{.Size}} bájt | arch: {{.Architecture}}/{{.Os}}' 2>/dev/null
else
  echo "HIBA — nem tölthető le. A napló utolsó sora:"
  tail -2 /tmp/pp-pull.log | sed 's/^/    /'
  echo "  (ilyenkor a Dockerfile NODE_IMAGE argumentumának másik címkét kell adni)"
fi
echo

# --- 3. Chromium az alap-képfájlban --------------------------------------
# A PDF-nyomtatás ezen áll. A `config.ts` a hiányzó Chromiumot INDULÁSI HIBÁNAK
# tekinti, nem degradációnak — ha ez nincs meg, a szerver el sem indul.
echo "--- 3. Chromium-csomag elérhetősége ---"
docker run --rm "$ALAP_KEP" sh -c \
  'apt-get update -qq >/dev/null 2>&1 && apt-cache policy chromium 2>/dev/null | head -3' \
  2>&1 | sed 's/^/  /' || echo "  HIBA: a próba nem futott le."
echo

# --- 4. A Chromium homokozója nem-root felhasználóként --------------------
# EZ A LEGKOCKÁZATOSABB PONT. A Chromium sandboxa jogosulatlan felhasználói
# névteret (user namespace) igényel. Ha a kernel vagy a seccomp-profil tiltja,
# a Chromium nem indul — és emiatt az egész alkalmazás nem jön fel.
echo "--- 4. Jogosulatlan felhasználói névterek (a Chromium sandbox feltétele) ---"
echo "  kernel-korlát: $(cat /proc/sys/user/max_user_namespaces 2>/dev/null || echo 'nem olvasható')"
if [ -f /proc/sys/kernel/unprivileged_userns_clone ]; then
  echo "  unprivileged_userns_clone: $(cat /proc/sys/kernel/unprivileged_userns_clone)"
fi
echo "  ÉLES PRÓBA — nem-root felhasználó névteret nyit a konténerben:"
if docker run --rm --user 1000:1000 "$ALAP_KEP" sh -c 'unshare -U true' >/tmp/pp-uns.log 2>&1; then
  echo "    SIKER — a Chromium sandboxa működni fog."
else
  echo "    ELHASALT — a sandbox így nem indulna. Hibaüzenet:"
  tail -2 /tmp/pp-uns.log | sed 's/^/      /'
  echo "    (megoldás: enyhített seccomp-profil a compose-ban; a --no-sandbox NEM megoldás)"
fi
echo

# --- 5. Hely és portok ----------------------------------------------------
echo "--- 5. Hely és portok ---"
echo "  szabad hely a Docker tárolójának:"
df -h "$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)" 2>/dev/null | tail -1 | sed 's/^/    /'
echo "  a tervezett gazdagép-port ($HTTPS_PORT) foglaltsága:"
# A `grep | sed` csővezeték kimeneti kódja a SED-é volna (mindig 0), ezért a
# találatot előbb változóba gyűjtjük, és azt vizsgáljuk.
if command -v ss >/dev/null 2>&1; then
  PORT_SOR=$(ss -lnt 2>/dev/null | grep -w ":$HTTPS_PORT")
elif command -v netstat >/dev/null 2>&1; then
  PORT_SOR=$(netstat -lnt 2>/dev/null | grep -w ":$HTTPS_PORT")
else
  PORT_SOR=""
  echo "    (nincs ss/netstat — kézzel ellenőrizendő)"
fi
if [ -n "$PORT_SOR" ]; then
  echo "$PORT_SOR" | sed 's/^/    FOGLALT: /'
else
  echo "    szabad"
fi
echo

# --- 6. A v3 érintetlensége ----------------------------------------------
# Csak KIÍRJUK, mi fut — hogy lássuk, mivel kell együtt élnie. Nem nyúlunk hozzá.
echo "--- 6. Ami MOST fut (tájékoztatásul — nem nyúlunk hozzá) ---"
docker ps --format '  {{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}' 2>/dev/null | head -20
echo

echo "==========================================================="
echo " Kész. A TELJES kimenetet másold vissza."
echo "==========================================================="
