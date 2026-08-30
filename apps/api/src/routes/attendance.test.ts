/**
 * A jelenlét-backend KÖTELEZŐ tesztjei (spec 5.2 / 5.4 / 5.5).
 *
 *  1. Operátorként MÁS `employeeId`-jával kért havi ív → 403 (és a sajátja 200).
 *  2. A 16 óránál régebbi nyitott sáv jelzést kap, de NEM záródik le magától.
 *  3. Az éves keret túllépése beadható marad — csak figyelmeztet.
 *
 * Mellettük: az `app_settings` betöltése (rés-lista 15.) — a tárolt beállítás
 * tényleg eljut a számítómagig, a sérült blob viszont nem borítja fel a listát;
 * a kötelező verzióellenőrzés (428/409) és a mutációnkénti audit-írás.
 *
 * A teszt szándékosan EGY fájl: a memóriabeli adatbázis + a guard-mock ugyanaz
 * mindegyik esethez, két fájlban két másolatban élne.
 */
import Database from 'better-sqlite3'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '../db/schema.js'

/** A mockolt modulok innen kapják a friss, tesztenként újraépített példányt. */
const harness = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle>,
  sqlite: null as unknown as Database.Database,
}))

vi.mock('../db/connection.js', () => ({
  getDb: () => harness.db,
  getSqlite: () => harness.sqlite,
}))

/**
 * A configból csak két mező kell (audit-szerző, lomtár-megőrzés). A valódi
 * `config.ts` importja mellékhatásokkal jár (mappa-létrehozás, .env, JWT-fájl),
 * amiknek ehhez a teszthez semmi közük.
 */
vi.mock('../config.js', () => ({
  config: { defaultAuditUser: 'Rendszer', trashRetentionDays: 30 },
}))

/**
 * Guard-mock: a szerepet az `x-test-user` fejléc adja (`{ id, name, role }`).
 * A valódi guardok JWT-t és sütit várnának — az itt vizsgált szabály viszont a
 * route-ok hozzáférés-logikája, nem a token-ellenőrzés.
 */
vi.mock('../lib/authGuards.js', async () => {
  const { ForbiddenError, AuthError } = await import('../lib/errors.js')
  const readUser = (req: FastifyRequest): { id: string; name: string; role: string } | null => {
    const raw = req.headers['x-test-user']
    if (typeof raw !== 'string') return null
    return JSON.parse(raw) as { id: string; name: string; role: string }
  }
  return {
    requireAuth: async (req: FastifyRequest) => {
      const user = readUser(req)
      if (!user) throw new AuthError('A munkamenet lejárt, jelentkezz be újra.')
      ;(req as unknown as { user: unknown }).user = user
    },
    requireRole:
      (...allowed: string[]) =>
      async (req: FastifyRequest) => {
        const user = readUser(req)
        if (!user) throw new AuthError('A munkamenet lejárt, jelentkezz be újra.')
        ;(req as unknown as { user: unknown }).user = user
        if (!allowed.includes(user.role)) throw new ForbiddenError('Ehhez nincs jogosultságod.')
      },
    tryAuth: async (req: FastifyRequest) => {
      const user = readUser(req)
      if (user) (req as unknown as { user: unknown }).user = user
    },
  }
})

// A `vi.mock` hívásokat a vitest a fájl tetejére emeli, ezért a vizsgált
// modulok itt már a mockolt függőségeikkel töltődnek be.
import { getAttendanceSettings, saveAttendanceSettings } from '../lib/appSettings.js'
import { registerErrorHandler } from '../lib/errorHandler.js'
import { VERSION_HEADER } from '../lib/concurrency.js'
import { attendanceRoutes } from './attendance.js'
import { attendanceExportRoutes } from './attendanceExport.js'
import { leaveRoutes } from './leave.js'

/**
 * A séma-szelet DDL-je. Szándékosan kézzel írt és NEM a migrációs mappából
 * fut: a teszt a route-ok viselkedését méri, nem a migrációs láncot (arra a
 * `migrate.test.ts` való).
 */
