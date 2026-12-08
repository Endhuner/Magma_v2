#!/bin/sh
#
# ProduktívPro v4 — a frissítés FIGYELŐJE. Ez a `frissito` konténer
# entrypointja; a terv: docs/superpowers/specs/2026-12-02-egygombos-frissites-design.md
#
# Két dolgot tesz, fél percenként:
#   1. `git fetch`, és kiírja az ÁLLAPOTOT (mi fut, mi elérhető, mik az új
#      commitok) — ebből rajzolja a felület a Beállítások → Frissítés lapot;
#   2. ha megjelent a KÉRELEM-fájl (ezt az app teszi le, ha valaki megnyomta a
#      gombot), ellenőrzi a kért commitot, ráállítja a munkafát, és meghívja a
#      `frissites.sh`-t — azt a scriptet, amit kézzel is futtatunk.
#
# MIÉRT NEM AZ APP VÉGZI EL: a szerver a konténerben, nem-rootként fut; a saját
# képfájlját nem tudja újraépíteni és kicserélni (ahhoz a docker-socket kellene
# neki, ami gazdagép-root), és a cserét kiszolgáló folyamat a csere pillanatában
# megölné magát. Az app dolga ezért EGYETLEN fájl letétele a saját
# adatmappájába; minden jogosultság itt van, egy kifelé semmit nem nyitó
# konténerben.
#
# Önteszt (keretrendszer nélkül):  sh docker/frissito.sh --onteszt
set -eu

BASE="${V4_REPO_DIR:-/repo}"
ADAT="${V4_ADAT_DIR:-/adat}"
FRISS="$ADAT/frissites"
ALLAPOT="$FRISS/allapot.txt"
KERELEM="$FRISS/kerelem"
# Az utolsó, a FIGYELŐ által sikeresen élesített commit (teljes SHA). Ez a
# „mi fut" commit-fele; a verzió-felét a válaszoló API a saját APP_VERSION-jéből
# adja. MIÉRT NEM A MUNKAFÁBÓL: az első induláskor a figyelő a munkafát az ág
# csúcsára állítja, miközben a RÉGI képfájl fut tovább — a munkafa tehát nem
# bizonyíték arra, ami fut. Ha a jelölő hiányzik, a commit ismeretlen, és a
# felület a verziók eltéréséből dönt (CLAUDE.md: minden érdemi változás
# verziót kap). A tévedés iránya így mindig biztonságos: legfeljebb egy
# fölösleges újraépítést ajánl fel, frissítést soha nem rejt el.
TELEPITETT="$FRISS/telepitett"
NAPLO="$FRISS/naplo.txt"
BRANCH="${V4_BRANCH:-v4-vaz}"
VARAKOZAS="${V4_FIGYELO_MASODPERC:-30}"
# A repó útvonala a GAZDAGÉPEN — csak a naplóba írt, embernek szóló parancsokhoz.
# A konténeren belül a repó `/repo`, de az az Unraid termináljában nem létezik.
GAZDA_DIR="${V4_REPO_HOST_DIR:-/mnt/user/appdata/produktivpro-v4}"

# A deploy key a repón KÍVÜL él: a `git clean -fd` a repo mappájából mindent
# elvisz, ami nincs a gitben — egy ott tartott kulcsot is.
#
# `accept-new`: az első kapcsolódásnál elfogadja a GitHub gazdakulcsát. A
# beégetett gazdakulcs ezt a TOFU-ablakot megszüntetné, de a GitHub
# kulcscseréjekor (2023-ban volt ilyen) a frissítés állna le — ezért ez a
# tudatos választás.
KULCS="${V4_DEPLOY_KEY:-/titkok/deploy_key}"
export GIT_SSH_COMMAND="ssh -i $KULCS -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=/tmp/known_hosts -o IdentitiesOnly=yes"

naplo() {
  # A naplót a felület olvassa vissza, a stdout pedig a `docker logs` — mindkettő kell.
  mkdir -p "$FRISS"
  printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | tee -a "$NAPLO"
  # Nyírás: egy több napos hálózati kiesés félpercenként írna egy sort, és a
  # napló megenné az appdata-mappát. 2000 sor fölött az utolsó 1000 marad.
  if [ "$(wc -l < "$NAPLO" | tr -d " ")" -gt 2000 ]; then
    tail -n 1000 "$NAPLO" > "$NAPLO.uj" && mv "$NAPLO.uj" "$NAPLO"
  fi
  # A fájlokat az app (uid 1000) olvassa, a figyelő rootként ír.
  chown 1000:1000 "$NAPLO" 2>/dev/null || true
}

