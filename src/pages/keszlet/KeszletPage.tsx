/**
 * `/keszlet` — Késztermék-készlet (10. terv 2. feladat; v3 9.2–9.3).
 *
 * Két nézet váltóval, eszközönként megjegyezve (52. döntés mintája):
 *  - LISTA: termék (+rajzszám) · vevő · mennyiség · össz lövés · hely ·
 *    fix küszöbös státusz-badge · utolsó frissítés; kereső; lábléc
 *    („N tétel 50 db alatt"); lowStock-banner a termék-küszöbösekre.
 *  - POLC: a `warehouse-racks` beállításból rajzolt rács (állvány × szint ×
 *    rekesz), a tételek a helykódjuk (`A-2-3`) szerint; a nem illeszkedő és
 *    hely nélküli tételek külön „Hely nélkül" sávban.
 *
 * Sorra kattintva OldalsavPanel: részletek + mozgás-lista (törölt-tétel-tűrő)
 * + hely/megjegyzés szerkesztés (`useUpdate` — 428/409 ingyen) + törlés
 * (lomtárba). Írás-vezérlők a mátrix `inventory: write` szintje mögött.
 *
 * A lista és a polc az áru-tételeké (`itemType: 'termek'`); az alapanyagokat
 * a lap alján ülő AnyagTarolo mutatja kg-ban, élő becsléssel (63. döntés).
 */
