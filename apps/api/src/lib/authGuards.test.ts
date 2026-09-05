/**
 * Az auth-guardok tesztjei.
 *
 * A v4.1.0 óta a TOKEN csak azonosít — a szerepet, a nevet és azt, hogy a
 * munkamenet egyáltalán él-e, az ADATBÁZIS mondja meg. Ezért itt valódi
 * (eldobható tmp) SQLite fut a valódi migrációkkal: a deaktiválás és a
 * szerep-váltás mérése csak így ér valamit.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import pino from 'pino'

vi.mock('../config.js', () => ({
  config: {
    jwtSecret: 'x'.repeat(48),
    sessionTtlSeconds: 3600,
    cookieSecure: false,
    devAuthBypass: false,
    loginMaxFailed: 5,
    loginLockoutSeconds: 60,
  },
}))

import { config } from '../config.js'
import { closeDatabase, getSqlite, openDatabase } from '../db/connection.js'
import { runMigrations } from '../db/migrate.js'
import { registerAuthPlugins, COOKIE_NAME, type CurrentUser } from './authPlugin.js'
import { requireAuth, requireRole, tryAuth } from './authGuards.js'
import { authRoutes } from '../routes/auth.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const migrationsDir = path.resolve(here, '../db/migrations')
const silentLog = pino({ level: 'silent' })

let app: FastifyInstance
/** Igazra vált, ha egy védett handler lefutott — a 401 után NEM szabad. */
let handlerFutott = false

/** Valódi `users` sor. A DB a mérvadó, tehát sor nélkül nincs munkamenet. */
function felvesz(
  id: string,
  role: CurrentUser['role'],
  opts: { active?: boolean; name?: string } = {},
): void {
  getSqlite()
    .prepare(
      'INSERT INTO users (id, name, role, active) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, active = excluded.active',
    )
    .run(id, opts.name ?? 'Teszt Elek', role, opts.active === false ? 0 : 1)
}

beforeEach(async () => {
  handlerFutott = false
  closeDatabase()
  const dir = mkdtempSync(path.join(tmpdir(), 'pp-auth-teszt-'))
  const { sqlite } = openDatabase(path.join(dir, 'teszt.sqlite'), silentLog)
  await runMigrations({ sqlite, log: silentLog, dir: migrationsDir })

  app = Fastify({ logger: false })
  await registerAuthPlugins(app)

  app.get('/vedett', { preHandler: requireAuth }, async () => {
    handlerFutott = true
    return { ok: true }
  })
  app.get('/admin', { preHandler: requireRole('admin') }, async () => {
    handlerFutott = true
    return { ok: true }
  })
  app.get('/en', { preHandler: requireAuth }, async (req) => {
    handlerFutott = true
    return { id: req.user.id, name: req.user.name, role: req.user.role }
  })
  // A kilépés visszavonó hatásához (munkamenet F1) a valódi auth-route kell.
  await app.register(authRoutes, { prefix: '/api/v1' })
  app.get('/puha', { preHandler: tryAuth }, async (req) => {
    const user = (req as unknown as { user?: CurrentUser }).user
    return { userId: user?.id ?? null }
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
  closeDatabase()
})

/** Munkamenet-süti. `dbRole`: ha megadod, a DB-sor MÁS szerepet kap, mint a token. */
function sutivel(
  role: CurrentUser['role'],
  opts: { id?: string; sor?: boolean; dbRole?: CurrentUser['role']; dbName?: string } = {},
): Record<string, string> {
  const id = opts.id ?? 'u-1'
  if (opts.sor !== false) felvesz(id, opts.dbRole ?? role, { name: opts.dbName ?? 'Teszt Elek' })
  const token = app.jwt.sign({ sub: id, name: 'Teszt Elek', role })
  return { [COOKIE_NAME]: token }
}

describe('requireAuth', () => {
  it('süti nélkül 401-et ad, és a handler NEM fut le', async () => {
    const res = await app.inject({ method: 'GET', url: '/vedett' })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)

    const body = res.json() as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('AUTH')
    expect(body.error.message).toBe('A munkamenet lejárt, jelentkezz be újra')
    expect(body.error.requestId).toBeTruthy()
  })

  it('érvényes sütivel átenged', async () => {
    const res = await app.inject({ method: 'GET', url: '/vedett', cookies: sutivel('operator') })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
  })

  it('hamis tokent elutasít', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/vedett',
      cookies: { [COOKIE_NAME]: 'nem.egy.jwt' },
    })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)
  })
})

