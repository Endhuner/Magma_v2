/**
 * `/jelenlet/havi-iv` — Havi ív (nyomtatható álló A4).
 *
 * A canvas `HaviIv.dc.html` szerint: egy dolgozó egy hónapja, az „Érkezés /
 * Távozás" két oszlopa helyett EGY „Munkaidő-sávok" oszlop (`(+1)` jelöléssel
 * az átnyúló sávra), mellette Óra, Egyenért. és Megjegyzés. Lábléc: négysávos
 * bontás + összóra + súlyozott össz.
 *
 * SZABÁLY (spec 5.5 — jóváhagyott hozzáférés-lazítás): admin bárki ívét
 * megnézheti, operátor KIZÁRÓLAG a sajátját. Operátorként a dolgozó-választó
 * MEG SEM JELENIK, és `employeeId`-t sem küldünk — a szerver a JWT-ből veszi.
 * Ha mégis idegen azonosító menne fel, a backend 403-at ad, nem néma
 * átirányítást a saját ívére. A felület tehát nem védelem, csak nem is hazudik.
 *
 * SZABÁLY (nyomtatás): a `@media print` blokk MINDENT elrejt az íven kívül,
 * és csak nyomtatáskor jelennek meg az aláírás-sorok. A `visibility`-alapú
 * elrejtés szándékos: így az ív akkor is egyedül marad a lapon, ha az AppShell
 * (oldalsáv, fejléc, sávok) fölötte-mellette bármit renderel — nem kell a
 * shellt ismernie ennek a fájlnak.
 *
 * SZABÁLY (számolás): minden szám a SZERVERTŐL jön (`minutes`, `breakdown`,
 * `weighted`, `summary`), mert a pótlék-beállítás és a munkanaptár az
 * `app_settings`-ben él. Egy kliensoldali újraszámolás második igazságforrás
 * lenne, és a nyomtatott, aláírt ív térne el a rendszertől.
 *
 * A query-kulcsok a `keys` segédből (`@/lib/queries`) származnak, hogy az
 * SSE-invalidálás (a resource NEVÉRE megy, `@/lib/sse`) ezt az oldalt is
 * elérje: a Napi listán javított sáv vagy a jóváhagyott szabadság itt is
 * frissüljön.
 */
import { useQuery } from '@tanstack/react-query'
import { Printer, WarningCircle } from '@phosphor-icons/react'
import { useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_WORK_CALENDAR,
  formatMinutes,
  type AttendanceSettings,
  type Breakdown,
  type WorkCalendarSettings,
} from '@produktivpro/contracts'
import { BTN2, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { useAuth } from '@/lib/auth'
import { formatHuTime } from '@/lib/formatDate'
import { keys } from '@/lib/queries'

// ---------------------------------------------------------------------------
// Szerver-alak — `fetchMonthSheet` (apps/api/src/routes/attendance.ts)
// ---------------------------------------------------------------------------

interface IvSav {
  id: string
  inAt: string
  outAt: string | null
  source: string
  note: string
  open: boolean
  openTooLong: boolean
  /** A sáv átnyúlik a következő naptári napra — az íven `(+1)`. */
  spillsToNextDay: boolean
}

interface IvNap {
  date: string
  workday: boolean
  punches: IvSav[]
  minutes: number
  minutesLabel: string
  breakdown: Breakdown
  weighted: number
  /** `'approved' | 'pending' | null` — a sor hátterét ez adja. */
  leaveStatus: string | null
}

interface IvValasz {
  employee: { id: string; name: string }
  month: string
  days: IvNap[]
  summary: Breakdown & { weighted: number; daysWorked: number; openPunches: number }
  leave: { yearlyLeaveDays: number; usedWorkdays: number; remainingWorkdays: number }
}

interface Dolgozo {
  id: string
  name: string
}

const NAPNEV = ['Vasárnap', 'Hétfő', 'Kedd', 'Szerda', 'Csütörtök', 'Péntek', 'Szombat'] as const
const NAPNEV_ROVID = ['V', 'H', 'K', 'Sze', 'Cs', 'P', 'Szo'] as const

const HU_HONAP = new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: 'long' })

