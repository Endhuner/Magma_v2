/**
 * `/gyartas` — Élő gyártás (9. terv 2. feladat).
 *
 * Szekciók a hatelemű készlet élő négyeséből: Gyártásban · Felvéve ·
 * Szünetel · Kész (Kiszállítva/Számlázva nem jelenik meg). Kártya: nagy
 * terméknév (műhelyi olvashatóság), haladás-sáv, határidő-sürgősség szerinti
 * bal-szegély. A kártya-részletben műszaklista, gyártásvezérlő gombok,
 * műszak- és selejtrögzítés.
 *
 * SZABÁLYOK:
 *  - A mentés minden mellékhatása a SZERVER egyetlen tranzakciója — a kliens
 *    csak beküld és a válaszból toastol (rollover) / ajánl (Kész, 56. döntés).
 *  - A napi csempék az operátor-szerepnek elrejtve. Kimondva: ez ELRENDEZÉS,
 *    nem hozzáférés-védelem — a számok az operátor által amúgy is olvasható
 *    műszaklistából származtathatók; szerver-oldali rejtegetésük színház
 *    lenne. A v3 is így tett.
 *  - A műszak-törlés gomb csak adminnak látszik, ÉS a szerver kódoltan is
 *    védi (CODED_CAPS.production).
 *  - Hiányzó-műszak banner: a `missingShifts` a kliensen fut, a beállított
 *    munkanaptárral (az operátornak `settings: read` alapból jár).
 *  - A „Műszak rögzítése" MINDIG a MAI napra nyit. A pótlás külön gomb — ld.
 *    a `RendelesKartya` gombsorában a mérést.
 */