describe('a DB a mérvadó — a token csak azonosít', () => {
  it('a menet közben DEAKTIVÁLT felhasználó KÖVETKEZŐ kérése 401, nem 200', async () => {
    const cookies = sutivel('operator')
    expect((await app.inject({ method: 'GET', url: '/vedett', cookies })).statusCode).toBe(200)

    getSqlite().prepare("UPDATE users SET active = 0 WHERE id = 'u-1'").run()
    handlerFutott = false

    const res = await app.inject({ method: 'GET', url: '/vedett', cookies })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)
    // Ugyanaz a boríték, mint a lejárt munkamenetnél — nem áruljuk el, hogy
    // az azonosító létezik-e, csak inaktív.
    const body = res.json() as { error: { code: string; message: string } }
    expect(body.error.code).toBe('AUTH')
    expect(body.error.message).toBe('A munkamenet lejárt, jelentkezz be újra')
  })

  it('a TÖRÖLT felhasználó sütije 401 — ugyanazzal az üzenettel', async () => {
    const cookies = sutivel('admin')
    expect((await app.inject({ method: 'GET', url: '/admin', cookies })).statusCode).toBe(200)

    getSqlite().prepare("DELETE FROM users WHERE id = 'u-1'").run()
    handlerFutott = false

    const res = await app.inject({ method: 'GET', url: '/admin', cookies })
    expect(res.statusCode).toBe(401)
    expect(handlerFutott).toBe(false)
    expect((res.json() as { error: { code: string } }).error.code).toBe('AUTH')
  })

  it('admin→operator szerep-váltás után az admin-végpont 403, a token szerepe nem számít', async () => {
    const cookies = sutivel('admin')
    expect((await app.inject({ method: 'GET', url: '/admin', cookies })).statusCode).toBe(200)

    getSqlite().prepare("UPDATE users SET role = 'operator' WHERE id = 'u-1'").run()
    handlerFutott = false

    const res = await app.inject({ method: 'GET', url: '/admin', cookies })
    expect(res.statusCode).toBe(403)
    expect(handlerFutott).toBe(false)
    expect((res.json() as { error: { code: string } }).error.code).toBe('FORBIDDEN')
  })

  it('operator→admin irányban is a DB dönt: a token „operator”-ja átenged az admin-végponton', async () => {
    const cookies = sutivel('operator', { dbRole: 'admin' })
    const res = await app.inject({ method: 'GET', url: '/admin', cookies })
    expect(res.statusCode).toBe(200)
  })

  it('a `req.user` neve és szerepe a DB-ből jön (az audit-sorba az kerül)', async () => {
    const cookies = sutivel('admin', { dbRole: 'viewer', dbName: 'Új Névvel Nagy Anna' })
    const res = await app.inject({ method: 'GET', url: '/en', cookies })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ id: 'u-1', name: 'Új Névvel Nagy Anna', role: 'viewer' })
  })

  it('változatlan sor mellett a boldog út érintetlen', async () => {
    const cookies = sutivel('operator', { dbName: 'Teszt Elek' })
    const res = await app.inject({ method: 'GET', url: '/en', cookies })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ id: 'u-1', name: 'Teszt Elek', role: 'operator' })
  })

  it('a fejlesztői megkerülés `users`-sor NÉLKÜL is működik', async () => {
    ;(config as { devAuthBypass: boolean }).devAuthBypass = true
    try {
      const res = await app.inject({ method: 'GET', url: '/en' })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ id: 'dev-admin', name: 'Fejlesztői admin', role: 'admin' })
    } finally {
      ;(config as { devAuthBypass: boolean }).devAuthBypass = false
    }
  })
})

describe('requireRole', () => {
  it('rossz szerepnél 403-at ad, a handler nem fut le', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin', cookies: sutivel('operator') })
    expect(res.statusCode).toBe(403)
    expect(handlerFutott).toBe(false)

    const body = res.json() as { error: { code: string; message: string } }
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.error.message).toBe('Ehhez nincs jogosultságod')
  })

  it('süti nélkül 401, nem 403 — a két kód élesen elválik', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin' })
    expect(res.statusCode).toBe(401)
    expect((res.json() as { error: { code: string } }).error.code).toBe('AUTH')
  })

  it('megfelelő szerepnél átenged', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin', cookies: sutivel('admin') })
    expect(res.statusCode).toBe(200)
  })
})

