#!/usr/bin/env bash
#
# ProduktívPro v4 — frissítés: építés, adatmentés, csere, ellenőrzés.
#
# EZT A SCRIPTET HÁROM DOLOG HÍVHATJA, és a forrás háromféleképpen kerül a helyére
# (ld. az 1. szakaszt):
#
# a) A FELÜLET „Frissítés" gombja — ez a megszokott út. A gomb letesz egy
#    kérelem-fájlt, a `frissito` konténer ráállítja a munkafát a kért commitra,
#    és meghívja ezt a scriptet. Semmit nem kell kézzel tenni.
#
# b) [UNRAID] kézzel, a webes terminálban (jobbra fent a >_ ikon) — ha a gomb
#    nem elérhető. Ha a mappa már git-klón ÉS a gazdagépen van git, magától
#    lehúzza az ág csúcsát; ha nincs git a gazdagépen, a script megmondja, mit
#    tegyél helyette:
#      bash /mnt/user/appdata/produktivpro-v4/docker/frissites.sh
#
# c) A RÉGI, SMB-s út (akkor is működik, ha a GitHub nem elérhető):
#    [MAC] a forrás átvitele (Finderben felcsatolva: smb://ironicon.local/appdata),
#    a repó gyökeréből — és MEG KELL VÁRNI, hogy végezzen:
#      git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4"
#    majd a b) pont parancsa.
#
# Semmilyen más konténerhez vagy képfájlhoz nem nyúl (v3, tir3), prune-t nem futtat.
set -euo pipefail

# A repó gyökere A SCRIPT HELYÉBŐL, nem beégetve: ugyanez a fájl fut a
# gazdagépen (/mnt/user/appdata/produktivpro-v4) és a `frissito` konténerben
# (/repo) is.
BASE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$BASE/docker"

# Az adatmentés helye. Azonos útvonalon van csatolva a figyelő konténerébe is,
# ezért ugyanez a sor mindkét helyen működik. A 2026-12-08 előtti mentések a
# /mnt/user/appdata/v4-adat-*.tar.gz fájlok — azok ott maradnak.
MENTES_DIR="${FRISSITES_MENTES_DIR:-/mnt/user/appdata/produktivpro-v4-mentesek}"

# A futó verziót a konténeren BELÜLRŐL kérdezzük: a gazdagép a macvlan miatt
# nem biztos, hogy eléri a 192.168.1.7-et.
futo_verzio() {
  docker compose exec -T app node -e \
    "fetch('http://127.0.0.1/api/v1/health').then(r=>r.json()).then(d=>console.log(d.version))" \
    2>/dev/null || true
}

# A visszaállási címkék közül a LEGUTÓBBI HÁROM marad, a régebbiek mennek.
# MIÉRT: a gombos frissítés óta minden csere hagy egy címkét, a Docker-lemezen
# pedig 7,6 GB a szabad hely (mérve) — néhány hónap frissítés megtöltené.
# Szigorúan a `produktivpro-v4` NÉVRE szűkítve: a `docker image ls <név>` pontos
# egyezés (a `produktivpro-v4-frissito`, a v3 és a tir3 nem jön elő), a `latest`
# kimarad, és a `docker rmi` -f NÉLKÜL fut — egy futó konténer képfájlját (pl.
# egy kézi visszaállás után) a Docker magától megtagadja.
# `prune` itt sincs: az a v3 és a tir3 képfájljait is elvinné.
regi_cimkek_takaritasa() {
  docker image ls produktivpro-v4 --format '{{.CreatedAt}}|{{.Tag}}' \
    | sort -r | cut -d'|' -f2 | grep -vxE 'latest|<none>' | tail -n +4 \
    | while read -r c; do
        docker rmi "produktivpro-v4:$c" >/dev/null 2>&1 && echo "   régi visszaállási címke törölve: $c"
      done || true
}

# ─── 1. Honnan jön a forrás? ────────────────────────────────────────────────
AG="${V4_BRANCH:-v4-vaz}"
if [ "${FRISSITES_FORRAS:-}" = kesz ]; then
  # A figyelő már ráállította a munkafát a KÉRT commitra. Itt nem húzunk újra:
  # a `fetch` + `reset origin/$AG` az ág CSÚCSÁT hozná, ami nem feltétlenül az,
  # amire a felületen rákattintottak.
  echo "==> A forrás már a helyén van: $(git -C "$BASE" rev-parse --short HEAD 2>/dev/null)"
elif [ -d "$BASE/.git" ] && command -v git >/dev/null 2>&1; then
  echo "==> Forrás lehúzása a GitHubról ($AG)…"
  git -C "$BASE" fetch -q origin "$AG"
  git -C "$BASE" reset --hard "origin/$AG"
  # A gitből törölt fájlokat ez viszi el. `-x` SOHA: azzal a .gitignore-olt
  # fájlokat is törölné, vagyis a `data/`-t és a `docker/.env`-et.
  git -C "$BASE" clean -fd
