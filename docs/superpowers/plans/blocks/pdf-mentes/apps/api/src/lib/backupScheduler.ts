/**
 * Mentés-ütemező — a Node-FOLYAMATON BELÜL, nem konténer-crond.
 *
 * A v3.5.1-ben két ütemezés élt egymás mellett: a `scheduledBackup.ts`
 * `setInterval`-ja és az Unraid image crondja. A `setInterval` minden
 * újraindításnál eltolódott, a crond pedig a shell-es `cp`-t hívta. Itt egy
 * ütemező van, cron-kifejezéssel (`BACKUP_CRON`), és mindig a `backupService`
 * `.backup()`-ját hívja.
 *
 * SZABÁLY: az indulási napló MINDIG kiírja a KÖVETKEZŐ futás időpontját —
 * a némán nem futó mentés a legdrágább hiba, tehát látszania kell, hogy él.
 * SZABÁLY: a mentés naplója a fő stdout-ra megy (pino), NEM külön fájlba.
 */
import type { FastifyBaseLogger } from 'fastify'
import { config, localTimeIn } from '../config.js'
import { CronParseError, nextCronRun, parseCron, type ParsedCron } from './cron.js'
import { InternalError } from './errors.js'
import {
  BACKUP_FAILURE_LIMIT,
  createBackup,
  noteScheduledBackup,
  pruneOldBackups,
} from './backupService.js'

/** A `setTimeout` felső korlátja ~24,8 nap; ennél ritkább cronnál részletekben várunk. */
const MAX_TIMEOUT_MS = 6 * 60 * 60 * 1000

let timer: NodeJS.Timeout | null = null
let plannedNextRun: Date | null = null

/** A következő tervezett futás, vagy null (nincs ütemezés). */
export function nextBackupRunAt(): Date | null {
  return plannedNextRun
}

/**
 * Egy ütemezett mentés lefuttatása. SOHA nem dob: a hibát naplózza és lépteti
 * az egymást követő hibák számlálóját, amiből a `/ready` degradálása lesz.
 */
export async function runScheduledBackup(log: FastifyBaseLogger): Promise<void> {
  try {
    await createBackup('auto', log)
    pruneOldBackups(log)
    noteScheduledBackup({ ok: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const failures = noteScheduledBackup({ ok: false, error: message })
    log.error(
      { err, consecutiveFailures: failures },
      `[backup] az ütemezett mentés SIKERTELEN (${failures}. egymás utáni hiba)`,
    )
    if (failures >= BACKUP_FAILURE_LIMIT) {
      log.error(
        `[backup] ${failures} egymást követő hiba — a /ready mostantól degraded, a rendszer-sáv pirosra vált`,
      )
    }
  }
}

function scheduleNext(cron: ParsedCron, log: FastifyBaseLogger): void {
  const next = nextCronRun(cron)
  if (next === null) {
    plannedNextRun = null
    log.error(`[backup] a BACKUP_CRON='${cron.source}' egy éven belül SOHA nem fut le — nincs ütemezés`)
    return
  }

  plannedNextRun = next
  log.info(`[backup] következő mentés: ${localTimeIn(config.timezone, next)} (${config.timezone})`)
  armTimer(cron, log)
}

/** A várakozás felszeletelve, hogy a `setTimeout` korlátja ne csonkoljon. */
function armTimer(cron: ParsedCron, log: FastifyBaseLogger): void {
  const target = plannedNextRun
  if (target === null) return
  const remaining = target.getTime() - Date.now()

  if (remaining > MAX_TIMEOUT_MS) {
    // Alvásból ébredve vagy óraállítás után a maradék idő újraszámolódik.
    timer = setTimeout(() => armTimer(cron, log), MAX_TIMEOUT_MS)
    timer.unref()
    return
  }

  timer = setTimeout(() => {
    timer = null
    void runScheduledBackup(log).finally(() => {
      // Csak akkor ütemezünk újra, ha közben nem állították le.
      if (plannedNextRun !== null) scheduleNext(cron, log)
    })
  }, Math.max(0, remaining))
  timer.unref()
}

/**
 * Az ütemező indítása (a `buildApp` hívja, a `listen` előtt). Idempotens —
 * kétszer hívva nem duplikál. Kikapcsolt mentésnél is HANGOS: kiírja, hogy
 * nem fog futni.
 */
export function startBackupScheduler(log: FastifyBaseLogger): void {
  // A `plannedNextRun` is szerepel a feltételben: a mentés futása közben a
  // `timer` pillanatnyilag null, és egy második indítás duplikálná az ütemezést.
  if (timer !== null || plannedNextRun !== null) return

  if (!config.backupEnabled) {
    log.info('[backup] ütemezett mentés KIKAPCSOLVA (BACKUP_ENABLED=false)')
    plannedNextRun = null
    return
  }

  let cron: ParsedCron
  try {
    cron = parseCron(config.backupCron)
  } catch (err) {
    // Ide csak akkor jutunk, ha a config `isValidCron`-ja átengedte — ugyanaz
    // a nyelvtan, tehát ez programozói hiba, nem üzemeltetői elgépelés.
    if (err instanceof CronParseError) {
      throw new InternalError(`[backup] a BACKUP_CRON nem értelmezhető: ${err.message}`, { cause: err })
    }
    throw err
  }
  scheduleNext(cron, log)
}

/** Leállítás (szabályos leállás és tesztek). */
export function stopBackupScheduler(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  plannedNextRun = null
}