describe('tryAuth', () => {
  it('süti nélkül is továbbenged, user nélkül', async () => {
    const res = await app.inject({ method: 'GET', url: '/puha' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ userId: null })
  })

  it('sütivel beolvassa a felhasználót', async () => {
    const res = await app.inject({ method: 'GET', url: '/puha', cookies: sutivel('operator') })
    expect(res.json()).toEqual({ userId: 'u-1' })
  })

  it('DEAKTIVÁLT felhasználónál a handler user NÉLKÜL fut — nem félig kitöltve', async () => {
    const cookies = sutivel('operator')
    getSqlite().prepare("UPDATE users SET active = 0 WHERE id = 'u-1'").run()

    const res = await app.inject({ method: 'GET', url: '/puha', cookies })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ userId: null })
  })

  it('TÖRÖLT felhasználónál sem marad `req.user`', async () => {
    const cookies = sutivel('operator')
    getSqlite().prepare("DELETE FROM users WHERE id = 'u-1'").run()

    const res = await app.inject({ method: 'GET', url: '/puha', cookies })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ userId: null })
  })

  it('érvénytelen tokennél debug-logot ír, nem marad néma catch', async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk))
        cb()
      },
    })
    const debugApp = Fastify({ logger: { level: 'debug', stream } })
    await registerAuthPlugins(debugApp)
    debugApp.get('/puha', { preHandler: tryAuth }, async () => ({ ok: true }))
    await debugApp.ready()

    const res = await debugApp.inject({
      method: 'GET',
      url: '/puha',
      cookies: { [COOKIE_NAME]: 'nem.egy.jwt' },
    })
    await debugApp.close()

    expect(res.statusCode).toBe(200)
    expect(lines.join('')).toContain('tryAuth')
  })
})

/**
 * BIZTONSÁGI FELMÉRÉS — munkamenet F1: a kiléptetés eddig CSAK a kliens
 * sütijét törölte. Egy kimásolt token a lejáratáig (alapból 8 óra) élt tovább,
 * tehát a „kilépek ezen a gépen" nem vont vissza semmit. A `refreshSessionUser`
 * kérésenként úgyis olvassa a felhasználó sorát — a munkamenet-korszak
 * (`users.session_epoch`) ott egyetlen összehasonlítás.
 */
