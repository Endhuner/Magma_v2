/**
 * Authentikációs végpontok (a `/api/v1` prefix alatt regisztrálva):
 *
 *   POST /auth/login         — userId + PIN → JWT a `pp_session` sütiben
 *   POST /auth/logout        — süti törlése
 *   GET  /auth/me            — az aktuális felhasználó (frissen a DB-ből)
 *   GET  /auth/users-public  — belépésre kínált felhasználók (id + név + szerep)
 *
 * A `users-public` autentikáció NÉLKÜL hívható — a belépőképernyőnek tudnia
 * kell, ki választható. Csak id, név és szerep megy ki; PIN, e-mail soha.
 */
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import { getDb } from '../db/connection.js'
import { APPEARANCES, users } from '../db/schema.js'
import { verifyPin } from '../lib/passwords.js'
import { COOKIE_NAME, sessionCookieOptions } from '../lib/authPlugin.js'
import { requireAuth, tryAuth } from '../lib/authGuards.js'
import { checkLockout, clearFailures, recordFailure } from '../lib/lockout.js'
import { sendError, withBusyRetry, zodIssuesToFields } from '../lib/errors.js'

/**
 * A MEGJELENÉS beállítása — SZÁNDÉKOSAN ez az EGYETLEN mező a sémában.
 *
 * Ez a végpont a hívó SAJÁT sorát írja, és kizárólag ezt az egy oszlopot. Nem
 * `.passthrough()`, nem a generált `userInsertSchema` egy szűkítése: egy
 * kézzel kiírt, egymezős séma. Így egy jövőbeli séma-bővítés sem tud
 * véletlenül utat nyitni ide — a hiba, amit a bizonylat-végponton egyszer már
 * elkövettünk (a generált insert-séma MINDEN oszlopot engedett).
 */
const appearanceBodySchema = z
  .object({ appearance: z.enum(APPEARANCES) })
  .strict()

const loginBodySchema = z.object({
  userId: z.string().min(1, 'Válassz felhasználót'),
  pin: z.string().regex(/^\d{4,8}$/, 'A PIN 4–8 számjegy'),
})

