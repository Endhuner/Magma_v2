/**
 * Öt mezős cron — az EGYETLEN cron-nyelvtan a rendszerben.
 *
 * Ez a modul szándékosan NEM importál semmit (a `config.ts`-t sem), mert a
 * config maga hívja az `isValidCron`-t a `BACKUP_CRON` ellenőrzésére, az
 * ütemező pedig a `parseCron`/`nextCronRun`-t. Két külön nyelvtan (egy
 * „szerkezeti ellenőrző" a configban és egy „igazi" a scheduleben) pontosan az
 * a minta, amitől egy elgépelt kifejezés átcsúszik a validáláson, aztán
 * indulásnál dob — vagy fordítva: a config elutasít valamit, amit az ütemező
 * megértene.
 *
 * Támogatott: `*`, szám, `a-b` tartomány, `a,b,c` lista, `.../n` lépés.
 * NEM támogatott: hónap-/napnevek (JAN, MON), `@daily`, `L`, `#`.
 *
 * ponytail: nincs cron-könyvtár. A teljes nyelvtan ~60 sor, és a következő
 * futásidőt amúgy is percenkénti előrelépéssel keressük (lásd `nextCronRun`).
 */

/** Egy cron-mező feloldva. */
export interface CronField {
  values: ReadonlySet<number>
  /** false, ha a mező sima `*` — a nap/hét VAGY-szabályhoz kell. */
  restricted: boolean
}

export interface ParsedCron {
  minute: CronField
  hour: CronField
  dayOfMonth: CronField
  month: CronField
  dayOfWeek: CronField
  /** A normalizált forrás-kifejezés — a naplóba és a hibaüzenetbe. */
  source: string
}

/** Értelmezhetetlen cron-kifejezés. A hívó dönti el, dob vagy `false`-t ad. */
export class CronParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CronParseError'
  }
}

const FIELD_BOUNDS: ReadonlyArray<readonly [number, number, string]> = [
  [0, 59, 'perc'],
  [0, 23, 'óra'],
  [1, 31, 'nap'],
  [1, 12, 'hónap'],
  [0, 7, 'hét napja'],
]

function parseField(spec: string, min: number, max: number, label: string, source: string): CronField {
  const values = new Set<number>()
  let restricted = false

  for (const part of spec.split(',')) {
    const [range, stepText, ...rest] = part.split('/')
    if (rest.length > 0 || range === undefined || range === '') {
      throw new CronParseError(`Értelmezhetetlen cron-mező (${label}): '${part}' — '${source}'`)
    }

    const step = stepText === undefined ? 1 : Number(stepText)
    if (!Number.isInteger(step) || step < 1) {
      throw new CronParseError(`Érvénytelen cron-lépés (${label}): '${part}' — '${source}'`)
    }

    let from = min
    let to = max
    if (range === '*') {
      // A `*/n` már szűkítés: a nap/hét VAGY-szabály szempontjából számít.
      if (stepText !== undefined) restricted = true
    } else {
      restricted = true
      const bounds = range.split('-')
      from = Number(bounds[0])
      to = bounds.length === 2 ? Number(bounds[1]) : from
      if (
        bounds.length > 2 ||
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < min ||
        to > max ||
        from > to
      ) {
        throw new CronParseError(`Érvénytelen cron-tartomány (${label}): '${part}' — '${source}'`)
      }
    }

    for (let value = from; value <= to; value += step) values.add(value)
  }

  if (values.size === 0) {
    throw new CronParseError(`Üres cron-mező (${label}): '${spec}' — '${source}'`)
  }
  return { values, restricted }
}

/** Cron-kifejezés → előre kiszámolt halmazok. Érvénytelen kifejezésre dob. */
export function parseCron(expression: string): ParsedCron {
  const source = expression.trim()
  const fields = source.split(/\s+/)
  if (fields.length !== 5) {
    throw new CronParseError(
      `A cron-kifejezés nem öt mezős: '${expression}' — öt mező kell, pl. 0 6,18 * * *`,
    )
  }

  const parsed = fields.map((field, index) => {
    const [min, max, label] = FIELD_BOUNDS[index] as readonly [number, number, string]
    return parseField(field, min, max, label, source)
  })

  const dayOfWeek = parsed[4] as CronField
  // A cronban a 7 is vasárnap; a JS `getDay()` viszont 0-t ad rá.
  const weekValues = new Set(dayOfWeek.values)
  if (weekValues.has(7)) weekValues.add(0)

  return {
    minute: parsed[0] as CronField,
    hour: parsed[1] as CronField,
    dayOfMonth: parsed[2] as CronField,
    month: parsed[3] as CronField,
    dayOfWeek: { values: weekValues, restricted: dayOfWeek.restricted },
    source,
  }
}

/**
 * Elgépelt-e a kifejezés? A `config.ts` `BACKUP_CRON`-ellenőrzése ezt hívja —
 * így a validálás és a tényleges ütemezés ugyanazt a nyelvtant használja.
 */
export function isValidCron(expression: string): boolean {
  try {
    parseCron(expression)
    return true
  } catch {
    // ponytail: szándékos — a hívó csak igen/nem választ vár, a részletes
    // üzenetet a config maga fogalmazza meg a saját hibalistájába.
    return false
  }
}

/**
 * Illeszkedik-e az adott HELYI idejű perc a kifejezésre?
 *
 * A nap/hét mezők a POSIX-szabály szerint VAGY-kapcsolatban állnak, ha
 * mindkettő szűkített — `0 6 1 * 1` = minden elsején ÉS minden hétfőn.
 */
export function cronMatches(cron: ParsedCron, at: Date): boolean {
  const dayByMonth = cron.dayOfMonth.values.has(at.getDate())
  const dayByWeek = cron.dayOfWeek.values.has(at.getDay())
  const dayOk =
    cron.dayOfMonth.restricted && cron.dayOfWeek.restricted
      ? dayByMonth || dayByWeek
      : dayByMonth && dayByWeek

  return (
    cron.minute.values.has(at.getMinutes()) &&
    cron.hour.values.has(at.getHours()) &&
    cron.month.values.has(at.getMonth() + 1) &&
    dayOk
  )
}

/** Legfeljebb egy évre előre keresünk — utána a kifejezés soha nem illeszkedik (pl. 02.30.). */
const SEARCH_LIMIT_MINUTES = 366 * 24 * 60

/**
 * A következő illeszkedő perc a megadott időpont UTÁN, helyi idő szerint.
 * `null`, ha egy éven belül soha nem fut le.
 *
 * ponytail: percenkénti előreléptetés, nem naptár-algebra. Legrosszabb esetben
 * ~527 ezer olcsó halmaz-lekérdezés (néhány tíz ms), és csak akkor fut végig,
 * ha a kifejezés tényleg soha nem illeszkedik — cserébe a téli/nyári
 * időszámítás váltása magától helyes, mert a `setMinutes` a helyi naptárban
 * lép. Ha valaha percenként kellene újraszámolni, itt jön a naptár-algebra.
 */
export function nextCronRun(cron: ParsedCron, from: Date = new Date()): Date | null {
  const at = new Date(from.getTime())
  at.setSeconds(0, 0)
  at.setMinutes(at.getMinutes() + 1)
  for (let i = 0; i < SEARCH_LIMIT_MINUTES; i++) {
    if (cronMatches(cron, at)) return at
    at.setMinutes(at.getMinutes() + 1)
  }
  return null
}