/** A mai hónap `YYYY-MM` alakban, helyi idő szerint. */
function maiHonap(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Helyi hét-nap sorszáma egy `YYYY-MM-DD` dátumra (0 = vasárnap). */
function hetNap(datum: string): number {
  return new Date(`${datum}T00:00:00`).getDay()
}

/**
 * A munkarend egy mondatban, a beállított naptárból — „H–P, ünnepnapokkal".
 * Nem folytonos munkarendnél felsorolás lesz belőle.
 */
export function munkarendSzoveg(cal: WorkCalendarSettings): string {
  const napok = [...cal.workdays].sort((a, b) => a - b)
  const folytonos = napok.length > 1 && napok.every((n, i) => i === 0 || n === napok[i - 1] + 1)
  const nevek = napok.map((n) => NAPNEV_ROVID[n] ?? '?')
  const rend =
    napok.length === 0
      ? 'nincs munkanap'
      : folytonos
        ? `${nevek[0]}–${nevek[nevek.length - 1]}`
        : nevek.join(', ')
  return `${rend}, ${cal.observeHolidays ? 'ünnepnapokkal' : 'ünnepnapok nélkül'}`
}

/** A sávok szövege egy napra, `(+1)` jelöléssel az átnyúlóra. */
export function savokSzovege(nap: {
  punches: readonly Pick<IvSav, 'inAt' | 'outAt' | 'spillsToNextDay'>[]
}): string {
  return nap.punches
    .map(
      (p) =>
        `${formatHuTime(p.inAt)}–${p.outAt === null ? 'nyitott' : formatHuTime(p.outAt)}${p.spillsToNextDay ? ' (+1)' : ''}`,
    )
    .join(' · ')
}

const SZORZO_FORMAZO = new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** `9` → `09:00` — csak a jelmagyarázat óra-ablakaihoz. */
function oraSzam(n: number): string {
  return `${String(n).padStart(2, '0')}:00`
}

/**
 * A pótlék-jelmagyarázat mondata a HATÁLYOS `attendance-settings`-ből (I5) —
 * korábban be volt égetve „×1,15 / ×1,30 / ×1,50", miközben a szorzók és az
 * óra-ablakok a Munkanaptár oldalon szerkeszthetők; egy aláírt ív így
 * ellentmondhatott volna a ténylegesen alkalmazott beállításnak.
 */
export function potlekSzoveg(s: AttendanceSettings): string {
  return (
    `délutáni (${oraSzam(s.afternoonStartHour)}–${oraSzam(s.nightStartHour)}) ` +
    `×${SZORZO_FORMAZO.format(s.afternoonMultiplier)} · ` +
    `éjszakai (${oraSzam(s.nightStartHour)}–${oraSzam(s.nightEndHour)}) ` +
    `×${SZORZO_FORMAZO.format(s.nightMultiplier)} · ` +
    `hétvégi és ünnepnap ×${SZORZO_FORMAZO.format(s.weekendMultiplier)}`
  )
}

/** A Megjegyzés oszlop: a sávok jegyzetei + a rendszer jelzései. */
function megjegyzes(nap: IvNap): string {
  const darabok = nap.punches.map((p) => p.note).filter((n) => n !== '')
  if (nap.punches.some((p) => p.openTooLong)) darabok.push('16 óránál régebben nyitott sáv')
  else if (nap.punches.some((p) => p.open)) darabok.push('nyitott sáv')
  if (nap.leaveStatus === 'approved') darabok.push('SZ · jóváhagyva')
  if (nap.leaveStatus === 'pending') darabok.push('SZ? · függő kérelem')
  return darabok.join(' · ')
}

/**
 * A nyomtatási szabályok. Egyetlen helyen élnek, közvetlenül az ív mellett —
 * egy globális stíluslapban elhelyezve az első átnevezéskor elárvulnának.
 */
const NYOMTATAS_CSS = `
@media print {
  @page { size: A4 portrait; margin: 12mm; }
  body * { visibility: hidden; }
  #havi-iv, #havi-iv * { visibility: visible; }
  #havi-iv {
    position: absolute; left: 0; top: 0; width: 100%;
    border: 0; border-radius: 0; padding: 0; background: #fff; color: #000;
  }
  #havi-iv .csak-nyomtatasban { display: flex !important; }
  #havi-iv table { page-break-inside: auto; }
  #havi-iv tr { page-break-inside: avoid; }
  #havi-iv thead { display: table-header-group; }
}
`

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function HaviIvPage(): ReactElement {
  const { user } = useAuth()
  const admin = user?.role === 'admin'

  const [honap, setHonap] = useState(maiHonap)
  const [valasztott, setValasztott] = useState('')

  /**
   * Dolgozó-választó KIZÁRÓLAG adminnak. Operátornál a lekérdezés el sem
   * indul — nem csak elrejtjük a vezérlőt, de a listát sem kérjük le (a
   * `/users` végpont adminjogot kér, l. `apps/api/src/routes/users.ts`).
   */
  const dolgozok = useQuery({
    queryKey: keys.list('users', { limit: 500 }),
    queryFn: () => apiFetch<{ items: Dolgozo[] }>('/users?limit=500'),
    enabled: admin,
  })

  /** Adminnak kell választania; operátornak a szerver a JWT-ből tölti ki. */
  const employeeId = admin ? valasztott : ''
  const keres = admin ? `employeeId=${encodeURIComponent(employeeId)}&month=${honap}` : `month=${honap}`

  const { data, isPending, isError, error } = useQuery({
    queryKey: [...keys.resource('attendance'), 'havi-iv', employeeId, honap],
    queryFn: () => apiFetch<IvValasz>(`/attendance/month?${keres}`),
    enabled: !admin || employeeId !== '',
  })

  const munkanaptar = useQuery({
    queryKey: keys.item('settings', 'work-calendar'),
    queryFn: () => apiFetch<WorkCalendarSettings>('/settings/work-calendar'),
  })
  const potlekBeallitas = useQuery({
    queryKey: keys.item('settings', 'attendance-settings'),
    queryFn: () => apiFetch<AttendanceSettings>('/settings/attendance-settings'),
  })

  const munkanapokSzama = data?.days.filter((d) => d.workday).length ?? 0

  return (
    <div className="flex flex-col gap-[14px]">
      <style>{NYOMTATAS_CSS}</style>

      {/* --- Vezérlők (nyomtatáskor eltűnnek) ----------------------------- */}
      <div className="flex flex-wrap items-end gap-[10px]">
        <label className="flex flex-col gap-[5px]">
          <span className="text-[12px] font-medium text-fg-2">Hónap</span>
          <input
            type="month"
            value={honap}
            onChange={(e) => setHonap(e.target.value)}
            className={`${FLD} num`}
          />
        </label>

        {admin && (
          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Dolgozó</span>
            <select
              value={valasztott}
              onChange={(e) => setValasztott(e.target.value)}
              className={`${FLD} w-[240px]`}
            >
              <option value="">— válassz dolgozót —</option>
              {(dolgozok.data?.items ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="flex-1" />

        <button type="button" disabled={!data} onClick={() => window.print()} className={BTN2}>
          <Printer size={16} />
          Nyomtatás
        </button>
      </div>

      {admin && valasztott === '' && (
        <p className="text-[13px] text-fg-2">Válassz dolgozót a havi ív megjelenítéséhez.</p>
      )}

      {isError && (
        <p className="rounded-[var(--radius)] border border-bad bg-bad-soft px-4 py-3 text-[13px] text-bad">
          A havi ív nem tölthető be: {error instanceof Error ? error.message : 'ismeretlen hiba'}
        </p>
      )}

      {isPending && (!admin || valasztott !== '') && (
        <p className="text-[13px] text-fg-2">Havi ív betöltése…</p>
      )}

      {data?.summary.openPunches ? (
        <p className="flex items-center gap-2 rounded-[var(--radius)] border border-warn bg-warn-soft px-4 py-2.5 text-[13px] text-warn">
          <WarningCircle size={17} weight="fill" />
          {data.summary.openPunches} nyitott sáv van ebben a hónapban — ezek a percek NEM
          számítanak bele az összegzésbe.{' '}
          {/* M12: a Napi lista admin-only — operátornak 403-at adna, nem
              útmutatót. Szerep szerint más a teendő. */}
          {admin
            ? 'Zárd le őket a Napi listán, mielőtt aláíratod az ívet.'
            : 'Szólj az irodának a lezárásról.'}
        </p>
      ) : null}

      {/* --- Maga az ív --------------------------------------------------- */}
      {data && (
        <section
          id="havi-iv"
          aria-label="Jelenléti ív"
          className="mx-auto flex w-full max-w-[794px] flex-col rounded-[var(--radius-lg)] border border-border bg-surface p-[26px]"
        >
          <header className="flex items-start justify-between gap-5 border-b-[1.5px] border-fg pb-3">
            <div className="flex flex-col gap-[3px]">
              <h2 className="font-serif text-[23px] font-semibold tracking-[-0.015em]">
                Jelenléti ív
              </h2>
              {/*
                ponytail: a cégnév és a székhely az `app_settings` cég-blokkjából
                jönne — az a rés még nincs megírva, és kitalált adatot nyomtatott
                HR-dokumentumra írni rosszabb, mint kihagyni.
              */}
            </div>
            <div className="flex flex-col gap-[3px] text-right">
              <div className="text-[16px] font-semibold">{data.employee.name}</div>
              <div className="num text-[13px] text-fg-2">
                {HU_HONAP.format(new Date(`${data.month}-01T00:00:00`))}
              </div>
            </div>
          </header>

          <div className="flex flex-wrap gap-x-[26px] gap-y-1 py-[10px] text-[12px] text-fg-2">
            <div>
              Munkanap a hónapban:{' '}
              <span className="num font-medium text-fg">{munkanapokSzama}</span>
            </div>
            <div>
              Ledolgozott nap:{' '}
              <span className="num font-medium text-fg">{data.summary.daysWorked}</span>
            </div>
            <div>
              Szabadság (év):{' '}
              <span className="num font-medium text-fg">
                {data.leave.usedWorkdays} / {data.leave.yearlyLeaveDays} nap
              </span>
            </div>
            <div>
              Munkarend:{' '}
              <span className="text-fg">
                {munkarendSzoveg(munkanaptar.data ?? DEFAULT_WORK_CALENDAR)}
              </span>
            </div>
          </div>

          <table className="w-full border-collapse">
            <thead>
              <tr>
                <IvFej className="w-[118px]">Nap</IvFej>
                <IvFej className="w-[210px]">Munkaidő-sávok</IvFej>
                <IvFej className="w-[60px] text-right">Óra</IvFej>
                <IvFej className="w-[78px] text-right">Egyenért.</IvFej>
                <IvFej>Megjegyzés</IvFej>
              </tr>
            </thead>
            <tbody>
              {data.days.map((nap) => {
                const szabadsag = nap.leaveStatus === 'approved' || nap.leaveStatus === 'pending'
                const hatter =
                  nap.leaveStatus === 'approved'
                    ? 'bg-ok-soft'
                    : nap.leaveStatus === 'pending'
                      ? 'bg-warn-soft'
                      : nap.workday
                        ? ''
                        : 'bg-panel'
                return (
                  <tr key={nap.date} className={hatter}>
                    <IvCella className="whitespace-nowrap">
                      <span className="num font-medium">{nap.date.slice(8)}.</span>{' '}
                      <span className={nap.workday ? 'text-fg' : 'text-fg-2'}>
                        {NAPNEV[hetNap(nap.date)]}
                      </span>
                    </IvCella>
                    <IvCella
                      className={
                        szabadsag
                          ? `text-[11.5px] font-semibold tracking-[0.06em] ${
                              nap.leaveStatus === 'approved' ? 'text-ok' : 'text-warn'
                            }`
                          : 'num'
                      }
                    >
                      {szabadsag
                        ? nap.leaveStatus === 'approved'
                          ? 'SZABADSÁG'
                          : 'SZABADSÁG (függő)'
                        : savokSzovege(nap)}
                    </IvCella>
                    <IvCella className="num text-right">
                      {nap.minutes > 0 ? nap.minutesLabel : ''}
                    </IvCella>
                    <IvCella className="num text-right font-medium">
                      {nap.weighted > 0 ? formatMinutes(nap.weighted) : ''}
                    </IvCella>
                    <IvCella className="text-[11.5px] text-fg-2">{megjegyzes(nap)}</IvCella>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="bg-panel">
                <IvCella className="font-semibold">Összesen</IvCella>
                <IvCella className="text-[11.5px] text-fg-2">
                  normál {formatMinutes(data.summary.normal)} · délutáni{' '}
                  {formatMinutes(data.summary.afternoon)} · éjszakai{' '}
                  {formatMinutes(data.summary.night)} · hétvégi/ünnep{' '}
                  {formatMinutes(data.summary.weekend)}
                </IvCella>
                <IvCella className="num text-right font-semibold">
                  {formatMinutes(
                    data.summary.normal +
                      data.summary.afternoon +
                      data.summary.night +
                      data.summary.weekend,
                  )}
                </IvCella>
                <IvCella className="num text-right font-semibold">
                  {formatMinutes(data.summary.weighted)}
                </IvCella>
                <IvCella>{''}</IvCella>
              </tr>
            </tfoot>
          </table>

          <p className="pt-[9px] text-[11px] leading-[1.55] text-fg-2">
            SZ = jóváhagyott szabadság · SZ? = függő kérelem · (+1) = a sáv a következő napra nyúlik
            át. Pótlék: {potlekSzoveg(potlekBeallitas.data ?? DEFAULT_ATTENDANCE_SETTINGS)}. Egy
            perc mindig pontosan egy sávba esik, a saját naptári napja és órája szerint. A nyitott
            sávok nem szerepelnek az összegzésben.
          </p>

          {/*
            Az aláírás-sorok CSAK nyomtatásban jelennek meg: képernyőn üres
            vonalpár lenne, papíron viszont az ív értelme.
          */}
          <div className="csak-nyomtatasban hidden gap-[56px] pt-[26px]">
            <div className="flex flex-1 flex-col gap-[5px]">
              <div className="border-b-[0.75px] border-fg" />
              <span className="text-[11.5px] text-fg-2">munkavállaló aláírása</span>
            </div>
            <div className="flex flex-1 flex-col gap-[5px]">
              <div className="border-b-[0.75px] border-fg" />
              <span className="text-[11.5px] text-fg-2">munkáltató aláírása</span>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

function IvFej({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}): ReactElement {
  return (
    <th
      className={`border-[0.75px] border-border-2 bg-panel px-[7px] py-[5px] text-left text-[12px] font-semibold text-fg-2 ${className}`}
    >
      {children}
    </th>
  )
}

function IvCella({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}): ReactElement {
  return (
    <td className={`h-[22px] border-[0.75px] border-border-2 px-[7px] py-[4px] text-[12px] ${className}`}>
      {children}
    </td>
  )
}
