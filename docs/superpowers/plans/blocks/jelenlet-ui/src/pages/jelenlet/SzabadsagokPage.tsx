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
 * SZABÁLY (előnézet): a munkanap-szám a BEÁLLÍTOTT munkanaptárból számol
 * (`/settings/work-calendar` → `workdayFnFor`), ugyanazzal a tiszta
 * függvénnyel (`workdaysBetween`), amit a szerver is hív. Egy „hétfő–péntek"
 * feltételezés a kliensen azonnal eltérne a beállított ledolgozott szombattól.
 * A beadás után a mérvadó szám a szerver `requestedWorkdays` értéke.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, X } from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import type { FormEvent, ReactElement, ReactNode } from 'react'
import { toast } from 'sonner'
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_WORK_CALENDAR,
  usedLeaveWorkdays,
  workdayFnFor,
  workdaysBetween,
  type AttendanceSettings,
  type WorkCalendarSettings,
} from '@produktivpro/contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/apiFetch'
import { useAuth } from '@/lib/auth'
import { errorToToast } from '@/lib/errorToToast'

// ---------------------------------------------------------------------------
// Szerver-alak — apps/api/src/routes/leave.ts
// ---------------------------------------------------------------------------

type LeaveStatus = 'pending' | 'approved' | 'rejected'

