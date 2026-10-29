/**
 * A PIN-es kioszk-rögzítés tesztjei (spec 5.4; a sorrend 10. lépésének pótlása).
 *
 *  1. Helyes PIN, munkamenet NÉLKÜL: első hívás érkezés (201), második távozás.
 *  2. Hibás PIN → 401; az ötödik hibánál zárolás → 429 `retryAfterSec`-kel,
 *     és zárolás alatt a HELYES PIN is 429 (10+16. döntés: userId+IP kulcs).
 *  3. Inaktív dolgozó helyes PIN-nel is 401 — a válasz nem árulja el, miért.
 *  4. A gép órájának elcsúszása (kilépés a belépés előtt) → 400, nem ír.
 *
 * A dupla-nyitás 409-ét a részleges unique index adja; ezen az útvonalon a
 * második helyes PIN-es hívás automatikusan TÁVOZÁS, ezért a 409 csak
 * versenyhelyzetben érhető el — a fordítását (`classifySqliteError`) az
 * offline-punch ág már bizonyította.
 *
 * A harness az `attendance.test.ts` mintája: memóriabeli DB + mockolt
 * connection/config; a lockout és a bcrypt VALÓDI — pont ezek a vizsgálat
 * tárgyai.
 */
import Database from 'better-sqlite3'
import Fastify, { type FastifyInstance } from 'fastify'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as schema from '../db/schema.js'

const harness = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle>,
  sqlite: null as unknown as Database.Database,
}))

vi.mock('../db/connection.js', () => ({
  getDb: () => harness.db,
  getSqlite: () => harness.sqlite,
}))

/** A lockout a configból veszi a küszöböt — a teszt 5 hibánál, 60 mp-re zárol. */
vi.mock('../config.js', () => ({
  config: {
    defaultAuditUser: 'Rendszer',
    loginMaxFailed: 5,
    loginLockoutSeconds: 60,
  },
}))

import { hashPin } from '../lib/passwords.js'
import { resetLockouts } from '../lib/lockout.js'
import { registerErrorHandler } from '../lib/errorHandler.js'
import { attendancePunchRoutes } from './attendancePunch.js'

const DDL = `
CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'operator', notes TEXT NOT NULL DEFAULT '',
  pin_hash TEXT, active INTEGER NOT NULL DEFAULT 1, last_login_at TEXT,
  session_epoch TEXT,
  -- 0013: a drizzle insertje beleírja az oszlopot, tehát itt is kell.
  appearance TEXT NOT NULL DEFAULT 'v4',
  created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
  entity_name TEXT NOT NULL DEFAULT '', action TEXT NOT NULL, changes TEXT, notes TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '', request_id TEXT, created_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE attendance_punches (
  id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES users(id),
  work_date TEXT NOT NULL, in_at TEXT NOT NULL, out_at TEXT,
  source TEXT NOT NULL DEFAULT 'kiosk', note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
  CHECK (out_at IS NULL OR out_at > in_at)
);
CREATE UNIQUE INDEX attendance_one_open_idx ON attendance_punches (employee_id) WHERE out_at IS NULL;
`

const PIN = '1234'
/** Egyszer hash-elünk a fájlban — a bcrypt-kör drága (~80 ms). */
const PIN_HASH = hashPin(PIN)

const OP = { id: '22222222-2222-4222-8222-222222222222', name: 'Kovács Béla' }
const INAKTIV = { id: '33333333-3333-4333-8333-333333333333', name: 'Nagy Csaba' }

let sqlite: Database.Database
let app: FastifyInstance

function punch(body: Record<string, unknown>) {
  // Szándékosan NINCS semmilyen auth-fejléc vagy süti: a végpont munkamenet
  // nélkül hívható — a közös tablet nem marad senki nevében bejelentkezve.
  return app.inject({ method: 'POST', url: '/api/v1/attendance/punch', payload: body })
}

function auditRows(): Array<{ action: string; user_name: string }> {
  return sqlite.prepare('SELECT action, user_name FROM audit_log').all() as Array<{
    action: string
    user_name: string
  }>
}

beforeEach(async () => {
  resetLockouts()
  sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(DDL)
  sqlite
    .prepare('INSERT INTO users (id, name, pin_hash, active) VALUES (?, ?, ?, 1)')
    .run(OP.id, OP.name, PIN_HASH)
  sqlite
    .prepare('INSERT INTO users (id, name, pin_hash, active) VALUES (?, ?, ?, 0)')
    .run(INAKTIV.id, INAKTIV.name, PIN_HASH)
  harness.sqlite = sqlite
  harness.db = drizzle(sqlite, { schema })

  app = Fastify({ logger: false })
  registerErrorHandler(app)
  await app.register(attendancePunchRoutes, { prefix: '/api/v1' })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  sqlite.close()
})

