import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { describe, expect, it } from 'vitest'
import { CONTRACT_NAMES, attendancePunches, leaveRequests, users } from './schema.js'

describe('attendance_punches séma', () => {
  const cfg = getTableConfig(attendancePunches)

  it('dolgozónként legfeljebb egy nyitott sáv — részleges UNIQUE index', () => {
    const idx = cfg.indexes.find((i) => i.config.name === 'attendance_one_open_idx')

    expect(idx, 'hiányzik az attendance_one_open_idx').toBeDefined()
    expect(idx?.config.unique).toBe(true)
    expect(
      idx?.config.where,
      'a részleges index WHERE nélkül minden sávot egyedivé tenne'
    ).toBeDefined()
  })

  it('CHECK védi, hogy a kilépés ne legyen a belépés előtt', () => {
    expect(cfg.checks).toHaveLength(1)
  })

  it('a work_date és az in_at kötelező, az out_at nem (nyitott sáv)', () => {
    const byName = Object.fromEntries(cfg.columns.map((c) => [c.name, c]))

    expect(byName.work_date?.notNull).toBe(true)
    expect(byName.in_at?.notNull).toBe(true)
    expect(byName.out_at?.notNull).toBe(false)
  })

  it('a dolgozó a users táblához köt (nincs külön employees tábla)', () => {
    const refs = cfg.foreignKeys.map((f) => f.reference())

    expect(refs.some((r) => r.foreignTable === users)).toBe(true)
  })
})

describe('leave_requests séma', () => {
  it('CHECK zárja ki a fordított intervallumot', () => {
    expect(getTableConfig(leaveRequests).checks).toHaveLength(1)
  })
})

describe('CONTRACT_NAMES', () => {
  it('minden táblához tartozik szerződés-név', () => {
    expect(Object.keys(CONTRACT_NAMES)).toEqual([
      'users',
      'auditLog',
      'trash',
      'appSettings',
      'documentSequences',
      'attendancePunches',
      'leaveRequests',
      'customers',
      'products',
      'materials',
      'tools',
      'machines',
      'machineMaintenance',
      'orders',
      'deliveryNotes',
      'inventoryItems',
      'inventoryTransactions',
      'productionShifts',
      'productionDefects',
      'productionLogs',
      'machinePlanningAssignments',
      'machinePlanningLog',
      'documentTemplates',
      'templateBindings',
      'documentTemplateVersions',
      'messages',
      'quotes',
      'priceLists',
      'productDatasheets',
      'filledForms',
    ])
  })
})
