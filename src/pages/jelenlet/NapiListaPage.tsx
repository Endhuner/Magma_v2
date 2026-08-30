/**
 * `/jelenlet/napi` — Napi lista (a TIR 3.1 „Termelési jelenlét" táblája).
 *
 * Hozzáférés: CSAK admin (spec 5.5) — mások munkaideje HR-adat. A route-őr
 * (`RequireRole`, `navigation.ts`-ben) és a backend `requireRole('admin')`
 * együtt véd.
 *
 * SZABÁLY: a szerkesztés és a törlés `id` ALAPJÁN megy, nem lista-index
 * alapján. A TIR `PUT /{index}` / `DELETE /{index}` a lista pillanatnyi
 * rendezésétől függött — versenyhelyzetes és törékeny. Ezt nem vesszük át.
 *
 * SZABÁLY (konkurencia): a PATCH KÖTELEZŐEN küld verziófejlécet. Ezt NEM itt
 * írjuk meg: a `useUpdate()` (`@/lib/queries`) minden PATCH-re felteszi a sor
 * `updatedAt`-jét, hiányzó fejléc → 428, ütközés → 409 + `UtkozesDialog`.
 *
 * SZABÁLY (offline forrás): a `kiosk-offline` sor külön, figyelmeztető
 * jelölést kap. Offline a PIN nem volt ellenőrizhető, tehát ezek a rögzítések
 * utólagos emberi ellenőrzést igényelnek.
 *
 * SZABÁLY (számolás): az „Időtartam", a „Nap össz." és a 16 órás figyelmeztetés
 * a SZERVERTŐL jön (`durationMinutes`, `dayTotalMinutes`, `openTooLong`) — a
 * kliens nem számol újra.
 *
 * A query-kulcs a `keys.list('attendance', …)`-ből származik, hogy az
 * SSE-kliens (`@/lib/sse`, a resource NEVÉRE invalidál) a szerkesztést más
 * tableten/admin-fülön is átvezesse a listára.
 */
