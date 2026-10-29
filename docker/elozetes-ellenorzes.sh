#!/bin/sh
# ---------------------------------------------------------------------------
# ProduktívPro v4 — ELŐZETES ELLENŐRZÉS az Unraid szerveren
#
# MIT CSINÁL: olvas és próbál. Nem telepít szolgáltatást, nem indít szervert, és
# a futó konténerekhez (köztük a v3 `magma_folyamat`-hoz) HOZZÁ SEM NYÚL. Minden
# próba-konténer `--rm`-mel indul, tehát nyomtalanul eltűnik.
#
# AMIT MÉGIS MEGVÁLTOZTAT — szó szerint, hogy rootként is tudd, mire mondasz igent:
#   1. `docker pull node:24-bookworm-slim` — LETÖLTI az alap-képfájlt a Docker
#      lemezére, kb. 230 MB. Ez marad is: az építésnek amúgy is kell. Figyelj a
#      helyre: a 20 GB-os Docker-lemezen 7,6 GB volt szabad (mérve).
#   2. a 3. pont a próba-konténerben `apt-get update`-et futtat — ez a KONTÉNERBEN
#      ír, és a `--rm` miatt a konténerrel együtt eltűnik.
#   3. `/tmp/pp-pull.log` — a letöltés naplója, a gazdagép /tmp-jében.
# Ezen a háromon kívül semmit. Az adatbázisokhoz, a v3-hoz, a hálózati
# beállításokhoz és az Unraid konfigurációjához NEM nyúl.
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
# A v4 SAJÁT IP-je a br0-n — a compose V4_IP-je. 1. argumentumként felülírható:
#   sh elozetes-ellenorzes.sh 192.168.1.9 br0
# Az alapérték a 192.168.1.7: ez a tulajdonos döntése, és 2026-10-29-én mérve
# SZABAD volt (se ICMP, se ARP). A korábban tervezett .6 FOGLALT — oda ne.
# Üres 1. argumentummal (`sh ... "" br0`) a 7. pont címellenőrzése kimarad,
# a többi hat pont lefut.
V4_IP="${1-192.168.1.7}"
# A br0 hálózat neve (VLAN esetén pl. br0.3). 2. argumentumként felülírható.
BR_HALO="${2:-br0}"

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
  # Egyszeres idézőjel: a `docker run` itt SZÖVEG. Kettős idézőjelben a
  # visszapipák között a shell PARANCSKÉNT futtatná (mérve: a docker a
  # használati szövegét a stderr-re önti, 125-tel kilép, a behelyettesített
  # érték üres) — egy csak-olvasónak hirdetett szkriptben ez nem fordulhat elő.
  echo 'compose:       NINCS — a compose-fájl így nem használható, csak kézi "docker run".'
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

# --- 5. Hely --------------------------------------------------------------
# GAZDAGÉP-PORTOT nem ellenőrzünk: a v4 a v3 mintájára SAJÁT IP-t kap a br0-n,
# `ports:` leképezés nélkül — nincs mivel ütköznie. A port helyett az IP a
# szűk erőforrás, azt a 7. pont vizsgálja.
echo "--- 5. Hely ---"
echo "  szabad hely a Docker tárolójának:"
df -h "$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)" 2>/dev/null | tail -1 | sed 's/^/    /'
echo

# --- 6. A v3 érintetlensége ----------------------------------------------
# Csak KIÍRJUK, mi fut — hogy lássuk, mivel kell együtt élnie. Nem nyúlunk hozzá.
echo "--- 6. Ami MOST fut (tájékoztatásul — nem nyúlunk hozzá) ---"
docker ps --format '  {{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}' 2>/dev/null | head -20
echo

# --- 7. A br0 hálózat és a tervezett IP ----------------------------------
# A v4 a v3 mintájára SAJÁT IP-t kap a br0-n. Három dolog kell hozzá: legyen
# br0 hálózat, legyen ismert az alhálózata/átjárója, és legyen SZABAD a cím.
if [ -z "$V4_IP" ]; then
  echo "--- 7. A $BR_HALO hálózat (cím nélkül) ---"
  echo "  NINCS CÍM MEGADVA — a címellenőrzés kimarad."
  echo "  Add meg 1. argumentumként:  sh $0 <a-választott-IP> $BR_HALO"