import { useMemo, useState, type ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, Trash } from '@phosphor-icons/react'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { formatHuSzam } from '@/lib/formatSzam'
import { useCanWrite } from '@/lib/permissions'
import { keys, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { termekCimke, termekMellek } from '@/pages/rendelesSeged'
import { AnyagTarolo } from './AnyagTarolo'
import { RaktariBevetDialog } from './RaktariBevetDialog'
import {
  ALACSONY_HATAR,
  STATUSZ_CIMKE,
  alacsonyTetelek,
  keszletStatusz,
  nezetIr,
  nezetOlvas,
  polcHely,
  szurtTetelek,
  type KeszletNezet,
} from './keszletSeged'

// ---------------------------------------------------------------------------
// Szerver-alakok — apps/api/src/routes/inventory.ts
// ---------------------------------------------------------------------------

interface KeszletTetel extends Versioned {
  productId: string
  productName: string
  drawingNumber: string
  customerNameSnapshot: string
  quantity: number
  totalShots: number | null
  itemType: string
  location: string
  notes: string
  lowStockThreshold: number | null
  warehouse: string
}

interface MozgasSor {
  id: string
  type: 'in' | 'out' | 'adjustment'
  quantity: number
  orderId: string | null
  shiftId: string | null
  notes: string
  createdAt: string
  productName: string
}

interface Allvany {
  id: string
  name: string
  levels: number
  binsPerLevel: number
}

// A fix küszöbös státusz badge-színe a meglévő jelzőszínekkel.
const STATUSZ_SZIN: Record<ReturnType<typeof keszletStatusz>, string> = {
  nincs: 'bg-bad-soft text-bad',
  alacsony: 'bg-warn-soft text-warn',
  kozepes: 'bg-panel text-fg-2',
  megfelelo: 'bg-ok-soft text-ok',
}

function StatuszBadge({ quantity }: { quantity: number }): ReactElement {
  const s = keszletStatusz(quantity)
  return (
    <span className={`rounded-full px-[9px] py-[3px] text-[11.5px] font-medium ${STATUSZ_SZIN[s]}`}>
      {STATUSZ_CIMKE[s]}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function KeszletPage(): ReactElement {
  const irhat = useCanWrite('inventory')

  const [nezet, setNezet] = useState<KeszletNezet>(nezetOlvas)
  const [q, setQ] = useState('')
  const [nyitottId, setNyitottId] = useState<string | null>(null)
  const [bevetNyitva, setBevetNyitva] = useState(false)

  const keszlet = useList<KeszletTetel>('inventory', { limit: 500 })
  const tetelek = useMemo(
    () => (keszlet.data?.items ?? []).filter((t) => t.itemType === 'termek'),
    [keszlet.data],
  )
  const szurt = useMemo(() => szurtTetelek(tetelek, q), [tetelek, q])
  const alacsonyak = useMemo(() => alacsonyTetelek(tetelek), [tetelek])
  const hatarAlatt = tetelek.filter((t) => t.quantity < ALACSONY_HATAR).length

  const nezetValt = (n: KeszletNezet): void => {
    setNezet(n)
    nezetIr(n)
  }

  const nyitott = tetelek.find((t) => t.id === nyitottId) ?? null

  return (
    <div className="flex flex-col gap-[14px]">
      {/* --- LowStock-banner (termékenkénti küszöb) --- */}
      {alacsonyak.length > 0 && (
        <div className="rounded-[10px] bg-warn-soft px-4 py-3 text-[13.5px] text-warn">
          <span className="font-semibold">Alacsony készlet:</span>{' '}
          {alacsonyak
            .map((t) => `${t.productName} (${t.quantity} db, küszöb ${t.lowStockThreshold} db)`)
            .join(' · ')}
        </div>
      )}

      {/* --- Kereső + nézet-váltó + bevét --- */}
      <div className="flex flex-wrap items-center gap-[10px]">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Keresés: termék, rajzszám, vevő, hely…"
          className={`${FLD} w-[280px]`}
        />
        <div className="flex overflow-hidden rounded-[9px] border border-border-2">
          {(['lista', 'polc'] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => nezetValt(n)}
              className={`h-[var(--btn)] px-[13px] text-[13px] ${
                nezet === n ? 'bg-brand font-medium text-brand-fg' : 'bg-surface'
              }`}
            >
              {n === 'lista' ? 'Lista' : 'Polc nézet'}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {irhat && (
          <button type="button" onClick={() => setBevetNyitva(true)} className={BTN}>
            <Plus size={16} />
            Raktári bevét
          </button>
        )}
      </div>

      {/* --- Lista / Polc --- */}
      {nezet === 'lista' ? (
        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Termék</th>
                <th className={TH}>Vevő</th>
                <th className={`${TH} text-right`}>Mennyiség</th>
                <th className={`${TH} text-right`}>Össz lövés</th>
                <th className={TH}>Hely</th>
                <th className={TH}>Státusz</th>
                <th className={TH}>Utolsó frissítés</th>
              </tr>
            </thead>
            <tbody>
              {keszlet.isPending || keszlet.isError || szurt.length === 0 ? (
                <TablaAllapotSor
                  colSpan={7}
                  isLoading={keszlet.isPending}
                  error={keszlet.error}
                  uresSzoveg={q === '' ? 'Még nincs készlet-tétel.' : 'Nincs a keresésre illeszkedő tétel.'}
                  refetch={() => void keszlet.refetch()}
                />
              ) : (
                szurt.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setNyitottId(t.id)}
                    className="cursor-pointer hover:bg-panel"
                  >
                    <td className={TD}>
                      <span className="font-medium">{t.productName}</span>
                      {t.drawingNumber !== '' && (
                        <span className="ml-[8px] text-[12px] text-fg-2">{t.drawingNumber}</span>
                      )}
                    </td>
                    <td className={TD}>{t.customerNameSnapshot}</td>
                    <td className={`${TD} num text-right`}>{formatHuSzam(t.quantity)}</td>
                    <td className={`${TD} num text-right`}>{formatHuSzam(t.totalShots ?? 0)}</td>
                    <td className={TD}>{t.location !== '' ? t.location : '—'}</td>
                    <td className={TD}>
                      <StatuszBadge quantity={t.quantity} />
                    </td>
                    <td className={TD}>{formatHuDateTime(t.updatedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <p className="border-t border-border px-[14px] py-[8px] text-[12.5px] text-fg-2">
            <span className="num">{hatarAlatt}</span> tétel {ALACSONY_HATAR} db alatt
          </p>
        </div>
      ) : (
        <PolcNezet tetelek={szurt} onValaszt={setNyitottId} />
      )}

      {/* --- Alapanyag-tároló (v3 9.2: a lap alján mindig ott) --- */}
      <AnyagTarolo />

      {/* --- Tétel-részletek --- */}
      {nyitott !== null && (
        <TetelPanel sor={nyitott} irhat={irhat} onClose={() => setNyitottId(null)} />
      )}

      {bevetNyitva && (
        <RaktariBevetDialog
          open
          onClose={() => setBevetNyitva(false)}
          tartalek={tetelek
            .filter((t) => t.productId !== '')
            .map((t) => ({
              id: t.productId,
              cimke: termekCimke(t),
              mellek: termekMellek(t),
            }))}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Polc nézet — a warehouse-racks beállításból rajzolt rács
// ---------------------------------------------------------------------------

function PolcNezet({
  tetelek,
  onValaszt,
}: {
  tetelek: readonly KeszletTetel[]
  onValaszt: (id: string) => void
}): ReactElement {
  const rackok = useQuery({
    queryKey: keys.item('settings', 'warehouse-racks'),
    queryFn: () => apiFetch<Allvany[]>('/settings/warehouse-racks'),
  })

  // Rekesz-kulcs (`A-2-3`) → tételek; ami egyik rajzolt rekeszbe sem esik,
  // az a „Hely nélkül" sávba kerül.
  const { rekeszTerkep, helyNelkul } = useMemo(() => {
    const terkep = new Map<string, KeszletTetel[]>()
    const maradek: KeszletTetel[] = []
    const rackLista = rackok.data ?? []
    for (const t of tetelek) {
      const hely = polcHely(t.location)
      const rack = hely === null ? undefined : rackLista.find((r) => r.id === hely.allvany)
      if (
        hely === null ||
        rack === undefined ||
        hely.szint > rack.levels ||
        hely.rekesz > rack.binsPerLevel
      ) {
        maradek.push(t)
        continue
      }
      const kulcs = `${hely.allvany}-${hely.szint}-${hely.rekesz}`
      terkep.set(kulcs, [...(terkep.get(kulcs) ?? []), t])
    }
    return { rekeszTerkep: terkep, helyNelkul: maradek }
  }, [tetelek, rackok.data])

  if (rackok.isPending) return <p className="text-fg-2">Betöltés…</p>
  if (rackok.isError) {
    return (
      <p className="text-bad">
        A polc-konfiguráció nem tölthető be.{' '}
        <button type="button" onClick={() => void rackok.refetch()} className="font-medium underline">
          Újrapróbálom
        </button>
      </p>
    )
  }

  const rackLista = rackok.data
  return (
    <div className="flex flex-col gap-[14px]">
      {rackLista.length === 0 && (
        <p className="text-fg-2">Nincs beállított állvány (warehouse-racks) — minden tétel hely nélküli.</p>
      )}
      <div className="grid gap-[14px] lg:grid-cols-3">
        {rackLista.map((rack) => (
          <div key={rack.id} className="rounded-[var(--radius-lg)] border border-border bg-surface p-[12px]">
            <p className="mb-[8px] font-serif text-[15px] font-semibold">{rack.name}</p>
            <div className="flex flex-col gap-[6px]">
              {/* Felül a legfelső szint — ahogy az állványra nézünk. */}
              {Array.from({ length: rack.levels }, (_, i) => rack.levels - i).map((szint) => (
                <div
                  key={szint}
                  className="grid gap-[6px]"
                  style={{ gridTemplateColumns: `repeat(${rack.binsPerLevel}, minmax(0, 1fr))` }}
                >
                  {Array.from({ length: rack.binsPerLevel }, (_, j) => j + 1).map((rekesz) => {
                    const kulcs = `${rack.id}-${szint}-${rekesz}`
                    const lakok = rekeszTerkep.get(kulcs) ?? []
                    return (
                      <div
                        key={kulcs}
                        className={`min-h-[52px] rounded-[8px] border p-[6px] text-[11px] ${
                          lakok.length > 0 ? 'border-border-2 bg-panel' : 'border-dashed border-border'
                        }`}
                      >
                        <p className="text-fg-2">{kulcs}</p>
                        {lakok.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => onValaszt(t.id)}
                            className="block w-full truncate text-left font-medium underline-offset-2 hover:underline"
                            title={t.productName}
                          >
                            {t.productName} · <span className="num">{formatHuSzam(t.quantity)}</span> db
                          </button>
                        ))}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {helyNelkul.length > 0 && (
        <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-[12px]">
          <p className="mb-[6px] font-serif text-[15px] font-semibold">Hely nélkül</p>
          <div className="flex flex-wrap gap-[8px]">
            {helyNelkul.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onValaszt(t.id)}
                className="rounded-[8px] border border-border bg-panel px-[10px] py-[6px] text-left text-[12.5px] hover:border-border-2"
              >
                <span className="font-medium">{t.productName}</span> ·{' '}
                <span className="num">{formatHuSzam(t.quantity)}</span> db
                {t.location !== '' && <span className="text-fg-2"> · „{t.location}"</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Tétel-panel — részletek + mozgás-lista + hely/megjegyzés + törlés
// ---------------------------------------------------------------------------

function TetelPanel({
  sor,
  irhat,
  onClose,
}: {
  sor: KeszletTetel
  irhat: boolean
  onClose: () => void
}): ReactElement {
  const [hely, setHely] = useState(sor.location)
  const [megjegyzes, setMegjegyzes] = useState(sor.notes)

  const mozgasok = useQuery({
    queryKey: [...keys.resource('inventory'), 'transactions', sor.id],
    queryFn: () => apiFetch<{ items: MozgasSor[] }>(`/inventory/transactions?itemId=${sor.id}`),
  })

  const modosit = useUpdate<KeszletTetel>('inventory')
  const torol = useRemove('inventory')

  const valtozott = hely !== sor.location || megjegyzes !== sor.notes

  const mentes = (): void => {
    if (!irhat || !valtozott) return
    modosit.mutate({ alap: sor, patch: { location: hely, notes: megjegyzes } })
  }

  const torles = (): void => {
    if (!irhat) return
    const biztos = window.confirm(
      `Biztosan törlöd: „${sor.productName}"? A tétel a Lomtárba kerül, a mozgás-napló megmarad.`,
    )
    if (!biztos) return
    torol.mutate(sor.id, { onSuccess: onClose })
  }

  const TIPUS_CIMKE: Record<MozgasSor['type'], string> = {
    in: 'Bevét',
    out: 'Kivét',
    adjustment: 'Leltár',
  }

  return (
    <OldalsavPanel
      open
      onClose={onClose}
      title={sor.productName}
      footer={
        <div className="flex items-center gap-[10px]">
          {irhat && (
            <button type="button" onClick={torles} disabled={torol.isPending} className={BTN2}>
              <Trash size={15} />
              Törlés
            </button>
          )}
          <div className="flex-1" />
          <button type="button" onClick={onClose} className={BTN2}>
            Bezárás
          </button>
          {irhat && (
            <button type="button" onClick={mentes} disabled={!valtozott || modosit.isPending} className={BTN}>
              Mentés
            </button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-[14px]">
        <dl className="grid grid-cols-2 gap-x-[12px] gap-y-[6px] text-[13px]">
          <dt className="text-fg-2">Vevő</dt>
          <dd>{sor.customerNameSnapshot !== '' ? sor.customerNameSnapshot : '—'}</dd>
          <dt className="text-fg-2">Rajzszám</dt>
          <dd>{sor.drawingNumber !== '' ? sor.drawingNumber : '—'}</dd>
          <dt className="text-fg-2">Mennyiség</dt>
          <dd className="num">{formatHuSzam(sor.quantity)} db</dd>
          <dt className="text-fg-2">Össz lövés</dt>
          <dd className="num">{formatHuSzam(sor.totalShots ?? 0)}</dd>
          <dt className="text-fg-2">Utolsó frissítés</dt>
          <dd>{formatHuDateTime(sor.updatedAt)}</dd>
        </dl>

        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Hely</span>
          <input
            value={hely}
            onChange={(e) => setHely(e.target.value)}
            disabled={!irhat}
            className={FLD}
          />
        </label>
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Megjegyzés</span>
          <textarea
            value={megjegyzes}
            maxLength={500}
            rows={2}
            onChange={(e) => setMegjegyzes(e.target.value)}
            disabled={!irhat}
            className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
          />
        </label>

        <div className="flex flex-col gap-[6px]">
          <span className="text-[13px] font-medium">Mozgások</span>
          {mozgasok.isPending ? (
            <p className="text-[13px] text-fg-2">Betöltés…</p>
          ) : mozgasok.isError ? (
            <p className="text-[13px] text-bad">A mozgás-lista nem tölthető be.</p>
          ) : (mozgasok.data.items.length === 0 ? (
            <p className="text-[13px] text-fg-2">Még nincs mozgás.</p>
          ) : (
            <ul className="flex flex-col">
              {mozgasok.data.items.map((m) => (
                <li key={m.id} className="border-t border-border py-[7px] text-[12.5px] first:border-t-0">
                  <span
                    className={`mr-[8px] font-medium ${
                      m.type === 'out' ? 'text-bad' : m.type === 'in' ? 'text-ok' : ''
                    }`}
                  >
                    {TIPUS_CIMKE[m.type]} <span className="num">{formatHuSzam(m.quantity)}</span>
                  </span>
                  <span className="text-fg-2">{formatHuDateTime(m.createdAt)}</span>
                  {m.notes !== '' && <p className="text-fg-2">{m.notes}</p>}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </OldalsavPanel>
  )
}
