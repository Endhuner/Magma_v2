/**
 * Szabadság-kérelmek (rés-lista 12. tétel, spec 5.4 „Szabadságok").
 *
 *   POST  /api/v1/leave       — beadás (operátor csak magának, admin bárkinek)
 *   GET   /api/v1/leave       — lista (admin: mindenkié, más: csak a sajátja)
 *   PATCH /api/v1/leave/:id   — jóváhagyás / elutasítás — KIZÁRÓLAG admin
 *
 * SZABÁLY (spec 5.4): az éves keret túllépése csak **FIGYELMEZTET**, nem tilt.
 * A kérelem bemegy `pending` állapotban, és a válasz `warnings` tömbjében jön a
 * magyar figyelmeztető szöveg. A rendszer nem tudhatja, hogy fizetés nélküli
 * szabadságról, áthozott keretről vagy elírásról van-e szó — ezt ember dönti el.
 *
 * SZABÁLY (spec 5.5): a beadó `employeeId`-ja nem-admin esetén a JWT-ből jön,
 * nem a kérésből. Idegen azonosítóval beadott kérelem 403, nem csendes
 * átirányítás a saját nevére.
 *
 * SZABÁLY (00-dontesek 2. + rés-lista 7.): az elbírálás PATCH-e kötelező
 * verziófejlécet vár — két admin egyszerre nem bírálhatja el ugyanazt a
 * kérelmet ellentétesen, egymás döntését felülírva.
 *
 * SZABÁLY (rés-lista 3.): a beadás és az elbírálás ugyanabban a tranzakcióban
 * auditál. Audit nélkül nincs írás.
 */
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { and, count, desc, eq, gte, lte, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { usedLeaveWorkdays, workdaysBetween } from '@produktivpro/contracts'
import { getDb, getSqlite } from '../db/connection.js'
import { leaveRequests, users } from '../db/schema.js'
import { getAttendanceSettings, getWorkdayFn } from '../lib/appSettings.js'
import { auditActorFrom, diffChanges, recordAudit } from '../lib/auditService.js'
import { requireAuth, requireRole } from '../lib/authGuards.js'
import { requirePermission } from '../lib/permissions.js'
import { assertVersionMatches } from '../lib/concurrency.js'
import { broadcast } from '../lib/sseBroadcaster.js'
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
  withBusyRetry,
} from '../lib/errors.js'

const isoDateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dátum kell, ÉÉÉÉ-HH-NN alakban')

const createBodySchema = z.object({
  // `min(1)`, nem `uuid()` — az azonosító-tér a `users.id`, aminek a
  // fejlesztői bypass-sora (`dev-admin`) nem UUID (ld. attendancePunch.ts).
  employeeId: z.string().min(1, 'Érvénytelen dolgozó-azonosító').optional(),
  fromDate: isoDateField,
  toDate: isoDateField,
  note: z.string().max(500).default(''),
})

const listQuerySchema = z.object({
  employeeId: z.string().min(1, 'Érvénytelen dolgozó-azonosító').optional(),
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  /** Év szűkítés (`YYYY`) — a keret-sáv mindig egy évre értendő. */
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
})

const decideBodySchema = z.object({
  status: z.enum(['approved', 'rejected']),
})

/**
 * Kinek a nevében történik a művelet. Admin bárkinek, más KIZÁRÓLAG magának —
 * és eltérő azonosító esetén 403, nem néma felülírás.
 */
function resolveEmployeeId(
  user: { id: string; role: string },
  requested: string | undefined,
  log: FastifyBaseLogger,
): string {
  if (user.role === 'admin') return requested ?? user.id
  if (requested && requested !== user.id) {
    log.warn(
      { userId: user.id, role: user.role, requested },
      'szabadság: idegen nevében történő művelet megtagadva',
    )
    throw new ForbiddenError('Csak a saját nevedben adhatsz be kérelmet.')
  }
  return user.id
}

/**
 * Az éves keret állása egy dolgozóra. A `pending` kérelmek is beleszámítanak a
 * figyelmeztetésbe: ha három függő kérelem együtt lépné túl a keretet, azt az
 * elsőnél még nem, a harmadiknál viszont látni kell.
 */
