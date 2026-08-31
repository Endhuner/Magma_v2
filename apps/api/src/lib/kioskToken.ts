/**
 * KIOSZK-ESZKÖZKÓD — a műhelyi tablet SAJÁT azonossága.
 *
 * A baj, amit megold (biztonsági vizsgálat, F4). Az offline sor
 * visszajátszása (`POST /attendance/offline-punch`) BÁRMELYIK dolgozó
 * azonosítójával mehetett, mert a tablet operátor-munkamenetben áll, és a
 * kioszk-rács az egész műhelyt felsorolja. Ez a kioszknak kell — de ugyanezt
 * a kérést egy operátor a SAJÁT telefonjáról is elküldhette, tetszőleges
 * `employeeId`-vel és tetszőleges időponttal. Vagyis bárki hamisíthatott
 * bérszámfejtési adatot bárkinek.
 *
 * A megoldás NEM az volt, hogy a végpont szűkül önmagára (az megállítaná a
 * kioszkot), hanem hogy a JOG AZ ESZKÖZÉ lesz, nem az emberé:
 *
 *   érvényes eszközkód  → BÁRMELYIK dolgozó bélyegzése visszajátszható
 *   admin-munkamenet    → bármelyik dolgozóé (marad, ahogy volt)
 *   egyéb munkamenet    → KIZÁRÓLAG a sajátja (mint az `/attendance/month`)
 *
 * KEMÉNY SZABÁLY — az eszközkód NEM MUNKAMENET. Nem állít sütit, nem tölti ki
 * a `req.user`-t, és EGYETLEN másik végponton sem számít. Egyetlen dolgot ad
 * meg: hogy ez a kérés a műhely falán lógó tabletről jött. A `verifyKioskToken`
 * ezért nem `preHandlerHookHandler` — nincs olyan alakja, amit véletlenül egy
 * másik route őrei közé lehetne beilleszteni.
 *
 * KEMÉNY SZABÁLY — csak HASH tárolódik. Ugyanaz a bcrypt-primitív, ami a
 * PIN-t őrzi (`passwords.ts`), ugyanazzal a konstans-idejű ággal hiányzó
 * hashre. A nyílt kód EGYSZER, a generáláskor látszik; utána semmilyen
 * végpont nem adja vissza (`kioskTokenStatus` csak a létezését és a
 * dátumát mondja meg).
 *
 * ponytail: `app_settings` sor, nem új tábla. Egy titok, egy sor, a
 * `writeSetting` pedig hozza a Zod-validálást, a tranzakciót és az auditot
 * ingyen. Ha valaha eszközönként külön kód kellene (több tablet, külön
 * visszavonással), a felső korlát egy `kiosk_devices` tábla — de MA egy
 * tablet van, és a visszavonás „generálj újat" mozdulattal is teljes.
 */
import type { FastifyBaseLogger, FastifyRequest } from 'fastify'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { readSetting, writeSetting } from './appSettings.js'
import type { AuditActor } from './auditService.js'
import { hashPin, verifyPin } from './passwords.js'

/** A tárolt sor kulcsa az `app_settings` táblában. */
export const KIOSK_TOKEN_KEY = 'kiosk-token'

/** A kérés fejléce, amiben a tablet a kódot küldi. */
export const KIOSK_TOKEN_HEADER = 'x-kiosk-token'

/**
 * A tárolt alak. A `hash === null` a VISSZAVONT állapot: a sor megmarad
 * (az audit-nyom is), de egyetlen kód sem érvényes rá.
 */
const kioskTokenSchema = z.object({
  hash: z.string().nullable(),
  createdAt: z.string(),
})

type KioskTokenRow = z.infer<typeof kioskTokenSchema>

/** Nincs kód: a sor még meg sem született, vagy visszavonták. */
const NINCS: KioskTokenRow = { hash: null, createdAt: '' }

/**
 * 32 bájt (256 bit) entrópia, base64url-ben 43 karakter.
 *
 * Miért nem PIN-szerű rövid kód? Mert ezt nem ember gépeli be fejből, hanem
 * egyszer beilleszti a tabletre — tehát nincs ok gyengíteni. 43 karakter a
 * bcrypt 72 bájtos bemeneti korlátja alatt marad, tehát nem csonkul.
 */
function ujKod(): string {
  return randomBytes(32).toString('base64url')
}

function tarolt(log?: FastifyBaseLogger): KioskTokenRow {
  return readSetting(KIOSK_TOKEN_KEY, kioskTokenSchema, NINCS, log)
}

/**
 * Új eszközkód. A NYÍLT kódot adja vissza — ez az EGYETLEN alkalom, amikor
 * létezik olvasható alakban; a hívónak azonnal a felhasználó elé kell tennie.
 * A régi kód ettől a pillanattól érvénytelen (egy tablet, egy kód).
 */
export function generateKioskToken(actor: AuditActor): { token: string; createdAt: string } {
  const token = ujKod()
  const createdAt = new Date().toISOString()
  // A `writeSetting` auditál is — az audit-sorba a HASH kerül, nem a kód.
  // (Az audit-napló amúgy is admin-only, és egy bcrypt-hash nem visszafejthető.)
  writeSetting(KIOSK_TOKEN_KEY, kioskTokenSchema, { hash: hashPin(token), createdAt }, actor)
  return { token, createdAt }
}

/** Visszavonás: a sor marad, a hash nem. Innentől minden kód érvénytelen. */
export function revokeKioskToken(actor: AuditActor): void {
  writeSetting(KIOSK_TOKEN_KEY, kioskTokenSchema, NINCS, actor)
}

/** Amit a felület megtudhat: VAN-e kód és mióta. A kódot magát soha. */
export function kioskTokenStatus(log?: FastifyBaseLogger): {
  configured: boolean
  createdAt: string | null
} {
  const row = tarolt(log)
  return { configured: row.hash !== null, createdAt: row.hash === null ? null : row.createdAt }
}

/**
 * Küldött-e a kérés EGYÁLTALÁN eszközkódot.
 *
 * A jelenlét (nem az érvényessége) azért külön kérdés, mert a két eset más
 * választ érdemel: kód nélkül a munkamenet dönt (és a saját bélyegzés megy),
 * ROSSZ kóddal viszont a tablet be van állítva — csak elavult kóddal —, és
 * ezt meg kell mondani, nem 401-gyel elfedni.
 */
export function hasKioskTokenHeader(req: FastifyRequest): boolean {
  const raw = req.headers[KIOSK_TOKEN_HEADER]
  return typeof raw === 'string' && raw !== ''
}

/**
 * A kérés fejlécében küldött kód ellenőrzése.
 *
 * Hiányzó/visszavont hash mellett is lefut egy teljes bcrypt-kör
 * (`verifyPin`), tehát a válaszidőből nem derül ki, van-e beállított kód.
 */
export function verifyKioskToken(req: FastifyRequest): boolean {
  const raw = req.headers[KIOSK_TOKEN_HEADER]
  if (typeof raw !== 'string' || raw === '') return false
  return verifyPin(raw, tarolt(req.log).hash)
}
