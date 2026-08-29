/**
 * `/jelenlet` — Kioszk (üzemi tablet).
 *
 * Operátor-kártyák rácsban, a canvas `Main.dc.html` szerint. Négy állapot,
 * PRIORITÁSI sorrendben (spec 5.4):
 *   Szabadságon → Bent van → Végzett → Még nem érkezett
 *
 * SZABÁLY (PIN): a kioszk NEM rögzít PIN nélkül. A gomb PIN-panelt nyit
 * (`KioszkPinPad`), és a rögzítés csak a saját PIN megadása után történik.
 * A v3.5.1 kioszkja semmilyen azonosítást nem kért: kilistázta az operátorokat,
 * és egy kattintás bárkinek rögzítette az érkezését.
 *
 * SZABÁLY (nincs munkamenet): a `POST /attendance/punch` egyszeri művelet, nem
 * állít be `pp_session` sütit — a közös tablet nem marad senki nevében
 * bejelentkezve.
 *
 * SZABÁLY (offline): ha nincs kapcsolat, a rögzítés a helyi sorba kerül
 * (`src/lib/offlineQueue.ts`), a beírt PIN eldobásával, és `kiosk-offline`
 * forrással játszódik vissza. A PIN-panel offline is megjelenik: a mozdulat
 * ugyanaz, csak az ellenőrzés marad el — és ezt a sáv meg is mondja.
 *
 * A query-kulcs első eleme `'attendance'`, mert az SSE-kliens a resource nevére
 * invalidál (`@/lib/sse`) — saját `'jelenlet'` kulcstérrel a rács nem frissülne
 * a szerver-eseményekre.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CloudSlash, SignIn, SignOut, WifiHigh } from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { toast } from 'sonner'
import { dayMinutes, formatMinutes, openPunch, type PunchTimes } from '@produktivpro/contracts'
import { FailedOperationsPanel } from '@/components/FailedOperationsPanel'
import { KioszkPinPad } from '@/components/KioszkPinPad'
import { Button } from '@/components/ui/button'
import { ApiError, apiFetch } from '@/lib/apiFetch'
import { IS_DEV } from '@/lib/config'
import { errorToToast } from '@/lib/errorToToast'
import {
  enqueue,
  kenyszeritettOfflineE,
  type OfflineMuvelet,
  replayAll,
  setKenyszeritettOffline,
  startConnectionMonitor,
  useOfflineQueue,
} from '@/lib/offlineQueue'

// ---------------------------------------------------------------------------
// Szerver-alak
// ---------------------------------------------------------------------------

interface KioszkSav extends PunchTimes {
  id: string
}

interface KioszkDolgozo {
  id: string
  name: string
  /** Jóváhagyott szabadság fedi a mai napot. */
  onLeave: boolean
  /** A mai (`workDate === date`) sávjai, belépés szerint növekvő sorrendben. */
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

// ---------------------------------------------------------------------------
// Segédek
// ---------------------------------------------------------------------------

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

/**
 * A szerver sávjai + a sorban álló offline műveletek egyben.
 *
 * Enélkül a tablet offline „nem csinálna semmit": a dolgozó megnyomja az
 * Érkezést, és a kártya változatlan maradna a következő szinkronig — pont az
 * a néma viselkedés, amit a v4 mindenhol kiirt.
 */
export function alkalmazSort(
  punches: readonly KioszkSav[],
  sorElemek: readonly OfflineMuvelet[],
): PunchTimes[] {
  const savok: PunchTimes[] = punches.map((p) => ({ inAt: p.inAt, outAt: p.outAt }))
  for (const op of sorElemek) {
    if (op.tipus === 'in') {
      savok.push({ inAt: op.at, outAt: null })
      continue
    }
    const nyitott = savok.find((s) => s.outAt === null)
    if (nyitott) nyitott.outAt = op.at
  }
  return savok
}