const DDL = `
CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'operator', notes TEXT NOT NULL DEFAULT '',
  pin_hash TEXT, active INTEGER NOT NULL DEFAULT 1, last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
  entity_name TEXT NOT NULL DEFAULT '', action TEXT NOT NULL, changes TEXT, notes TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '', request_id TEXT, created_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE trash (
  id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
  entity_name TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL,
  deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  deleted_by_name TEXT NOT NULL DEFAULT '', deleted_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE attendance_punches (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES users(id),
  work_date TEXT NOT NULL, in_at TEXT NOT NULL, out_at TEXT,
  source TEXT NOT NULL DEFAULT 'kiosk', note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
  CHECK (out_at IS NULL OR out_at > in_at)
);
CREATE UNIQUE INDEX attendance_one_open_idx ON attendance_punches (employee_id) WHERE out_at IS NULL;
CREATE TABLE leave_requests (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES users(id),
  from_date TEXT NOT NULL, to_date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', requested_at TEXT NOT NULL DEFAULT '',
  decided_at TEXT, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
  CHECK (to_date >= from_date)
);
`

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', name: 'Admin Anna', role: 'admin' }
const OP_A = { id: '22222222-2222-4222-8222-222222222222', name: 'Kovács Béla', role: 'operator' }
const OP_B = { id: '33333333-3333-4333-8333-333333333333', name: 'Nagy Csaba', role: 'operator' }

/** A fixture-sávok verziója — a PATCH ezt küldi vissza fejlécben. */
const VERSION = '2026-08-03T05:00:00.000Z'

let sqlite: Database.Database
let app: FastifyInstance