export async function authRoutes(app: FastifyInstance): Promise<void> {
  // ---------------------------------------------------------------- BELÉPÉS
  app.post('/auth/login', async (req, reply) => {
    const parsed = loginBodySchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 'VALIDATION', 'Érvénytelen bejelentkezési adatok', {
        fields: zodIssuesToFields(parsed.error.issues),
      })
    }
    const { userId, pin } = parsed.data
    const ip = req.ip

    // Zárolás kulcsa: userId + IP páros — egy dolgozó hibája nem zárja ki a
    // többit ugyanarról a gépről (00-dontesek.md 10. döntés).
    const locked = checkLockout(userId, ip)
    if (locked.locked) {
      req.log.warn({ userId, ip, retryAfterSec: locked.retryAfterSec }, 'auth: belépés zárolva')
      return sendError(
        reply,
        'RATE_LIMIT',
        `Túl sok hibás próbálkozás — várj ${locked.retryAfterSec} másodpercet`,
        { retryAfterSec: locked.retryAfterSec },
      )
    }

    const db = getDb()
    const user = db.select().from(users).where(eq(users.id, userId)).get()

    // Konstans idő: nem létező vagy inaktív felhasználónál is lefut egy teljes
    // bcrypt-kör (a verifyPin null hash-re dummy hash ellen hasonlít), hogy a
    // válaszidő ne árulja el a létező felhasználókat.
    const ok = verifyPin(pin, user && user.active ? user.pinHash : null)

    if (!ok || !user) {
      const after = recordFailure(userId, ip)
      req.log.warn({ userId, ip, failedCount: after.failedCount }, 'auth: hibás belépés')
      if (after.locked) {
        return sendError(
          reply,
          'RATE_LIMIT',
          `Túl sok hibás próbálkozás — várj ${after.retryAfterSec} másodpercet`,
          { retryAfterSec: after.retryAfterSec },
        )
      }
      return sendError(reply, 'AUTH', 'Hibás felhasználó vagy PIN')
    }

    // Sikeres belépés: CSAK a saját userId+IP számlálója nullázódik.
    clearFailures(userId, ip)

    const now = new Date().toISOString()
    // A `sessionEpoch` a belépés MÁSODPERCÉRE áll (lefelé kerekítve), nem
    // nullára. A nullázás a korábbi kilépést csinálta volna vissza: egy
    // kiszivárgott, MÁR visszavont token a következő belépéstől újra dolgozott
    // volna a lejáratáig. Így a most kiadott token (`iat` = ugyanez a másodperc)
    // érvényes marad, a korábbi másodpercekben kiadottak viszont VÉGLEG
    // elévülnek. A kerekítés kell: a JWT `iat` másodperc-felbontású.
    // ponytail: a plafon EGY másodperc — a belépéssel azonos másodpercben
    // kiadott régi token túléli. Ha valaha ennél élesebb (vagy eszközönkénti)
    // kiléptetés kell, ott jön a jti-tiltólista; egy oszlop ezt nem tudja.
    const korszak = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString()
    withBusyRetry(() =>
      db.update(users).set({ lastLoginAt: now, sessionEpoch: korszak }).where(eq(users.id, user.id)).run(),
    )

    // Az `expiresIn` a `registerAuthPlugins` regisztrációjából jön
    // (`sign: { expiresIn: config.sessionTtlSeconds }`) — itt nem írjuk felül,
    // hogy a session-hossznak ne legyen második forrása (15. döntés).
    const token = await reply.jwtSign({ sub: user.id, name: user.name, role: user.role })
    reply.setCookie(COOKIE_NAME, token, sessionCookieOptions())

    req.log.info({ userId: user.id, role: user.role }, 'auth: sikeres belépés')
    return { id: user.id, name: user.name, role: user.role }
  })

  // ---------------------------------------------------------------- KILÉPÉS
  // A `tryAuth` SZÁNDÉKOS (nem `requireAuth`): a kilépés süti nélkül is
  // sikeresen zár, csak nincs kit visszavonni.
  app.post('/auth/logout', { preHandler: tryAuth }, async (req, reply) => {
    // SZERVER-OLDALI VISSZAVONÁS (munkamenet F1): a süti törlése csak a
    // böngészőt érinti — egy kimásolt token a lejáratáig élt tovább. A
    // munkamenet-korszak felírásával MINDEN korábban kiadott token elévül
    // (a `refreshSessionUser` kérésenként ellenőrzi).
    const userId = (req as { user?: { id: string } }).user?.id
    if (userId !== undefined) {
      const db = getDb()
      withBusyRetry(() =>
        db
          .update(users)
          .set({ sessionEpoch: new Date().toISOString() })
          .where(eq(users.id, userId))
          .run(),
      )
    }
    // Ugyanazokkal a jellemzőkkel törlünk, amikkel beállítottuk — eltérő `path`
    // vagy `sameSite` esetén a böngésző nem dobná el a sütit.
    const { httpOnly, secure, sameSite, path } = sessionCookieOptions()
    reply.clearCookie(COOKIE_NAME, { httpOnly, secure, sameSite, path })
    req.log.info({ userId }, 'auth: kilépés')
    return { ok: true }
  })

  // ------------------------------------------------- AKTUÁLIS FELHASZNÁLÓ
  // A friss adat a DB-ből jön: szerep-változás vagy inaktiválás azonnal hat,
  // nem kell megvárni a token lejáratát.
  app.get('/auth/me', { preHandler: requireAuth }, async (req, reply) => {
    const db = getDb()
    const row = db.select().from(users).where(eq(users.id, req.user.id)).get()
    if (!row || !row.active) {
      req.log.warn({ userId: req.user.id }, 'auth: a munkamenet felhasználója már nem aktív')
      return sendError(reply, 'AUTH', 'A felhasználó már nem aktív, jelentkezz be újra')
    }
    return { id: row.id, name: row.name, role: row.role, appearance: row.appearance }
  })

  // ------------------------------------------------------------- MEGJELENÉS
  /**
   * A SAJÁT megjelenés beállítása. Ez az EGYETLEN nem-admin írás a felhasználói
   * soron, és három dolog teszi biztonságossá:
   *
   *  1. A `where` a TOKENBŐL vett `req.user.id` — más sorát nem lehet írni,
   *     mert a kérés nem is tartalmaz azonosítót (nincs `userId` a sémában).
   *  2. A `set` EGYETLEN oszlopot ír, és a séma `.strict()` — minden más mező
   *     a kérésben ELUTASÍTÁST okoz, nem néma átengedést.
   *  3. A megjelenés nem jogosultság és nem hatókör: nem befolyásolja, ki mit
   *     lát az adatból. A jogosultsági mátrix sértetlen marad.
   *
   * NINCS `x-if-unmodified-since` kapu: a felhasználó a saját megjelenését
   * írja, ütköző szerkesztő nincs, és egy 428 itt csak útban lenne. (A kapu a
   * `concurrency.ts`-ben kézzel hívott segítő, nem globális hook — tehát ez
   * kihagyás, nem feledés.)
   *
   * NINCS audit-bejegyzés sem: ez nem üzleti adat, és soronként naponta akár
   * többször változhatna — a napló használhatóságát rontaná. Az `updated_at`
   * viszont frissül, tehát a változás nyoma megmarad.
   */
  app.patch('/auth/me/appearance', { preHandler: requireAuth }, async (req, reply) => {
    const parsed = appearanceBodySchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 'VALIDATION', 'Érvénytelen megjelenés', {
        fields: zodIssuesToFields(parsed.error.issues),
      })
    }
    const db = getDb()
    const now = new Date().toISOString()
    const valtozott = withBusyRetry(() =>
      db
        .update(users)
        .set({ appearance: parsed.data.appearance, updatedAt: now })
        .where(eq(users.id, req.user.id))
        .run(),
    )
    // A munkamenet felhasználója eltűnhetett (inaktiválás, törlés) a token
    // kiadása után: ilyenkor 0 sor változik, és ezt NEM hallgatjuk el.
    if (valtozott.changes === 0) {
      req.log.warn({ userId: req.user.id }, 'megjelenés: a munkamenet felhasználója nincs meg')
      return sendError(reply, 'AUTH', 'A felhasználó már nem létezik, jelentkezz be újra')
    }
    req.log.info({ userId: req.user.id, appearance: parsed.data.appearance }, 'megjelenés beállítva')
    return { appearance: parsed.data.appearance }
  })

  // ------------------------------------------------ PUBLIKUS FELHASZNÁLÓLISTA
  app.get('/auth/users-public', async () => {
    const db = getDb()
    const rows = db.select().from(users).where(eq(users.active, true)).all()
    return rows.map((u) => ({ id: u.id, name: u.name, role: u.role }))
  })
}