else
  echo "--- 7. A $BR_HALO hálózat és a tervezett IP ($V4_IP) ---"
fi
if docker network inspect "$BR_HALO" >/dev/null 2>&1; then
  echo "  a hálózat létezik. Illesztőprogram, alhálózat, átjáró:"
  docker network inspect "$BR_HALO" --format \
    '    driver: {{.Driver}} | szülő-NIC: {{index .Options "parent"}}
    alhálózat: {{range .IPAM.Config}}{{.Subnet}} | átjáró: {{.Gateway}} | IP-tartomány: {{if .IPRange}}{{.IPRange}}{{else}}(nincs szűkítve){{end}}{{end}}' 2>&1
  if [ -n "$V4_IP" ]; then
    echo "  VÁRT: driver = macvlan vagy ipvlan; az alhálózat tartalmazza a $V4_IP-t."
  else
    echo "  VÁRT: driver = macvlan vagy ipvlan; a választott cím ebbe az alhálózatba essen."
  fi
  echo
  echo "  a $BR_HALO-n MOST kiosztott címek (konténer → IP):"
  # A hálózaton lévő konténerek és címeik — ebben kell szabadnak lennie a $V4_IP-nek.
  docker network inspect "$BR_HALO" --format \
    '{{range .Containers}}    {{.Name}} → {{.IPv4Address}}
{{end}}' 2>/dev/null | grep -v '^[[:space:]]*$' || echo "    (egy konténer sincs rajta)"
  # Pontosan a mi címünk szerepel-e már valakinél.
  if [ -z "$V4_IP" ]; then
    echo "    (cím nélkül nincs mit ellenőrizni — a fenti listából válassz szabadot)"
  elif docker network inspect "$BR_HALO" --format '{{range .Containers}}{{.IPv4Address}} {{end}}' 2>/dev/null \
       | tr ' ' '\n' | cut -d/ -f1 | grep -qx "$V4_IP"; then
    echo "    HIBA: a $V4_IP-t MÁR HASZNÁLJA egy konténer (ld. a listát) — válassz másikat."
  else
    echo "    a $V4_IP ezen a hálózaton nincs konténerhez kötve — jó jel."
  fi
else
  echo "  HIBA: nincs \"$BR_HALO\" nevű Docker-hálózat. A meglévők:"
  docker network ls --format '    {{.Name}} | {{.Driver}} | {{.Scope}}' 2>/dev/null
  echo "  (az Unraid a felületen gyártja: Settings → Docker; VLAN esetén a neve br0.<id>)"
fi
echo
if [ -n "$V4_IP" ]; then
echo "  ÉL-E MÁS A $V4_IP-N A HÁLÓZATON? (nem csak Dockerben — bármilyen gép)"
# A ping egy ellenpróba: ha VÁLASZ jön, a cím FOGLALT. Ha nem jön, az NEM
# bizonyítja, hogy szabad (egy alvó gép vagy egy tűzfal is hallgat) — ezért
# nézzük az ARP-táblát is, és ezért kell a routerben fenntartani a címet.
if ping -c 2 -W 2 "$V4_IP" >/dev/null 2>&1; then
  echo "    VÁLASZOL — a cím FOGLALT, NE ezt használd."
else
  echo "    nem válaszol — valószínűleg szabad (de egy alvó gép is hallgat)."
fi
# AZ ARP ÉRTELMEZÉSE — ez a finom pont, és korábban EL VOLT ROMOLVA.
# A FENTI ping maga is létrehoz egy ARP-bejegyzést: ha senki nem válaszolt,
# FAILED (ip neigh) vagy (incomplete) (arp) állapotban. Vagyis a bejegyzés
# PUSZTA LÉTE semmit nem jelent — kizárólag a FELOLDOTT MAC-cím jelent
# foglaltságot. A régi felirat („ha van, valaki nemrég használta") ezért egy
# mérve SZABAD címet foglaltnak mutatott volna. Most a kettőt szétválasztjuk.
if ! command -v ip >/dev/null 2>&1 && ! command -v arp >/dev/null 2>&1; then
  echo "  ARP: nincs ip/arp eszköz — ezt a próbát NEM tudom elvégezni."