describe('helyes PIN — érkezés/távozás kör, munkamenet nélkül', () => {
  it('első hívás érkezés (201), második távozás (200), mindkettő auditált', async () => {
    const be = await punch({ employeeId: OP.id, pin: PIN })
    expect(be.statusCode).toBe(201)
    const beBody = be.json() as { action: string; message: string; punch: { id: string } }
    expect(beBody.action).toBe('in')
    expect(beBody.message).toContain('Érkezés rögzítve')
    // Nincs süti: a kioszk nem nyit munkamenetet.
    expect(be.headers['set-cookie']).toBeUndefined()

    const nyitott = sqlite
      .prepare('SELECT out_at, source FROM attendance_punches WHERE id = ?')
      .get(beBody.punch.id) as { out_at: string | null; source: string }
    expect(nyitott.out_at).toBeNull()
    expect(nyitott.source).toBe('kiosk')

    const ki = await punch({ employeeId: OP.id, pin: PIN })
    expect(ki.statusCode).toBe(200)
    expect((ki.json() as { action: string }).action).toBe('out')
    const zart = sqlite
      .prepare('SELECT out_at FROM attendance_punches WHERE id = ?')
      .get(beBody.punch.id) as { out_at: string | null }
    expect(zart.out_at).not.toBeNull()

    // Az audit-szerző maga a dolgozó — munkamenet nélkül is van felelős.
    expect(auditRows()).toEqual([
      { action: 'punchIn', user_name: OP.name },
      { action: 'punchOut', user_name: OP.name },
    ])
  })

  it('a kilépés a belépés előtt (óra-elcsúszás) 400, és nem ír', async () => {
    const jovo = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    sqlite
      .prepare(
        `INSERT INTO attendance_punches (id, employee_id, work_date, in_at, out_at)
         VALUES ('jovobeli', ?, ?, ?, NULL)`,
      )
      .run(OP.id, jovo.slice(0, 10), jovo)
    const res = await punch({ employeeId: OP.id, pin: PIN })
    expect(res.statusCode).toBe(400)
    const row = sqlite
      .prepare('SELECT out_at FROM attendance_punches WHERE id = ?')
      .get('jovobeli') as { out_at: string | null }
    expect(row.out_at).toBeNull()
    expect(auditRows()).toHaveLength(0)
  })
})

describe('hibás PIN és zárolás (10+16. döntés: userId+IP páros)', () => {
  it('hibás PIN → 401 AUTH boríték, adat nem íródik', async () => {
    const res = await punch({ employeeId: OP.id, pin: '9999' })
    expect(res.statusCode).toBe(401)
    expect((res.json() as { error: { code: string } }).error.code).toBe('AUTH')
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_punches').get()).toEqual({ n: 0 })
    expect(auditRows()).toHaveLength(0)
  })

  it('az ötödik hiba zárol: 429 retryAfterSec-kel, és a helyes PIN is 429', async () => {
    for (let i = 0; i < 4; i += 1) {
      expect((await punch({ employeeId: OP.id, pin: '9999' })).statusCode).toBe(401)
    }
    const otodik = await punch({ employeeId: OP.id, pin: '9999' })
    expect(otodik.statusCode).toBe(429)
    const body = otodik.json() as { error: { code: string; retryAfterSec?: number } }
    expect(body.error.code).toBe('RATE_LIMIT')
    expect(body.error.retryAfterSec).toBeGreaterThan(0)

    // Zárolás alatt a HELYES PIN sem enged — különben a zárolás kikerülhető volna.
    const helyes = await punch({ employeeId: OP.id, pin: PIN })
    expect(helyes.statusCode).toBe(429)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_punches').get()).toEqual({ n: 0 })
  })

  it('inaktív dolgozó helyes PIN-nel is 401 — a válasz nem árulja el, miért', async () => {
    const res = await punch({ employeeId: INAKTIV.id, pin: PIN })
    expect(res.statusCode).toBe(401)
    expect((res.json() as { error: { code: string } }).error.code).toBe('AUTH')
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM attendance_punches').get()).toEqual({ n: 0 })
  })
})
