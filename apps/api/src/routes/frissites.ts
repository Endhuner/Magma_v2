/**
 * Frissítés-végpontok — MIND `requireRole('admin')`.
 *
 *   GET  /api/v1/frissites   → mi fut, mi elérhető, mik az új commitok, és a napló
 *   POST /api/v1/frissites   → { commit } — leteszi a kérelem-fájlt
 *
 * MIÉRT CSAK EGY FÁJLT ÍRUNK, ÉS MIÉRT NEM HÍVUNK DOCKERT:
 * a szerver a konténerben, nem-rootként, célzott seccomp-profillal fut. A saját
 * képfájlját nem tudja újraépíteni és kicserélni — ahhoz a `/var/run/docker.sock`
 * kellene neki, ami GAZDAGÉP-ROOT egy PIN-nel védett műhelyi appnak; és a cserét
 * kiszolgáló folyamat a csere pillanatában megölné magát. Ezért a munkát a
 * `frissito` konténer végzi (ld. `docker/frissito.sh`), az app pedig egyetlen
 * fájlt tesz le a saját adatmappájába. Nulla új jogosultság, nulla kimenő
 * hálózati hívás, nincs GitHub-token a konténerben.
 *
 * AZ ÁLLAPOTFÁJL `kulcs=ertek` SOROK, NEM JSON. Azt a fájlt egy shell-script
 * írja, és a commit-üzenetek idézőjelet meg visszaperjelet is tartalmaznak — a
 * shellből gyártott JSON pont ezen hasal el. Így nincs escape-elés, a fájl az
 * Unraid termináljában is olvasható, és az értelmezés itt, típusosan történik.
 * Az `=`-t az ELSŐ előfordulásnál kell vágni: a commit-üzenetben lehet további.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { config } from '../config.js'
import { requireRole } from '../lib/authGuards.js'
import { recordAudit, auditActorFrom } from '../lib/auditService.js'
import { ConflictError } from '../lib/errors.js'
import { APP_VERSION } from '../version.js'

/** A figyelő és az app EGYETLEN találkozási pontja — három fájl egy mappában. */
const FRISS_DIR = (): string => path.join(config.dataDir, 'frissites')
const ALLAPOT_FILE = (): string => path.join(FRISS_DIR(), 'allapot.txt')
const NAPLO_FILE = (): string => path.join(FRISS_DIR(), 'naplo.txt')
const KERELEM_FILE = (): string => path.join(FRISS_DIR(), 'kerelem')

/** A naplóból ennyi sor megy ki — a fájl 2000 sornál nyíródik (frissito.sh). */
const NAPLO_SOROK = 80

/**
 * Meddig hihetünk az állapotfájlnak?
 *
 * A `keszen` állapotot a figyelő félpercenként újraírja, tehát 5 perc némaság
 * már azt jelenti, hogy nem fut. A `frissit` viszont EGYSZER íródik ki, és
 * utána jön a 3–6 perces építés — ott az 5 perc hamis riasztás volna. A 30 perc
 * a ceiling: ennyi idő után egy építés tényleg nem fut már.
 */
const KESZEN_AVUL_MS = 5 * 60 * 1000
const FRISSIT_AVUL_MS = 30 * 60 * 1000

export type FrissitesAllapot = 'keszen' | 'frissit' | 'hiba' | 'nincs-figyelo'

export interface FrissitesCommit {
  sha: string
  uzenet: string
}

export interface FrissitesValasz {
  allapot: FrissitesAllapot
  ellenorizve: string | null
  ag: string | null
  /**
   * A verzió a VÁLASZOLÓ folyamat saját száma (APP_VERSION) — ez az egyetlen
   * forrás, ami nem tud tévedni arról, mi fut. A commit a figyelő jelölőjéből
   * jön, és `null`, amíg az első gombos frissítés le nem futott (ld.
   * frissito.sh, TELEPITETT).
   */
  fut: { verzio: string; commit: string | null }
  elerheto: { verzio: string; commit: string } | null
  ujCommitok: FrissitesCommit[]
  naplo: string
}

function olvasHaVan(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    // Nincs fájl, vagy nem olvasható: a figyelő még soha nem futott. Ez NEM
    // hiba — a `nincs-figyelo` állapot pontosan ezt mondja ki a felületnek.
    return null
  }
}

/** `kulcs=ertek` sorok → kulcs → értékek. Az ismétlődő kulcs (commit) listát ad. */
function parseAllapot(tartalom: string): Map<string, string[]> {
  const ki = new Map<string, string[]>()
  for (const sor of tartalom.split('\n')) {
    const vago = sor.indexOf('=')
    if (vago <= 0) continue
    const kulcs = sor.slice(0, vago).trim()
    const ertek = sor.slice(vago + 1).trim()
    const meglevo = ki.get(kulcs)
    if (meglevo) meglevo.push(ertek)
    else ki.set(kulcs, [ertek])
  }
  return ki
}

function elso(mezok: Map<string, string[]>, kulcs: string): string | null {
  const v = mezok.get(kulcs)
  return v && v[0] !== undefined && v[0] !== '' ? v[0] : null
}