# ─── A SHA ellenőrzése — BIZALMI HATÁR ──────────────────────────────────────
# A kérelem-fájlt az app írja, tehát a tartalma bemenet, nem tény. Két
# ellenőrzés, és mindkettő kell:
#   - a FORMA, mert az érték git-parancsba kerül;
#   - az ŐS-ellenőrzés, mert nélküle a saját águnkon KÍVÜLRŐL is lehetne kódot
#     élesíteni (egy mellékágra feltolt commit is telepíthető volna).
sha_formaja_jo() {
  _h=${#1}
  [ "$_h" -ge 7 ] && [ "$_h" -le 40 ] || return 1
  case "$1" in
    *[!0-9a-f]*) return 1 ;;
  esac
  return 0
}

# sha_az_agon_van <repo> <sha> <ref> — a commit a ref ŐSE-e (a ref maga is ős).
sha_az_agon_van() {
  git -C "$1" merge-base --is-ancestor "$2" "$3" 2>/dev/null
}

# ─── Az állapotfájl ─────────────────────────────────────────────────────────
# Szándékosan `kulcs=ertek` sorok, NEM JSON: a commit-üzenetek idézőjelet és
# visszaperjelet is tartalmaznak, és a shellből gyártott JSON pont ezen szokott
# elhasalni. Így nincs escape-elés, és a fájl az Unraid termináljában is
# olvasható. Az `=`-t az első előfordulásnál kell vágni — a commit-üzenetben
# lehet további `=`.
allapot_ir() {
  _allapot="$1"
  mkdir -p "$FRISS"
  {
    printf 'ellenorizve=%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    printf 'allapot=%s\n' "$_allapot"
    printf 'agy=%s\n' "$BRANCH"
    # A futó VERZIÓT nem itt írjuk: azt a válaszoló API a saját APP_VERSION-jéből
    # adja (ld. a TELEPITETT magyarázatát fent). Itt csak a commit-fele van.
    _fut="$(cat "$TELEPITETT" 2>/dev/null | tr -d '[:space:]' || true)"
    printf 'fut_commit=%s\n' "$_fut"
    if git -C "$BASE" rev-parse --verify -q "origin/$BRANCH" >/dev/null 2>&1; then
      printf 'elerheto_verzio=%s\n' "$(git -C "$BASE" show "origin/$BRANCH:apps/api/package.json" 2>/dev/null | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -n 1)"
      # TELJES SHA: ezt küldi vissza a gomb, és ezzel hasonlítunk. A rövidítés a
      # felület dolga, csak megjelenítéskor.
      printf 'elerheto_commit=%s\n' "$(git -C "$BASE" rev-parse "origin/$BRANCH")"
      # Az új commitok listájához kell egy alap. Jelölő nélkül nincs, és akkor
      # inkább üres a lista, mint hogy rossz alapról hamis „újakat" mutasson.
      # ponytail: az első gombos frissítésig a lista üres; ha ez zavar,
      # a futó verzió bump-commitja adhatna alapot.
      if [ -n "$_fut" ]; then
        git -C "$BASE" log --format='commit=%h %s' "$_fut..origin/$BRANCH" 2>/dev/null | head -n 30
      fi
    fi
  } > "$ALLAPOT.uj"
  # Atomi csere: a felület soha ne olvasson félig kiírt fájlt.
  mv "$ALLAPOT.uj" "$ALLAPOT"
  chown 1000:1000 "$ALLAPOT" 2>/dev/null || true
}