function frameStatus(
  employeeId: string,
  year: number,
  extraWorkdays: number,
  log: FastifyBaseLogger,
) {
  const db = getDb()
  const settings = getAttendanceSettings(log)
  const workdayFn = getWorkdayFn(log)
  const rows = db
    .select({
      fromDate: leaveRequests.fromDate,
      toDate: leaveRequests.toDate,
      status: leaveRequests.status,
    })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        lte(leaveRequests.fromDate, `${year}-12-31`),
        gte(leaveRequests.toDate, `${year}-01-01`),
      ),
    )
    .all()

  const approved = usedLeaveWorkdays(rows, year, workdayFn)
  // A `usedLeaveWorkdays` szándékosan csak a jóváhagyottakat számolja; a függő
  // kérelmeket itt, a figyelmeztetéshez adjuk hozzá.
  const pending = usedLeaveWorkdays(
    rows.filter((r) => r.status === 'pending').map((r) => ({ ...r, status: 'approved' })),
    year,
    workdayFn,
  )
  const planned = approved + pending + extraWorkdays
  return {
    yearlyLeaveDays: settings.yearlyLeaveDays,
    approvedWorkdays: approved,
    pendingWorkdays: pending,
    plannedWorkdays: planned,
    remainingWorkdays: settings.yearlyLeaveDays - planned,
    workdayFn,
  }
}

