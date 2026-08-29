/**
 * Brute-force zárolás a PIN-es belépéshez és a kioszk-rögzítéshez.
 *
 * KULCS: `userId + IP` páros — NEM csak IP.
 * Indok: a jelenléti kioszk közös tablet, onnan húsz ember jelentkezik
 * ugyanarról az IP-ről. IP-alapú kulccsal öt hibás próba az egész műszakot
 * kizárná. Így egy dolgozó hibája csak őt zárja ki, csak arról a gépről.
 *
 * A 429-es válasz MINDIG kap `retryAfterSec`-et, hogy a UI visszaszámolhasson.
 * Sikeres belépés CSAK a saját kulcs számlálóját nullázza — más dolgozó
 * számlálójához nem nyúl.
 *
 * ponytail: in-memory Map, egyetlen API-folyamatra jó (restartkor ürül).
 * Több példány esetén közös tárra (Redis) kell váltani — a modul felülete
 * változatlan marad.
 */
import { config } from '../config.js'

interface Attempt {
  /** Hibás próbálkozások száma az aktuális ablakban. */
  count: number
  /** Az utolsó hibás próba ideje (ms). */
  lastFailAt: number
  /** Eddig zárolt (ms epoch); 0 = nincs zárolás. */
  lockedUntil: number
}

export interface LockoutStatus {
  /** Igaz, ha most zárolva van — a hívó ilyenkor 429-et ad. */
  locked: boolean
  /** Hátralévő másodpercek (0, ha nincs zárolás). */
  retryAfterSec: number
  /** Hibás próbálkozások száma az ablakban. */
  failedCount: number
}

/** Kulcsonként (userId|ip) egy bejegyzés. */
const attempts = new Map<string, Attempt>()

/** IP-nkénti laza elárasztás-számláló (csak a kioszk-végponthoz). */
interface FloodWindow {
  windowStart: number
  count: number
}
const ipFlood = new Map<string, FloodWindow>()

/** Az elárasztás-védelem szándékosan laza: húsz ember egy tabletről elférjen. */
const IP_FLOOD_WINDOW_MS = 60_000
const IP_FLOOD_MAX = 120

/** Memória-plafon: efölött takarítunk, hogy egy szkennelés ne fújja fel a Mapet. */
const MAX_ENTRIES = 20_000

function keyOf(userId: string, ip: string): string {
  return `${userId}|${ip}`
}

function lockoutMs(): number {
  return config.loginLockoutSeconds * 1000
}

function statusOf(entry: Attempt | undefined, now: number): LockoutStatus {
  if (!entry) return { locked: false, retryAfterSec: 0, failedCount: 0 }
  if (entry.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
      failedCount: entry.count,
    }
  }
  return { locked: false, retryAfterSec: 0, failedCount: entry.count }
}

/**
 * Lejárt zárolás és elévült számláló takarítása egy bejegyzésen.
 * A számláló akkor évül el, ha az utolsó hibás próba óta eltelt a zárolási idő —
 * különben egy fél év alatt összegyűlt négy elgépelés az ötödiknél zárolna.
 */
function decay(entry: Attempt, now: number): Attempt {
  if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
    entry.lockedUntil = 0
    entry.count = 0
  }
  if (entry.lockedUntil === 0 && now - entry.lastFailAt > lockoutMs()) {
    entry.count = 0
  }
  return entry
}

function prune(now: number): void {
  if (attempts.size <= MAX_ENTRIES) return
  for (const [key, entry] of attempts) {
    if (entry.lockedUntil <= now && now - entry.lastFailAt > lockoutMs()) {
      attempts.delete(key)
    }
  }
  // Ha még mindig tele van, inkább mindent eldobunk, mint hogy elfogyjon a memória.
  if (attempts.size > MAX_ENTRIES) attempts.clear()
}

/** Zárolt-e ez a userId+IP páros? Mellékhatás nélküli lekérdezés. */
export function checkLockout(userId: string, ip: string, now: number = Date.now()): LockoutStatus {
  const key = keyOf(userId, ip)
  const entry = attempts.get(key)
  if (!entry) return { locked: false, retryAfterSec: 0, failedCount: 0 }
  const fresh = decay(entry, now)
  if (fresh.count === 0 && fresh.lockedUntil === 0) attempts.delete(key)
  return statusOf(attempts.get(key), now)
}

/**
 * Hibás PIN rögzítése. A visszaadott állapot MÁR a mostani hibát is tartalmazza —
 * a hívó ebből tudja, hogy 401-et vagy 429-et küldjön.
 */
export function recordFailure(userId: string, ip: string, now: number = Date.now()): LockoutStatus {
  const key = keyOf(userId, ip)
  const entry = decay(attempts.get(key) ?? { count: 0, lastFailAt: now, lockedUntil: 0 }, now)

  entry.count += 1
  entry.lastFailAt = now
  if (entry.count >= config.loginMaxFailed) {
    entry.lockedUntil = now + lockoutMs()
  }
  attempts.set(key, entry)
  prune(now)

  return statusOf(entry, now)
}

/**
 * Sikeres belépés — CSAK ennek a userId+IP párosnak a számlálóját nullázza.
 * Ugyanarról az IP-ről más dolgozó zárolása érintetlen marad.
 */
export function clearFailures(userId: string, ip: string): void {
  attempts.delete(keyOf(userId, ip))
}

/**
 * Laza IP-limit a kioszk-végponthoz: a teljes elárasztás ellen véd, de
 * annyira megengedő, hogy egy közös tabletről normál műszakkezdés beleférjen.
 */
export function checkIpFlood(ip: string, now: number = Date.now()): LockoutStatus {
  const win = ipFlood.get(ip)
  if (!win || now - win.windowStart >= IP_FLOOD_WINDOW_MS) {
    ipFlood.set(ip, { windowStart: now, count: 1 })
    if (ipFlood.size > MAX_ENTRIES) ipFlood.clear()
    return { locked: false, retryAfterSec: 0, failedCount: 1 }
  }
  win.count += 1
  if (win.count > IP_FLOOD_MAX) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((win.windowStart + IP_FLOOD_WINDOW_MS - now) / 1000)),
      failedCount: win.count,
    }
  }
  return { locked: false, retryAfterSec: 0, failedCount: win.count }
}

/** Teszt-segéd: minden számláló törlése. */
export function resetLockouts(): void {
  attempts.clear()
  ipFlood.clear()
}