/** A négy állapot, PRIORITÁSI sorrendben (spec 5.4). */
export function allapotaDolgozonak(onLeave: boolean, savok: readonly PunchTimes[]): Allapot {
  if (onLeave) return 'szabadsag'
  if (openPunch(savok) !== null) return 'bent'
  if (savok.length > 0) return 'vegzett'
  return 'nem-erkezett'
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
  const { sor, sikertelen, online, visszajatszasFut } = useOfflineQueue()

  /** A nyitott sávok összege percenként nő — enélkül állna a „Bent" számláló. */
  const [most, setMost] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setMost(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  // Kapcsolat-figyelő: a VALÓDI API-t pingeli, nem a Vite SPA-fallbackjét.
  useEffect(() => startConnectionMonitor(), [])

  const { data, isPending, isError, error } = useQuery({
    queryKey: ['attendance', 'kiosk'],
    queryFn: () => apiFetch<KioszkValasz>('/attendance/kiosk'),
    // Az üzemi tabletet nem nézi folyamatosan senki: a rács magától frissül.
    refetchInterval: 60_000,
  })

  /** A sor visszajátszása. `kiosk-offline` forrással, PIN nélkül. */
  const visszajatszas = useCallback(async () => {
    const eredmeny = await replayAll(async (muvelet) => {
      await apiFetch('/attendance/offline-punch', {
        method: 'POST',
        body: { employeeId: muvelet.employeeId, tipus: muvelet.tipus, at: muvelet.at },
      })
    })
    if (eredmeny.sikeres > 0) {
      toast.success(`${eredmeny.sikeres} offline rögzítés felküldve`)
      await queryClient.invalidateQueries({ queryKey: ['attendance'] })
    }
    if (eredmeny.sikertelen > 0) {
      toast.error(
        `${eredmeny.sikertelen} rögzítést elutasított a szerver — nézd meg a „Sikertelen műveletek" panelt`,
      )
    }
  }, [queryClient])

  // Amint van kapcsolat és van mit felküldeni, elindul a visszajátszás.
  useEffect(() => {
    if (online && sor.length > 0 && !visszajatszasFut) void visszajatszas()
  }, [online, sor.length, visszajatszasFut, visszajatszas])

  // --- PIN-panel ---------------------------------------------------------
  const [pinDolgozo, setPinDolgozo] = useState<{
    id: string
    name: string
    nyitott: boolean
  } | null>(null)
  const [pinHiba, setPinHiba] = useState<string | null>(null)
  const [zarolasSec, setZarolasSec] = useState<number | null>(null)

  const panelBezar = (): void => {
    setPinDolgozo(null)
    setPinHiba(null)
    setZarolasSec(null)
  }

  const rogzites = useMutation({
    mutationFn: (input: { employeeId: string; pin: string }) =>
      apiFetch<{ action: 'in' | 'out'; message: string }>('/attendance/punch', {
        method: 'POST',
        body: input,
      }),
    onSuccess: async (valasz) => {
      panelBezar()
      toast.success(valasz.message)
      await queryClient.invalidateQueries({ queryKey: ['attendance'] })
    },
    onError: (err) => {
      // 401 (hibás PIN) és 429 (zárolás) a panelen belül maradnak: a dolgozó
      // ott áll a tabletnél, és újra tud próbálkozni.
      if (err instanceof ApiError && err.status === 429) {
        setZarolasSec(err.retryAfterSec ?? 60)
        setPinHiba(err.message)
        return
      }
      if (err instanceof ApiError && (err.status === 401 || err.status === 400)) {
        setPinHiba(err.message)
        return
      }
      panelBezar()
      errorToToast(err, { fallback: 'A rögzítés nem sikerült.' })
    },
  })

  /**
   * A PIN-panel beküldése.
   *
   * ITT dől el a kiemelt szabály: offline a `pin` NEM megy sehova — sem a
   * hálózatra, sem a sorba. A paraméter a függvény végén kimegy a hatókörből.
   */
  const pinBekuldes = (pin: string): void => {
    if (!pinDolgozo) return
    if (online) {
      rogzites.mutate({ employeeId: pinDolgozo.id, pin })
      return
    }
    enqueue({
      employeeId: pinDolgozo.id,
      employeeName: pinDolgozo.name,
      tipus: pinDolgozo.nyitott ? 'out' : 'in',
    })
    panelBezar()
    toast.warning(
      `${pinDolgozo.nyitott ? 'Távozás' : 'Érkezés'} sorba téve — offline rögzítés, a PIN nem ellenőrizhető. Kapcsolat után automatikusan felmegy.`,
    )
  }

  // --- Származtatott adat ------------------------------------------------
  const dolgozok = useMemo(() => {
    const lista = data?.employees ?? []
    return lista.map((d) => {
      const sajatSor = sor.filter((m) => m.employeeId === d.id)
      const savok = alkalmazSort(d.punches, sajatSor)
      const allapot = allapotaDolgozonak(d.onLeave, savok)
      return {
        ...d,
        savok,
        allapot,
        percek: allapot === 'szabadsag' ? 0 : dayMinutes(savok, most),
        varakozik: sajatSor.length > 0,
      }
    })
  }, [data, sor, most])

  const bentSzam = dolgozok.filter((d) => d.allapot === 'bent').length
  const osszPerc = dolgozok.reduce((s, d) => s + d.percek, 0)

  return (
    <div className="flex flex-col gap-[18px]">
      <KapcsolatSav
        online={online}
        varakozo={sor.length}
        visszajatszasFut={visszajatszasFut}
        onVisszajatszas={() => void visszajatszas()}
      />

      {sikertelen.length > 0 && <FailedOperationsPanel />}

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
          {error instanceof Error ? error.message : 'ismeretlen hiba'}.
          {sor.length > 0 && ' A sorban álló rögzítések megmaradnak.'}
        </p>
      )}

      {isPending && <p className="text-[13px] text-fg-2">Dolgozók betöltése…</p>}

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
              {d.varakozik && (
                <span
                  className="inline-flex items-center rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-medium text-warn"
                  title="Offline rögzítés vár felküldésre"
                >
                  Sorban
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
              {d.savok.length === 0
                ? '—'
                : d.savok
                    .map((s) => `${ora(s.inAt)} – ${s.outAt === null ? 'most' : ora(s.outAt)}`)
                    .join('\n')}
            </p>

            {d.allapot !== 'szabadsag' && (
              <Button
                type="button"
                variant={d.allapot === 'bent' ? 'outline' : 'default'}
                className="h-[var(--btn)] w-full text-[15px] font-semibold"
                onClick={() =>
                  setPinDolgozo({ id: d.id, name: d.name, nyitott: d.allapot === 'bent' })
                }
              >
                {d.allapot === 'bent' ? <SignOut size={19} /> : <SignIn size={19} />}
                {d.allapot === 'bent' ? 'Távozás' : 'Érkezés'}
              </Button>
            )}
          </article>
        ))}
      </div>

      {pinDolgozo && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="PIN megadása"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(26_24_21/50%)] p-4"
        >
          <div className="w-full max-w-sm">
            {!online && (
              <p className="mb-2 rounded-[var(--radius)] border border-warn bg-warn-soft px-3 py-2 text-center text-[12.5px] text-warn">
                Offline — a PIN-t most nem tudjuk ellenőrizni. A rögzítés „offline" jelöléssel megy
                be, és a Napi listán utólag ellenőrizhető.
              </p>
            )}
            <KioszkPinPad
              employeeName={pinDolgozo.name}
              actionLabel={pinDolgozo.nyitott ? 'Távozás' : 'Érkezés'}
              pending={rogzites.isPending}
              errorMessage={pinHiba}
              lockedForSec={zarolasSec}
              onSubmit={pinBekuldes}
              onCancel={panelBezar}
            />
          </div>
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

