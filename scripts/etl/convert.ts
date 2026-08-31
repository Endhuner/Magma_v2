/**
 * A v3 → v4 migráció tiszta konverterei.
 *
 * Nincs bennük I/O és nincs adatbázis-függés — ezért egyszerűen tesztelhetők,
 * és ezért itt van a rendszer legdrágább néma hibájának (a magyar vesszős
 * tizedes csendes csonkolása) az egyetlen védvonala.
 */

/** Sikeres konverzió. A `null` azt jelenti: nincs érték (üres forrásmező). */
export type ConvertOk<T> = { ok: true; value: T | null }
/** Sikertelen konverzió — az `error` a riportba kerülő magyar indoklás. */
export type ConvertFail = { ok: false; error: string }
export type ConvertResult<T> = ConvertOk<T> | ConvertFail

/**
 * Ismert egység-utótagok, amiket a v3 adatbázis a szám mögé írt
 * (` kg`, ` óra`). Hosszúság szerint csökkenő sorrendben próbáljuk őket,
 * hogy a `kg` ne a `g` szabályára illeszkedjen.
 */
export const UNIT_SUFFIXES: readonly string[] = [
  'óra',
  'ora',
  'huf',
  'eur',
  'pcs',
  'perc',
  'min',
  'dkg',
  'kg',
  'mm',
  'cm',
  'db',
  'ft',
  'h',
  'g',
  't',
  '%',
  '€',
]

const SORTED_UNITS = [...UNIT_SUFFIXES].sort((a, b) => b.length - a.length)

/** Szigorú tizedes-alak: a `0x10`, `1e5`, `—` és a `NaN` mind elbukik rajta. */
const STRICT_NUMBER = /^[+-]?\d+(\.\d+)?$/

/**
 * A KÖTÖTT KONVERZIÓS SORREND első lépése: az egység-utótag levágása.
 *
 * Csak akkor vágunk, ha az utótag előtt számjegy vagy szóköz áll — így a
 * puszta `kg` szöveg nem lesz üres string (és így hibaként jelenik meg,
 * nem némán nullaként).
 */
export function stripUnitSuffix(input: string): string {
  const trimmed = input.trim()
  for (const unit of SORTED_UNITS) {
    if (trimmed.length <= unit.length) continue
    if (trimmed.slice(-unit.length).toLowerCase() !== unit) continue
    const head = trimmed.slice(0, -unit.length)
    if (!/[\d\s]$/.test(head)) continue
    return head.trim()
  }
  return trimmed
}

/**
 * Tizedes szám kiolvasása a v3 TEXT oszlopokból.
 *
 * KÖTÖTT SORREND: (1) egység-utótag levágása, (2) `,` → `.`, (3) parse.
 * Fordított sorrendben a `"3,5"` a `Number()` kezében `NaN` lenne, a
 * SQLite `CAST` kezében pedig némán `3.0` — ez utóbbi ~30%-os súlyhiba.
 */
export function parseDecimal(raw: unknown): ConvertResult<number> {
  if (raw === null || raw === undefined) return { ok: true, value: null }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { ok: true, value: raw } : { ok: false, error: 'nem véges szám' }
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: `nem szöveges érték (${typeof raw})` }
  }

  // (1) egység-utótag levágása
  const withoutUnit = stripUnitSuffix(raw)
  if (withoutUnit === '') return { ok: true, value: null }

  // (2) magyar tizedesvessző → pont
  if (withoutUnit.includes(',') && withoutUnit.includes('.')) {
    return { ok: false, error: 'vessző és pont is szerepel benne — nem eldönthető, melyik a tizedesjel' }
  }
  const normalized = withoutUnit.replaceAll(',', '.')

  // (3) parse — szigorúan, hogy semmi ne csússzon át némán
  if (!STRICT_NUMBER.test(normalized)) {
    return { ok: false, error: 'nem értelmezhető számként' }
  }
  const value = Number(normalized)
  if (!Number.isFinite(value)) return { ok: false, error: 'nem véges szám' }
  return { ok: true, value }
}

