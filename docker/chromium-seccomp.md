# `chromium-seccomp.json` — célzott seccomp-profil a Chromium sandboxához

A JSON-ban nincs komment, ezért a profil leírása itt van.

## Honnan származik

| | |
|---|---|
| Forrás | `moby/profiles`, `seccomp/default.json` |
| Letöltve | `https://raw.githubusercontent.com/moby/profiles/main/seccomp/default.json` (2026-09-15) |
| Commit | `3c28324314729dbade8287e868eef6338c42807a` (2026-05-06, a fájlt utoljára módosító commit) |
| Címke | `seccomp/v0.2.3`: a címkén lévő fájl bájtra azonos a letöltöttel |
| Docker | a `docker-v29.5.3` (a szerveren futó 29.5.3) `go.mod`-ja pontosan `github.com/moby/profiles/seccomp v0.2.3`-at húz be, tehát **ez az a profil, amit a szerver Dockere alapból használ** |
| SHA-256 (eredeti) | `536529b665dd0972c37bfb569f5d4ac8a53592e7b00752bc39ff063ca9864c74` → `chromium-seccomp.alap.json` |

Ellenőrzés bárhol:

```bash
diff docker/chromium-seccomp.alap.json docker/chromium-seccomp.json
```

A kimenet **kizárólag hozzáadott sorokat** (`>`) tartalmaz: két új szabályt a
`clone3`-szabály után. Egyetlen alapszabály sem változott, egy sem lett törölve.

## Mit tilt az alapprofil, és miért bukik rajta a Chromium

Az alapprofilban a névtér-hívásokra három szabály vonatkozik:

1. `clone`, `clone3`, `unshare`, `setns`, `mount`, … csak **CAP_SYS_ADMIN mellett**
   engedélyezett (a konténerünk ezt a jogot nem kapja meg).
2. CAP_SYS_ADMIN nélkül a `clone` csak akkor megy át, ha a flagek közül **egyik
   névtér-bit sincs beállítva**: maszk `0x7E020000` = NEWNS | NEWCGROUP | NEWUTS |
   NEWIPC | NEWUSER | NEWPID | NEWNET.
3. A `clone3` CAP_SYS_ADMIN nélkül `ENOSYS`-t kap (a glibc visszaesik `clone`-ra).

Az `unshare` CAP_SYS_ADMIN nélkül **semmilyen** argumentummal nem engedélyezett. Ezt mérte
a szerveren a `unshare -U true` („Operation not permitted”).

A Chromium 152 (a bookworm `152.0.7977.82` csomagja) forrásában a névtér-sandbox
pontosan ezeket a hívásokat teszi (a hivatkozások a `152.0.7977.82` címkére mutatnak):

| Hívás | Hol | Minek |
|---|---|---|
| `unshare(CLONE_NEWUSER)` | `sandbox/linux/services/credentials.cc` `MoveToNewUserNS()`, hívja `sandbox/policy/linux/sandbox_linux.cc` `EngageNamespaceSandboxInternal()` | a folyamat új user-névtérbe lép, utána `chroot` a `/proc/self/fdinfo/`-ba, majd eldobja a jogait |
| `clone(CLONE_NEWUSER\|SIGCHLD)` | `credentials.cc` `CanCreateProcessInNewUserNS()` | képesség-próba |
| `clone(CLONE_NEWUSER\|CLONE_NEWPID\|CLONE_NEWNET\|SIGCHLD)` | `sandbox/linux/services/namespace_sandbox.cc` `LaunchProcessWithOptions()` | a zygote indítása új user-, PID- és hálózati névtérben |
| `clone(CLONE_NEWUSER\|<típus>)` | `namespace_utils.cc` `KernelSupportsUnprivilegedNamespace()` | típusonkénti képesség-próba (PID, NET) |
| `clone(CLONE_NEWPID\|SIGCHLD)` | `namespace_sandbox.cc` `ForkInNewPidNamespace()`, hívja `content/zygote/zygote_linux.cc` | a zygote minden renderert saját PID-névtérbe forkol, **már a user-névtéren BELÜL** |

A `ForkWithFlags` (`base/process/launch_posix.cc`) közvetlen `clone` rendszerhívás, nem
`clone3`. A `chroot`-ot az alapprofil a `CAP_SYS_CHROOT` mögött már engedi, és a Docker
alap-jogkészlete ezt tartalmazza.

## A különbség, pontosan

**1. új szabály: `unshare`, CSAK `CLONE_NEWUSER`-rel**

```json
{ "names": ["unshare"], "action": "SCMP_ACT_ALLOW",
  "args": [{ "index": 0, "value": 268435456, "op": "SCMP_CMP_EQ" }],
  "excludes": { "caps": ["CAP_SYS_ADMIN"] } }
```

`268435456` = `0x10000000` = `CLONE_NEWUSER`. **Pontos egyezés**: a
`CLONE_NEWUSER|CLONE_NEWNS` már nem megy át, és a nem-névtér flagek (`CLONE_FILES`,
`CLONE_FS`, `CLONE_SYSVSEM`) sem, pedig ezek az alapprofilban is tiltottak. Ez a hívás
kizárólag új user-névteret hozhat létre.

**2. új szabály: `clone`, a névtér-bitek közül csak USER, PID, NET engedett**

