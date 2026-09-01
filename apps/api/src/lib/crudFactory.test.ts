import { describe, expect, it, beforeEach } from 'vitest'
import { buildTestApp, seedCustomer } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import { subscribe, type SseEvent } from './sseBroadcaster.js'

/**
 * Előfeltétel-ellenőrzés: a lenti tesztek közül kettő IDEGENKULCS-hibára épül
 * (a visszagörgetett tranzakció és az audit-FK esete). Ha a `foreign_keys` pragma
 * bármiért nem élne a tesztkörnyezetben, azok a tesztek NEM buknának el a hiba
 * hiányában — hanem vakon zöldek lennének, rossz okból.
 *
 * Ez a blokk azt méri, hogy maga a mérőeszköz működik-e.
 */
describe('a tesztkörnyezet előfeltétele', () => {
  it('a foreign_keys pragma ténylegesen aktív — enélkül az FK-alapú tesztek vakok', async () => {
    await buildTestApp()
    const [row] = getSqlite().pragma('foreign_keys') as Array<{ foreign_keys: number }>
    expect(row.foreign_keys).toBe(1)
  })

  it('az idegenkulcs tényleg fog: nem létező felhasználóra hivatkozó audit-sor elutasításra kerül', async () => {
    await buildTestApp()
    expect(() =>
      getSqlite()
        .prepare(
          `insert into audit_log (id, entity_type, entity_id, entity_name, action, user_id, created_at)
           values (?, 'customer', 'x', 'x', 'create', 'nincs-ilyen-felhasznalo', ?)`
        )
        .run('fk-proba', new Date().toISOString())
    ).toThrow(/FOREIGN KEY/i)
  })
})