/** Egész szám kiolvasása. A tizedesjegyet tartalmazó érték HIBA, nem kerekítés. */
export function parseIntegerStrict(raw: unknown): ConvertResult<number> {
  const decimal = parseDecimal(raw)
  if (!decimal.ok) return decimal
  if (decimal.value === null) return decimal
  if (!Number.isInteger(decimal.value)) {
    return { ok: false, error: 'egész szám szükséges, tizedesjegyet találtam' }
  }
  return decimal
}

/**
 * Névfeloldás kulcsa: ékezet- és kisbetű-érzéketlen, trimmelt, a belső
 * szóközök összevonva. A `""` visszatérés azt jelenti: nincs használható név.
 */
export function normalizeName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Egy zóna UTC-hez képesti eltolása milliszekundumban, egy adott pillanatra. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant))
  const p: Record<string, string> = {}
  for (const part of parts) p[part.type] = part.value
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour) % 24,
    Number(p.minute),
    Number(p.second),
  )
  return asUtc - instant
}

/**
 * A v3 `attendance_entries` helyi dátum+idő párosából ISO UTC időbélyeg.
 *
 * A v3 a `date` + `in_time` mezőt HELYI időként tárolta (a `created_at`
 * UTC-je ezt igazolja), a v4 `attendance_punches.in_at` viszont ISO UTC.
 * Zóna nélkül itt néma egy-két órás eltolódás keletkezne.
 *
 * ponytail: kétlépéses eltolás-keresés — a nyári/téli időszámítás váltásának
 * pontos órájában (évi két óra) egy órát tévedhet. Ha ez valaha számít,
 * a lépcső egy `Temporal.ZonedDateTime` hívásra cserélhető.
 */
export function localTimeToIso(date: unknown, time: unknown, timeZone: string): ConvertResult<string> {
  if (typeof date !== 'string' || date.trim() === '') return { ok: true, value: null }
  if (typeof time !== 'string' || time.trim() === '') return { ok: true, value: null }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    return { ok: false, error: 'a dátum nem YYYY-MM-DD alakú' }
  }
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time.trim())
  if (!m) return { ok: false, error: 'az időpont nem HH:MM alakú' }
  const hour = Number(m[1])
  const minute = Number(m[2])
  const second = Number(m[3] ?? '0')
  if (hour > 23 || minute > 59 || second > 59) return { ok: false, error: 'érvénytelen időpont' }

  const naive = Date.parse(
    `${date.trim()}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`,
  )
  if (Number.isNaN(naive)) return { ok: false, error: 'érvénytelen dátum' }

  let utc = naive - zoneOffsetMs(naive, timeZone)
  utc = naive - zoneOffsetMs(utc, timeZone)
  return { ok: true, value: new Date(utc).toISOString() }
}

/** JSON-tömb kiolvasása TEXT oszlopból. A sérült JSON HIBA, nem néma `[]`. */
export function parseJsonArray(raw: unknown): ConvertResult<unknown[]> {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: [] }
  if (typeof raw !== 'string') return { ok: false, error: 'nem szöveges JSON' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'sérült JSON' }
  }
  if (!Array.isArray(parsed)) return { ok: false, error: 'a JSON nem tömb' }
  return { ok: true, value: parsed }
}

/** JSON-objektum kiolvasása TEXT oszlopból. A sérült JSON HIBA, nem néma `{}`. */
export function parseJsonObject(raw: unknown): ConvertResult<Record<string, unknown>> {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: {} }
  if (typeof raw !== 'string') return { ok: false, error: 'nem szöveges JSON' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'sérült JSON' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'a JSON nem objektum' }
  }
  return { ok: true, value: parsed as Record<string, unknown> }
}

/**
 * A `SZL0007` / `CMR0012` alakú sorszám számjegyeinek kiolvasása.
 * Ismeretlen alak esetén `null` — a hívó dönti el, hogy az hiba-e.
 */
export function sequenceNumberValue(raw: unknown, prefix: string): number | null {
  if (typeof raw !== 'string') return null
  const m = new RegExp(`^${prefix}(\\d+)$`, 'i').exec(raw.trim())
  if (!m) return null
  return Number(m[1])
}