```json
{ "names": ["clone"], "action": "SCMP_ACT_ALLOW",
  "args": [{ "index": 0, "value": 235012096, "op": "SCMP_CMP_MASKED_EQ" }],
  "excludes": { "caps": ["CAP_SYS_ADMIN"], "arches": ["s390", "s390x"] } }
```

`235012096` = `0x0E020000` = NEWNS | NEWCGROUP | NEWUTS | NEWIPC. A szabály akkor enged,
ha `flags & 0x0E020000 == 0`. Az alapszabály maszkjából tehát **pontosan három bit
került ki**: NEWUSER, NEWPID, NEWNET. A mount-, UTS-, IPC- és cgroup-névtér `clone`-nal
továbbra is tiltott. Az s390-kizárás az alapprofil saját mintáját követi (ott a `clone`
argumentum-sorrendje más). Ezen az architektúrán a profil nem ad plusz jogot.

Semmi más nem változott: a `setns`, a `clone3` (továbbra is ENOSYS), a `mount` és a
teljes CAP_SYS_ADMIN-szabály az eredeti.

## Amit a 2. szabály a puszta user-névtér létrehozásán FELÜL ad, és miért elfogadható

A kérés az volt, hogy a profil a user-névtér létrehozásán kívül semmit ne engedjen. A
`clone`-szabály ennél egy lépéssel többet ad, és ezt nyíltan vállaljuk:

- **Mit ad:** `clone`-nal PID- és hálózati névteret is lehet kérni, akár `CLONE_NEWUSER`
  nélkül is (a seccomp nem látja, hogy a hívó épp melyik névtérben van, csak a flageket).
- **Miért kell:** a Chromium a renderereket a user-névtéren belül `clone(CLONE_NEWPID)`-dal
  forkolja (`ForkInNewPidNamespace`). Ez `CLONE_NEWUSER` nélküli hívás, tehát egy „csak
  NEWUSER” szabály ezt a sandbox-réteget eltörné. A NEWNET a zygote indításában van.
- **Miért nem valódi többletjog:** a kernel a PID- és hálózati névtér létrehozásához
  `CAP_SYS_ADMIN`-t kér **a hívó aktuális user-névterében**. A konténer folyamata ezt
  nem kapja meg (a konténer-root sem). Egyetlen módon juthat hozzá: ha előbb saját
  user-névteret nyit. Ott viszont csak a saját, jogtalan névtere fölött rendelkezik, a
  gazdagép és a konténer erőforrásai fölött nem. A plusz bitek tehát gyakorlatilag
  **a user-névtéren belüli** PID- és hálózati névteret engedik, azt, amire a Chromium
  sandboxa épül.
- **A pontosabb felsorolás sem lenne szűkebb:** ha a Chromium flag-kombinációit
  (`NEWUSER`, `NEWUSER|NEWPID`, `NEWUSER|NEWNET`, `NEWUSER|NEWPID|NEWNET`, `NEWPID`)
  egyenként engednénk, csak a `NEWNET` és a `NEWPID|NEWNET` maradna ki. Ezeket a kernel a
  fenti ok miatt amúgy is visszautasítja, cserébe négy szabály lenne egy helyett.

**A valódi, el nem kerülhető ár:** a jogosulatlan user-névtér maga. A névtéren belül a
folyamat „root”, és olyan kernelkódot is elér (hálózati névtér beállításai, egyes
fájlrendszer-műveletek), ami egyébként CAP_SYS_ADMIN mögött van. A user-névtér körüli
kernelhibák jellemzően ezen a felületen át támadnak. Ez a Chromium sandboxának ára
bármely Linuxon, nem a konténeré. Cserébe a nem megbízható HTML-t renderelő folyamat
PID-, hálózati és fájlrendszer-elszigetelést kap, plusz a Chromium saját seccomp-bpf
szűrőjét.

## Miért nem `seccomp=unconfined`

Az `unconfined` a teljes szűrőt kikapcsolja, nem csak a névtér-tiltást. Ilyenkor a
konténerből elérhető lenne többek között a `keyctl`/`add_key` (a kernel-kulcstartó nincs
névtérre bontva), a `bpf` és a `perf_event_open` (csak jogosultság-ellenőrzés védi), a
`userfaultfd`, a `ptrace` régi kerneleken, és a `mount`/`unshare` BÁRMILYEN flag-
kombinációval. Az alapprofil kb. 50 hívást tilt vagy korlátoz. Ebből nekünk két szabály
kell, a többi védelmet nem adjuk fel.

A `--no-sandbox`, a `--cap-add SYS_ADMIN` és a `privileged` ennél is rosszabb: az első a
renderer elszigetelését, a másik kettő a konténer határának nagy részét szünteti meg.

## Frissítés

Ha a Docker új alapprofilt hoz (a `moby/moby` `go.mod`-jában változik a
`github.com/moby/profiles/seccomp` verziója):

1. töltsd le az új `seccomp/default.json`-t `chromium-seccomp.alap.json` néven;
2. szúrd be ugyanezt a két szabályt a `clone3`-szabály után;
3. frissítsd a fenti táblázatot (commit, címke, SHA-256);
4. futtasd a `docs/DOCKER.md` „Seccomp-próba” blokkját a szerveren.

A profil a konténer indításakor töltődik be: a JSON módosítása után
`docker compose up -d --force-recreate app` kell.