describe('crudFactory — kötelező verzióellenőrzés HTTP-szinten', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => { app = await buildTestApp() })

  it('verziófejléc nélküli PATCH 428-at ad, nem írja felül a rekordot', async () => {
    const { id, name } = await seedCustomer(app, { name: 'Eredeti Kft.' })
    const res = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      payload: { name: 'Felülírt Kft.' },
    })
    expect(res.statusCode).toBe(428)
    expect(res.json().error.code).toBe('PRECONDITION_REQUIRED')

    const after = await app.inject({ method: 'GET', url: `/api/v1/customers/${id}` })
    expect(after.json().name).toBe(name)   // a rekord ÉRINTETLEN
  })

  it('elavult verzióval küldött PATCH 409-et ad, és visszaadja a szerver verzióját', async () => {
    const { id, updatedAt } = await seedCustomer(app, { name: 'Eredeti Kft.' })

    const elso = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },
      payload: { name: 'Első módosítás' },
    })
    expect(elso.statusCode).toBe(200)

    const masodik = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },   // ugyanaz az ELAVULT verzió
      payload: { name: 'Második módosítás' },
    })
    expect(masodik.statusCode).toBe(409)
    expect(masodik.json().error.code).toBe('CONFLICT')
    expect(masodik.json().error.current.name).toBe('Első módosítás')
  })

  it('minden sikeres mutáció auditál', async () => {
    const { id, updatedAt } = await seedCustomer(app, { name: 'Eredeti Kft.' })
    await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },
      payload: { name: 'Módosított Kft.' },
    })
    const naplo = await app.inject({
      method: 'GET', url: `/api/v1/audit-log?entityType=customer&entityId=${id}`,
    })
    const sorok = naplo.json().items
    expect(sorok).toHaveLength(2)                      // létrehozás + módosítás
    expect(sorok[0].action).toBe('update')
    expect(sorok[0].changes).toContainEqual(
      expect.objectContaining({ field: 'name', before: 'Eredeti Kft.', after: 'Módosított Kft.' }),
    )
  })

  it('a törlés lomtárba tesz, nem semmisít meg', async () => {
    const { id, updatedAt } = await seedCustomer(app, { name: 'Törlendő Kft.' })
    const res = await app.inject({
      method: 'DELETE', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },
    })
    expect(res.statusCode).toBe(204)

    const lomtar = await app.inject({ method: 'GET', url: '/api/v1/trash' })
    expect(lomtar.json().items).toContainEqual(
      expect.objectContaining({ entityType: 'customer', entityId: id, entityName: 'Törlendő Kft.' }),
    )
  })

  it('DEV_AUTH_BYPASS mellett a mutáció auditja VALÓDI felhasználóra hivatkozik, nem fantom sorra', async () => {
    const { id } = await seedCustomer(app, { name: 'Auditált Kft.' })

    const auditRow = getSqlite()
      .prepare("SELECT user_id AS userId FROM audit_log WHERE entity_id = ? AND action = 'create'")
      .get(id) as { userId: string | null } | undefined
    expect(auditRow?.userId).toBe('dev-admin')

    // A hivatkozott felhasználó TÉNYLEG létezik a `users` táblában — enélkül
    // ez az egész írás idegenkulcs-hibával bukott volna (foreign_keys = ON).
    const userRow = getSqlite().prepare('SELECT id FROM users WHERE id = ?').get(auditRow?.userId)
    expect(userRow).toBeDefined()
  })

  it('visszagörgetett tranzakcióról NEM megy ki SSE-esemény (39. szabály)', async () => {
    const events: SseEvent[] = []
    const unsubscribe = subscribe((event) => events.push(event))

    try {
      // A dev-admin felhasználó törlésével kényszerítjük ki az idegenkulcs-hibát:
      // a KÖVETKEZŐ mutáció audit-írása (user_id='dev-admin') elbukik, a teljes
      // tranzakció (a rekord-írással együtt) visszagördül.
      getSqlite().prepare("DELETE FROM users WHERE id = 'dev-admin'").run()

      const res = await app.inject({
        method: 'POST', url: '/api/v1/customers',
        payload: { name: 'Visszagörgetett Kft.' },
      })

      // A `recordAudit` (auditService.ts) MINDEN naplózási hibát INTERNAL-lá
      // egyszerűsít (a busy-eset kivételével) — a lényeg itt nem a pontos
      // hibakód, hanem hogy a mutáció TÉNYLEG elbukott és visszagördült.
      expect(res.statusCode).toBe(500)
      expect(res.json().error.code).toBe('INTERNAL')

      // A rekord SEM jött létre — valódi rollback, nem csak egy néma broadcast-kihagyás.
      const created = getSqlite()
        .prepare('SELECT count(*) AS n FROM customers WHERE name = ?')
        .get('Visszagörgetett Kft.') as { n: number }
      expect(created.n).toBe(0)

      expect(events).toHaveLength(0)
    } finally {
      unsubscribe()
    }
  })
})

/**
 * 4.3.1 (P3): a `?customerId=` egy olyan resource-on, amelynek NINCS
 * customerId-oszlopa, korábban NÉMÁN a TELJES halmazt adta vissza (mért:
 * `/customers?customerId=x` → 200, mind a 13 sor). Egy ismeretlen szűrő nem
 * tágíthat némán — 400 VALIDATION a helyes válasz.
 */
describe('crudFactory — a customerId-szűrő nem tágíthat némán', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => { app = await buildTestApp() })

  it('customerId-oszlop nélküli resource-on a `?customerId=` 400, nem a teljes lista', async () => {
    await seedCustomer(app, { name: 'Egyik Kft.' })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/customers?customerId=nincs-ilyen-oszlop',
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('VALIDATION')
  })

  it('customerId-oszlopos resource-on (products) a szűrő továbbra is él', async () => {
    const { id } = await seedCustomer(app, { name: 'Egyik Kft.' })
    const res = await app.inject({ method: 'GET', url: `/api/v1/products?customerId=${id}` })
    expect(res.statusCode).toBe(200)
    expect(res.json().total).toBe(0)
  })
})
