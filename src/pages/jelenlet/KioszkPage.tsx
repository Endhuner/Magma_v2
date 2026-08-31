/**
 * `/jelenlet` — Kioszk (üzemi tablet).
 *
 * Operátor-kártyák rácsban, a `design/Main.dc.html` canvas szerint. Négy
 * állapot, PRIORITÁSI sorrendben (spec 5.4):
 *   Szabadságon → Bent van → Végzett → Még nem érkezett
 *
 * SZABÁLY (PIN): a kioszk NEM rögzít PIN nélkül. A gomb PIN-panelt nyit
 * (`KioszkPinPad`), és a rögzítés csak a saját PIN megadása után történik.
 * A v3.5.1 kioszkja semmilyen azonosítást nem kért: kilistázta az
 * operátorokat, és egy kattintás bárkinek rögzítette az érkezését.
 *
 * SZABÁLY (nincs munkamenet): a `POST /attendance/punch` egyszeri művelet,
 * nem állít be `pp_session` sütit — a közös tablet nem marad senki nevében
 * bejelentkezve. A hívás session nélkül is működik; az oldal MOST az autholt
 * héjban fut (admin/operátor nézi), de a punch-hívás ettől független.
 *
 * SZABÁLY (offline): ha nincs kapcsolat, a rögzítés a helyi sorba megy
 * (`@/lib/offlineQueue`) — a beírt PIN-t a sor NEM tárolja, itt dobjuk el.
 * A kapcsolat a `ConnectionBanner` EGYETLEN állapotgépéből jön (35. döntés),
 * nem külön figyelőből. A visszajátszás a `POST /attendance/offline-punch`
 * végponton megy, ami `admin|operator` munkamenetet kér: a tablet a bejelentkezett
 * héjban áll, tehát van munkamenete. Ha az mégis lejárna, a visszajátszás
 * 401-et kap → a művelet a „Sikertelen műveletek" panelbe kerül (nem vész el),
 * és újrabejelentkezés után az „Újra" gombbal visszatehető a sorba.
 *
 * A query-kulcs `keys.resource('attendance')`-ből származik, mert az
 * SSE-kliens a resource NEVÉRE invalidál (`@/lib/sse`) — enélkül a rács nem
 * frissülne más tableten vagy az admin felületén történt módosításra.
 *
 * A hibaágat MAGA a PIN-panel rajzolja (401 hibás PIN, 429 zárolás,
 * `PinLoginScreen.tsx` mintája) — a globális `mutationCache.onError` ezért
 * `meta: { csendes: true }`-val ki van kapcsolva erre a mutációra: a toast
 * dupla üzenet lenne a panelen már látszó visszaszámláló mellett.
 *
 * FONTOS (bundle): az import a `@produktivpro/contracts` BARRELEN át megy —
 * ez biztonságos, mert a csomag `package.json`-ja `"sideEffects": false`
 * (2026-08-30). Ettől a bundler a nem használt exportokat (pl. a generált
 * séma-modult) kihagyja az `index.ts` `export *`-ja mögül is, DB-oszlopnév
 * nem kerül a kliensbe. (Történet: korábban egy közvetlen `attendanceCalc.ts`
 * import kerülte ezt meg — a `sideEffects: false` bevezetésével feleslegessé
 * vált, MÉRVE: mindkét út 464,92 kB-ot ad.)
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SignIn, SignOut } from '@phosphor-icons/react'
import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { toast } from 'sonner'
import { dayMinutes, formatMinutes, openPunch, type PunchTimes } from '@produktivpro/contracts'
import { useKapcsolat } from '@/components/ConnectionBanner'
import { FailedOperationsPanel } from '@/components/FailedOperationsPanel'
import { KioszkPinPad } from '@/components/KioszkPinPad'
import { ApiError, apiFetch } from '@/lib/apiFetch'
import { enqueue, useOfflineQueue, visszajatszasHaLehet } from '@/lib/offlineQueue'
import { keys } from '@/lib/queries'

// ---------------------------------------------------------------------------
// Szerver-alak (`GET /api/v1/attendance/kiosk`)
// ---------------------------------------------------------------------------

interface KioszkSav {
  id: string
  inAt: string
  outAt: string | null
}

interface KioszkDolgozo {
  id: string
  name: string
  /** Jóváhagyott szabadság fedi a mai napot. */
  onLeave: boolean
  /** A mai sávjai, belépés szerint növekvő sorrendben. */
  punches: KioszkSav[]
}

