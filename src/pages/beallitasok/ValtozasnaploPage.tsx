/**
 * Változásnapló — a `GET /api/v1/audit-log` lapozott listája, szűrőkkel.
 *
 * A mező-szintű változásokat (`item.changes[].label/before/after`) a SZERVER
 * címkézi írás pillanatában (`apps/api/src/lib/auditService.ts` `diffChanges`
 * → `auditLabels.ts` `fieldLabelFor`) — itt csak kiírjuk, nem címkézünk.
 *
 * A szűrő legördülők érték- és felirat-készlete az `apps/api/src/db/schema.ts`
 * `AUDIT_ENTITY_TYPES`/`AUDIT_ACTIONS` és az `auditLabels.ts` HU-térképeinek
 * MÁSOLATA. Próbáltuk a megosztott `@produktivpro/contracts` sémájából
 * kinyerni (`auditEntrySelectSchema.shape.entityType.options`, ahogy a
 * `@/lib/auth` teszi a szerepkörrel) — ez típushelyesen működött, de az `npm
 * run build` figyelmeztető méretküszöbét (500 kB) ~100 kB-tal átlépte, mert a
 * generált `contracts` csomag EGYETLEN modul, és ennek az egy exportnak a
 * behúzása a teljes `db/schema.ts`-t (minden tábla, drizzle-zod) a kliens
 * bundle-be vonta 24 + 10 ismert, stabil string kedvéért. A lenti két
 * `Record<..., string>` TELJES (nem `Partial`): ha a backend új típust vagy
 * műveletet vesz fel, ez a fájl fordítási hibával jelez — ugyanaz a garancia,
 * mint amit az `auditLabels.ts` a saját `Record`-jaival ígér, futásidejű
 * importköltség nélkül.
 */
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactElement } from 'react'
import { CaretLeft, CaretRight } from '@phosphor-icons/react'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { FLD, TH } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'

interface AuditFieldChange {
  field: string
  label: string
  before: string
  after: string
}

interface AuditLogItem {
  id: string
  entityType: string
  entityLabel: string
  entityId: string
  entityName: string
  action: string
  actionLabel: string
  changes: AuditFieldChange[]
  notes: string | null
  userId: string | null
  userName: string
  requestId: string | null
  createdAt: string
}

interface AuditLogListResponse {
  items: AuditLogItem[]
  total: number
}

const ENTITY_TYPE_VALUES = [
  'user',
  'customer',
  'product',
  'order',
  'machine',
  'material',
  'tool',
  'shift',
  'defect',
  'inventory',
  'inventoryTransaction',
  'deliveryNote',
  'documentTemplate',
  'templateBinding',
  'maintenance',
  'quote',
  'priceList',
  'attendancePunch',
  'leaveRequest',
  'appSetting',
  'trash',
  'message',
  'productDatasheet',
  'filledForm',
  'frissites',
] as const

const ACTION_VALUES = [
  'create',
  'update',
  'delete',
  'restore',
  'status',
  'login',
  'punchIn',
  'punchOut',
  'bulkImport',
  'bulkDelete',
] as const

type AuditEntityType = (typeof ENTITY_TYPE_VALUES)[number]
type AuditActionValue = (typeof ACTION_VALUES)[number]

const ENTITY_LABELS: Record<AuditEntityType, string> = {
  user: 'Felhasználó',
  customer: 'Vevő',
  product: 'Termék',
  order: 'Rendelés',
  machine: 'Gép',
  material: 'Anyag',
  tool: 'Eszköz',
  shift: 'Műszak',
  defect: 'Selejt',
  inventory: 'Készlet',
  inventoryTransaction: 'Készletmozgás',
  deliveryNote: 'Szállítólevél',
  documentTemplate: 'Dokumentum-sablon',
  templateBinding: 'Sablon-hozzárendelés',
  maintenance: 'Karbantartás',
  quote: 'Árajánlat',
  priceList: 'Árlista',
  attendancePunch: 'Jelenléti sáv',
  leaveRequest: 'Szabadság-kérelem',
  appSetting: 'Beállítás',
  trash: 'Lomtár',
  message: 'Üzenet',
  productDatasheet: 'Termék-adatlap',
  filledForm: 'Kitöltött űrlap',
  frissites: 'Verzió-frissítés',
}

const ACTION_LABELS: Record<AuditActionValue, string> = {
  create: 'Létrehozás',
  update: 'Módosítás',
  delete: 'Törlés',
  restore: 'Visszaállítás',
  status: 'Státusz-váltás',
  login: 'Belépés',
  punchIn: 'Érkezés',
  punchOut: 'Távozás',
  bulkImport: 'Tömeges import',
  bulkDelete: 'Csoportos törlés',
}

const PERIODS = [
  { value: '', label: 'Teljes időszak' },
  { value: '1', label: 'Elmúlt 24 óra' },
  { value: '7', label: 'Elmúlt 7 nap' },
  { value: '30', label: 'Elmúlt 30 nap' },
] as const

