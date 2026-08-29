/**
 * Mentés — az EGYETLEN implementáció a rendszerben.
 *
 * `better-sqlite3` online `.backup()`: konzisztens másolat futó kapcsolat
 * mellett is. A v3.5.1-ben két út létezett — a `deploy/unraid/backup.sh` sima
 * `cp`-je és a Node-os `.backup()` —, és a shell-út WAL módban a `-wal`
 * társfájl nélkül másolt, tehát a legutóbbi tranzakciókat elvesztette. Itt
 * `cp` nincs; a migráció előtti mentés (`migrate.ts`) is ezt a függvényt hívja.
 *
 * SZABÁLY: minden útvonal a configból (`config.backupDir`, `config.databaseFile`).
 * A v3-ban a `routes/backup.ts` `/data/...`-t számolt, a `config.ts` `./data/...`-t,
 * ezért dev-ben a letöltő végpont MÁS fájlt keresett, mint amit az app írt.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import type BetterSqlite3 from 'better-sqlite3'
import type { FastifyBaseLogger } from 'fastify'
import { config } from '../config.js'
import { getSqlite } from '../db/connection.js'
import { NotFoundError, ValidationError } from './errors.js'

/** A mentés kiváltó oka — a fájlnév része, hogy utólag is látszódjon. */
export type BackupLabel = 'auto' | 'kezi' | 'migracio-elott'

/** Csak az ilyen nevű fájlokat tekintjük mentésnek (listázás, letöltés, takarítás). */
const BACKUP_FILE_PATTERN = /^produktivpro_\d{8}_\d{6}(?:-\d+)?_(auto|kezi|migracio-elott)\.sqlite$/

const DAY_MS = 86_400_000

export interface BackupInfo {
  filename: string
  label: BackupLabel
  sizeBytes: number
  /** A fájl módosítási ideje ISO-alakban. */
  createdAt: string
}