# ─── A klónná alakítás — egyszer, magától ───────────────────────────────────
# A mappa ma egy kibontott `git archive`. A `reset --hard` azért biztonságos
# egy tele mappán, mert a `.gitignore` kizárja a `data/`-t és a `.env`-et: azokat
# a git nem követi, tehát nem írja felül és nem törli.
# A `clean -fd` viszi el a gitből törölt, holtan maradt fájlokat.
# `-x` SOHA: azzal a kizárt fájlokat is törölné, vagyis a teljes adatmappát.
#
# MINDEN lépés `|| return 1`: ezt a függvényt egy `until` hívja, ott a `set -e`
# NEM hat (POSIX), tehát a hibát kézzel kell visszaadni. Hiba esetén a kör
# később újrapróbálja — egy áramkimaradás utáni, net nélküli indulás így nem
# omlasztja össze és nem pörgeti újra a konténert.
klon_ha_kell() {
  if [ ! -f "$KULCS" ]; then
    naplo "Nincs deploy key ($KULCS) — várok rá. A beüzemelés: docs/DOCKER.md."
    return 1
  fi
  [ -d "$BASE/.git" ] && return 0
  naplo "A mappa még nem git-klón — átalakítás (az adathoz és a .env-hez nem nyúl)."
  git init -q "$BASE" || return 1
  git -C "$BASE" remote add origin "${V4_REPO_URL:?a .env-ben kötelező: V4_REPO_URL}" 2>/dev/null \
    || git -C "$BASE" remote set-url origin "$V4_REPO_URL" || return 1
  git -C "$BASE" fetch -q origin "$BRANCH" || { naplo '⚠️  Az első git fetch nem sikerült — később újra.'; return 1; }
  git -C "$BASE" reset -q --hard "origin/$BRANCH" || return 1
  git -C "$BASE" clean -fd >/dev/null || return 1
  # A jelölőt SZÁNDÉKOSAN nem írjuk: a munkafa most az ág csúcsán áll, de a
  # régi képfájl fut — ez a commit nem az, ami fut.
  naplo "Klón kész: $(git -C "$BASE" rev-parse --short HEAD)"
}

# ─── A frissítés ────────────────────────────────────────────────────────────
frissit() {
  _sha="$1"
  _elozo="$(git -C "$BASE" rev-parse HEAD)"

  if ! sha_formaja_jo "$_sha"; then
    naplo "❌ A kért commit formája hibás, elutasítva."
    allapot_ir hiba
    return 1
  fi
  if ! sha_az_agon_van "$BASE" "$_sha" "origin/$BRANCH"; then
    naplo "❌ A kért commit ($_sha) nincs az origin/$BRANCH ősei között — elutasítva."
    allapot_ir hiba
    return 1
  fi

  allapot_ir frissit
  naplo "==> Frissítés indul: $(git -C "$BASE" rev-parse --short "$_elozo") → $(git -C "$BASE" rev-parse --short "$_sha")"
  git -C "$BASE" reset --hard "$_sha" >>"$NAPLO" 2>&1
  git -C "$BASE" clean -fd >>"$NAPLO" 2>&1

  # A forrás már a helyén van: a frissites.sh NE húzza újra az ág csúcsára —
  # különben nem azt élesítenénk, amire a felületen rákattintottak.
  # `bash`, nem `sh`: a frissites.sh bashre íródott (ld. frissito.Dockerfile).
  if FRISSITES_FORRAS=kesz FRISSITES_NEMINTERAKTIV=1 bash "$BASE/docker/frissites.sh" >>"$NAPLO" 2>&1; then
    # A frissites.sh a végén a konténer BELSEJÉBŐL ellenőrizte, hogy az új
    # verzió válaszol — csak ezután mondjuk, hogy ez a commit fut.
    git -C "$BASE" rev-parse "$_sha" > "$TELEPITETT"
    chown 1000:1000 "$TELEPITETT" 2>/dev/null || true
    allapot_ir keszen
    naplo "✅ Kész."
    # Ha a frissítés a compose-fájlt vagy a figyelő képfájlját is érintette, azt
    # ember indítja újra: a figyelő magát nem gyártja újra (a saját SCRIPTJÉNEK
    # cseréje a lenti `exit`). `--build` kell: a Dockerfile változása sima
    # `up -d`-re nem épül újra.
    if ! git -C "$BASE" diff --quiet "$_elozo" "$_sha" -- docker/docker-compose.yml docker/frissito.Dockerfile; then
      naplo "⚠️  A compose-leírás változott. Futtasd a szerveren:"
      naplo "    cd $GAZDA_DIR/docker && docker compose up -d --build frissito"
    fi
    return 0
  fi

  # Az építés vagy az indulás elbukott. A munkafát VISSZAÁLLÍTJUK a futó
  # verzióra, különben az állapotfájl azt mondaná, hogy az új verzió fut.
  naplo "❌ A frissítés elbukott. A futó verzió változatlan; a munkafa visszaáll."
  git -C "$BASE" reset --hard "$_elozo" >>"$NAPLO" 2>&1
  allapot_ir hiba
  return 1
}