/** Egy sáv beszúrása nyers SQL-lel — a fixture legyen független a route-októl. */
function insertPunch(p: {
  id: string
  employeeId: string
  workDate: string
  inAt: string
  outAt?: string | null
  source?: string
  note?: string
  updatedAt?: string
}): void {
  sqlite
    .prepare(
      `INSERT INTO attendance_punches
       (id, employee_id, work_date, in_at, out_at, source, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      p.id,
      p.employeeId,
      p.workDate,
      p.inAt,
      p.outAt ?? null,
      p.source ?? 'kiosk',
      p.note ?? '',
      p.inAt,
      p.updatedAt ?? VERSION,
    )
}

function asUser(user: { id: string; name: string; role: string }): Record<string, string> {
  return { 'x-test-user': JSON.stringify(user) }
}

/** Felhasználó + verziófejléc egyben — a PATCH-hívások ezt küldik. */
function asEditor(
  user: { id: string; name: string; role: string },
  version: string,
): Record<string, string> {
  return { ...asUser(user), [VERSION_HEADER]: version }
}

function auditRows(): Array<{ entity_type: string; entity_id: string; action: string }> {
  return sqlite.prepare('SELECT entity_type, entity_id, action FROM audit_log').all() as Array<{
    entity_type: string
    entity_id: string
    action: string
  }>
}

beforeEach(async () => {
  sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(DDL)
  for (const u of [ADMIN, OP_A, OP_B]) {
    sqlite
      .prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)')
      .run(u.id, u.name, u.role)
  }
  harness.sqlite = sqlite
  harness.db = drizzle(sqlite, { schema })

  app = Fastify({ logger: false })
  registerErrorHandler(app)
  await app.register(attendanceRoutes, { prefix: '/api/v1' })
  await app.register(attendanceExportRoutes, { prefix: '/api/v1' })
  await app.register(leaveRoutes, { prefix: '/api/v1' })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  sqlite.close()
})

describe('havi ív — hozzáférés', () => {
  it('operátorként MÁS employeeId-jával 403, a hibaboríték alakjában', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/attendance/month?employeeId=${OP_B.id}&month=2026-08`,
      headers: asUser(OP_A),
    })
    expect(res.statusCode).toBe(403)
    const body = res.json() as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.error.message).toBe('Csak a saját havi íved nézheted meg.')
    expect(body.error.requestId).toBeTruthy()
  })

  it('operátorként a SAJÁT íve 200, employeeId nélkül is (a JWT-ből jön)', async () => {
    insertPunch({
      id: 'p1',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
      outAt: '2026-08-03T14:00:00.000Z',
    })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance/month?month=2026-08',
      headers: asUser(OP_A),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { employee: { id: string }; days: unknown[] }
    expect(body.employee.id).toBe(OP_A.id)
    expect(body.days).toHaveLength(31)
  })

  it('adminként bárki íve lekérhető', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/attendance/month?employeeId=${OP_B.id}&month=2026-08`,
      headers: asUser(ADMIN),
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { employee: { id: string } }).employee.id).toBe(OP_B.id)
  })
})

describe('16 óránál régebbi nyitott sáv', () => {
  it('jelzést kap a listában, de NEM záródik le', async () => {
    const inAt = new Date(Date.now() - 20 * 60 * 60 * 1000).toISOString()
    insertPunch({
      id: 'nyitott',
      employeeId: OP_A.id,
      workDate: inAt.slice(0, 10),
      inAt,
      outAt: null,
    })

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance',
      headers: asUser(ADMIN),
    })
    expect(res.statusCode).toBe(200)
    const body = res.json() as {
      items: Array<{ id: string; open: boolean; openTooLong: boolean; outAt: string | null }>
      total: number
      openCount: number
    }
    const item = body.items.find((i) => i.id === 'nyitott')
    expect(item?.openTooLong).toBe(true)
    expect(item?.open).toBe(true)
    expect(item?.outAt).toBeNull()
    expect(body.openCount).toBe(1)

    // A LÉNYEG: a lekérdezés nem írt az adatbázisba — a sáv nyitva maradt.
    const row = sqlite.prepare('SELECT out_at FROM attendance_punches WHERE id = ?').get('nyitott')
    expect((row as { out_at: string | null }).out_at).toBeNull()
    expect(auditRows()).toHaveLength(0)
  })

  it('a friss nyitott sáv nem kap jelzést', async () => {
    const inAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    insertPunch({ id: 'friss', employeeId: OP_A.id, workDate: inAt.slice(0, 10), inAt })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance',
      headers: asUser(ADMIN),
    })
    const item = (res.json() as { items: Array<{ id: string; openTooLong: boolean }> }).items.find(
      (i) => i.id === 'friss',
    )
    expect(item?.openTooLong).toBe(false)
  })
})

describe('napi lista — szűrés és módosítás', () => {
  it('a `bent` szűrő csak a nyitott sávokat adja vissza', async () => {
    insertPunch({
      id: 'zart',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
      outAt: '2026-08-03T14:00:00.000Z',
    })
    insertPunch({
      id: 'nyitva',
      employeeId: OP_B.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
    })
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance?status=bent',
      headers: asUser(ADMIN),
    })
    const body = res.json() as { items: Array<{ id: string }>; total: number }
    expect(body.items.map((i) => i.id)).toEqual(['nyitva'])
    expect(body.total).toBe(1)
  })

  it('az `open` alak NEM elfogadott — a szótár kizárólag mind|bent|lezart (40. döntés)', async () => {
    // A tervvázlat még open→bent aliast várt itt; a 40. döntés ezt lezárta:
    // az egyetlen tényleges hívó a magyar alakot küldi, két elfogadott név
    // egy fogalomra azt jelentené, hogy az igazságot két helyen kell keresni.
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance?status=open',
      headers: asUser(ADMIN),
    })
    expect(res.statusCode).toBe(400)
    expect((res.json() as { error: { code: string } }).error.code).toBe('VALIDATION')
  })

  it('operátornak a napi lista 403', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance',
      headers: asUser(OP_A),
    })
    expect(res.statusCode).toBe(403)
  })

  it('a PATCH ID alapján javít, és az inAt-tal a workDate is követi', async () => {
    insertPunch({
      id: 'javit',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/attendance/javit',
      headers: asEditor(ADMIN, VERSION),
      payload: { outAt: '2026-08-03T14:30:00.000Z', note: 'Kézzel lezárva' },
    })
    expect(res.statusCode).toBe(200)
    const row = sqlite
      .prepare('SELECT out_at, note FROM attendance_punches WHERE id = ?')
      .get('javit') as { out_at: string; note: string }
    expect(row.out_at).toBe('2026-08-03T14:30:00.000Z')
    expect(row.note).toBe('Kézzel lezárva')

    // A javításnak nyoma van — audit nélkül nem írunk adatot.
    expect(auditRows()).toEqual([
      { entity_type: 'attendancePunch', entity_id: 'javit', action: 'update' },
    ])
  })

  it('verziófejléc nélkül a PATCH 428, és nem ír semmit', async () => {
    insertPunch({
      id: 'fejlec',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/attendance/fejlec',
      headers: asUser(ADMIN),
      payload: { note: 'Fejléc nélkül' },
    })
    expect(res.statusCode).toBe(428)
    const row = sqlite
      .prepare('SELECT note FROM attendance_punches WHERE id = ?')
      .get('fejlec') as { note: string }
    expect(row.note).toBe('')
    expect(auditRows()).toHaveLength(0)
  })

  it('elavult verzióval a PATCH 409', async () => {
    insertPunch({
      id: 'utkozes',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/attendance/utkozes',
      headers: asEditor(ADMIN, '2026-08-01T00:00:00.000Z'),
      payload: { note: 'Régi verzióval' },
    })
    expect(res.statusCode).toBe(409)
    expect((res.json() as { error: { code: string } }).error.code).toBe('CONFLICT')
  })

  it('a visszafelé álló távozás 400, magyar mezőhibával', async () => {
    insertPunch({
      id: 'rossz',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/attendance/rossz',
      headers: asEditor(ADMIN, VERSION),
      payload: { outAt: '2026-08-03T05:00:00.000Z' },
    })
    expect(res.statusCode).toBe(400)
    const body = res.json() as { error: { code: string; fields?: Record<string, string> } }
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields?.outAt).toBe('A távozás nem lehet korábbi a belépésnél')
  })

  it('a DELETE ID alapján töröl, a sor a lomtárba kerül, és auditált', async () => {
    insertPunch({
      id: 'torlendo',
      employeeId: OP_A.id,
      workDate: '2026-08-03',
      inAt: '2026-08-03T06:00:00.000Z',
      outAt: '2026-08-03T14:00:00.000Z',
    })
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/attendance/torlendo',
      headers: asUser(ADMIN),
    })
    expect(res.statusCode).toBe(200)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_punches').get()).toEqual({ n: 0 })

    const trashRow = sqlite
      .prepare('SELECT entity_type, entity_id, payload FROM trash')
      .get() as { entity_type: string; entity_id: string; payload: string }
    expect(trashRow.entity_type).toBe('attendancePunch')
    expect(trashRow.entity_id).toBe('torlendo')
    // A payload a NYERS sor (oszlopnevekkel), ahogy a `moveToTrash` menti.
    expect(JSON.parse(trashRow.payload).in_at).toBe('2026-08-03T06:00:00.000Z')

    expect(auditRows()).toEqual([
      { entity_type: 'attendancePunch', entity_id: 'torlendo', action: 'delete' },
    ])
  })

  it('ismeretlen id → 404 boríték', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/attendance/nincs-ilyen',
      headers: asUser(ADMIN),
    })
    expect(res.statusCode).toBe(404)
    expect((res.json() as { error: { code: string } }).error.code).toBe('NOT_FOUND')
  })
})

describe('szabadság-kérelmek', () => {
  it('az éves keret túllépése beadható marad — csak figyelmeztet', async () => {
    // 2026-ban a 25 napos keretet biztosan meghaladó, hosszú időszak.
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leave',
      headers: asUser(OP_A),
      payload: { fromDate: '2026-03-02', toDate: '2026-06-30', note: 'Hosszú kihagyás' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json() as {
      item: { id: string; status: string; employeeId: string }
      requestedWorkdays: number
      warnings: string[]
    }
    expect(body.item.status).toBe('pending')
    expect(body.item.employeeId).toBe(OP_A.id)
    expect(body.requestedWorkdays).toBeGreaterThan(25)
    expect(body.warnings.some((w) => w.includes('Az éves keret túllépve'))).toBe(true)

    // És tényleg bekerült: a figyelmeztetés nem néma elutasítás.
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM leave_requests').get()).toEqual({ n: 1 })
    expect(auditRows()).toEqual([
      { entity_type: 'leaveRequest', entity_id: body.item.id, action: 'create' },
    ])
  })

  it('a kereten belüli kérelemnél nincs keret-figyelmeztetés', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leave',
      headers: asUser(OP_A),
      payload: { fromDate: '2026-03-02', toDate: '2026-03-06' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json() as { requestedWorkdays: number; warnings: string[] }
    expect(body.requestedWorkdays).toBe(5)
    expect(body.warnings).toEqual([])
  })

  it('operátor MÁS nevében nem adhat be — 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leave',
      headers: asUser(OP_A),
      payload: { employeeId: OP_B.id, fromDate: '2026-03-02', toDate: '2026-03-06' },
    })
    expect(res.statusCode).toBe(403)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM leave_requests').get()).toEqual({ n: 0 })
  })

  it('operátor a listán csak a sajátját látja', async () => {
    sqlite
      .prepare(
        `INSERT INTO leave_requests (id, employee_id, from_date, to_date, requested_at)
         VALUES ('mas', ?, '2026-03-02', '2026-03-03', '2026-01-01T00:00:00.000Z')`,
      )
      .run(OP_B.id)
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/leave',
      headers: asUser(OP_A),
    })
    expect((res.json() as { items: unknown[]; total: number }).total).toBe(0)
  })

  it('jóváhagyás adminjog: operátornak 403, adminnak 200', async () => {
    sqlite
      .prepare(
        `INSERT INTO leave_requests (id, employee_id, from_date, to_date, requested_at, updated_at)
         VALUES ('kerelem', ?, '2026-03-02', '2026-03-03', '2026-01-01T00:00:00.000Z', ?)`,
      )
      .run(OP_A.id, VERSION)

    const denied = await app.inject({
      method: 'PATCH',
      url: '/api/v1/leave/kerelem',
      headers: asEditor(OP_A, VERSION),
      payload: { status: 'approved' },
    })
    expect(denied.statusCode).toBe(403)

    const ok = await app.inject({
      method: 'PATCH',
      url: '/api/v1/leave/kerelem',
      headers: asEditor(ADMIN, VERSION),
      payload: { status: 'approved' },
    })
    expect(ok.statusCode).toBe(200)
    const row = sqlite
      .prepare('SELECT status, decided_at FROM leave_requests WHERE id = ?')
      .get('kerelem') as { status: string; decided_at: string | null }
    expect(row.status).toBe('approved')
    expect(row.decided_at).not.toBeNull()
    expect(auditRows()).toEqual([
      { entity_type: 'leaveRequest', entity_id: 'kerelem', action: 'status' },
    ])
  })
})

describe('app_settings betöltése (rés-lista 15.)', () => {
  it('a tárolt beállítás eljut a havi ívig — nem az alapérték számol', async () => {
    saveAttendanceSettings({
      afternoonStartHour: 12,
      afternoonMultiplier: 2,
      nightStartHour: 22,
      nightEndHour: 6,
      nightMultiplier: 1.3,
      weekendMultiplier: 1.5,
      yearlyLeaveDays: 30,
    })
    expect(getAttendanceSettings().yearlyLeaveDays).toBe(30)

    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/attendance/month?employeeId=${OP_A.id}&month=2026-08`,
      headers: asUser(ADMIN),
    })
    expect((res.json() as { leave: { yearlyLeaveDays: number } }).leave.yearlyLeaveDays).toBe(30)
    // A beállítás-mentés is auditált művelet.
    expect(auditRows()).toEqual([
      { entity_type: 'appSetting', entity_id: 'attendance-settings', action: 'update' },
    ])
  })

  it('érvénytelen beállítás mentése 400, mezőhibával', async () => {
    expect(() => saveAttendanceSettings({ yearlyLeaveDays: 'sok' })).toThrowError(
      /A beállítás értéke érvénytelen/,
    )
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM app_settings').get()).toEqual({ n: 0 })
  })

  it('sérült tárolt blob esetén az alapérték számol, nem dől el a lekérdezés', async () => {
    sqlite
      .prepare("INSERT INTO app_settings (key, value) VALUES ('attendance-settings', ?)")
      .run('{ nem json')
    expect(getAttendanceSettings().yearlyLeaveDays).toBe(25)

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance',
      headers: asUser(ADMIN),
    })
    expect(res.statusCode).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// Minőségi kör: a kioszk-rács, az offline-punch és az export felület-tesztjei