elif [ -d "$BASE/.git" ]; then
  echo "❌ A mappa git-klón, de ezen a gépen nincs git, tehát innen nem tudom lehúzni."
  echo "   Két működő út:"
  echo "   1) a felületen: Beállítások → Frissítés → „Frissítés élesítése\" (ez a megszokott);"
  echo "   2) a figyelőn át, kézzel:"
  echo "      docker exec produktivpro-v4-frissito git -C /repo fetch origin $AG"
  echo "      docker exec produktivpro-v4-frissito git -C /repo reset --hard origin/$AG"
  echo "      majd ezt a scriptet újra."
  exit 1
# Csak a FRISS (30 percen belüli) maradék számít: a korábbi másolások
# .smbdelete* fájljai a mappában maradnak, és nem jelentenek semmit.
elif [ -n "$(find "$BASE" -maxdepth 1 -name '.smbdelete*' -mmin -30 2>/dev/null)" ]; then
  echo "❌ Friss .smbdelete* fájlok a mappában: a Macről a másolás még tart vagy félbemaradt."
  echo "   Várd meg, hogy a Macen végezzen a git archive, és futtasd újra."
  exit 1
fi
uj="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$BASE/apps/api/package.json" | head -1)"
fut="$(futo_verzio)"
echo "==> Most fut: ${fut:-nem válaszol}    Az átvitt forrás: $uj"
if [ "$uj" = "$fut" ]; then
  echo "⚠️  Az átvitt forrás ugyanaz, ami most fut — biztos átment a másolás a Macről?"
  # A figyelő nem tud válaszolni egy kérdésre, és nem is kell: ő csak akkor hív
  # minket, ha tényleg új commit van.
  if [ "${FRISSITES_NEMINTERAKTIV:-}" = 1 ]; then
    echo "   (nem-interaktív mód — folytatom)"
  else
    read -r -p "Így is építsem újra? [i/N] " valasz
    [ "$valasz" = "i" ] || { echo "Megszakítva, semmi nem változott."; exit 1; }
  fi
fi

# ─── 2. Visszaállási címke — MÉG AZ ÉPÍTÉS ELŐTT. ───────────────────────────
# A `latest`-et az építés felülírja; utána címkézve a címke az ÚJ képfájlra
# kerülne, és nem lenne mire visszaállni.
cimke="${fut:-mentes-$(date +%Y%m%d-%H%M)}"
docker tag produktivpro-v4:latest "produktivpro-v4:$cimke"
echo "==> Visszaállási címke: produktivpro-v4:$cimke"

# ─── 3. Építés — a régi konténer közben MÉG SZOLGÁL. ────────────────────────
# Ha az építés elbukik, itt megáll, és a régi verzió fut tovább érintetlenül.
# Csak az `app`: a `docker compose build` a `frissito` képfájlját is újraépítené,
# amire semmi szükség (a figyelő a scriptjét a csatolt mappából olvassa).
echo "==> Építés (pár perc)…"
docker compose build app

# ─── 4. Adatmentés és csere — innentől pár másodperc leállás. ───────────────
echo "==> Adatmentés és csere…"
docker compose stop app
mkdir -p "$MENTES_DIR"
tar czf "$MENTES_DIR/v4-adat-$(date +%Y%m%d-%H%M).tar.gz" -C "$BASE/data" .
# `up -d app`, NEM `up -d`: ha a figyelő hívott minket, egy sima `up -d` őt is
# újragyártaná — vagyis megölné a saját frissítését a munka közepén.
docker compose up -d app

# ─── 5. Tényleg az új fut-e? ────────────────────────────────────────────────
printf "==> Várakozás az indulásra"
most=""
for _ in $(seq 1 30); do
  sleep 2
  printf "."
  most="$(futo_verzio)"
  if [ "$most" = "$uj" ]; then
    echo ""
    echo "✅ Kész — a $uj fut. (A böngészőben Cmd+Shift+R, hogy a fejléc is frissüljön.)"
    # Csak SIKER után: egy elbukott cserénél épp ezekre a címkékre lehet szükség.
    regi_cimkek_takaritasa
    exit 0
  fi
done
echo ""
echo "❌ 60 másodperc alatt nem indult el a $uj (most: ${most:-nincs válasz})."
echo "   Napló:        docker compose logs --tail 60 app"
echo "   Visszaállás:  a docker/.env-ben V4_IMAGE_TAG=$cimke, majd docker compose up -d --no-build"
exit 1
