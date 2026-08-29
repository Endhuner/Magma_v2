/**
 * A Napi lista Excel-exportja (rés-lista 12. tétel; a TIR 3.1 `export-excel`
 * végpontjának megfelelője).
 *
 *   GET /api/v1/attendance/export.xlsx?q=&from=&to=&status=
 *
 * SZABÁLY: az export UGYANAZT a szűrést használja, mint a képernyő — a
 * `fetchAttendanceList` egyetlen implementációján keresztül. Két külön
 * lekérdezés előbb-utóbb szétcsúszna, és az exportált táblázat mást mutatna,
 * mint amit a felhasználó a képernyőn lát és aláír.
 *
 * A `limit` / `offset` szándékosan NEM paraméter: az export a szűrőnek megfelelő
 * TELJES halmazt adja, egy felső korláttal a memória védelmére.
 */
import type { FastifyInstance } from 'fastify'
import ExcelJS from 'exceljs'
import { formatMinutes } from '@produktivpro/contracts'
import { requireRole } from '../lib/authGuards.js'
import { ValidationError, zodIssuesToFields } from '../lib/errors.js'
import { attendanceListQuerySchema, fetchAttendanceList, STALE_OPEN_HOURS } from './attendance.js'

/**
 * Felső korlát az exportra. Egy üzemi év nagyságrendje ~50 000 sáv; ennél
 * többet egy XLSX úgysem hasznos, a memóriát viszont megvédi.
 * ponytail: ha egyszer kevés lesz, a felső korlát a streamelt írás
 * (`exceljs` WorkbookWriter) — addig ez a legkevesebb kód.
 */
const EXPORT_MAX_ROWS = 50_000

/** A `source` oszlop magyar címkéi. Egyetlen forrás, a UI is ezt tükrözi. */
const SOURCE_LABELS: Record<string, string> = {
  kiosk: 'Kioszk',
  'kiosk-offline': 'Kioszk (offline)',
  manual: 'Kézi',
  import: 'Import',
}

/** Helyi `ÓÓ:PP` egy ISO időbélyegből; `null` bemenetre üres cella. */
function localTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** A fájlnév dátum-része a szűrőből, vagy a mai nap. */
function fileStamp(from: string | undefined, to: string | undefined): string {
  if (from && to) return `${from}_${to}`
  if (from) return `${from}-tol`
  if (to) return `${to}-ig`
  return new Date().toISOString().slice(0, 10)
}

export async function attendanceExportRoutes(app: FastifyInstance): Promise<void> {
  /** Mások munkaideje HR-adat, ezért az export is adminjog (spec 5.5). */
  app.get('/attendance/export.xlsx', { preHandler: requireRole('admin') }, async (req, reply) => {
    // A `limit`/`offset` az exportnál nem a hívóé — a szűrőket viszont
    // ugyanaz a séma validálja, mint a listánál.
    const parsed = attendanceListQuerySchema
      .omit({ limit: true, offset: true })
      .safeParse(req.query)
    if (!parsed.success) {
      throw new ValidationError('Érvénytelen szűrő.', {
        fields: zodIssuesToFields(parsed.error.issues),
      })
    }

    const { items, total, openCount } = fetchAttendanceList({
      ...parsed.data,
      limit: EXPORT_MAX_ROWS,
      offset: 0,
    })

    const wb = new ExcelJS.Workbook()
    wb.creator = 'ProduktívPro'
    wb.created = new Date()
    const ws = wb.addWorksheet('Jelenlét')

    ws.columns = [
      { header: 'Név', key: 'nev', width: 26 },
      { header: 'Dátum', key: 'datum', width: 12 },
      { header: 'Belépés', key: 'be', width: 10 },
      { header: 'Kilépés', key: 'ki', width: 10 },
      { header: 'Időtartam', key: 'tartam', width: 11 },
      { header: 'Nap össz.', key: 'napOssz', width: 11 },
      { header: 'Forrás', key: 'forras', width: 16 },
      { header: 'Megjegyzés', key: 'megjegyzes', width: 34 },
      { header: 'Jelzés', key: 'jelzes', width: 30 },
    ]
    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]

    for (const item of items) {
      ws.addRow({
        nev: item.employeeName,
        datum: item.workDate,
        be: localTime(item.inAt),
        ki: item.outAt ? localTime(item.outAt) : 'Még bent',
        tartam: formatMinutes(item.durationMinutes),
        napOssz: formatMinutes(item.dayTotalMinutes),
        forras: SOURCE_LABELS[item.source] ?? item.source,
        megjegyzes: item.note,
        jelzes: item.openTooLong
          ? `Nyitott sáv ${STALE_OPEN_HOURS} óránál régebben — ellenőrizd`
          : '',
      })
    }

    // Lábjegyzet: a szűrő eredménye és a pillanatnyi bent-létszám. Enélkül egy
    // kinyomtatott ívről nem derül ki, hogy szűrt kivonat-e.
    ws.addRow([])
    ws.addRow([`Sávok száma: ${items.length} / ${total}`])
    ws.addRow([`Jelenleg bent: ${openCount} fő`])
    if (total > items.length) {
      ws.addRow([`FIGYELEM: az export ${EXPORT_MAX_ROWS} sornál elvágva — szűkíts a dátumsávon.`])
    }

    const buffer = await wb.xlsx.writeBuffer()
    req.log.info({ rows: items.length, total }, 'jelenlét: Excel-export elkészült')

    return reply
      .header(
        'content-type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      .header(
        'content-disposition',
        `attachment; filename="jelenlet-${fileStamp(parsed.data.from, parsed.data.to)}.xlsx"`,
      )
      .send(Buffer.from(buffer))
  })
}
