#!/usr/bin/env bash
#
# ProduktívPro v4 — frissítés az Unraid termináljából, EGY paranccsal.
# SSH nem kell: a forrás az SMB-megosztáson megy át, a script a szerveren fut.
#
# 1. [MAC] a forrás átvitele (Finderben felcsatolva: smb://ironicon.local/appdata),
#    a repó gyökeréből — és MEG KELL VÁRNI, hogy végezzen:
#      git archive --format=tar HEAD | tar -x -C "/Volumes/appdata/produktivpro-v4"
#
# 2. [UNRAID] a webes terminálban (jobbra fent a >_ ikon):
#      bash /mnt/user/appdata/produktivpro-v4/docker/frissites.sh
#
# Semmilyen más konténerhez vagy képfájlhoz nem nyúl (v3, tir3), prune-t nem futtat.
set -euo pipefail

BASE=/mnt/user/appdata/produktivpro-v4
cd "$BASE/docker"

# A futó verziót a konténeren BELÜLRŐL kérdezzük: a gazdagép a macvlan miatt
# nem biztos, hogy eléri a 192.168.1.7-et.
futo_verzio() {
  docker compose exec -T app node -e \
    "fetch('http://127.0.0.1/api/v1/health').then(r=>r.json()).then(d=>console.log(d.version))" \
    2>/dev/null || true
}

# ─── 1. Átment-e a forrás? ──────────────────────────────────────────────────
# Csak a FRISS (30 percen belüli) maradék számít: a korábbi másolások
# .smbdelete* fájljai a mappában maradnak, és nem jelentenek semmit.
if [ -n "$(find "$BASE" -maxdepth 1 -name '.smbdelete*' -mmin -30 2>/dev/null)" ]; then
  echo "❌ Friss .smbdelete* fájlok a mappában: a Macről a másolás még tart vagy félbemaradt."
  echo "   Várd meg, hogy a Macen végezzen a git archive, és futtasd újra."
  exit 1
fi
uj="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$BASE/apps/api/package.json" | head -1)"
fut="$(futo_verzio)"
echo "==> Most fut: ${fut:-nem válaszol}    Az átvitt forrás: $uj"
if [ "$uj" = "$fut" ]; then
  echo "⚠️  Az átvitt forrás ugyanaz, ami most fut — biztos átment a másolás a Macről?"
  read -r -p "Így is építsem újra? [i/N] " valasz
  [ "$valasz" = "i" ] || { echo "Megszakítva, semmi nem változott."; exit 1; }
fi

# ─── 2. Visszaállási címke — MÉG AZ ÉPÍTÉS ELŐTT. ───────────────────────────
# A `latest`-et az építés felülírja; utána címkézve a címke az ÚJ képfájlra
# kerülne, és nem lenne mire visszaállni.
cimke="${fut:-mentes-$(date +%Y%m%d-%H%M)}"
docker tag produktivpro-v4:latest "produktivpro-v4:$cimke"
echo "==> Visszaállási címke: produktivpro-v4:$cimke"

# ─── 3. Építés — a régi konténer közben MÉG SZOLGÁL. ────────────────────────
# Ha az építés elbukik, itt megáll, és a régi verzió fut tovább érintetlenül.
echo "==> Építés (pár perc)…"
docker compose build

# ─── 4. Adatmentés és csere — innentől pár másodperc leállás. ───────────────
echo "==> Adatmentés és csere…"
docker compose stop app
tar czf "/mnt/user/appdata/v4-adat-$(date +%Y%m%d-%H%M).tar.gz" -C "$BASE/data" .
docker compose up -d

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
    exit 0
  fi
done
echo ""
echo "❌ 60 másodperc alatt nem indult el a $uj (most: ${most:-nincs válasz})."
echo "   Napló:        docker compose logs --tail 60 app"
echo "   Visszaállás:  a docker/.env-ben V4_IMAGE_TAG=$cimke, majd docker compose up -d --no-build"
exit 1