// ---------------------------------------------------------------------------

/** A mai nap HELYI `YYYY-MM-DD` alakban — a kioszk `date` mezője is ez. */
function maHelyi(offsetNap = 0): string {
  const d = new Date(Date.now() + offsetNap * 24 * 60 * 60 * 1000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

describe('kioszk-rács (GET /attendance/kiosk)', () => {
  it('munkamenet nélkül válaszol, és CSAK aktív dolgozót ad', async () => {
    sqlite
      .prepare("INSERT INTO users (id, name, role, active) VALUES ('inaktiv', 'Volt Kolléga', 'operator', 0)")
      .run()
    // Szándékosan SEMMILYEN fejléc: a tablet a PIN-es rögzítés előtt is látja a rácsot.
    const res = await app.inject({ method: 'GET', url: '/api/v1/attendance/kiosk' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { date: string; employees: Array<{ name: string }> }
    expect(body.date).toBe(maHelyi())
    const nevek = body.employees.map((e) => e.name)
    expect(nevek).toContain(OP_A.name)
    expect(nevek).not.toContain('Volt Kolléga')
  })

  it('csak a MAI sávokat és csak a JÓVÁHAGYOTT szabadságot jelzi', async () => {
    const ma = maHelyi()
    const tegnap = maHelyi(-1)
    // Tegnapi (lezárt) sáv — nem szivároghat a mai rácsba.
    insertPunch({
      id: 'tegnapi',
      employeeId: OP_A.id,
      workDate: tegnap,
      inAt: `${tegnap}T06:00:00.000Z`,
      outAt: `${tegnap}T14:00:00.000Z`,
    })
    // Mai nyitott sáv — ennek látszania kell.
    const inAt = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    insertPunch({ id: 'mai', employeeId: OP_A.id, workDate: ma, inAt })
    // Jóváhagyott szabadság ma: OP_B; függő szabadság ma: OP_A — csak az előbbi jelez.
    sqlite
      .prepare(
        `INSERT INTO leave_requests (id, employee_id, from_date, to_date, status, requested_at)
         VALUES ('jova', ?, ?, ?, 'approved', ''), ('fuggo', ?, ?, ?, 'pending', '')`,
      )
      .run(OP_B.id, tegnap, ma, OP_A.id, tegnap, ma)

    const res = await app.inject({ method: 'GET', url: '/api/v1/attendance/kiosk' })
    const body = res.json() as {
      employees: Array<{ id: string; onLeave: boolean; punches: Array<{ id: string }> }>
    }
    const opA = body.employees.find((e) => e.id === OP_A.id)
    const opB = body.employees.find((e) => e.id === OP_B.id)
    expect(opA?.punches.map((p) => p.id)).toEqual(['mai'])
    expect(opA?.onLeave).toBe(false)
    expect(opB?.onLeave).toBe(true)
  })
})

describe('offline sor visszajátszása (POST /attendance/offline-punch)', () => {
  it('érkezés-távozás kör: 201 majd 200, kiosk-offline forrással, auditáltan', async () => {
    const inAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    const be = await app.inject({
      method: 'POST',
      url: '/api/v1/attendance/offline-punch',
      headers: asUser(ADMIN),
      payload: { employeeId: OP_A.id, tipus: 'in', at: inAt },
    })
    expect(be.statusCode).toBe(201)
    const punchId = (be.json() as { id: string }).id

    const ki = await app.inject({
      method: 'POST',
      url: '/api/v1/attendance/offline-punch',
      headers: asUser(ADMIN),
      payload: { employeeId: OP_A.id, tipus: 'out', at: new Date().toISOString() },
    })
    expect(ki.statusCode).toBe(200)

    const row = sqlite
      .prepare('SELECT out_at, source FROM attendance_punches WHERE id = ?')
      .get(punchId) as { out_at: string | null; source: string }
    expect(row.out_at).not.toBeNull()
    expect(row.source).toBe('kiosk-offline')
    expect(auditRows().map((a) => a.action)).toEqual(['punchIn', 'punchOut'])
  })

  it('munkamenet nélkül 401 — nyilvános végpontként bárki bárkinek írhatna', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/attendance/offline-punch',
      payload: { employeeId: OP_A.id, tipus: 'in', at: new Date().toISOString() },
    })
    expect(res.statusCode).toBe(401)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_punches').get()).toEqual({ n: 0 })
  })

  it('viewer szereppel 403 — a szerep-mátrix szerint a viewer csak olvas', async () => {
    const viewer = { id: '44444444-4444-4444-8444-444444444444', name: 'Néző Nóra', role: 'viewer' }
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/attendance/offline-punch',
      headers: asUser(viewer),
      payload: { employeeId: OP_A.id, tipus: 'in', at: new Date().toISOString() },
    })
    expect(res.statusCode).toBe(403)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_punches').get()).toEqual({ n: 0 })
  })
})

describe('Excel-export (GET /attendance/export.xlsx)', () => {
  it('operátornak 403 — mások munkaideje HR-adat', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/attendance/export.xlsx',
      headers: asUser(OP_A),
    })
    expect(res.statusCode).toBe(403)
  })
})