# ─── Önteszt — a bizalmi határ ellenőrzése, keretrendszer nélkül ────────────
onteszt() {
  t="$(mktemp -d)"
  git init -q "$t"
  git -C "$t" config user.email teszt@teszt
  git -C "$t" config user.name Teszt
  : > "$t/a"; git -C "$t" add a; git -C "$t" commit -qm 'első'
  elso="$(git -C "$t" rev-parse HEAD)"
  git -C "$t" branch -M fo
  : > "$t/b"; git -C "$t" add b; git -C "$t" commit -qm 'második'
  csucs="$(git -C "$t" rev-parse HEAD)"
  git -C "$t" checkout -q -b mellek "$elso"
  : > "$t/c"; git -C "$t" add c; git -C "$t" commit -qm 'mellékág'
  mellek="$(git -C "$t" rev-parse HEAD)"

  hiba=0
  all() { if [ "$1" = 0 ]; then printf '  ok    %s\n' "$2"; else printf '  BUKÁS %s\n' "$2"; hiba=1; fi }

  sha_formaja_jo "$csucs"; all $? 'a 40 jegyű SHA formája jó'
  sha_formaja_jo "$(printf %s "$csucs" | cut -c1-7)"; all $? 'a 7 jegyű rövid SHA is jó'
  ! sha_formaja_jo 'abc'; all $? 'a 3 jegyű túl rövid → elutasít'
  ! sha_formaja_jo 'g123456'; all $? 'a nem hexa karakter → elutasít'
  ! sha_formaja_jo 'abc123; rm -rf /'; all $? 'a parancs-befecskendezés → elutasít'
  sha_az_agon_van "$t" "$elso" fo; all $? 'az ág ősében lévő commit → elfogad'
  sha_az_agon_van "$t" "$csucs" fo; all $? 'az ág csúcsa → elfogad'
  ! sha_az_agon_van "$t" "$mellek" fo; all $? 'a MELLÉKÁGON lévő commit → elutasít'

  rm -rf "$t"
  [ "$hiba" = 0 ] && { echo 'Önteszt: minden állítás teljesül.'; return 0; }
  echo 'Önteszt: BUKÁS.'; return 1
}

[ "${1:-}" = '--onteszt' ] && { onteszt; exit $?; }

# ─── A kör ──────────────────────────────────────────────────────────────────
naplo "A figyelő indul. Ág: $BRANCH, kör: ${VARAKOZAS}s."
# Kulcsra és hálózatra VÁRUNK, nem omlunk össze. A várakozás alatt nincs
# állapotfájl, tehát a felület őszintén „nincs-figyelo"-t mutat.
until klon_ha_kell; do sleep 300; done

# Az utolsó kimenet. A `hiba` RAGADÓS a következő kérelemig: ha minden kör
# `keszen`-t írna, a felület piros sávja legfeljebb fél percig látszana, és egy
# elbukott frissítés nyom nélkül tűnne el a lapról.
UTOLSO=keszen

while : ; do
  git -C "$BASE" fetch -q origin "$BRANCH" 2>>"$NAPLO" || naplo '⚠️  A git fetch nem sikerült (hálózat? deploy key?).'

  if [ -f "$KERELEM" ]; then
    # ELŐBB töröljük: egy elbukott frissítés ne induljon újra magától minden körben.
    kert="$(head -n 1 "$KERELEM" | tr -d '[:space:]')"
    rm -f "$KERELEM"
    if frissit "$kert"; then
      # A saját scriptünk cseréje INGYEN: kilépünk, a `restart: unless-stopped`
      # újraindít, az entrypoint pedig a csatolt mappából már az ÚJ frissito.sh-t
      # olvassa. (Az `unless-stopped` a 0-s kilépési kódnál is újraindít — csak
      # az `on-failure` nézi a kódot.) CSAK siker után: elutasított vagy elbukott
      # kérelem után nincs mit cserélni, és a `hiba` állapot elveszne.
      naplo 'A figyelő újraindul, hogy a saját frissített változata fusson.'
      exit 0
    fi
    UTOLSO=hiba
    continue
  fi

  allapot_ir "$UTOLSO"
  sleep "$VARAKOZAS"
done