interface KioszkValasz {
  /** A szerver helyi napja (`YYYY-MM-DD`) — nem a tabletté. */
  date: string
  /** Munkanap-e a naptár szerint (a fejléc pótlék-figyelmeztetéséhez). */
  munkanap: boolean
  employees: KioszkDolgozo[]
}

type Allapot = 'szabadsag' | 'bent' | 'vegzett' | 'nem-erkezett'

const ALLAPOT_CIMKE: Record<Allapot, string> = {
  szabadsag: 'Szabadságon',
  bent: 'Bent van',
  vegzett: 'Végzett',
  'nem-erkezett': 'Még nem érkezett',
}

const ALLAPOT_STILUS: Record<Allapot, string> = {
  szabadsag: 'bg-panel-2 text-fg-2',
  bent: 'bg-ok-soft text-ok',
  vegzett: 'bg-panel-2 text-fg-2',
  'nem-erkezett': 'bg-warn-soft text-warn',
}

/** A `['attendance']` prefixű kulcstér gyermeke — az SSE erre is invalidál. */
const KIOSK_QUERY_KEY = [...keys.resource('attendance'), 'kiosk'] as const

// ---------------------------------------------------------------------------
// Segédek
// ---------------------------------------------------------------------------

/** A négy állapot, PRIORITÁSI sorrendben (spec 5.4). Exportált — önmagában tesztelhető. */
export function allapotaDolgozonak(onLeave: boolean, punches: readonly PunchTimes[]): Allapot {
  if (onLeave) return 'szabadsag'
  if (openPunch(punches) !== null) return 'bent'
  if (punches.length > 0) return 'vegzett'
  return 'nem-erkezett'
}