/** Helyi idő szerinti, rendezhető időbélyeg: 20260829_180000. */
function stamp(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return (
    `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}` +
    `_${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  )
}

/**
 * Ütközésmentes célfájl. Ugyanabban a másodpercben indított két mentés
 * különben némán felülírná egymást — egy mentés elvesztése a legdrágább
 * néma hiba, tehát inkább kapjon `-2` utótagot.
 */
function uniqueTarget(dir: string, label: BackupLabel, at: Date): string {
  const base = `produktivpro_${stamp(at)}`
  let candidate = path.join(dir, `${base}_${label}.sqlite`)
  for (let n = 2; existsSync(candidate); n++) {
    candidate = path.join(dir, `${base}-${n}_${label}.sqlite`)
  }
  return candidate
}

/**
 * Egy mentés készítése. Hibát DOB (a hívó dönti el, mit kezd vele) — a
 * v3-mal ellentétben, ahol a `runBackupOnce` elnyelte és csak logolt.
 *
 * A `sqlite` és a `dir` paraméter csak azért létezik, hogy a migráció ELŐTTI
 * mentés (`migrate.ts`) is ezt a függvényt hívhassa, még a globális kapcsolat
 * felállása előtt. Alapértékük a configból jön, sehol nincs második alapérték.
 */
export async function createBackup(
  label: BackupLabel,
  log: FastifyBaseLogger,
  sqlite: BetterSqlite3.Database = getSqlite(),
  dir: string = config.backupDir,
): Promise<BackupInfo> {
  mkdirSync(dir, { recursive: true })
  const target = uniqueTarget(dir, label, new Date())
  await sqlite.backup(target)
  const st = statSync(target)
  log.info(
    `[backup] mentés kész (${label}): ${path.basename(target)} — ${(st.size / 1024 / 1024).toFixed(1)} MB`,
  )
  return {
    filename: path.basename(target),
    label,
    sizeBytes: st.size,
    createdAt: st.mtime.toISOString(),
  }
}

/** A mentések listája, legfrissebb elöl. A fájlnév rendezhető, ezért elég a névsor. */
export function listBackups(dir: string = config.backupDir): BackupInfo[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    // ponytail: szándékos — a még létre nem hozott mappa üres listát jelent.
    // Az írhatóságot az indulási önteszt (`runSelfTest`) ellenőrzi, nem ez.
    return []
  }
  const items: BackupInfo[] = []
  for (const name of names) {
    const match = BACKUP_FILE_PATTERN.exec(name)
    if (!match) continue
    try {
      const st = statSync(path.join(dir, name))
      if (!st.isFile()) continue
      items.push({
        filename: name,
        label: match[1] as BackupLabel,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
      })
    } catch {
      // ponytail: szándékos — egy időközben törölt fájl ne buktassa el az
      // egész listázást; a hiányát a lista hiánya mutatja.
    }
  }
  return items.sort((a, b) => b.filename.localeCompare(a.filename))
}

/**
 * Fájlnév → teljes útvonal, path-traversal védelemmel.
 *
 * Két kapu: (1) a név nem tartalmazhat útvonal-részt (`path.basename` azonosság,
 * tehát a `../` és a `/` azonnal bukik), (2) illeszkednie kell a mentés-minta
 * regexére. Így a `..%2f` és a `....//` trükkök is elhalnak — a Fastify a
 * paramétert MÁR dekódolva adja át, tehát a kódolt alak is ide fut be.
 */
export function resolveBackupFile(name: string, dir: string = config.backupDir): string {
  if (name !== path.basename(name) || !BACKUP_FILE_PATTERN.test(name)) {
    throw new ValidationError('Érvénytelen mentés-fájlnév.', {
      fields: { filename: 'Csak a listában szereplő mentés neve adható meg' },
      context: { requested: name },
    })
  }
  const full = path.join(dir, name)
  if (!existsSync(full)) {
    throw new NotFoundError('A kért mentés nem található.', { context: { requested: name } })
  }
  return full
}

/**
 * A megőrzési időn túli AUTOMATIKUS mentések törlése. A kézi és a migráció
 * előtti mentéseket SOHA nem bántjuk — azok szándékos, nevesített pillanatok.
 */
export function pruneOldBackups(log: FastifyBaseLogger, dir: string = config.backupDir): number {
  const cutoff = Date.now() - config.backupRetentionDays * DAY_MS
  let removed = 0
  for (const item of listBackups(dir)) {
    if (item.label !== 'auto') continue
    if (Date.parse(item.createdAt) >= cutoff) continue
    try {
      rmSync(path.join(dir, item.filename), { force: true })
      removed++
      log.info(`[backup] régi mentés törölve (>${config.backupRetentionDays} nap): ${item.filename}`)
    } catch (err) {
      log.warn({ err, file: item.filename }, '[backup] a régi mentés törlése nem sikerült')
    }
  }
  return removed
}

/* ------------------------------------------------------------------ *
 * Az ütemezett mentés egészsége — ebből lesz a /ready és a piros sáv
 * ------------------------------------------------------------------ */

let consecutiveFailures = 0
let lastFailure: string | null = null
let lastSuccessAt: string | null = null

/** Ennyi egymást követő hiba után degradál a /ready és pirosra vált a rendszer-sáv. */
export const BACKUP_FAILURE_LIMIT = 2

/**
 * Az ütemező jelenti be az eredményt. Visszaadja az EGYMÁST KÖVETŐ hibák
 * számát — a v3-ban egy sikertelen mentés csak egy log-sor volt egy külön
 * fájlban (`/data/backup.log`), amit soha senki nem nézett meg.
 */
export function noteScheduledBackup(result: { ok: boolean; error?: string }): number {
  if (result.ok) {
    consecutiveFailures = 0
    lastFailure = null
    lastSuccessAt = new Date().toISOString()
    return 0
  }
  consecutiveFailures++
  lastFailure = result.error ?? 'ismeretlen hiba'
  return consecutiveFailures
}

/** Csak tesztekhez: a számláló alaphelyzetbe állítása. */
export function resetBackupHealth(): void {
  consecutiveFailures = 0
  lastFailure = null
  lastSuccessAt = null
}

export interface BackupHealth {
  /** false, ha két (BACKUP_FAILURE_LIMIT) egymást követő mentés elbukott. */
  ok: boolean
  /** A legfrissebb mentés ideje ISO-alakban, vagy null. */
  lastBackup: string | null
  /** Egymást követő sikertelen ÜTEMEZETT mentések száma. */
  consecutiveFailures: number
  reason?: string
}

/**
 * A `/ready` `checks.backupDir` blokkjának MENTÉS-oldali fele.
 *
 * A mappa írhatóságát szándékosan NEM méri: azt az indulási önteszt
 * (`runSelfTest().backupDir`) adja, és a health-route a kettőt fűzi össze —
 * egy írhatóság-mérés van a rendszerben, nem kettő:
 *
 *   const self = runSelfTest().backupDir
 *   const health = backupHealth()
 *   checks.backupDir = {
 *     ...self, ...health,
 *     ok: self.ok && health.ok,
 *     reason: self.reason ?? health.reason,
 *   }
 */
export function backupHealth(dir: string = config.backupDir): BackupHealth {
  const lastBackup = listBackups(dir)[0]?.createdAt ?? lastSuccessAt

  if (consecutiveFailures >= BACKUP_FAILURE_LIMIT) {
    return {
      ok: false,
      lastBackup,
      consecutiveFailures,
      reason: `${consecutiveFailures} egymást követő sikertelen mentés — utolsó hiba: ${lastFailure ?? 'ismeretlen'}`,
    }
  }

  return { ok: true, lastBackup, consecutiveFailures }
}