const PAGE_SIZE = 50

// A TD itt SZÁNDÉKOSAN nem a közös @/components/tabla-ból jön: a napló sorai
// többsorosak (nincs fix `h-[var(--row)]`), a `py`+`align-top` ezt szolgálja.
const TD = 'border-t border-border px-[14px] py-[10px] text-[var(--fs-sm)] align-top'

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}

function ValtozasSor({ change }: { change: AuditFieldChange }): ReactElement {
  return (
    <div>
      <span className="font-medium">{change.label}:</span>{' '}
      <span className="text-fg-2">{change.before}</span> → {change.after}
    </div>
  )
}

export function ValtozasnaploPage(): ReactElement {
  const [entityType, setEntityType] = useState('')
  const [action, setAction] = useState('')
  const [period, setPeriod] = useState('')
  const [offset, setOffset] = useState(0)

  // KRITIKUS: `since` a queryKey RÉSZE — ha minden renderen újraszámolódna,
  // egy új Date-objektum minden renderen új kulcsot adna, és a lista soha
  // nem állna meg lekérdezni (63 fetch / 500 ms mérve élesben). A `useMemo`
  // csak a `period` VÁLTOZÁSÁRA számol újat.
  const since = useMemo(
    () => (period === '' ? undefined : new Date(Date.now() - Number(period) * 86_400_000).toISOString()),
    [period],
  )

  const query = buildQuery({ entityType, action, since, limit: PAGE_SIZE, offset })

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['audit-log', 'list', { entityType, action, since, offset }],
    queryFn: () => apiFetch<AuditLogListResponse>(`/audit-log${query}`),
  })

  function szurovaltas(allit: (ertek: string) => void, ertek: string): void {
    allit(ertek)
    setOffset(0)
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const elsoSor = total === 0 ? 0 : offset + 1
  const utolsoSor = Math.min(offset + PAGE_SIZE, total)

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <select
          value={entityType}
          onChange={(e) => szurovaltas(setEntityType, e.target.value)}
          className={FLD}
        >
          <option value="">Minden entitás</option>
          {ENTITY_TYPE_VALUES.map((v) => (
            <option key={v} value={v}>
              {ENTITY_LABELS[v]}
            </option>
          ))}
        </select>

        <select value={action} onChange={(e) => szurovaltas(setAction, e.target.value)} className={FLD}>
          <option value="">Minden művelet</option>
          {ACTION_VALUES.map((v) => (
            <option key={v} value={v}>
              {ACTION_LABELS[v]}
            </option>
          ))}
        </select>

        <select value={period} onChange={(e) => szurovaltas(setPeriod, e.target.value)} className={FLD}>
          {PERIODS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>

        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">
          {total === 0 ? '0 bejegyzés' : `${elsoSor}–${utolsoSor} / ${total} bejegyzés`}
        </span>
      </div>

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Mikor</th>
              <th className={TH}>Entitás</th>
              <th className={TH}>Név</th>
              <th className={TH}>Művelet</th>
              <th className={TH}>Felhasználó</th>
              <th className={TH}>Változások</th>
            </tr>
          </thead>
          <tbody>
            {isLoading || error || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={6}
                isLoading={isLoading}
                error={error}
                uresSzoveg="Nincs a szűrésnek megfelelő bejegyzés."
                refetch={refetch}
              />
            ) : (
              items.map((item, i) => (
                <tr key={item.id} className={i % 2 === 1 ? 'bg-panel' : undefined}>
                  <td className={`${TD} num whitespace-nowrap text-fg-2`}>
                    {formatHuDateTime(item.createdAt)}
                  </td>
                  <td className={TD}>{item.entityLabel}</td>
                  <td className={`${TD} font-medium`}>{item.entityName || '—'}</td>
                  <td className={TD}>{item.actionLabel}</td>
                  <td className={`${TD} text-fg-2`}>{item.userName || '—'}</td>
                  <td className={`${TD} text-[12.5px]`}>
                    {item.changes.length === 0 ? (
                      <span className="text-fg-2">—</span>
                    ) : (
                      <div className="flex flex-col gap-[2px]">
                        {item.changes.map((change) => (
                          <ValtozasSor key={change.field} change={change} />
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-end gap-[8px]">
        <button
          type="button"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
          className="inline-flex h-[var(--btn)] items-center gap-[6px] rounded-[9px] border border-border-2 bg-surface px-[13px] text-[13px] disabled:opacity-40"
        >
          <CaretLeft size={15} />
          Előző
        </button>
        <button
          type="button"
          disabled={offset + PAGE_SIZE >= total}
          onClick={() => setOffset(offset + PAGE_SIZE)}
          className="inline-flex h-[var(--btn)] items-center gap-[6px] rounded-[9px] border border-border-2 bg-surface px-[13px] text-[13px] disabled:opacity-40"
        >
          Következő
          <CaretRight size={15} />
        </button>
      </div>
    </div>
  )
}