/**
 * Állandó kapcsolat-sáv.
 *
 * SZABÁLY: nem eltűnő toast, hanem folyamatosan látható sáv — az offline
 * állapot nem múlhat azon, hogy a dolgozó éppen a képernyőre nézett-e.
 * Online és üres sor esetén nem foglal helyet.
 */
function KapcsolatSav({
  online,
  varakozo,
  visszajatszasFut,
  onVisszajatszas,
}: {
  online: boolean
  varakozo: number
  visszajatszasFut: boolean
  onVisszajatszas: () => void
}): ReactElement | null {
  const [kenyszeritett, setKenyszeritett] = useState(kenyszeritettOfflineE)

  const devKapcsolo = IS_DEV ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        const kovetkezo = !kenyszeritett
        setKenyszeritett(kovetkezo)
        setKenyszeritettOffline(kovetkezo)
      }}
      title="Fejlesztői kapcsoló: offline állapot kényszerítése"
    >
      {kenyszeritett ? 'Offline mód KI (dev)' : 'Offline mód BE (dev)'}
    </Button>
  ) : null

  if (online && varakozo === 0) {
    // Dev-ben a kapcsoló akkor is kell, ha minden rendben — különben nincs
    // mivel offline-ba tenni a felületet.
    return devKapcsolo ? <div className="flex justify-end">{devKapcsolo}</div> : null
  }

  const offline = !online
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-3 rounded-[var(--radius)] border px-4 py-2.5 text-[13px] ${
        offline ? 'border-warn bg-warn-soft text-warn' : 'border-border bg-panel text-fg-2'
      }`}
    >
      {offline ? <CloudSlash size={18} weight="fill" /> : <WifiHigh size={18} />}
      <span className="font-medium">
        {offline
          ? 'Nincs kapcsolat a szerverrel — a rögzítések helyben, sorba kerülnek.'
          : 'Kapcsolat helyreállt.'}
      </span>
      {varakozo > 0 && (
        <span className="num">
          {varakozo} rögzítés vár felküldésre
          {visszajatszasFut ? ' — felküldés folyamatban…' : ''}
        </span>
      )}
      <div className="flex-1" />
      {online && varakozo > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={visszajatszasFut}
          onClick={onVisszajatszas}
        >
          Felküldés most
        </Button>
      )}
      {devKapcsolo}
    </div>
  )
}