else
  echo "  ARP: FELOLDOTT MAC = FOGLALT; FAILED/(incomplete) = senki nem válaszolt."
  ARP_SOR=$({ ip neigh show "$V4_IP" 2>/dev/null || arp -n "$V4_IP" 2>/dev/null; } | head -1)
  if [ -z "$ARP_SOR" ]; then
    echo "    nincs bejegyzés — senki nem válaszolt (jó jel)"
  elif echo "$ARP_SOR" | grep -qiE 'FAILED|INCOMPLETE|no entry'; then
    echo "    $ARP_SOR"
    echo "    -> senki nem válaszolt az ARP-kérésre (JÓ JEL)"
  else
    echo "    $ARP_SOR"
    echo "    -> FELOLDOTT MAC: a címen VAN valami a hálózaton — NE ezt használd."
  fi
fi
fi
echo

# --- 8. „Host access to custom networks" ---------------------------------
# Ez dönti el, hogy a GAZDAGÉP (és a bridge-en lévő NginxProxyManager) eléri-e
# a saját IP-s konténert. Unraid: Settings → Docker → Host access to custom
# networks. Bekapcsolva az Unraid egy shim-illesztőt húz fel a hoszt oldalán.
echo "--- 8. Eléri-e a GAZDAGÉP a saját IP-s konténereket? ---"
# Az illesztő neve verziótól függ: az Unraid „shim-br0"-t húz fel, de a fordított
# „br0-shim" alak is előfordul — ezért MINDKETTŐRE keresünk. A név egyik alakja
# sincs itt mérve, ezért a lenti v3-pingelés az ERŐSEBB bizonyíték: ha a v3
# címe válaszol a gazdagépről, a hoszt-elérés BE van kapcsolva, akármit mond ez.
SHIM=$(ip -o link show 2>/dev/null | grep -oE "shim-${BR_HALO}|${BR_HALO}-shim" | head -1)
if [ -n "$SHIM" ]; then
  echo "  a \"$SHIM\" illesztő LÉTEZIK → a beállítás BE van kapcsolva."
  echo "  Következmény: a gazdagépről és a bridge-en lévő NPM-ből elérhető lesz a saját IP-s konténer."
else
  echo "  nincs \"shim-${BR_HALO}\" / \"${BR_HALO}-shim\" illesztő → a beállítás valószínűleg KI van kapcsolva."
  echo "  FIGYELEM: ez csak az illesztő NEVÉRE épül. Ha a lenti v3-pingelés mégis"
  echo "  válaszol, akkor a hoszt-elérés BE van kapcsolva — a ping az erősebb bizonyíték."
  echo "  KÖVETKEZMÉNY: a gazdagép termináljából curl-lel NEM éred el a konténert,"
  echo "  és ha az NginxProxyManager a bridge-en van, ő sem (502 Bad Gateway)."
  echo "  Megoldás: Settings → Docker → \"Host access to custom networks\" = Enabled"
  echo "  (a Docker leállítását kéri — ez a v3-at IS újraindítja, ne műhelyidőben!),"
  echo "  VAGY sima HTTP-s üzemmód NPM nélkül (.env: a COOKIE_SECURE=false blokk)."
fi
echo "  ELLENPRÓBA — a v3 elérése a gazdagépről (a v3 a br0-n, 192.168.1.5:80):"
if ping -c 1 -W 2 192.168.1.5 >/dev/null 2>&1; then
  echo "    a 192.168.1.5 válaszol a gazdagépről → a hoszt-elérés megy."
else
  echo "    a 192.168.1.5 NEM válaszol a gazdagépről → a hoszt-elérés nem megy."
  echo "    (a v3 a LAN-ról ettől függetlenül működik — ez csak a gazdagép látása)"
fi
echo "  Az NginxProxyManager hálózata (ettől függ, eléri-e majd a v4-et):"
docker ps --format '{{.Names}}' 2>/dev/null | grep -i 'nginx.*proxy\|proxy.*manager\|npm' | while read -r N; do
  docker inspect "$N" --format "    $N → {{range \$k,\$v := .NetworkSettings.Networks}}{{\$k}} {{end}}" 2>/dev/null
done
echo

echo "==========================================================="
echo " Kész. A TELJES kimenetet másold vissza."
echo "==========================================================="