export async function leaveRoutes(app: FastifyInstance): Promise<void> {
  /** Kérelem beadása. A keret túllépése figyelmeztet, de nem tilt. */
  app.post('/leave', { preHandler: [requireAuth, requirePermission('leave')] }, async (req, reply) => {
    // 38. döntés: `parse` — a ZodError-t a közös hibakezelő fordítja borítékká.
    const body = createBodySchema.parse(req.body)
    const user = req.user
    if (!user) throw new ForbiddenError('Ehhez nincs jogosultságod.')

    const { fromDate, toDate, note } = body
    if (toDate < fromDate) {
      throw new ValidationError('A záró dátum nem lehet korábbi a kezdőnél.', {
        fields: { toDate: 'A záró dátum nem lehet korábbi a kezdőnél' },
      })
    }
    const employeeId = resolveEmployeeId(user, body.employeeId, req.log)

    const db = getDb()
    const employee = db
      .select({ id: users.id, name: users.name, active: users.active })
      .from(users)
      .where(eq(users.id, employeeId))
      .get()
    if (!employee) throw new NotFoundError('A dolgozó nem található.')

    const year = Number(fromDate.slice(0, 4))
    const frame = frameStatus(employeeId, year, 0, req.log)
    const requestedWorkdays = workdaysBetween(fromDate, toDate, frame.workdayFn)

    const warnings: string[] = []
    if (requestedWorkdays === 0) {
      warnings.push('A kért időszakra egyetlen munkanap sem esik.')
    }
    if (fromDate.slice(0, 4) !== toDate.slice(0, 4)) {
      warnings.push('A kérelem évhatáron nyúlik át — a keret évente külön számít.')
    }
    const planned = frame.plannedWorkdays + requestedWorkdays
    if (planned > frame.yearlyLeaveDays) {
      warnings.push(
        `Az éves keret túllépve: ${planned} munkanap a ${frame.yearlyLeaveDays} napos keretből ` +
          `(${year}). A kérelem beadható, de jóváhagyás előtt egyeztess.`,
      )
    }

    const now = new Date().toISOString()
    const item = {
      id: randomUUID(),
      employeeId,
      fromDate,
      toDate,
      note,
      status: 'pending' as const,
      requestedAt: now,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    }

    const sqlite = getSqlite()
    const tx = sqlite.transaction(() => {
      db.insert(leaveRequests).values(item).run()
      recordAudit(
        {
          entityType: 'leaveRequest',
          entityId: item.id,
          entityName: `${employee.name} — ${fromDate} … ${toDate}`,
          action: 'create',
          notes: warnings.length > 0 ? warnings.join(' ') : undefined,
          actor: auditActorFrom(req),
        },
        sqlite,
      )
    })
    withBusyRetry(() => tx.immediate())

    // 43. döntés: a jelzés a sikeres commit UTÁN, a tranzakción KÍVÜL megy ki.
    // A jelenlét IS invalidálódik: a kérelem a kioszk-rács „Szabadságon"
    // állapotát és a havi ív `leaveStatus` oszlopát is mozgatja — enélkül a
    // műhelyi tablet tartósan elavult marad (staleTime 30 s, focus-refetch ki).
    broadcast('leave', 'create', item.id)
    broadcast('attendance', 'update', item.id)

    req.log.info({ leaveId: item.id, employeeId, requestedWorkdays }, 'szabadság: kérelem beadva')

    void reply.status(201)
    return {
      item: { ...item, employeeName: employee.name },
      requestedWorkdays,
      frame: {
        yearlyLeaveDays: frame.yearlyLeaveDays,
        approvedWorkdays: frame.approvedWorkdays,
        pendingWorkdays: frame.pendingWorkdays + requestedWorkdays,
        remainingWorkdays: frame.yearlyLeaveDays - planned,
      },
      warnings,
    }
  })

  /** Lista `requestedAt` szerint csökkenően. Nem-admin csak a sajátját látja. */
  app.get('/leave', { preHandler: [requireAuth, requirePermission('leave')] }, async (req) => {
    const query = listQuerySchema.parse(req.query)
    const user = req.user
    if (!user) throw new ForbiddenError('Ehhez nincs jogosultságod.')

    // Admin szűrhet dolgozóra (vagy elhagyhatja a szűrőt: mindenkié); a
    // nem-admin kérés MINDIG a sajátjára szűkül.
    const employeeId =
      user.role === 'admin' ? query.employeeId : resolveEmployeeId(user, query.employeeId, req.log)

    const parts: SQL[] = []
    if (employeeId) parts.push(eq(leaveRequests.employeeId, employeeId))
    if (query.status) parts.push(eq(leaveRequests.status, query.status))
    if (query.year !== undefined) {
      parts.push(lte(leaveRequests.fromDate, `${query.year}-12-31`))
      parts.push(gte(leaveRequests.toDate, `${query.year}-01-01`))
    }
    const where = parts.length > 0 ? and(...parts) : undefined

    const db = getDb()
    const rows = db
      .select({ request: leaveRequests, employeeName: users.name })
      .from(leaveRequests)
      .innerJoin(users, eq(users.id, leaveRequests.employeeId))
      .where(where)
      .orderBy(desc(leaveRequests.requestedAt))
      .limit(query.limit)
      .offset(query.offset)
      .all()

    const totalRow = db
      .select({ n: count() })
      .from(leaveRequests)
      .innerJoin(users, eq(users.id, leaveRequests.employeeId))
      .where(where)
      .get()

    const workdayFn = getWorkdayFn(req.log)
    return {
      items: rows.map(({ request, employeeName }) => ({
        ...request,
        employeeName,
        workdays: workdaysBetween(request.fromDate, request.toDate, workdayFn),
      })),
      total: totalRow?.n ?? 0,
    }
  })

  /** Jóváhagyás / elutasítás — adminjog (spec 5.4). */
  app.patch<{ Params: { id: string } }>(
    '/leave/:id',
    { preHandler: [requireRole('admin'), requirePermission('leave')] },
    async (req) => {
      const body = decideBodySchema.parse(req.body)
      const db = getDb()
      const current = db
        .select()
        .from(leaveRequests)
        .where(eq(leaveRequests.id, req.params.id))
        .get()
      if (!current) throw new NotFoundError('A szabadság-kérelem nem található.')

      assertVersionMatches(req, current)

      const now = new Date().toISOString()
      const patch = { status: body.status, decidedAt: now, updatedAt: now }
      const after = { ...current, ...patch }

      const sqlite = getSqlite()
      const tx = sqlite.transaction(() => {
        db.update(leaveRequests).set(patch).where(eq(leaveRequests.id, current.id)).run()
        recordAudit(
          {
            entityType: 'leaveRequest',
            entityId: current.id,
            entityName: `${current.fromDate} … ${current.toDate}`,
            action: 'status',
            changes: diffChanges('leaveRequest', current, after),
            actor: auditActorFrom(req),
          },
          sqlite,
        )
      })
      withBusyRetry(() => tx.immediate())

      // 43. döntés: commit után, tranzakción kívül. Az SSE-szótárban ez
      // `update` — a `status` az audit-napló finomabb felbontású címkéje.
      // A jóváhagyás a kioszk-rács és a havi ív állapotát is átírja, ezért a
      // jelenlét is invalidálódik.
      broadcast('leave', 'update', current.id)
      broadcast('attendance', 'update', current.id)

      req.log.info(
        { leaveId: current.id, status: patch.status, userId: req.user?.id },
        'szabadság: elbírálva',
      )
      return after
    },
  )
}
