/**
 * `/jelenlet/szabadsagok` — Szabadságok.
 *
 * A canvas `Szabadsagok.dc.html` szerint: bal oldalt a kérelem-űrlap élő
 * munkanap-előnézettel és éves keret-sávval, jobb oldalt a lista jóváhagyó
 * gombokkal.
 *
 * SZABÁLY (spec 5.4): az éves keret túllépése csak FIGYELMEZTET, nem tilt.
 * A gomb nem tiltódik le, a beküldés megtörténik, és a szerver `warnings`
 * tömbjéből jövő magyar mondatok látszanak. A rendszer nem tudhatja, hogy
 * fizetés nélküli szabadságról, áthozott keretről vagy elírásról van-e szó.
 *
 * SZABÁLY (spec 5.4/5.5): jóváhagyás és elutasítás KIZÁRÓLAG admin; operátor
 * csak magának adhat be. A felület ezt tükrözi (operátornál nincs
 * dolgozó-választó és nincsenek elbíráló gombok), a jogosultságot viszont a
 * backend adja — a `resolveEmployeeId` idegen azonosítóra 403-at dob.
 *
 * SZABÁLY (verziófejléc): a `PATCH /leave/:id` KÖTELEZŐ verziófejlécet vár
 * (`assertVersionMatches`) — hiányzó fejléc 428. Az elbírálás ezért a közös
 * `useUpdate('leave')`-re épül, ami ezt automatikusan küldi, kezeli a
 * 409-es ütközést (`UtkozesDialog`) és a rollbacket. Egy helyi, csupasz
 * `apiFetch`-es PATCH ugyanezt némán elrontaná.
 *
 * SZABÁLY (hibafelület): a lokális `onError`-ok NEM hívnak `errorToToast`-ot
 * — a globális `mutationCache.onError` (`@/lib/queryClient`) az egyetlen
 * kimondó. Ahol a mutációnak nincs saját optimista állapota (a kérelem
 * beadása), ott helyi `onError` sincs, a hiba a globális toaston látszik.
 *
 * SZABÁLY (előnézet): a munkanap-szám a BEÁLLÍTOTT munkanaptárból számol
 * (`/settings/work-calendar` → `workdayFnFor`), ugyanazzal a tiszta
 * függvénnyel (`workdaysBetween`), amit a szerver is hív. Egy „hétfő–péntek"
 * feltételezés a kliensen azonnal eltérne a beállított ledolgozott szombattól.
 * A beadás után a mérvadó szám a szerver `requestedWorkdays` értéke.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { Check, X } from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import type { FormEvent, ReactElement } from 'react'
import { toast } from 'sonner'
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_WORK_CALENDAR,
  usedLeaveWorkdays,
  workdayFnFor,
  workdaysBetween,
  type AttendanceSettings,
  type WorkCalendarSettings,
  type WorkdayFn,
} from '@produktivpro/contracts'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { useAuth } from '@/lib/auth'
import { keys, useUpdate, type Versioned } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

// ---------------------------------------------------------------------------
// Szerver-alak — apps/api/src/routes/leave.ts
// ---------------------------------------------------------------------------

type LeaveStatus = 'pending' | 'approved' | 'rejected'

interface Kerelem extends Versioned {
  id: string
  employeeId: string
  employeeName: string
  fromDate: string
  toDate: string
  note: string
  status: LeaveStatus
  requestedAt: string
  decidedAt: string | null
  createdAt: string
  updatedAt: string
  /** A szerver számolta munkanap-szám — az igazság, nem az előnézet. */
  workdays: number
}

interface KerelemValasz {
  item: Kerelem
  requestedWorkdays: number
  warnings: string[]
}

interface Dolgozo {
  id: string
  name: string
}

const ALLAPOT_CIMKE: Record<LeaveStatus, string> = {
  pending: 'Függőben',
  approved: 'Jóváhagyva',
  rejected: 'Elutasítva',
}

const ALLAPOT_STILUS: Record<LeaveStatus, string> = {
  pending: 'bg-warn-soft text-warn',
  approved: 'bg-ok-soft text-ok',
  rejected: 'bg-bad-soft text-bad',
}

const TH = 'h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2 whitespace-nowrap'
const TD = 'h-[var(--row)] border-t border-border px-[14px] align-middle text-[var(--fs-sm)]'
const FLD = 'h-[var(--field)] rounded-[9px] border border-border-2 bg-surface px-3 text-[14px] text-fg'
const BTN = 'inline-flex h-10 items-center justify-center gap-[7px] rounded-[10px] border border-brand bg-brand px-[15px] text-[14px] font-medium text-brand-fg disabled:opacity-50'
const BTNSM = 'inline-flex h-8 items-center gap-[6px] rounded-[8px] border px-[11px] text-[12.5px] font-medium disabled:opacity-50'