/** `HH:MM` helyi idő szerint. */
function ora(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** A dolgozó monogramja az avatarhoz. */
function monogram(nev: string): string {
  return nev
    .split(/\s+/)
    .filter(Boolean)
    .map((sz) => sz[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

const HU_DATUM = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long',
})

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function KioszkPage(): ReactElement {
  const queryClient = useQueryClient()
  const { online } = useKapcsolat()
  const { sor } = useOfflineQueue()

  /** A nyitott sávok összege percenként nő — enélkül állna a „Bent” számláló. */
  const [most, setMost] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setMost(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  // Egy tablet-újratöltés után a sorban maradt rögzítések azonnal mennek fel.
  // A KÉSŐBBI visszatérésre nem itt figyelünk: arra az `offlineQueue`
  // modul-szintű feliratkozása való (35. döntés), ami a többi oldalon is él.
  useEffect(() => {
    void visszajatszasHaLehet()
  }, [])

  const { data, isLoading, isError, error } = useQuery({
    queryKey: KIOSK_QUERY_KEY,
    queryFn: () => apiFetch<KioszkValasz>('/attendance/kiosk'),
  })

  // --- PIN-panel ---------------------------------------------------------
  const [pinDolgozo, setPinDolgozo] = useState<{
    id: string
    name: string
    nyitott: boolean
  } | null>(null)
  const [pinHiba, setPinHiba] = useState<string | null>(null)
  const [zarolas, setZarolas] = useState<{ sec: number } | null>(null)

  const panelBezar = (): void => {
    setPinDolgozo(null)
    setPinHiba(null)
    setZarolas(null)
  }

  /**
   * A rögzítés a HELYI SORBA. A beírt PIN itt dobódik el: offline nem
   * ellenőrizhető, tárolni pedig tilos (l. `offlineQueue.ts` fejléce). A
   * mozdulat ettől ugyanaz marad — a panel akkor is kéri a PIN-t.
   */
  const sorbaTesz = (dolgozo: { id: string; name: string; nyitott: boolean }): void => {
    enqueue({
      employeeId: dolgozo.id,
      employeeName: dolgozo.name,
      tipus: dolgozo.nyitott ? 'out' : 'in',
    })
    panelBezar()
    toast.success(
      `${dolgozo.nyitott ? 'Távozás' : 'Érkezés'} a helyi sorban — feltöltjük, amint visszajön a kapcsolat.`,
    )
  }

  const rogzites = useMutation({
    mutationFn: (input: { employeeId: string; pin: string }) =>
      apiFetch<{ action: 'in' | 'out'; message: string }>('/attendance/punch', {
        method: 'POST',
        body: input,
      }),
    // A hibaágat a panel rajzolja (l. fájl-fejléc) — a globális toast itt
    // dupla üzenet lenne.
    meta: { csendes: true },
    onSuccess: async (valasz) => {
      panelBezar()
      toast.success(valasz.message)
      await queryClient.invalidateQueries({ queryKey: keys.resource('attendance') })
    },
    onError: (err) => {
      // A kapcsolat MOST szakadt meg (a sáv pingje 15 másodpercig régi lehet):
      // a rögzítés nem veszhet el hibaüzenetben, megy a helyi sorba.
      if (err instanceof ApiError && err.status === 0 && pinDolgozo) {
        sorbaTesz(pinDolgozo)
        return
      }
      // 401 (hibás PIN) és 429 (zárolás) is a panelen BELÜL látszik — a
      // dolgozó ott áll a tabletnél, és rögtön újra tud próbálkozni.
      if (err instanceof ApiError) {
        setPinHiba(err.message)
        setZarolas(err.status === 429 ? { sec: err.retryAfterSec ?? 60 } : null)
        return
      }
      setPinHiba('Váratlan hiba a rögzítés közben.')
      setZarolas(null)
    },
  })

  const pinBekuldes = (pin: string): void => {
    if (!pinDolgozo) return
    setPinHiba(null)
    // Offline a PIN nem ellenőrizhető: a `pin` itt szándékosan elfelejtődik.
    if (!online) {
      sorbaTesz(pinDolgozo)
      return
    }
    rogzites.mutate({ employeeId: pinDolgozo.id, pin })
  }

  // --- Származtatott adat ------------------------------------------------
  const dolgozok = useMemo(() => {
    const lista = data?.employees ?? []
    return lista.map((d) => {
      const szerverAllapot = allapotaDolgozonak(d.onLeave, d.punches)
      // A sorban álló rögzítés a kártyán is látszik. Enélkül a dolgozó
      // másodszor is megnyomná az „Érkezés”-t (a szerver még nem tud róla), és
      // a visszajátszás 409-cel a Sikertelen panelbe tenné a másodikat.
      const varakozo = sor.filter((m) => m.employeeId === d.id)
      const utolso = varakozo.at(-1)
      const allapot: Allapot =
        szerverAllapot === 'szabadsag' || !utolso
          ? szerverAllapot
          : utolso.tipus === 'in'
            ? 'bent'
            : 'vegzett'
      return {
        ...d,
        allapot,
        varakozo: varakozo.length,
        // A sorban álló perceket NEM számoljuk bele: az idő a szerveren lesz
        // igaz, amint a művelet felment.
        percek: allapot === 'szabadsag' ? 0 : dayMinutes(d.punches, most),
      }
    })
  }, [data, most, sor])

  const bentSzam = dolgozok.filter((d) => d.allapot === 'bent').length
  const osszPerc = dolgozok.reduce((s, d) => s + d.percek, 0)

  return (
    <div className="flex flex-col gap-[18px]">
      <header className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-0 flex-col gap-[3px]">
          <h2 className="font-serif text-[26px] font-semibold tracking-[-0.015em]">
            {data ? HU_DATUM.format(new Date(`${data.date}T00:00:00`)) : 'Betöltés…'}
          </h2>
          <p className="text-[13px] text-fg-2">
            {data && !data.munkanap
              ? 'Munkanapon kívüli nap · a rögzített órák hétvégi pótlékkal (×1,5) számolnak'
              : 'A rögzítés PIN-nel történik — a gomb megnyomása után add meg a saját kódodat.'}
          </p>
        </div>

        <div className="flex-1" />

        <div className="flex gap-[10px]">
          <Jelzo cimke="Bent" ertek={`${bentSzam} fő`} kiemelt />
          <Jelzo cimke="Ma összesen" ertek={formatMinutes(osszPerc)} />
        </div>
      </header>

      {isError && (
        <p className="rounded-[var(--radius)] border border-bad bg-bad-soft px-4 py-3 text-[13px] text-bad">
          A dolgozói lista nem tölthető be:{' '}
          {error instanceof ApiError ? error.message : 'ismeretlen hiba'}.
        </p>
      )}

      {isLoading && <p className="text-[13px] text-fg-2">Dolgozók betöltése…</p>}

      {!isLoading && !isError && dolgozok.length === 0 && (
        <p className="text-[13px] text-fg-2">Nincs aktív dolgozó.</p>
      )}

      <div className="grid grid-cols-1 gap-[14px] sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {dolgozok.map((d) => (
          <article
            key={d.id}
            className="flex flex-col gap-[11px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]"
          >
            <div className="flex items-center gap-[9px]">
              <span
                aria-hidden="true"
                className="num flex h-8 w-8 flex-none items-center justify-center rounded-full border border-border-2 bg-panel-2 text-[11px] text-fg-2"
              >
                {monogram(d.name)}
              </span>
              <h3 className="truncate font-serif text-[17px] font-semibold">{d.name}</h3>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full px-[9px] py-[3px] text-[12px] font-medium ${ALLAPOT_STILUS[d.allapot]}`}
              >
                {ALLAPOT_CIMKE[d.allapot]}
              </span>
              {d.varakozo > 0 && (
                <span
                  className="num rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-medium text-warn"
                  title="Feltöltésre vár a helyi sorban"
                >
                  {d.varakozo} sorban
                </span>
              )}
              <span
                className={`num ml-auto text-[14px] font-medium ${
                  d.allapot === 'bent' ? 'text-ok' : 'text-fg'
                }`}
              >
                {d.allapot === 'szabadsag' ? '—' : formatMinutes(d.percek)}
              </span>
            </div>

            <p className="num min-h-8 text-[12px] leading-relaxed whitespace-pre-line text-fg-2">
              {d.punches.length === 0
                ? '—'
                : d.punches
                    .map((s) => `${ora(s.inAt)} – ${s.outAt === null ? 'most' : ora(s.outAt)}`)
                    .join('\n')}
            </p>

            {d.allapot !== 'szabadsag' && (
              <button
                type="button"
                onClick={() => {
                  // Az előző dolgozó hibája és zárolása nem öröklődhet át:
                  // a következő ember piros üzenettel nyitná a panelt.
                  setPinHiba(null)
                  setZarolas(null)
                  setPinDolgozo({ id: d.id, name: d.name, nyitott: d.allapot === 'bent' })
                }}
                className={
                  d.allapot === 'bent'
                    ? 'flex h-[var(--btn)] w-full items-center justify-center gap-[9px] rounded-[10px] border border-border-2 bg-surface text-[15px] font-semibold'
                    : 'flex h-[var(--btn)] w-full items-center justify-center gap-[9px] rounded-[10px] border border-brand bg-brand text-[15px] font-semibold text-brand-fg'
                }
              >
                {d.allapot === 'bent' ? <SignOut size={19} /> : <SignIn size={19} />}
                {d.allapot === 'bent' ? 'Távozás' : 'Érkezés'}
              </button>
            )}
          </article>
        ))}
      </div>

      {/* A visszajátszáskor véglegesen elutasított rögzítések — soha nem
          tűnhetnek el némán (hiba-taxonómia, „Hálózati / offline hiba”). */}
      <FailedOperationsPanel />

      {pinDolgozo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="PIN megadása"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(26_24_21/50%)] p-4"
        >
          <KioszkPinPad
            employeeName={pinDolgozo.name}
            actionLabel={pinDolgozo.nyitott ? 'Távozás' : 'Érkezés'}
            pending={rogzites.isPending}
            errorMessage={pinHiba}
            lockedFor={zarolas}
            onSubmit={pinBekuldes}
            onCancel={panelBezar}
          />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Részek
// ---------------------------------------------------------------------------

function Jelzo({
  cimke,
  ertek,
  kiemelt = false,
}: {
  cimke: string
  ertek: string
  kiemelt?: boolean
}): ReactElement {
  return (
    <div className="flex min-w-24 flex-col gap-px rounded-[var(--radius-lg)] border border-border bg-surface px-[15px] py-[9px]">
      <span className="text-[11px] tracking-[0.05em] text-fg-2 uppercase">{cimke}</span>
      <span className={`num text-[20px] font-medium ${kiemelt ? 'text-ok' : 'text-fg'}`}>
        {ertek}
      </span>
    </div>
  )
}
