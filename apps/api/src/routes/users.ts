/**
 * Dolgozók (37. rés: a jelenlét-oldalak dolgozó-választója `GET /users`-t hív).
 *
 * A 37. döntés szerint a CRUD-gyárral megy, `redactOutput`-tal: a `pinHash`
 * SOHA nem hagyja el a szervert. A PIN beállítása nem is ennek a route-nak a
 * dolga — a `pinHash` és a `lastLoginAt` az író sémákból is ki van hagyva,
 * így ezen az úton se beírni, se kiolvasni nem lehet.
 *
 * Mások neve/szerepe/e-mailje admin-adat: minden művelet adminjog (spec 5.5;
 * a belépőképernyő session-mentes listája külön él: `/auth/users-public`).
 */
import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { userInsertSchema } from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { users } from '../db/schema.js'
import { auditActorFrom, recordAudit } from '../lib/auditService.js'
import { requireRole } from '../lib/authGuards.js'
import { requirePermission } from '../lib/permissions.js'
import { registerCrudRoutes } from '../lib/crudFactory.js'
import { NotFoundError, withBusyRetry } from '../lib/errors.js'
import { hashPin } from '../lib/passwords.js'
import { broadcast } from '../lib/sseBroadcaster.js'

/**
 * A PIN alakja: 4–8 számjegy — UGYANAZ a szabály, amit a bootstrap
 * (`SEED_ADMIN_PIN`) és a belépés (`/auth/login`) érvényesít. Harmadik
 * PIN-szabály nem születik.
 */
const setPinBodySchema = z.object({
  pin: z.string().regex(/^[0-9]{4,8}$/, 'A PIN 4–8 számjegy'),
})

const insertSchema = userInsertSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  pinHash: true,
  lastLoginAt: true,
  // A munkamenet-korszakot KIZÁRÓLAG a be- és kilépés írja (munkamenet F1):
  // a CRUD-on át állítva ki lehetne zárni valakit a saját munkamenetéből,
  // vagy egy már visszavont tokent újra élővé tenni.
  sessionEpoch: true,
})

export async function usersRoutes(app: FastifyInstance): Promise<void> {
  registerCrudRoutes(app, {
    resource: 'users',
    table: users,
    insertSchema,
    updateSchema: insertSchema.partial(),
    auditEntity: 'user',
    nameField: 'name',
    searchFields: ['name', 'email'],
    sortable: ['name', 'role', 'createdAt', 'updatedAt'],
    defaultSort: 'name',
    permissions: {
      read: ['admin'],
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    },
    // A `sessionEpoch` is kimarad a válaszból: a szervernek belül kell (a
    // visszavont token felismeréséhez), de a listát minden `users:read`
    // jogosult látja, és a mező elárulná, ki mikor lépett ki utoljára.
    redactOutput: ({ pinHash: _pinHash, sessionEpoch: _sessionEpoch, ...rest }) => rest,
  })

  /**
   * Dolgozói PIN beállítása — enélkül a `POST /users`-szel felvett dolgozó
   * `pin_hash`-e NULL marad, tehát se belépni, se bélyegezni nem tud, és a
   * kioszk csak a telepítés-kori adminnal használható.
   *
   * Külön végpont, nem a CRUD `updateSchema` mezője: a PIN nem egy adat a sok
   * közül, hanem titok — külön jogosultság (admin), külön alak-ellenőrzés, és
   * a válasz sosem adja vissza. NINCS verziófejléc: a PIN-csere nem a rekord
   * szerkesztése, hanem egyszeri felülírás (a régi értéket úgysem lehet
   * visszaolvasni, tehát ütközés-feloldás sem értelmezhető).
   *
   * A napló a TÉNYT rögzíti, az ÉRTÉKET soha: sem a nyers PIN, sem a bcrypt-
   * hash nem kerül az audit-sorba (ezért nincs itt `diffChanges` sem, ami a
   * `pinHash` oszlopot beírná a `changes`-be).
   */
  app.put<{ Params: { id: string } }>(
    '/users/:id/pin',
    { preHandler: [requireRole('admin'), requirePermission('users')] },
    async (req) => {
      const { pin } = setPinBodySchema.parse(req.body)
      const db = getDb()
      const user = db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(eq(users.id, req.params.id))
        .get()
      if (!user) throw new NotFoundError('A dolgozó nem található.')

      const now = new Date().toISOString()
      const pinHash = hashPin(pin)
      const sqlite = getSqlite()
      const tx = sqlite.transaction(() => {
        db.update(users).set({ pinHash, updatedAt: now }).where(eq(users.id, user.id)).run()
        recordAudit(
          {
            entityType: 'user',
            entityId: user.id,
            entityName: user.name,
            action: 'update',
            // Redaktált változás: a napló megmutatja, hogy PIN-t állítottak be,
            // de az értékét nem — sem nyersen, sem hashelve.
            changes: [
              { field: 'pinHash', label: 'PIN', before: '(korábbi)', after: '(új PIN beállítva)' },
            ],
            notes: 'PIN beállítva.',
            actor: auditActorFrom(req),
          },
          sqlite,
        )
      })
      withBusyRetry(() => tx.immediate())
      broadcast('users', 'update', user.id)

      req.log.info({ targetUserId: user.id, byUserId: req.user?.id }, 'felhasználó: PIN beállítva')
      // A hash SOHA nem megy ki a válaszban.
      return { ok: true as const, id: user.id }
    },
  )
}