/** A mai nap `YYYY-MM-DD` alakban, helyi idő szerint. */
function maIso(eltolasNap = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + eltolasNap)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * Az éves keret állása egy dolgozóra, a KÉRT időszakkal együtt — ugyanazzal a
 * logikával, mint a szerver `frameStatus`-a: a jóváhagyott napok mellé a
 * FÜGGŐ kérelmek is beleszámítanak, különben a harmadik függő kérelemnél nem
 * szólna semmi. Tiszta függvény — a `SzabadsagokPage` `useMemo`-ja hívja.
 */
export function keretAllas(
  kerelmek: readonly Pick<Kerelem, 'employeeId' | 'fromDate' | 'toDate' | 'status'>[],
  celDolgozo: string,
  ev: number,
  workdayFn: WorkdayFn,
  fromDate: string,
  toDate: string,
): { jovahagyott: number; fuggo: number; igenyelt: number; tervezett: number } {
  const sajat = kerelmek.filter((k) => k.employeeId === celDolgozo)
  const jovahagyott = usedLeaveWorkdays(sajat, ev, workdayFn)
  const fuggo = usedLeaveWorkdays(
    sajat.filter((k) => k.status === 'pending').map((k) => ({ ...k, status: 'approved' })),
    ev,
    workdayFn,
  )
  const igenyelt = workdaysBetween(fromDate, toDate, workdayFn)
  return { jovahagyott, fuggo, igenyelt, tervezett: jovahagyott + fuggo + igenyelt }
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function SzabadsagokPage(): ReactElement {
  const { user } = useAuth()
  const admin = user?.role === 'admin'

  const [ev, setEv] = useState(() => new Date().getFullYear())
  const [urlap, setUrlap] = useState({
    employeeId: '',
    fromDate: maIso(1),
    toDate: maIso(5),
    note: '',
  })

  // --- Beállítások és naptár --------------------------------------------
  const naptar = useQuery({
    queryKey: keys.item('settings', 'work-calendar'),
    queryFn: () => apiFetch<WorkCalendarSettings>('/settings/work-calendar'),
  })
  const beallitas = useQuery({
    queryKey: keys.item('settings', 'attendance-settings'),
    queryFn: () => apiFetch<AttendanceSettings>('/settings/attendance-settings'),
  })

  const workdayFn = useMemo(
    () => workdayFnFor(naptar.data ?? DEFAULT_WORK_CALENDAR),
    [naptar.data],
  )
  const keret = (beallitas.data ?? DEFAULT_ATTENDANCE_SETTINGS).yearlyLeaveDays

  // --- Dolgozók (csak adminnak van választó) -----------------------------
  const dolgozok = useQuery({
    queryKey: keys.list('users', { limit: 500 }),
    queryFn: () => apiFetch<{ items: Dolgozo[] }>('/users?limit=500'),
    enabled: admin,
  })

  // --- Kérelmek ----------------------------------------------------------
  const lista = useQuery({
    queryKey: [...keys.resource('leave'), 'lista', ev],
    queryFn: () => apiFetch<{ items: Kerelem[]; total: number }>(`/leave?year=${ev}&limit=500`),
  })
  const kerelmek = lista.data?.items ?? []

  /** Kire vonatkozik az űrlap: adminnál a választott, másnál mindig önmaga. */
  const celDolgozo = admin ? urlap.employeeId : (user?.id ?? '')

  const allas = useMemo(
    () => keretAllas(kerelmek, celDolgozo, ev, workdayFn, urlap.fromDate, urlap.toDate),
    [kerelmek, celDolgozo, ev, workdayFn, urlap.fromDate, urlap.toDate],
  )

  const tullepes = allas.tervezett > keret

  // --- Mutációk ----------------------------------------------------------
  // A beadásnak nincs optimista állapota (nem szerkeszt meglévő sort), ezért
  // sima `useMutation` — de helyi `onError` NÉLKÜL: a globális
  // `mutationCache.onError` már kimondja a hibát (34. döntés).
  const beadas = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<KerelemValasz>('/leave', { method: 'POST', body }),
    onSuccess: async (valasz) => {
      toast.success(`Kérelem beadva — ${valasz.requestedWorkdays} munkanap`)
      // A figyelmeztetés NEM tiltás: külön, hosszabb toastban látszik, hogy a
      // beadás sikerét ne mossa el.
      for (const w of valasz.warnings) toast.warning(w, { duration: 9000 })
      setUrlap((u) => ({ ...u, note: '' }))
      await queryClient.invalidateQueries({ queryKey: keys.resource('leave') })
    },
  })

  // 33. döntés: `useUpdate('leave')` — verziófejléc, 409-dialógus és rollback
  // a közös mutációból jön, nem csupasz `apiFetch`-ből.
  const elbiralas = useUpdate<Kerelem>('leave')

  const dontes = (kerelem: Kerelem, status: 'approved' | 'rejected'): void => {
    elbiralas.mutate(
      { alap: kerelem, patch: { status } },
      {
        onSuccess: () => {
          // A jóváhagyás a Kioszk „Szabadságon" állapotát és a Havi ívet is
          // átírja, ezért a jelenlét-lekérdezések is frissülnek.
          void queryClient.invalidateQueries({ queryKey: keys.resource('attendance') })
        },
      },
    )
  }

  const bekuldes = (e: FormEvent): void => {
    e.preventDefault()
    if (urlap.toDate < urlap.fromDate) {
      toast.error('A záró dátum nem lehet korábbi a kezdőnél')
      return
    }
    if (admin && urlap.employeeId === '') {
      toast.error('Válassz dolgozót')
      return
    }
    beadas.mutate({
      // Nem-adminként az `employeeId` szándékosan KIMARAD: a szerver a JWT-ből
      // veszi. Odaküldeni a sajátunkat is felesleges bizalom a kliensben.
      ...(admin ? { employeeId: urlap.employeeId } : {}),
      fromDate: urlap.fromDate,
      toDate: urlap.toDate,
      note: urlap.note,
    })
  }

  const fuggoSzam = kerelmek.filter((k) => k.status === 'pending').length

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <label className="flex items-center gap-2 text-[13px] text-fg-2">
          Év
          <input
            type="number"
            min={2000}
            max={2100}
            value={ev}
            onChange={(e) => setEv(Number(e.target.value))}
            aria-label="Év"
            className={`${FLD} num w-[100px]`}
          />
        </label>
        <div className="flex-1" />
        {fuggoSzam > 0 && (
          <span className="inline-flex items-center rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-semibold text-warn">
            {fuggoSzam} elbírálásra vár
          </span>
        )}
      </div>

      <div className="flex flex-col gap-[18px] lg:flex-row">
        {/* --- Kérelem-űrlap --------------------------------------------- */}
        <form
          onSubmit={bekuldes}
          className="flex w-full flex-col gap-[14px] self-start rounded-[var(--radius-lg)] border border-border bg-surface p-5 lg:w-[352px] lg:flex-none"
        >
          <h2 className="font-serif text-[18px] font-semibold">Új kérelem</h2>

          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Dolgozó</span>
            {admin ? (
              <select
                value={urlap.employeeId}
                onChange={(e) => setUrlap({ ...urlap, employeeId: e.target.value })}
                className={FLD}
              >
                <option value="">— válassz dolgozót —</option>
                {(dolgozok.data?.items ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="flex h-[var(--field)] items-center rounded-[9px] border border-border-2 bg-panel px-3 text-[14px]">
                {user?.name ?? '—'}
              </span>
            )}
          </label>

          <div className="flex gap-[10px]">
            <label className="flex flex-1 flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Első nap</span>
              <input
                type="date"
                value={urlap.fromDate}
                onChange={(e) => setUrlap({ ...urlap, fromDate: e.target.value })}
                className={`${FLD} num`}
              />
            </label>
            <label className="flex flex-1 flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Utolsó nap</span>
              <input
                type="date"
                value={urlap.toDate}
                onChange={(e) => setUrlap({ ...urlap, toDate: e.target.value })}
                className={`${FLD} num`}
              />
            </label>
          </div>

          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Megjegyzés</span>
            <textarea
              value={urlap.note}
              maxLength={500}
              rows={3}
              onChange={(e) => setUrlap({ ...urlap, note: e.target.value })}
              className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[14px]"
            />
          </label>

          {/* --- Élő keret-sáv ------------------------------------------- */}
          <div className="flex flex-col gap-[9px] rounded-[10px] bg-panel px-[14px] py-[13px]">
            <div className="flex items-baseline justify-between">
              <span className="text-[13px]">Az igényelt időszak</span>
              <span className="num text-[16px] font-semibold">{allas.igenyelt} munkanap</span>
            </div>

            <div
              role="img"
              aria-label={`Éves keret: ${keret} nap, felhasznált ${allas.jovahagyott}, függő ${allas.fuggo}, igényelt ${allas.igenyelt}`}
              className="flex h-[6px] overflow-hidden rounded-full bg-panel-2"
            >
              <div
                className="bg-ok"
                style={{ width: `${Math.min(100, (allas.jovahagyott / Math.max(1, keret)) * 100)}%` }}
              />
              <div
                className={tullepes ? 'bg-bad' : 'bg-brand'}
                style={{
                  width: `${Math.min(
                    100,
                    ((allas.fuggo + allas.igenyelt) / Math.max(1, keret)) * 100,
                  )}%`,
                }}
              />
            </div>

            <div className="flex flex-wrap justify-between gap-x-3 text-[12px] text-fg-2">
              <span>
                {ev}-os keret: <span className="num text-fg">{keret}</span> nap
              </span>
              <span>
                Felhasznált <span className="num text-fg">{allas.jovahagyott}</span> · függő{' '}
                <span className="num text-fg">{allas.fuggo}</span> · marad{' '}
                <span className="num text-fg">{keret - allas.tervezett}</span>
              </span>
            </div>

            {tullepes && (
              <p className="text-[12px] font-medium text-warn">
                Ezzel a kérelemmel {allas.tervezett} munkanap lenne a {keret} napos keretből. A
                kérelem beadható — jóváhagyás előtt egyeztess.
              </p>
            )}
          </div>

          <button type="submit" disabled={beadas.isPending} className={BTN}>
            Kérelem beadása
          </button>
          <p className="text-[11.5px] leading-[1.55] text-fg-2">
            A keret túllépése csak figyelmeztet — a kérelem beadható és jóváhagyható.
          </p>
        </form>

        {/* --- Lista ------------------------------------------------------ */}
        <div className="min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
          <table className="w-full border-collapse">
            <thead className="bg-panel">
              <tr>
                <th className={`${TH} w-[180px]`}>Dolgozó</th>
                <th className={`${TH} w-[190px]`}>Időszak</th>
                <th className={`${TH} w-[110px] text-right`}>Munkanap</th>
                <th className={TH}>Megjegyzés</th>
                <th className={`${TH} w-[130px]`}>Állapot</th>
                {admin && <th className={`${TH} w-[190px] text-right`}>Művelet</th>}
              </tr>
            </thead>
            <tbody>
              {lista.isPending || lista.error || kerelmek.length === 0 ? (
                <TablaAllapotSor
                  colSpan={admin ? 6 : 5}
                  isLoading={lista.isPending}
                  error={lista.error}
                  uresSzoveg={`${ev}-ban nincs szabadság-kérelem.`}
                  refetch={lista.refetch}
                />
              ) : (
                kerelmek.map((k, i) => (
                  <tr
                    key={k.id}
                    className={
                      k.status === 'pending'
                        ? 'bg-warn-soft'
                        : i % 2 === 1
                          ? 'bg-panel'
                          : 'bg-transparent'
                    }
                  >
                    <td className={`${TD} font-medium`}>{k.employeeName}</td>
                    <td className={`${TD} num text-[13px]`}>
                      {k.fromDate} – {k.toDate}
                    </td>
                    <td className={`${TD} num text-right`}>{k.workdays} nap</td>
                    <td className={`${TD} text-[13px] text-fg-2`}>{k.note}</td>
                    <td className={TD}>
                      <span
                        className={`inline-flex items-center rounded-full px-[9px] py-[3px] text-[12px] font-semibold ${ALLAPOT_STILUS[k.status]}`}
                      >
                        {ALLAPOT_CIMKE[k.status]}
                      </span>
                    </td>
                    {admin && (
                      <td className={`${TD} text-right`}>
                        {k.status === 'pending' ? (
                          <span className="inline-flex gap-2">
                            <button
                              type="button"
                              disabled={elbiralas.isPending}
                              onClick={() => dontes(k, 'approved')}
                              className={`${BTNSM} border-ok text-ok`}
                            >
                              <Check size={15} />
                              Jóváhagy
                            </button>
                            <button
                              type="button"
                              disabled={elbiralas.isPending}
                              onClick={() => dontes(k, 'rejected')}
                              className={`${BTNSM} border-bad text-bad`}
                            >
                              <X size={15} />
                              Elutasít
                            </button>
                          </span>
                        ) : (
                          <span className="num text-[12px] text-fg-2">
                            {k.decidedAt ? k.decidedAt.slice(0, 10) : ''}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