/** „a1b2c3d rendelés: valami" → { sha, uzenet }. */
function parseCommit(sor: string): FrissitesCommit | null {
  const szokoz = sor.indexOf(' ')
  if (szokoz <= 0) return sor === '' ? null : { sha: sor, uzenet: '' }
  return { sha: sor.slice(0, szokoz), uzenet: sor.slice(szokoz + 1) }
}

function avult(ellenorizve: string | null, allapot: string, most: number): boolean {
  if (ellenorizve === null) return true
  const ido = Date.parse(ellenorizve)
  if (Number.isNaN(ido)) return true
  const hatar = allapot === 'frissit' ? FRISSIT_AVUL_MS : KESZEN_AVUL_MS
  return most - ido > hatar
}

export function olvasFrissitesAllapot(most: number = Date.now()): FrissitesValasz {
  const nyers = olvasHaVan(ALLAPOT_FILE())
  const naplo = (olvasHaVan(NAPLO_FILE()) ?? '').split('\n').slice(-NAPLO_SOROK).join('\n').trim()

  if (nyers === null) {
    return {
      allapot: 'nincs-figyelo',
      ellenorizve: null,
      ag: null,
      fut: { verzio: APP_VERSION, commit: null },
      elerheto: null,
      ujCommitok: [],
      naplo,
    }
  }

  const mezok = parseAllapot(nyers)
  const ellenorizve = elso(mezok, 'ellenorizve')
  const nyersAllapot = elso(mezok, 'allapot') ?? 'keszen'
  const elerhetoVerzio = elso(mezok, 'elerheto_verzio')
  const elerhetoCommit = elso(mezok, 'elerheto_commit')

  // Egy hibás vagy ismeretlen állapot-szó ne okozzon „jónak látszó" választ:
  // amit nem ismerünk fel, az `hiba` — a napló ott van mellette.
  const ismert: FrissitesAllapot[] = ['keszen', 'frissit', 'hiba']
  const allapot: FrissitesAllapot = avult(ellenorizve, nyersAllapot, most)
    ? 'nincs-figyelo'
    : ((ismert as string[]).includes(nyersAllapot) ? (nyersAllapot as FrissitesAllapot) : 'hiba')

  return {
    allapot,
    ellenorizve,
    ag: elso(mezok, 'agy'),
    fut: { verzio: APP_VERSION, commit: elso(mezok, 'fut_commit') },
    elerheto:
      elerhetoVerzio !== null && elerhetoCommit !== null
        ? { verzio: elerhetoVerzio, commit: elerhetoCommit }
        : null,
    ujCommitok: (mezok.get('commit') ?? [])
      .map(parseCommit)
      .filter((c): c is FrissitesCommit => c !== null),
    naplo,
  }
}

/**
 * A kért commit. A `frissito.sh` ugyanezt a formát ÚJRA ellenőrzi, és azt is
 * megnézi, hogy a commit az ág ősei között van-e — ez a kettő szándékosan két
 * helyen áll: itt a 400-as hibaüzenetért, ott a bizalmi határ miatt.
 */
const kerelemSchema = z.object({
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/, 'A commit azonosítója 7–40 hexadecimális karakter.'),
})

export async function frissitesRoutes(app: FastifyInstance): Promise<void> {
  const adminOnly = { preHandler: requireRole('admin') }

  app.get('/frissites', adminOnly, async () => olvasFrissitesAllapot())

  app.post('/frissites', adminOnly, async (req) => {
    const { commit } = kerelemSchema.parse(req.body)
    const elotte = olvasFrissitesAllapot()

    // Két egyszerre indított építés a 20 GB-os Docker-lemezen (7,6 GB szabad)
    // elfogyasztja a helyet — ez a 409 nem kozmetika.
    if (elotte.allapot === 'frissit') {
      throw new ConflictError('Már fut egy frissítés. Várd meg, amíg befejeződik.')
    }
    if (elotte.allapot === 'nincs-figyelo') {
      throw new ConflictError(
        'A frissítés figyelője nem fut a szerveren, ezért a gomb most nem tud dolgozni. Szólj a rendszergazdának.',
      )
    }

    mkdirSync(FRISS_DIR(), { recursive: true })
    writeFileSync(KERELEM_FILE(), `${commit}\n`, 'utf8')

    // A telepítés a rendszer legnagyobb hatású művelete: hogy KI élesített és
    // MIT, annak a változásnaplóban a helye.
    //
    // Az akció `status`, NEM `update`: a `recordAudit` az üres `changes`-ű
    // `update`-et szándékosan ELDOBJA (nincs mezőnkénti előtte/utána, amit
    // felsorolhatnánk — a változás maga a telepítés).
    const ujak = elotte.ujCommitok.map((c) => `${c.sha} ${c.uzenet}`).join('\n')
    recordAudit({
      entityType: 'frissites',
      entityId: commit,
      entityName: elotte.elerheto?.verzio !== undefined ? `v${elotte.elerheto.verzio}` : commit,
      action: 'status',
      notes: ujak === '' ? undefined : ujak,
      actor: auditActorFrom(req),
    })

    req.log.warn({ commit, rolVerzio: elotte.fut.verzio }, '[frissites] frissítés kérve a felületről')
    return { kerve: commit }
  })
}
