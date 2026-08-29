import { describe, expect, it, beforeEach } from 'vitest'
import { buildTestApp, seedCustomer } from '../test/helpers.js'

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
})