describe('kilépés = szerver-oldali visszavonás (munkamenet F1)', () => {
  it('a KIMÁSOLT token a kilépés után 401 — a régebbi kiadású token elévül', async () => {
    const sutik = sutivel('operator')

    expect((await app.inject({ method: 'GET', url: '/vedett', cookies: sutik })).statusCode).toBe(200)

    const kilepes = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', cookies: sutik })
    expect(kilepes.statusCode).toBe(200)

    // UGYANAZZAL a kimásolt tokennel — a süti törlése a támadót nem érinti.
    const utana = await app.inject({ method: 'GET', url: '/vedett', cookies: sutik })
    expect(utana.statusCode).toBe(401)
  })

  it('a kilépés UTÁN kiadott token viszont érvényes (az új belépés nem sérül)', async () => {
    const sutik = sutivel('operator')
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', cookies: sutik })

    // Egy MÁSODPERCCEL későbbi kiadás (a `iat` másodperc-felbontású).
    const ujToken = app.jwt.sign(
      { sub: 'u-1', name: 'Teszt Elek', role: 'operator', iat: Math.floor(Date.now() / 1000) + 1 },
    )
    const res = await app.inject({ method: 'GET', url: '/vedett', cookies: { [COOKIE_NAME]: ujToken } })
    expect(res.statusCode).toBe(200)
  })

  it('az ÚJ BELÉPÉS nem élesztheti újra a már visszavont tokent', async () => {
    felvesz('u-1', 'operator')
    // A kiszivárgott token KORÁBBAN keletkezett (a valós eset: ellopják, majd a
    // dolgozó kilép, majd a következő műszakban újra belép). A `iat`
    // másodperc-felbontású, ezért a próba két másodperccel korábbra teszi.
    const sutik = {
      [COOKIE_NAME]: app.jwt.sign({
        sub: 'u-1', name: 'Teszt Elek', role: 'operator', iat: Math.floor(Date.now() / 1000) - 2,
      }),
    }
    expect((await app.inject({ method: 'GET', url: '/vedett', cookies: sutik })).statusCode).toBe(200)
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', cookies: sutik })
    expect((await app.inject({ method: 'GET', url: '/vedett', cookies: sutik })).statusCode).toBe(401)

    // A dolgozó a következő műszakban ÚJRA belép — ettől a kiszivárgott,
    // korábban visszavont token NEM lehet megint érvényes.
    const { hashPin } = await import('./passwords.js')
    getSqlite().prepare(`update users set pin_hash = ? where id = 'u-1'`).run(hashPin('1234'))
    const belepes = await app.inject({
      method: 'POST', url: '/api/v1/auth/login', payload: { userId: 'u-1', pin: '1234' },
    })
    expect(belepes.statusCode).toBe(200)

    expect((await app.inject({ method: 'GET', url: '/vedett', cookies: sutik })).statusCode).toBe(401)
    // …az új belépés sütije viszont dolgozik.
    const uj = belepes.cookies.find((c) => c.name === COOKIE_NAME)
    expect(uj).toBeDefined()
    const friss = await app.inject({
      method: 'GET', url: '/vedett', cookies: { [COOKIE_NAME]: (uj as { value: string }).value },
    })
    expect(friss.statusCode).toBe(200)
  })

  it('a munkamenet-korszak a felhasználó-CRUD-on át NEM írható', async () => {
    // A `users` gyár a generált insert-sémán megy: az új oszlop enélkül némán
    // írhatóvá vált volna (kizárás vagy visszavont token újraélesztése).
    const { usersRoutes } = await import('../routes/users.js')
    felvesz('u-9', 'admin')
    const crudApp = Fastify({ logger: false })
    await registerAuthPlugins(crudApp)
    await crudApp.register(usersRoutes, { prefix: '/api/v1' })
    await crudApp.ready()
    const res = await crudApp.inject({
      method: 'POST',
      url: '/api/v1/users',
      payload: { name: 'Próba', role: 'operator', sessionEpoch: '2099-01-01T00:00:00.000Z' },
      cookies: { [COOKIE_NAME]: crudApp.jwt.sign({ sub: 'u-9', name: 'x', role: 'admin' }) },
    })
    await crudApp.close()
    expect(res.statusCode).toBe(201)
    // A mező LEVÁLASZTVA: a sor korszaka üres marad, nem 2099.
    const ujId = (res.json() as { id: string }).id
    const sor = getSqlite()
      .prepare('SELECT session_epoch FROM users WHERE id = ?')
      .get(ujId) as { session_epoch: string | null }
    expect(sor.session_epoch).toBeNull()
  })

  it('a munkamenet-korszak a VÁLASZBAN sem jelenik meg', async () => {
    // A mező a szervernek belül kell (visszavont token felismerése), de a
    // felhasználó-listát minden `users:read` jogosult látja, és a korszak
    // elárulná, ki mikor lépett ki utoljára. A `pinHash` mellé kerül.
    const { usersRoutes } = await import('../routes/users.js')
    felvesz('u-10', 'admin')
    const crudApp = Fastify({ logger: false })
    await registerAuthPlugins(crudApp)
    await crudApp.register(usersRoutes, { prefix: '/api/v1' })
    await crudApp.ready()
    const suti = { [COOKIE_NAME]: crudApp.jwt.sign({ sub: 'u-10', name: 'x', role: 'admin' }) }

    const lista = await crudApp.inject({ method: 'GET', url: '/api/v1/users', cookies: suti })
    const elem = await crudApp.inject({ method: 'GET', url: '/api/v1/users/u-10', cookies: suti })
    await crudApp.close()

    expect(lista.statusCode).toBe(200)
    expect(elem.statusCode).toBe(200)
    // Sem a lista, sem az elem-válasz nem hordozhatja — a nyers törzsben nézzük,
    // hogy egy mélyen ágyazott mező se csússzon át.
    expect(lista.body).not.toContain('sessionEpoch')
    expect(elem.body).not.toContain('sessionEpoch')
    expect(lista.body).not.toContain('pinHash')
    expect(elem.body).not.toContain('pinHash')
  })

  it('a kilépés más felhasználó munkamenetét nem érinti', async () => {
    const enyem = sutivel('operator', { id: 'u-1' })
    const masike = sutivel('admin', { id: 'u-2' })
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', cookies: enyem })
    expect((await app.inject({ method: 'GET', url: '/vedett', cookies: masike })).statusCode).toBe(200)
  })
})