interface Kerelem {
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

/** A mai nap `YYYY-MM-DD` alakban, helyi idő szerint. */
function maIso(eltolasNap = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + eltolasNap)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function SzabadsagokPage(): ReactElement {
  const queryClient = useQueryClient()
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
    queryKey: ['settings', 'work-calendar'],
    queryFn: () => apiFetch<WorkCalendarSettings>('/settings/work-calendar'),
  })
  const beallitas = useQuery({
    queryKey: ['settings', 'attendance-settings'],
    queryFn: () => apiFetch<AttendanceSettings>('/settings/attendance-settings'),
  })

  const workdayFn = useMemo(
    () => workdayFnFor(naptar.data ?? DEFAULT_WORK_CALENDAR),
    [naptar.data],
  )
  const keret = (beallitas.data ?? DEFAULT_ATTENDANCE_SETTINGS).yearlyLeaveDays

  // --- Dolgozók (csak adminnak van választó) -----------------------------
  const dolgozok = useQuery({
    queryKey: ['users', 'lista'],
    queryFn: () => apiFetch<{ items: Dolgozo[] }>('/users?limit=500'),
    enabled: admin,
  })

  // --- Kérelmek ----------------------------------------------------------
  const lista = useQuery({
    queryKey: ['leave', 'lista', ev],
    queryFn: () => apiFetch<{ items: Kerelem[]; total: number }>(`/leave?year=${ev}&limit=500`),
  })
  const kerelmek = lista.data?.items ?? []

  /** Kire vonatkozik az űrlap: adminnál a választott, másnál mindig önmaga. */
  const celDolgozo = admin ? urlap.employeeId : (user?.id ?? '')

  /**
   * Keret-állás ugyanazzal a logikával, mint a szerver `frameStatus`-a: a
   * jóváhagyott napok mellé a FÜGGŐ kérelmek is beleszámítanak, különben a
   * harmadik függő kérelemnél nem szólna semmi.
   */
  const allas = useMemo(() => {
    const sajat = kerelmek.filter((k) => k.employeeId === celDolgozo)
    const jovahagyott = usedLeaveWorkdays(sajat, ev, workdayFn)
    const fuggo = usedLeaveWorkdays(
      sajat.filter((k) => k.status === 'pending').map((k) => ({ ...k, status: 'approved' })),
      ev,
      workdayFn,
    )
    const igenyelt = workdaysBetween(urlap.fromDate, urlap.toDate, workdayFn)
    return { jovahagyott, fuggo, igenyelt, tervezett: jovahagyott + fuggo + igenyelt }
  }, [kerelmek, celDolgozo, ev, workdayFn, urlap.fromDate, urlap.toDate])

  const tullepes = allas.tervezett > keret

  // --- Mutációk ----------------------------------------------------------
  const beadas = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<KerelemValasz>('/leave', { method: 'POST', body }),
    onSuccess: async (valasz) => {
      toast.success(`Kérelem beadva — ${valasz.requestedWorkdays} munkanap`)
      // A figyelmeztetés NEM tiltás: külön, hosszabb toastban látszik, hogy a
      // beadás sikerét ne mossa el.
      for (const w of valasz.warnings) toast.warning(w, { duration: 9000 })
      setUrlap((u) => ({ ...u, note: '' }))
      await queryClient.invalidateQueries({ queryKey: ['leave'] })
    },
    onError: (err) => errorToToast(err, { fallback: 'A kérelem beadása nem sikerült.' }),
  })

  const elbiralas = useMutation({
    mutationFn: (input: { id: string; status: 'approved' | 'rejected' }) =>
      apiFetch<Kerelem>(`/leave/${input.id}`, {
        method: 'PATCH',
        body: { status: input.status },
      }),
    onSuccess: async (_valasz, input) => {
      toast.success(input.status === 'approved' ? 'Kérelem jóváhagyva' : 'Kérelem elutasítva')
      // A jóváhagyás a Kioszk „Szabadságon" állapotát és a Havi ívet is
      // átírja, ezért a jelenlét-lekérdezések is frissülnek.
      await queryClient.invalidateQueries({ queryKey: ['leave'] })
      await queryClient.invalidateQueries({ queryKey: ['attendance'] })
    },
    onError: (err) => errorToToast(err, { fallback: 'Az elbírálás nem sikerült.' }),
  })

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
          <Input
            type="number"
            min={2000}
            max={2100}
            value={ev}
            onChange={(e) => setEv(Number(e.target.value))}
            aria-label="Év"
            className="num h-[var(--field)] w-[100px]"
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
                className="h-[var(--field)] rounded-[9px] border border-border-2 bg-surface px-3 text-[14px]"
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
              <Input
                type="date"
                value={urlap.fromDate}
                onChange={(e) => setUrlap({ ...urlap, fromDate: e.target.value })}
                className="num h-[var(--field)]"
              />
            </label>
            <label className="flex flex-1 flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Utolsó nap</span>
              <Input
                type="date"
                value={urlap.toDate}
                onChange={(e) => setUrlap({ ...urlap, toDate: e.target.value })}
                className="num h-[var(--field)]"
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

          <Button type="submit" disabled={beadas.isPending} className="h-10 text-[14px]">
            Kérelem beadása
          </Button>
          <p className="text-[11.5px] leading-[1.55] text-fg-2">
            A keret túllépése csak figyelmeztet — a kérelem beadható és jóváhagyható.
          </p>
        </form>

        {/* --- Lista ------------------------------------------------------ */}
        <div className="min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
          <table className="w-full border-collapse">
            <thead className="bg-panel">
              <tr>
                <Fej className="w-[180px]">Dolgozó</Fej>
                <Fej className="w-[190px]">Időszak</Fej>
                <Fej className="w-[110px] text-right">Munkanap</Fej>
                <Fej>Megjegyzés</Fej>
                <Fej className="w-[130px]">Állapot</Fej>
                {admin && <Fej className="w-[190px] text-right">Művelet</Fej>}
              </tr>
            </thead>
            <tbody>
              {lista.isPending && (
                <tr>
                  <td
                    colSpan={admin ? 6 : 5}
                    className="px-[14px] py-6 text-center text-[13px] text-fg-2"
                  >
                    Betöltés…
                  </td>
                </tr>
              )}

              {!lista.isPending && kerelmek.length === 0 && (
                <tr>
                  <td
                    colSpan={admin ? 6 : 5}
                    className="px-[14px] py-6 text-center text-[13px] text-fg-2"
                  >
                    {ev}-ban nincs szabadság-kérelem.
                  </td>
                </tr>
              )}

              {kerelmek.map((k, i) => (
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
                  <Cella className="font-medium">{k.employeeName}</Cella>
                  <Cella className="num text-[13px]">
                    {k.fromDate} – {k.toDate}
                  </Cella>
                  <Cella className="num text-right">{k.workdays} nap</Cella>
                  <Cella className="text-[13px] text-fg-2">{k.note}</Cella>
                  <Cella>
                    <span
                      className={`inline-flex items-center rounded-full px-[9px] py-[3px] text-[12px] font-semibold ${ALLAPOT_STILUS[k.status]}`}
                    >
                      {ALLAPOT_CIMKE[k.status]}
                    </span>
                  </Cella>
                  {admin && (
                    <Cella className="text-right">
                      {k.status === 'pending' ? (
                        <span className="inline-flex gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-ok text-ok"
                            disabled={elbiralas.isPending}
                            onClick={() => elbiralas.mutate({ id: k.id, status: 'approved' })}
                          >
                            <Check size={15} />
                            Jóváhagy
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-bad text-bad"
                            disabled={elbiralas.isPending}
                            onClick={() => elbiralas.mutate({ id: k.id, status: 'rejected' })}
                          >
                            <X size={15} />
                            Elutasít
                          </Button>
                        </span>
                      ) : (
                        <span className="num text-[12px] text-fg-2">
                          {k.decidedAt ? k.decidedAt.slice(0, 10) : ''}
                        </span>
                      )}
                    </Cella>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function Fej({ children, className = '' }: { children: ReactNode; className?: string }): ReactElement {
  return (
    <th
      className={`h-[38px] border-b border-border px-[14px] text-left text-[12px] font-medium tracking-[0.05em] whitespace-nowrap text-fg-2 uppercase ${className}`}
    >
      {children}
    </th>
  )
}

function Cella({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}): ReactElement {
  return (
    <td className={`border-b border-border px-[14px] py-[9px] align-middle ${className}`}>
      {children}
    </td>
  )
}