import { useQuery } from '@tanstack/react-query'
import {
  DownloadSimple,
  MagnifyingGlass,
  PencilSimple,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { toast } from 'sonner'
import { formatMinutes, type PunchSource } from '@produktivpro/contracts'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { apiUrl } from '@/lib/config'
import { keys, useRemove, useUpdate, type Versioned } from '@/lib/queries'

// ---------------------------------------------------------------------------
// Szerver-alak — `AttendanceListItem` / `AttendanceListResult`
// (apps/api/src/routes/attendance.ts)
// ---------------------------------------------------------------------------

interface NapiSor extends Versioned {
  id: string
  employeeId: string
  /** A szerver adja — a kliens nem old fel nevet id-ből. */
  employeeName: string
  workDate: string
  inAt: string
  outAt: string | null
  source: PunchSource
  note: string
  durationMinutes: number
  dayTotalMinutes: number
  open: boolean
  /** 16 óránál régebben nyitott sáv — valószínűleg elfelejtett kijelentkezés. */
  openTooLong: boolean
  createdAt: string
  /** Optimista konkurencia: ez a verzió, a `useUpdate` ezt küldi fejlécként. */
  updatedAt: string
}

interface NapiValasz {
  items: NapiSor[]
  total: number
  /** Nyitott sávok száma a TELJES üzemre — szándékosan szűrőfüggetlen. */
  openCount: number
}

/** A backend `attendanceListQuerySchema` értékkészlete — nem `open`/`closed`. */
type Szuro = 'mind' | 'bent' | 'lezart'

const FORRAS_CIMKE: Record<PunchSource, string> = {
  kiosk: 'Kioszk',
  'kiosk-offline': 'Offline',
  manual: 'Kézi',
  import: 'Import',
}

const LAP_MERET = 100

/** A backend `STALE_OPEN_HOURS`-ának megjelenítési párja (csak szövegben). */
const NYITOTT_FIGYELMEZTETES_ORA = 16

const RESOURCE = 'attendance'

const TH = 'h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2 whitespace-nowrap'
const TD = 'h-[var(--row)] border-t border-border px-[14px] align-middle text-[var(--fs-sm)]'
const FLD = 'h-[var(--field)] rounded-[9px] border border-border-2 bg-surface px-[11px] text-[13px] text-fg'
const BTN = 'inline-flex h-[var(--field)] items-center gap-[7px] rounded-[9px] border border-brand bg-brand px-[13px] text-[13px] font-medium text-brand-fg disabled:opacity-50'
const BTN2 = 'inline-flex h-[var(--field)] items-center gap-[6px] rounded-[9px] border border-border-2 bg-surface px-[13px] text-[13px] disabled:opacity-40'
const BTNSM = 'inline-flex h-7 items-center rounded-[7px] border border-border-2 bg-surface px-[10px] text-[12px] font-medium disabled:opacity-50'

// ---------------------------------------------------------------------------
// Segédek
// ---------------------------------------------------------------------------

function ket(n: number): string {
  return String(n).padStart(2, '0')
}

/** `HH:MM` helyi idő szerint. */
function ora(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return `${ket(d.getHours())}:${ket(d.getMinutes())}`
}

/** ISO → `<input type="datetime-local">` értéke (helyi idő). */
export function isoToLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${ket(d.getMonth() + 1)}-${ket(d.getDate())}T${ket(d.getHours())}:${ket(d.getMinutes())}`
}

/** `<input type="datetime-local">` értéke → ISO. Üres → `null`. */
export function localInputToIso(ertek: string): string | null {
  if (!ertek) return null
  const d = new Date(ertek)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** A mai dátum `YYYY-MM-DD` alakban, helyi idő szerint. */
function maIso(eltolasNap = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + eltolasNap)
  return `${d.getFullYear()}-${ket(d.getMonth() + 1)}-${ket(d.getDate())}`
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function NapiListaPage(): ReactElement {
  // A beírt szűrő és az ALKALMAZOTT szűrő külön: a gépelés nem indít lekérdezést.
  const [beirt, setBeirt] = useState({ q: '', from: maIso(-5), to: maIso(0) })
  const [alkalmazott, setAlkalmazott] = useState(beirt)
  const [statusz, setStatusz] = useState<Szuro>('mind')
  const [offset, setOffset] = useState(0)

  /** A szűrők query-sztringje. Az export UGYANEZT kapja — egy szűrő, két nézet. */
  const kereses = useMemo(() => {
    const p = new URLSearchParams()
    if (alkalmazott.q) p.set('q', alkalmazott.q)
    if (alkalmazott.from) p.set('from', alkalmazott.from)
    if (alkalmazott.to) p.set('to', alkalmazott.to)
    p.set('status', statusz)
    return p.toString()
  }, [alkalmazott, statusz])

  const listaKereses = useMemo(
    () => `${kereses}&limit=${LAP_MERET}&offset=${offset}`,
    [kereses, offset],
  )

  const { data, isPending, isError, error, refetch } = useQuery({
    // Az ELSŐ elem `keys.list` révén a resource neve — az SSE-kliens erre
    // invalidál (`@/lib/sse`, `invalidateQueries({queryKey:[type]})`).
    queryKey: keys.list(RESOURCE, {
      q: alkalmazott.q,
      from: alkalmazott.from,
      to: alkalmazott.to,
      status: statusz,
      limit: LAP_MERET,
      offset,
    }),
    queryFn: () => apiFetch<NapiValasz>(`/${RESOURCE}?${listaKereses}`),
  })

  const sorok = data?.items ?? []

  // --- Szerkesztés -------------------------------------------------------
  // A verziófejlécet, az optimista frissítést, a 409-dialógust és a toastokat
  // a közös mutációk intézik.
  const mentes = useUpdate<NapiSor>(RESOURCE)
  const torles = useRemove(RESOURCE)

  const [szerkesztett, setSzerkesztett] = useState<{
    sor: NapiSor
    inAt: string
    outAt: string
    note: string
  } | null>(null)

  const mentesInditasa = (): void => {
    if (!szerkesztett) return
    const inAt = localInputToIso(szerkesztett.inAt)
    if (inAt === null) {
      toast.error('A belépés ideje kötelező')
      return
    }
    const outAt = localInputToIso(szerkesztett.outAt)
    if (outAt !== null && outAt <= inAt) {
      toast.error('A kilépés nem lehet korábbi a belépésnél')
      return
    }
    mentes.mutate({
      alap: szerkesztett.sor,
      patch: { inAt, outAt, note: szerkesztett.note },
    })
    setSzerkesztett(null)
  }

  const torlesInditasa = (sor: NapiSor): void => {
    const megerosites = window.confirm(
      `Biztosan törlöd? ${sor.employeeName} · ${sor.workDate} · ${ora(sor.inAt)}–${
        sor.outAt === null ? 'nyitott' : ora(sor.outAt)
      }\n\nA sáv a Lomtárba kerül, onnan visszaállítható.`,
    )
    if (megerosites) torles.mutate(sor.id)
  }

  return (
    <div className="flex flex-col gap-[14px]">
      {/* --- Szűrősor ----------------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-[10px]">
        <div
          role="group"
          aria-label="Állapot szűrő"
          className="flex items-center gap-[2px] rounded-[9px] border border-border bg-surface p-[3px]"
        >
          {(
            [
              ['mind', 'Minden'],
              ['bent', 'Bent'],
              ['lezart', 'Lezárt'],
            ] as const
          ).map(([ertek, cimke]) => (
            <button
              key={ertek}
              type="button"
              aria-pressed={statusz === ertek}
              onClick={() => {
                setStatusz(ertek)
                setOffset(0)
              }}
              className={`rounded-full px-[10px] py-[3px] text-[12px] ${
                statusz === ertek ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-fg-2'
              }`}
            >
              {cimke}
            </button>
          ))}
        </div>

        <input
          value={beirt.q}
          onChange={(e) => setBeirt({ ...beirt, q: e.target.value })}
          placeholder="Név keresése…"
          aria-label="Név keresése"
          className={`${FLD} w-[170px]`}
        />
        <input
          type="date"
          value={beirt.from}
          onChange={(e) => setBeirt({ ...beirt, from: e.target.value })}
          aria-label="Dátumtól"
          className={`${FLD} num w-[150px]`}
        />
        <span className="text-fg-2">–</span>
        <input
          type="date"
          value={beirt.to}
          onChange={(e) => setBeirt({ ...beirt, to: e.target.value })}
          aria-label="Dátumig"
          className={`${FLD} num w-[150px]`}
        />

        <button
          type="button"
          onClick={() => {
            setAlkalmazott(beirt)
            setOffset(0)
          }}
          className={BTN}
        >
          <MagnifyingGlass size={15} />
          Szűrés
        </button>

        {/*
          Excel-export: a szerver állítja elő (exceljs), a böngésző csak letölti.
          Azonos origin + süti — nincs külön token, nincs kliensoldali xlsx-lib.
          A `limit`/`offset` szándékosan kimarad: az export a TELJES szűrt halmaz.
        */}
        <a href={apiUrl(`/${RESOURCE}/export.xlsx?${kereses}`)} download className={BTN2}>
          <DownloadSimple size={15} />
          Excel export
        </a>

        <div className="flex-1" />

        <span className="inline-flex items-center rounded-full bg-ok-soft px-[9px] py-[3px] text-[12px] font-semibold text-ok">
          Bent: {data?.openCount ?? 0} fő
        </span>
        <span className="num text-[13px] text-fg-2">{data?.total ?? 0} bejegyzés</span>
      </div>

      {/* --- Tábla -------------------------------------------------------- */}
      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={`${TH} w-[200px]`}>Név</th>
              <th className={`${TH} w-[120px]`}>Dátum</th>
              <th className={`${TH} w-[150px]`}>Belépés</th>
              <th className={`${TH} w-[170px]`}>Kilépés</th>
              <th className={`${TH} w-[110px] text-right`}>Időtartam</th>
              <th className={`${TH} w-[120px] text-right`}>Nap össz.</th>
              <th className={`${TH} w-[130px]`}>Forrás</th>
              <th className={TH}>Megjegyzés</th>
              <th className={`${TH} w-[110px] text-right`}>Művelet</th>
            </tr>
          </thead>
          <tbody>
            {isPending || isError || sorok.length === 0 ? (
              <TablaAllapotSor
                colSpan={9}
                isLoading={isPending}
                error={error}
                uresSzoveg="Nincs a szűrőnek megfelelő bejegyzés."
                refetch={refetch}
              />
            ) : (
              sorok.map((s, i) => {
                const szerkesztes = szerkesztett?.sor.id === s.id ? szerkesztett : null

                return (
                  <tr
                    key={s.id}
                    className={s.open ? 'bg-ok-soft' : i % 2 === 1 ? 'bg-panel' : 'bg-transparent'}
                  >
                    <td className={`${TD} font-medium`}>{s.employeeName}</td>
                    <td className={`${TD} num text-fg-2`}>{s.workDate}</td>

                    <td className={`${TD} num`}>
                      {szerkesztes ? (
                        <input
                          type="datetime-local"
                          value={szerkesztes.inAt}
                          onChange={(e) => setSzerkesztett({ ...szerkesztes, inAt: e.target.value })}
                          aria-label="Belépés ideje"
                          className={`${FLD} num`}
                        />
                      ) : (
                        ora(s.inAt)
                      )}
                    </td>

                    <td className={TD}>
                      {szerkesztes ? (
                        <input
                          type="datetime-local"
                          value={szerkesztes.outAt}
                          onChange={(e) => setSzerkesztett({ ...szerkesztes, outAt: e.target.value })}
                          aria-label="Kilépés ideje (üres = még bent)"
                          className={`${FLD} num`}
                        />
                      ) : s.open ? (
                        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ok">
                          Még bent
                          {s.openTooLong && (
                            <span
                              title={`Több mint ${NYITOTT_FIGYELMEZTETES_ORA} órája nyitott — valószínűleg elfelejtett kijelentkezés. Automatikusan NEM zárjuk le.`}
                              className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-px text-[11px] font-medium text-warn"
                            >
                              <WarningCircle size={12} weight="fill" />
                              {NYITOTT_FIGYELMEZTETES_ORA}ó+
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="num">{ora(s.outAt as string)}</span>
                      )}
                    </td>

                    <td className={`${TD} num text-right`}>{formatMinutes(s.durationMinutes)}</td>
                    <td className={`${TD} num text-right text-fg-2`}>
                      {formatMinutes(s.dayTotalMinutes)}
                    </td>

                    <td className={TD}>
                      {s.source === 'kiosk-offline' ? (
                        <span
                          title="Offline rögzítés: a PIN nem volt ellenőrizhető — nézd át, mielőtt elfogadod."
                          className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-medium text-warn"
                        >
                          <WarningCircle size={12} weight="fill" />
                          {FORRAS_CIMKE[s.source]}
                        </span>
                      ) : (
                        <span className="text-[13px] text-fg-2">{FORRAS_CIMKE[s.source]}</span>
                      )}
                    </td>

                    <td className={`${TD} text-[13px] text-fg-2`}>
                      {szerkesztes ? (
                        <input
                          value={szerkesztes.note}
                          onChange={(e) => setSzerkesztett({ ...szerkesztes, note: e.target.value })}
                          aria-label="Megjegyzés"
                          className={FLD}
                        />
                      ) : (
                        s.note
                      )}
                    </td>

                    <td className={`${TD} text-right`}>
                      {szerkesztes ? (
                        <span className="inline-flex gap-2">
                          <button
                            type="button"
                            disabled={mentes.isPending}
                            onClick={mentesInditasa}
                            className={BTNSM}
                          >
                            Mentés
                          </button>
                          <button
                            type="button"
                            onClick={() => setSzerkesztett(null)}
                            className={BTNSM}
                          >
                            Mégse
                          </button>
                        </span>
                      ) : (
                        <span className="inline-flex gap-1">
                          <button
                            type="button"
                            aria-label={`${s.employeeName} sávjának szerkesztése`}
                            onClick={() =>
                              setSzerkesztett({
                                sor: s,
                                inAt: isoToLocalInput(s.inAt),
                                outAt: isoToLocalInput(s.outAt),
                                note: s.note,
                              })
                            }
                            className="text-fg-2 transition-colors hover:text-fg"
                          >
                            <PencilSimple size={16} />
                          </button>
                          <button
                            type="button"
                            aria-label={`${s.employeeName} sávjának törlése`}
                            disabled={torles.isPending}
                            onClick={() => torlesInditasa(s)}
                            className="text-fg-2 transition-colors hover:text-bad disabled:opacity-50"
                          >
                            <Trash size={16} />
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* --- Lapozás ------------------------------------------------------ */}
      {(data?.total ?? 0) > LAP_MERET && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - LAP_MERET))}
            className={BTN2}
          >
            Előző
          </button>
          <span className="num text-[13px] text-fg-2">
            {offset + 1}–{Math.min(offset + LAP_MERET, data?.total ?? 0)} / {data?.total ?? 0}
          </span>
          <button
            type="button"
            disabled={offset + LAP_MERET >= (data?.total ?? 0)}
            onClick={() => setOffset(offset + LAP_MERET)}
            className={BTN2}
          >
            Következő
          </button>
        </div>
      )}
    </div>
  )
}