import { useMemo, useState, type ReactElement } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  DEFAULT_WORK_CALENDAR,
  deadlineUrgency,
  missingShifts,
  muszakFelirat,
  workdayFnFor,
  type ShiftPeriod,
  type WorkCalendarSettings,
} from '@produktivpro/contracts'
import { FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuSzam } from '@/lib/formatSzam'
import { useAuth } from '@/lib/auth'
import { useCanWrite } from '@/lib/permissions'
import { keys, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'
import { AnyagTarolo } from '@/pages/keszlet/AnyagTarolo'
import { datumMegjelenit } from '@/pages/rendelesSeged'
import { MuszakDialog, type MuszakMentesValasz } from './MuszakDialog'
import { SelejtDialog } from './SelejtDialog'
import {
  ELO_SZEKCIOK,
  nezetIr,
  nezetOlvas,
  szekciokba,
  szurtRendelesek,
  type EloSzekcio,
  type GyartasNezet,
} from './gyartasSeged'

// ---------------------------------------------------------------------------
// Szerver-alakok — apps/api/src/routes/production.ts
// ---------------------------------------------------------------------------

interface GyartasRendeles {
  id: string
  orderNumber: string
  ownOrderNumber: string
  status: string
  requiredDate: string
  amountPc: number
  updatedAt: string
  productId: string
  productName: string
  designation: string
  customerName: string
  nestCount: number | null
  plannedProductionHours: number | null
  producedTotal: number
  /** A rendelésre rögzített selejt összege — a gyártott darab BRUTTÓ. */
  defectsTotal: number
  shiftCount: number
  totalShots: number
  lastShiftDate: string | null
  lastMachineId: string | null
  lastMachineIdForProduct: string | null
}

interface MuszakSor extends Versioned {
  orderId: string
  date: string
  shift: ShiftPeriod
  shotsCount: number
  producedQuantity: number
  notes: string
  endShotsAbsolute: number | null
  machineId: string | null
  machineName: string
  userName: string
}

const VERSION_HEADER = 'x-if-unmodified-since'

const URGENCIA_SZEGELY: Record<string, string> = {
  late: 'border-l-bad',
  urgent: 'border-l-bad',
  soon: 'border-l-warn',
  normal: 'border-l-ok',
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

export function GyartasPage(): ReactElement {
  const { user } = useAuth()
  const admin = user?.role === 'admin'
  const operator = user?.role === 'operator'
  const irhat = useCanWrite('production')
  const irhatTerv = useCanWrite('production-planning')

  const [nezet, setNezet] = useState<GyartasNezet>(() => nezetOlvas())
  const [nyitottId, setNyitottId] = useState<string | null>(null)
  const [muszakCel, setMuszakCel] = useState<{
    rendeles: GyartasRendeles
    elotoltes: { date: string; shift: ShiftPeriod } | null
  } | null>(null)
  const [selejtCel, setSelejtCel] = useState<GyartasRendeles | null>(null)
  const [keszAjanlatId, setKeszAjanlatId] = useState<string | null>(null)
  const [szerkesztett, setSzerkesztett] = useState<MuszakSor | null>(null)
  const [inditasCel, setInditasCel] = useState<GyartasRendeles | null>(null)

  const nezetValt = (uj: GyartasNezet): void => {
    setNezet(uj)
    nezetIr(uj)
  }

  // --- Adatok -----------------------------------------------------------
  const attekintes = useQuery({
    // A kulcs első eleme a 'production-overview' SSE-típus: a gyártás-mutációk
    // ezt adják ki, és az OPERÁTOR is megkapja (production: read) — az
    // 'orders' típust nem (orders: none), azon a kulcson a nézete beragadna.
    queryKey: [...keys.resource('production-overview'), 'lista'],
    queryFn: () =>
      apiFetch<{ orders: GyartasRendeles[]; today: Record<string, number> }>('/production/overview'),
  })
  const muszakLista = useList<MuszakSor>('shifts', { limit: 500 })
  const gepek = useList<{ id: string; name: string }>('machines', { limit: 100 })
  // A géptervezés sora az Indítás gépsorrend-egyeztetéséhez (9. terv 4.
  // feladat). Ha a szerepnek nincs `production-planning: read`-je, a query
  // hibázik → nincs egyeztetés, az Indítás simán megy.
  const tervezes = useList<{ machineId: string; orderId: string; position: number }>(
    'machine-planning',
  )
  const naptar = useQuery({
    queryKey: keys.item('settings', 'work-calendar'),
    queryFn: () => apiFetch<WorkCalendarSettings>('/settings/work-calendar'),
  })
  const workdayFn = useMemo(
    () => workdayFnFor(naptar.data ?? DEFAULT_WORK_CALENDAR),
    [naptar.data],
  )

  const rendelesek = attekintes.data?.orders ?? []
  const muszakok = muszakLista.data?.items ?? []
  const muszakokRendelesenkent = useMemo(() => {
    const map = new Map<string, MuszakSor[]>()
    for (const m of muszakok) {
      const bucket = map.get(m.orderId)
      if (bucket) bucket.push(m)
      else map.set(m.orderId, [m])
    }
    return map
  }, [muszakok])

  // --- Hiányzó műszakok (banner + kártya-badge) --------------------------
  const hianyok = useMemo(() => {
    const map = new Map<string, Array<{ date: string; shift: ShiftPeriod }>>()
    for (const r of rendelesek) {
      if (r.status !== 'Gyártásban') continue
      const h = missingShifts(r, muszakokRendelesenkent.get(r.id) ?? [], workdayFn)
      if (h.length > 0) map.set(r.id, h)
    }
    return map
  }, [rendelesek, muszakokRendelesenkent, workdayFn])
  const osszHiany = [...hianyok.values()].reduce((s, h) => s + h.length, 0)

  // --- Szűrés + szekciók -------------------------------------------------
  const szurt = szurtRendelesek(rendelesek, nezet.q)
  const lathatoSzekciok =
    nezet.szekciok.length === 0 ? [...ELO_SZEKCIOK] : nezet.szekciok
  const szekciok = szekciokba(szurt)

  // --- Gyártásvezérlés ---------------------------------------------------
  const statuszValtas = useMutation({
    mutationFn: (vars: { rendeles: GyartasRendeles; status: 'Gyártásban' | 'Szünetel' | 'Kész' }) =>
      apiFetch('/production/order-status', {
        method: 'POST',
        headers: { [VERSION_HEADER]: vars.rendeles.updatedAt },
        body: { orderId: vars.rendeles.id, status: vars.status },
      }),
    onSuccess: async (_valasz, vars) => {
      toast.success(
        vars.status === 'Gyártásban'
          ? 'Gyártás elindítva.'
          : vars.status === 'Szünetel'
            ? 'Gyártás szüneteltetve.'
            : 'A rendelés Kész-re állítva.',
      )
      await queryClient.invalidateQueries({ queryKey: keys.resource('production-overview') })
    },
  })

  // --- Indítás gépsorrend-egyeztetéssel (9. terv 4. feladat) -------------
  // Ha a rendelés gépre van osztva, de nem első a gépi sorban, a dialógus
  // felajánlja az „Élre + Indítás"-t (reorder + státusz-váltás). Tervezés-írás
  // nélkül nincs mit egyeztetni: az Indítás simán megy.
  const tervSorok = tervezes.data?.items ?? []
  const gepiSorElore = useMutation({
    mutationFn: (rendeles: GyartasRendeles) => {
      const sajat = tervSorok.find((t) => t.orderId === rendeles.id)
      if (sajat === undefined) return Promise.resolve()
      const orderedIds = [
        rendeles.id,
        ...tervSorok
          .filter((t) => t.machineId === sajat.machineId && t.orderId !== rendeles.id)
          .sort((a, b) => a.position - b.position)
          .map((t) => t.orderId),
      ]
      return apiFetch('/machine-planning/reorder', {
        method: 'PUT',
        body: { machineId: sajat.machineId, orderedIds },
      })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: keys.resource('machine-planning') })
    },
  })

  const inditas = (rendeles: GyartasRendeles): void => {
    const sajat = tervSorok.find((t) => t.orderId === rendeles.id)
    const elsoAGepen =
      sajat === undefined ||
      !tervSorok.some((t) => t.machineId === sajat.machineId && t.position < sajat.position)
    if (irhatTerv && !elsoAGepen) setInditasCel(rendeles)
    else statuszValtas.mutate({ rendeles, status: 'Gyártásban' })
  }

  // --- Műszak szerkesztés / törlés --------------------------------------
  const muszakJavitas = useUpdate<MuszakSor>('shifts')
  const muszakTorles = useRemove('shifts')

  // --- Mentés utáni automatika: rollover-toast + Kész-felajánlás ---------
  const mentesUtan = (rendeles: GyartasRendeles, valasz: MuszakMentesValasz): void => {
    if (valasz.rollover !== null) {
      const cel = valasz.rollover.orderNumber || valasz.rollover.ownOrderNumber || valasz.rollover.orderId
      toast.info(
        `A felesleg (${formatHuSzam(valasz.rollover.shotsCount)} lövés) a(z) ${cel} rendelésre került.`,
        { duration: 9000 },
      )
    }
    // A gyártott darab BRUTTÓ: a selejt már le van vonva a készletből, de a
    // műszak-összegben benne van. Kész-t a JÓ darabra ajánlunk (lánc-4) —
    // különben a képernyő elkészültnek mondja azt, amiből hiányzik, és a
    // hiány először a jegykiállításnál, a raktárban derül ki.
    if (valasz.producedTotal - rendeles.defectsTotal >= rendeles.amountPc && rendeles.status !== 'Kész') {
      setKeszAjanlatId(rendeles.id)
    }
  }

  // A Kész-felajánlás a FRISS overview-sorból dolgozik (a mentés auto-státusza
  // átírta az updatedAt-ot — az elavult verziófejléc 409-et adna).
  const keszAjanlat = rendelesek.find((r) => r.id === keszAjanlatId) ?? null

  const today = attekintes.data?.today

  return (
    <div className="flex flex-col gap-[14px]">
      {/* --- Kompakt anyag-sáv (a 9. terv ígérete): becsült alapanyag-készlet
          tételenként, piros ha ≤ 0; jog vagy adat híján nem renderel semmit. --- */}
      <AnyagTarolo compact />

      {/* --- Napi csempék (operátornak elrejtve — elrendezés, nem védelem) --- */}
      {!operator && today !== undefined && (
        <div className="grid grid-cols-2 gap-[10px] sm:grid-cols-4">
          {(
            [
              ['Mai lövés', today.shots],
              ['Mai darab', today.produced],
              ['Mai selejt', today.defects],
              ['Aktív gép', today.activeMachines],
            ] as const
          ).map(([cimke, ertek]) => (
            <div key={cimke} className="rounded-[var(--radius-lg)] border border-border bg-surface px-4 py-3">
              <p className="text-[12px] text-fg-2">{cimke}</p>
              <p className="num text-[22px] font-semibold">{formatHuSzam(ertek)}</p>
            </div>
          ))}
        </div>
      )}

      {/* --- Hiányzó-műszak banner --- */}
      {osszHiany > 0 && (
        <div className="flex items-center gap-3 rounded-[10px] bg-warn-soft px-4 py-3 text-[13.5px] text-warn">
          <span className="font-semibold">{osszHiany} hiányzó műszak</span>
          <span>az elmúlt munkanapokon — a kártyákon jelölve, onnan gyorsan rögzíthető.</span>
        </div>
      )}

      {/* --- Kereső + szekció-szűrő --- */}
      <div className="flex flex-wrap items-center gap-[10px]">
        <input
          value={nezet.q}
          onChange={(e) => nezetValt({ ...nezet, q: e.target.value })}
          placeholder="Keresés: termék, vevő, rendelésszám…"
          className={`${FLD} w-[280px]`}
        />
        {ELO_SZEKCIOK.map((s) => {
          const aktiv = nezet.szekciok.length === 0 || nezet.szekciok.includes(s)
          return (
            <button
              key={s}
              type="button"
              onClick={() => {
                const kovetkezo = nezet.szekciok.includes(s)
                  ? nezet.szekciok.filter((x) => x !== s)
                  : [...nezet.szekciok, s]
                nezetValt({ ...nezet, szekciok: kovetkezo })
              }}
              className={`pp-status inline-flex min-h-[var(--field)] items-center gap-[6px] rounded-full border px-[11px] py-[4px] text-[12.5px] font-medium ${
                aktiv ? 'border-border-2' : 'border-border opacity-45'
              }`}
              data-status={s}
            >
              {s}
              <span className="num">{szekciok[s].length}</span>
            </button>
          )
        })}
      </div>

      {/* --- Szekciók --- */}
      {attekintes.isPending ? (
        <p className="text-fg-2">Betöltés…</p>
      ) : attekintes.error ? (
        <p className="text-bad">
          Az élő gyártás nem tölthető be.{' '}
          <button type="button" onClick={() => void attekintes.refetch()} className="font-medium underline">
            Újrapróbálom
          </button>
        </p>
      ) : (
        lathatoSzekciok.map((szekcio) => (
          <SzekcioBlokk
            key={szekcio}
            szekcio={szekcio}
            rendelesek={szekciok[szekcio]}
            nyitottId={nyitottId}
            setNyitottId={setNyitottId}
            hianyok={hianyok}
            muszakokRendelesenkent={muszakokRendelesenkent}
            irhat={irhat}
            admin={admin}
            onMuszak={(rendeles, elotoltes) => setMuszakCel({ rendeles, elotoltes })}
            onSelejt={setSelejtCel}
            onStatusz={(rendeles, status) => {
              if (status === 'Gyártásban') inditas(rendeles)
              else statuszValtas.mutate({ rendeles, status })
            }}
            onSzerkeszt={setSzerkesztett}
            onTorol={(m) => {
              if (window.confirm('Biztosan törlöd a műszakot? A készlet-mozgás visszakönyvelődik.')) {
                muszakTorles.mutate(m.id)
              }
            }}
          />
        ))
      )}

      {/* --- Dialógusok --- */}
      {muszakCel !== null && (
        <MuszakDialog
          open
          onClose={() => setMuszakCel(null)}
          rendeles={muszakCel.rendeles}
          muszakok={muszakokRendelesenkent.get(muszakCel.rendeles.id) ?? []}
          gepek={gepek.data?.items ?? []}
          elotoltes={muszakCel.elotoltes}
          onSaved={(valasz) => mentesUtan(muszakCel.rendeles, valasz)}
        />
      )}
      {selejtCel !== null && (
        <SelejtDialog open onClose={() => setSelejtCel(null)} rendeles={selejtCel} />
      )}

      {/* --- Kész-felajánlás (56. döntés: a Kész-hez ember kell) --- */}
      {keszAjanlat !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-[400px] rounded-[var(--radius-lg)] border border-border bg-surface p-5">
            <h2 className="font-serif text-[18px] font-semibold">Rendelés elkészült!</h2>
            <p className="mt-2 text-[14px] text-fg-2">
              A(z) <span className="font-medium text-fg">{keszAjanlat.orderNumber || keszAjanlat.productName}</span>{' '}
              rendelés elérte a rendelt mennyiséget (
              <span className="num">
                {formatHuSzam(keszAjanlat.producedTotal - keszAjanlat.defectsTotal)}
              </span>{' '}
              / <span className="num">{formatHuSzam(keszAjanlat.amountPc)}</span> db
              {keszAjanlat.defectsTotal > 0 && (
                <>
                  {' '}
                  jó darab — {formatHuSzam(keszAjanlat.producedTotal)} gyártott,{' '}
                  {formatHuSzam(keszAjanlat.defectsTotal)} selejt
                </>
              )}
              ). Átváltjuk Kész-re?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setKeszAjanlatId(null)}
                className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-border-2 px-[13px] text-[13px]"
              >
                Még nem
              </button>
              <button
                type="button"
                disabled={statuszValtas.isPending}
                onClick={() => {
                  statuszValtas.mutate({ rendeles: keszAjanlat, status: 'Kész' })
                  setKeszAjanlatId(null)
                }}
                className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-brand bg-brand px-[13px] text-[13px] font-medium text-brand-fg"
              >
                Kész-re váltás
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- Indítás — a rendelés nem első a gépi sorban (4. feladat) --- */}
      {inditasCel !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-border bg-surface p-5">
            <h2 className="font-serif text-[18px] font-semibold">Nem első a gépi sorban</h2>
            <p className="mt-2 text-[14px] text-fg-2">
              A(z){' '}
              <span className="font-medium text-fg">
                {inditasCel.orderNumber || inditasCel.productName}
              </span>{' '}
              rendelés előtt más rendelés áll a gép tervezett sorrendjében. Hogyan indítsuk?
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setInditasCel(null)}
                className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-border-2 px-[13px] text-[13px]"
              >
                Mégse
              </button>
              <button
                type="button"
                disabled={statuszValtas.isPending}
                onClick={() => {
                  statuszValtas.mutate({ rendeles: inditasCel, status: 'Gyártásban' })
                  setInditasCel(null)
                }}
                className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-border-2 px-[13px] text-[13px]"
              >
                Indítás (sorrend marad)
              </button>
              <button
                type="button"
                disabled={statuszValtas.isPending || gepiSorElore.isPending}
                onClick={() => {
                  const cel = inditasCel
                  setInditasCel(null)
                  void gepiSorElore
                    .mutateAsync(cel)
                    .then(() => statuszValtas.mutate({ rendeles: cel, status: 'Gyártásban' }))
                    // Bukott reorder: a globális mutation-hibakezelő toastol,
                    // az indítás ilyenkor elmarad (a sorrend nem hazudhat).
                    .catch(() => undefined)
                }}
                className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-brand bg-brand px-[13px] text-[13px] font-medium text-brand-fg"
              >
                Élre + Indítás
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- Műszak szerkesztése (számláló-javítás) --- */}
      {szerkesztett !== null && (
        <MuszakSzerkeszto
          muszak={szerkesztett}
          onClose={() => setSzerkesztett(null)}
          onMentes={(patch) => {
            muszakJavitas.mutate({ alap: szerkesztett, patch })
            setSzerkesztett(null)
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Szekció + kártya
// ---------------------------------------------------------------------------

interface SzekcioBlokkProps {
  szekcio: EloSzekcio
  rendelesek: GyartasRendeles[]
  nyitottId: string | null
  setNyitottId: (id: string | null) => void
  hianyok: Map<string, Array<{ date: string; shift: ShiftPeriod }>>
  muszakokRendelesenkent: Map<string, MuszakSor[]>
  irhat: boolean
  admin: boolean
  onMuszak: (r: GyartasRendeles, elotoltes: { date: string; shift: ShiftPeriod } | null) => void
  onSelejt: (r: GyartasRendeles) => void
  onStatusz: (r: GyartasRendeles, status: 'Gyártásban' | 'Szünetel' | 'Kész') => void
  onSzerkeszt: (m: MuszakSor) => void
  onTorol: (m: MuszakSor) => void
}

function SzekcioBlokk(props: SzekcioBlokkProps): ReactElement | null {
  const { szekcio, rendelesek } = props
  if (rendelesek.length === 0) return null
  return (
    <section className="flex flex-col gap-[10px]">
      <h2 className="pp-status flex items-center gap-2 font-serif text-[17px] font-semibold" data-status={szekcio}>
        {szekcio}
        <span className="num rounded-full bg-panel px-[8px] py-[1px] text-[12px] font-medium text-fg-2">
          {rendelesek.length}
        </span>
      </h2>
      <div className="grid gap-[10px] lg:grid-cols-2">
        {rendelesek.map((r) => (
          <RendelesKartya key={r.id} rendeles={r} {...props} />
        ))}
      </div>
    </section>
  )
}

function RendelesKartya(props: SzekcioBlokkProps & { rendeles: GyartasRendeles }): ReactElement {
  const { rendeles: r, nyitottId, setNyitottId, hianyok, muszakokRendelesenkent, irhat, admin } = props
  const nyitott = nyitottId === r.id
  const surgosseg = deadlineUrgency(r.requiredDate)
  // A haladás a JÓ darabból (bruttó − selejt): a selejt a készletből már le
  // van vonva, tehát a bruttó szám elkészültnek mutatná a hiányos rendelést.
  const jodarab = Math.max(0, r.producedTotal - r.defectsTotal)
  const haladas = r.amountPc > 0 ? Math.min(100, (jodarab / r.amountPc) * 100) : 0
  const hiany = hianyok.get(r.id) ?? []
  const sorok = muszakokRendelesenkent.get(r.id) ?? []

  return (
    <article
      className={`rounded-[var(--radius-lg)] border border-border border-l-4 bg-surface ${URGENCIA_SZEGELY[surgosseg]}`}
    >
      <button
        type="button"
        onClick={() => setNyitottId(nyitott ? null : r.id)}
        className="flex w-full flex-col gap-[6px] px-[18px] py-[14px] text-left"
      >
        {/* Nagy terméknév — műhelyi olvashatóság. */}
        <span className="font-serif text-[46px] font-semibold leading-[1.05]">
          {r.productName || r.orderNumber || '(névtelen)'}
        </span>
        <span className="text-[13.5px] text-fg-2">
          {r.customerName} · {r.orderNumber || r.ownOrderNumber || '—'}
          {r.designation !== '' ? ` · ${r.designation}` : ''}
        </span>
        <span className="flex h-[7px] overflow-hidden rounded-full bg-panel-2" role="img" aria-label={`Haladás ${Math.round(haladas)}%`}>
          <span className="bg-brand" style={{ width: `${haladas}%` }} />
        </span>
        <span className="flex flex-wrap items-center gap-x-3 text-[13px] text-fg-2">
          <span>
            <span className="num text-fg">{formatHuSzam(jodarab)}</span> /{' '}
            <span className="num">{formatHuSzam(r.amountPc)}</span> db{' '}
            (<span className="num">{Math.round(haladas)}%</span>)
          </span>
          {r.defectsTotal > 0 && (
            <span className="text-fg-2">
              <span className="num">{formatHuSzam(r.producedTotal)}</span> gyártott ·{' '}
              <span className="num">{formatHuSzam(r.defectsTotal)}</span> selejt
            </span>
          )}
          <span>
            <span className="num">{formatHuSzam(r.shiftCount)}</span> műszak ·{' '}
            <span className="num">{formatHuSzam(r.totalShots)}</span> lövés
          </span>
          {r.requiredDate !== '' && (
            <span className={surgosseg === 'late' || surgosseg === 'urgent' ? 'font-medium text-bad' : ''}>
              Határidő: <span className="num">{datumMegjelenit(r.requiredDate)}</span>
            </span>
          )}
          {hiany.length > 0 && (
            <span className="rounded-full bg-warn-soft px-[8px] py-[2px] text-[12px] font-semibold text-warn">
              {hiany.length} hiányzó műszak
            </span>
          )}
        </span>
      </button>

      {nyitott && (
        <div className="flex flex-col gap-[12px] border-t border-border px-[18px] py-[14px]">
          {irhat && (
            <div className="flex flex-wrap gap-2">
              {/* ELŐTÖLTÉS NÉLKÜL, SZÁNDÉKOSAN: a dialógus így a MAI napra és az
                  ÉPPEN FUTÓ műszakra áll (`MuszakDialog`).

                  AMI ELŐTTE TÖRTÉNT: ez a gomb `hiany[0]`-t adta át, és a
                  `missingShifts` a legrégebbi hiányt adja ELSŐKÉNT (növekvő
                  sorrendben gyűjt, a mai napot pedig sosem jelöli hiánynak).
                  Vagyis amint egy gyártásban lévő rendelésben volt EGY lyuk,
                  az aznapi rögzítés csendben a lyuk napjára nyílt — akár több
                  napot visszamenőleg. A kezelő a mai műszakot írta be, a dátum
                  viszont a régi napot mutatta, és a hiba csak a lövésszám-
                  különbségeknél derült ki, utólag.

                  A pótlás nem tűnt el, csak külön gombot kapott, ami KIÍRJA,
                  melyik napot fogja pótolni. Egy gomb nem szolgálhat két célt
                  úgy, hogy közben elhallgatja, melyiket teszi. */}
              <button type="button" onClick={() => props.onMuszak(r, null)} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-brand bg-brand px-[13px] text-[13px] font-medium text-brand-fg">
                Műszak rögzítése
              </button>
              {hiany[0] && (
                <button type="button" onClick={() => props.onMuszak(r, hiany[0] ?? null)} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-warn px-[13px] text-[13px] text-warn">
                  Hiányzó pótlása — {datumMegjelenit(hiany[0].date)} {muszakFelirat(hiany[0].shift)}
                </button>
              )}
              <button type="button" onClick={() => props.onSelejt(r)} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-border-2 px-[13px] text-[13px]">
                Selejt
              </button>
              {(r.status === 'Felvéve' || r.status === 'Szünetel') && (
                <button type="button" onClick={() => props.onStatusz(r, 'Gyártásban')} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-ok px-[13px] text-[13px] text-ok">
                  Indítás
                </button>
              )}
              {r.status === 'Gyártásban' && (
                <>
                  <button type="button" onClick={() => props.onStatusz(r, 'Szünetel')} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-warn px-[13px] text-[13px] text-warn">
                    Szünetelés
                  </button>
                  <button type="button" onClick={() => props.onStatusz(r, 'Kész')} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-border-2 px-[13px] text-[13px]">
                    Gyártás Kész
                  </button>
                </>
              )}
            </div>
          )}

          {/* Műszaklista — a gép-nélküli régi műszak „—"-sal. */}
          {sorok.length === 0 ? (
            <p className="text-[13px] text-fg-2">Még nincs rögzített műszak.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="text-left text-[11.5px] uppercase tracking-[0.05em] text-fg-2">
                    <th className="py-1 pr-3">Nap</th>
                    <th className="py-1 pr-3">Műszak</th>
                    <th className="py-1 pr-3">Gép</th>
                    <th className="py-1 pr-3 text-right">Lövés</th>
                    <th className="py-1 pr-3 text-right">Darab</th>
                    <th className="py-1" />
                  </tr>
                </thead>
                <tbody>
                  {sorok.map((m) => (
                    <tr key={m.id} className="border-t border-border">
                      <td className="num py-[6px] pr-3">{datumMegjelenit(m.date)}</td>
                      <td className="py-[6px] pr-3">{muszakFelirat(m.shift)}</td>
                      <td className="py-[6px] pr-3">{m.machineName || '—'}</td>
                      <td className="num py-[6px] pr-3 text-right">{formatHuSzam(m.shotsCount)}</td>
                      <td className="num py-[6px] pr-3 text-right">{formatHuSzam(m.producedQuantity)}</td>
                      <td className="py-[6px] text-right">
                        {irhat && (
                          <button type="button" onClick={() => props.onSzerkeszt(m)} className="inline-flex min-h-[var(--field)] items-center px-2 text-[12.5px] font-medium underline">
                            Javít
                          </button>
                        )}
                        {admin && (
                          <button type="button" onClick={() => props.onTorol(m)} className="ml-2 inline-flex min-h-[var(--field)] items-center px-2 text-[12.5px] font-medium text-bad underline">
                            Töröl
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </article>
  )
}

// ---------------------------------------------------------------------------
// Műszak-javítás (számláló-korrekció) — a készlet a szerveren deltával mozdul.
// ---------------------------------------------------------------------------

function MuszakSzerkeszto({
  muszak,
  onClose,
  onMentes,
}: {
  muszak: MuszakSor
  onClose: () => void
  onMentes: (patch: Record<string, unknown>) => void
}): ReactElement {
  const [loves, setLoves] = useState(String(muszak.shotsCount))
  const [veg, setVeg] = useState(muszak.endShotsAbsolute != null ? String(muszak.endShotsAbsolute) : '')
  const [megjegyzes, setMegjegyzes] = useState(muszak.notes)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-[380px] rounded-[var(--radius-lg)] border border-border bg-surface p-5">
        <h2 className="font-serif text-[17px] font-semibold">
          Műszak javítása — {datumMegjelenit(muszak.date)} {muszakFelirat(muszak.shift)}
        </h2>
        <div className="mt-3 flex flex-col gap-[10px]">
          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Lövésszám</span>
            <input
              inputMode="numeric"
              value={loves}
              onChange={(e) => setLoves(e.target.value.replace(/\D/g, ''))}
              className={`${FLD} num`}
            />
          </label>
          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Vég számláló (nem kötelező)</span>
            <input
              inputMode="numeric"
              value={veg}
              onChange={(e) => setVeg(e.target.value.replace(/\D/g, ''))}
              className={`${FLD} num`}
            />
          </label>
          <label className="flex flex-col gap-[5px]">
            <span className="text-[12px] font-medium text-fg-2">Megjegyzés</span>
            <input value={megjegyzes} maxLength={2000} onChange={(e) => setMegjegyzes(e.target.value)} className={FLD} />
          </label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-border-2 px-[13px] text-[13px]">
            Mégse
          </button>
          <button
            type="button"
            onClick={() =>
              onMentes({
                shotsCount: Number(loves || 0),
                endShotsAbsolute: veg === '' ? null : Number(veg),
                notes: megjegyzes,
              })
            }
            className="inline-flex h-[var(--btn)] items-center rounded-[9px] border border-brand bg-brand px-[13px] text-[13px] font-medium text-brand-fg"
          >
            Mentés
          </button>
        </div>
      </div>
    </div>
  )
}
