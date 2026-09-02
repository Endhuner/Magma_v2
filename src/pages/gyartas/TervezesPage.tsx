/**
 * `/gyartas/tervezes` — Gyártástervezés drag&drop gépkártyákkal (9. terv
 * 4. feladat). A kézi sorrend ITT a modul lényege — az 54. döntés kézi-pos
 * tilalma a kereskedelmi listákra vonatkozik, nem ütközik.
 *
 * SZABÁLYOK:
 *  - Drag&drop natív HTML5-tel (draggable + dragover/drop) — nincs külső
 *    könyvtár. Kártyák közt áthelyezés = POST (a célgép sorának végére),
 *    kártyán belül sorrendezés = PUT reorder a TELJES tömbbel.
 *  - Megfigyelő mód (58. döntés): `production-planning: write` nélkül a drag
 *    inaktív, és a felület KI IS MONDJA — az operátor alapból ezt látja.
 *    A szerver a mutációkat ettől függetlenül 403-mal védi.
 *  - Gépenkénti összesítő: össz tervezett óra + műszakszám (óra/8 felfelé —
 *    a 8 órás műszak beégetett, mint a v3-ban).
 *  - A napló append-only, gépenként az utolsó 50 sor.
 *  - A látható gépek kiválasztása eszközönként mentve (52. döntés mintája).
 */
import { useMemo, useState, type ReactElement } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCanWrite } from '@/lib/permissions'
import { keys, useList } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'

// ---------------------------------------------------------------------------
// Szerver-alakok — apps/api/src/routes/planning.ts
// ---------------------------------------------------------------------------

interface TervSor {
  id: string
  machineId: string
  orderId: string
  position: number
  orderNumber: string
  ownOrderNumber: string
  productName: string
  designation: string
  customerName: string
  amountPc: number | null
  requiredDate: string
  plannedProductionHours: number | null
  status: string | null
  machineName: string
}

interface Gep {
  id: string
  name: string
  photoUrl: string
}

interface NaploSor {
  id: string
  machineId: string
  orderId: string
  action: 'assigned' | 'removed' | 'moved'
  productName: string
  ownOrderNumber: string
  fromMachineId: string
  userName: string
  timestamp: string
}

interface AttekintoRendeles {
  id: string
  orderNumber: string
  ownOrderNumber: string
  status: string
  requiredDate: string
  amountPc: number
  productName: string
  customerName: string
  plannedProductionHours: number | null
}

/** Amit épp húzunk: rendelés + honnan (gép id, vagy null = a táblából). */
interface Huzott {
  orderId: string
  from: string | null
}

// ---------------------------------------------------------------------------
// Látható gépek — eszközönként mentve (52. döntés mintája)
// ---------------------------------------------------------------------------

const GEPEK_KULCS = 'pp-tervezes-gepek'

/** A mentett gép-id lista; ÜRES = minden gép látszik. */
function gepNezetOlvas(): string[] {
  try {
    const nyers: unknown = JSON.parse(localStorage.getItem(GEPEK_KULCS) ?? '[]')
    return Array.isArray(nyers) ? nyers.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function gepNezetIr(ids: string[]): void {
  try {
    localStorage.setItem(GEPEK_KULCS, JSON.stringify(ids))
  } catch {
    // Letiltott tárhely — az oldal működik, csak nem emlékszik.
  }
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

/** A tervezendő (nem lezárt) státuszok — a Kész már nem tervezendő. */
const TERVEZENDO = ['Felvéve', 'Gyártásban', 'Szünetel'] as const

const MUSZAK_ORA = 8 // beégetett, mint a v3-ban (elfogadott feltételezés)

export function TervezesPage(): ReactElement {
  const irhat = useCanWrite('production-planning')

  const tervek = useList<TervSor>('machine-planning')
  // A gép-törzs lista a fotókhoz és az üres gépekhez; ha a szerepnek nincs
  // `machines: read`-je (megtekintő!), a kártyák a hozzárendelések joinolt
  // gépnevéből épülnek — a nézet attól még él.
  const gepekQ = useList<Gep>('machines', { limit: 100 })
  const attekintes = useQuery({
    queryKey: [...keys.resource('production-overview'), 'lista'],
    queryFn: () =>
      apiFetch<{ orders: AttekintoRendeles[] }>('/production/overview'),
  })

  const [huzott, setHuzott] = useState<Huzott | null>(null)
  const [rejtettGepek, setRejtettGepek] = useState<string[]>(() => gepNezetOlvas())
  const [nyitottNaplo, setNyitottNaplo] = useState<string | null>(null)

  const sorok = tervek.data?.items ?? []

  // Gép-lista: a törzsből, vagy (403 esetén) a hozzárendelésekből származtatva.
  const gepek: Gep[] = useMemo(() => {
    if (gepekQ.data !== undefined) return gepekQ.data.items
    const map = new Map<string, Gep>()
    for (const s of sorok) {
      if (!map.has(s.machineId))
        map.set(s.machineId, { id: s.machineId, name: s.machineName || s.machineId, photoUrl: '' })
    }
    return [...map.values()]
  }, [gepekQ.data, sorok])

  const gepNevek = useMemo(() => new Map(gepek.map((g) => [g.id, g.name])), [gepek])

  const sorokGepenkent = useMemo(() => {
    const map = new Map<string, TervSor[]>()
    for (const s of [...sorok].sort((a, b) => a.position - b.position)) {
      const bucket = map.get(s.machineId)
      if (bucket) bucket.push(s)
      else map.set(s.machineId, [s])
    }
    return map
  }, [sorok])

  // Nem hozzárendelt rendelések: az élő hármas (Felvéve·Gyártásban·Szünetel)
  // gép nélküli sorai.
  const hozzarendelt = useMemo(() => new Set(sorok.map((s) => s.orderId)), [sorok])
  const nemHozzarendelt = (attekintes.data?.orders ?? []).filter(
    (o) => (TERVEZENDO as readonly string[]).includes(o.status) && !hozzarendelt.has(o.id),
  )

  // --- Mutációk ----------------------------------------------------------
  const frissit = (): void => {
    void queryClient.invalidateQueries({ queryKey: keys.resource('machine-planning') })
    void queryClient.invalidateQueries({ queryKey: keys.resource('machine-planning-log') })
  }

  const hozzarendel = useMutation({
    mutationFn: (vars: { orderId: string; machineId: string }) =>
      apiFetch('/machine-planning', { method: 'POST', body: vars }),
    onSuccess: () => toast.success('Gépre osztva.'),
    onSettled: frissit,
  })

  const atrendez = useMutation({
    mutationFn: (vars: { machineId: string; orderedIds: string[] }) =>
      apiFetch('/machine-planning/reorder', { method: 'PUT', body: vars }),
    onSettled: frissit,
  })

  const levesz = useMutation({
    mutationFn: (orderId: string) =>
      apiFetch<void>(`/machine-planning/order/${orderId}`, { method: 'DELETE' }),
    onSuccess: () => toast.success('Levéve a gépről.'),
    onSettled: frissit,
  })

  // --- Drag&drop kezelők -------------------------------------------------
  const dobasGepre = (machineId: string): void => {
    if (huzott === null) return
    if (huzott.from !== machineId) hozzarendel.mutate({ orderId: huzott.orderId, machineId })
    setHuzott(null)
  }

  /** Gépen belüli sorrendezés: a húzott sor a cél-sor ELÉ kerül. */
  const dobasSorra = (machineId: string, celOrderId: string): void => {
    if (huzott === null) return
    if (huzott.from !== machineId) {
      // Másik gépről / a táblából: a sor végére kerül (POST), a finomhangolás
      // egy második húzás.
      dobasGepre(machineId)
      return
    }
    if (huzott.orderId !== celOrderId) {
      const ids = (sorokGepenkent.get(machineId) ?? [])
        .map((s) => s.orderId)
        .filter((id) => id !== huzott.orderId)
      ids.splice(ids.indexOf(celOrderId), 0, huzott.orderId)
      atrendez.mutate({ machineId, orderedIds: ids })
    }
    setHuzott(null)
  }

  const lathatoGepek = gepek.filter((g) => !rejtettGepek.includes(g.id))

  return (
    <div className="flex flex-col gap-[14px]">
      {/* --- Megfigyelő mód (58. döntés) — a felület kimondja --- */}
      {!irhat && (
        <div className="rounded-[10px] bg-panel px-4 py-3 text-[13.5px] text-fg-2">
          <span className="font-semibold text-fg">Megfigyelő mód</span> — a gépsorrendet csak
          olvashatod, a húzás inaktív. Az írást a jogosultság-mátrix{' '}
          <span className="font-medium">Gyártástervezés</span> sora nyithatja meg.
        </div>
      )}

      {/* --- Gép-szűrő chipek (eszközönként mentve) --- */}
      {gepek.length > 1 && (
        <div className="flex flex-wrap items-center gap-[8px]">
          <span className="text-[12.5px] text-fg-2">Gépek:</span>
          {gepek.map((g) => {
            const latszik = !rejtettGepek.includes(g.id)
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  const uj = latszik
                    ? [...rejtettGepek, g.id]
                    : rejtettGepek.filter((id) => id !== g.id)
                  setRejtettGepek(uj)
                  gepNezetIr(uj)
                }}
                className={`rounded-full border px-[11px] py-[4px] text-[12.5px] font-medium ${
                  latszik ? 'border-border-2' : 'border-border opacity-45'
                }`}
              >
                {g.name}
              </button>
            )
          })}
        </div>
      )}

      {/* --- Gépkártyák --- */}
      {tervek.isPending ? (
        <p className="text-fg-2">Betöltés…</p>
      ) : tervek.error ? (
        <p className="text-bad">
          A gyártástervezés nem tölthető be.{' '}
          <button type="button" onClick={() => void tervek.refetch()} className="font-medium underline">
            Újrapróbálom
          </button>
        </p>
      ) : (
        <div className="grid gap-[12px] lg:grid-cols-2">
          {lathatoGepek.map((gep) => (
            <GepKartya
              key={gep.id}
              gep={gep}
              sorok={sorokGepenkent.get(gep.id) ?? []}
              irhat={irhat}
              huzott={huzott}
              setHuzott={setHuzott}
              onDobasGepre={() => dobasGepre(gep.id)}
              onDobasSorra={(orderId) => dobasSorra(gep.id, orderId)}
              onLevesz={(orderId) => {
                if (window.confirm('Levegyük a rendelést a gépről?')) levesz.mutate(orderId)
              }}
              naploNyitva={nyitottNaplo === gep.id}
              onNaplo={() => setNyitottNaplo(nyitottNaplo === gep.id ? null : gep.id)}
              gepNevek={gepNevek}
            />
          ))}
        </div>
      )}

      {/* --- Nem hozzárendelt rendelések --- */}
      <NemHozzarendeltTabla
        rendelesek={nemHozzarendelt}
        betoltes={attekintes.isPending}
        hiba={attekintes.error}
        irhat={irhat}
        setHuzott={setHuzott}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Gépkártya
// ---------------------------------------------------------------------------

interface GepKartyaProps {
  gep: Gep
  sorok: TervSor[]
  irhat: boolean
  huzott: Huzott | null
  setHuzott: (h: Huzott | null) => void
  onDobasGepre: () => void
  onDobasSorra: (celOrderId: string) => void
  onLevesz: (orderId: string) => void
  naploNyitva: boolean
  onNaplo: () => void
  gepNevek: Map<string, string>
}

function GepKartya(props: GepKartyaProps): ReactElement {
  const { gep, sorok, irhat, huzott } = props
  const osszOra = sorok.reduce((s, r) => s + (r.plannedProductionHours ?? 0), 0)
  const muszakSzam = Math.ceil(osszOra / MUSZAK_ORA)
  const celpont = huzott !== null && huzott.from !== gep.id

  return (
    <section
      className={`flex flex-col rounded-[var(--radius-lg)] border bg-surface ${
        celpont ? 'border-brand' : 'border-border'
      }`}
      onDragOver={(e) => {
        if (irhat && huzott !== null) e.preventDefault()
      }}
      onDrop={(e) => {
        e.preventDefault()
        props.onDobasGepre()
      }}
    >
      <header className="flex items-center gap-3 border-b border-border px-[16px] py-[12px]">
        {gep.photoUrl !== '' && (
          <img src={gep.photoUrl} alt="" className="h-[42px] w-[42px] rounded-[8px] object-cover" />
        )}
        <div className="flex-1">
          <h2 className="font-serif text-[18px] font-semibold">{gep.name}</h2>
          <p className="text-[12.5px] text-fg-2">
            <span className="num">{sorok.length}</span> rendelés ·{' '}
            <span className="num">{osszOra}</span> óra ·{' '}
            <span className="num">{muszakSzam}</span> műszak
          </p>
        </div>
        <button
          type="button"
          onClick={props.onNaplo}
          className="rounded-[8px] border border-border-2 px-[10px] py-[4px] text-[12.5px]"
        >
          Napló
        </button>
      </header>

      {sorok.length === 0 ? (
        <p className="px-[16px] py-[14px] text-[13px] text-fg-2">
          Nincs rendelés a gépen{irhat ? ' — húzz ide egyet' : ''}.
        </p>
      ) : (
        <ul className="flex flex-col">
          {sorok.map((s) => (
            <li
              key={s.id}
              draggable={irhat}
              onDragStart={() => props.setHuzott({ orderId: s.orderId, from: gep.id })}
              // Megszakított húzás (Esc, mellédobás) után ne ragadjon be a
              // célpont-kiemelés.
              onDragEnd={() => props.setHuzott(null)}
              onDragOver={(e) => {
                if (irhat && huzott !== null) {
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                props.onDobasSorra(s.orderId)
              }}
              className={`flex items-center gap-3 border-t border-border px-[16px] py-[9px] first:border-t-0 ${
                irhat ? 'cursor-grab' : ''
              }`}
            >
              <span className="num w-[20px] text-[12px] text-fg-2">{s.position + 1}.</span>
              <span className="flex-1">
                <span className="block text-[14px] font-medium">
                  {s.productName || s.orderNumber || s.orderId}
                </span>
                <span className="block text-[12.5px] text-fg-2">
                  {s.customerName}
                  {s.orderNumber !== '' ? ` · ${s.orderNumber}` : ''}
                  {s.amountPc !== null ? ` · ${s.amountPc} db` : ''}
                  {s.requiredDate !== '' ? ` · ${s.requiredDate}` : ''}
                  {s.plannedProductionHours !== null ? ` · ${s.plannedProductionHours} óra` : ''}
                </span>
              </span>
              {irhat && (
                <button
                  type="button"
                  onClick={() => props.onLevesz(s.orderId)}
                  aria-label="Levétel a gépről"
                  className="rounded-[6px] px-[8px] py-[2px] text-[13px] text-fg-2 hover:text-bad"
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {props.naploNyitva && <NaploPanel machineId={gep.id} gepNevek={props.gepNevek} />}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Napló-panel — append-only, az utolsó 50 sor
// ---------------------------------------------------------------------------

function naploSzoveg(sor: NaploSor, gepNevek: Map<string, string>): string {
  const rendeles = sor.productName || sor.ownOrderNumber || sor.orderId
  if (sor.action === 'assigned') return `${rendeles} felkerült`
  if (sor.action === 'removed') return `${rendeles} lekerült`
  const honnan = gepNevek.get(sor.fromMachineId) ?? sor.fromMachineId
  return `${rendeles} áthelyezve (${honnan})`
}

function NaploPanel({
  machineId,
  gepNevek,
}: {
  machineId: string
  gepNevek: Map<string, string>
}): ReactElement {
  const naplo = useQuery({
    queryKey: [...keys.resource('machine-planning-log'), 'list', machineId],
    queryFn: () =>
      apiFetch<{ items: NaploSor[] }>(`/machine-planning-log?machineId=${machineId}&limit=50`),
  })

  return (
    <div className="border-t border-border bg-panel px-[16px] py-[10px]">
      {naplo.isPending ? (
        <p className="text-[12.5px] text-fg-2">Betöltés…</p>
      ) : naplo.error ? (
        <p className="text-[12.5px] text-bad">A napló nem tölthető be.</p>
      ) : naplo.data.items.length === 0 ? (
        <p className="text-[12.5px] text-fg-2">Még nincs tervezési esemény ezen a gépen.</p>
      ) : (
        <ul className="flex max-h-[220px] flex-col gap-[4px] overflow-y-auto">
          {naplo.data.items.map((sor) => (
            <li key={sor.id} className="text-[12.5px] text-fg-2">
              <span className="num">{formatHuDateTime(sor.timestamp)}</span> —{' '}
              <span className="text-fg">{naploSzoveg(sor, gepNevek)}</span>
              {sor.userName !== '' ? ` — ${sor.userName}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Nem hozzárendelt rendelések táblája
// ---------------------------------------------------------------------------

type RendezesMezo = 'productName' | 'customerName' | 'amountPc' | 'requiredDate'

function NemHozzarendeltTabla({
  rendelesek,
  betoltes,
  hiba,
  irhat,
  setHuzott,
}: {
  rendelesek: AttekintoRendeles[]
  betoltes: boolean
  hiba: unknown
  irhat: boolean
  setHuzott: (h: Huzott | null) => void
}): ReactElement {
  const [rendezes, setRendezes] = useState<{ mezo: RendezesMezo; csokkeno: boolean }>({
    mezo: 'requiredDate',
    csokkeno: false,
  })

  const rendezett = useMemo(() => {
    const jel = rendezes.csokkeno ? -1 : 1
    return [...rendelesek].sort((a, b) => {
      const x = a[rendezes.mezo] ?? ''
      const y = b[rendezes.mezo] ?? ''
      return x < y ? -jel : x > y ? jel : 0
    })
  }, [rendelesek, rendezes])

  const fejlec = (mezo: RendezesMezo, cimke: string): ReactElement => (
    <th className="h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2">
      <button
        type="button"
        onClick={() =>
          setRendezes((r) => ({ mezo, csokkeno: r.mezo === mezo ? !r.csokkeno : false }))
        }
        className="uppercase"
      >
        {cimke}
        {rendezes.mezo === mezo ? (rendezes.csokkeno ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  )

  return (
    <section className="flex flex-col gap-[8px]">
      <h2 className="font-serif text-[17px] font-semibold">
        Nem hozzárendelt rendelések{' '}
        <span className="num rounded-full bg-panel px-[8px] py-[1px] text-[12px] font-medium text-fg-2">
          {rendelesek.length}
        </span>
      </h2>
      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {fejlec('productName', 'Termék')}
              {fejlec('customerName', 'Vevő')}
              <th className="h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2">
                Rendelésszám
              </th>
              {fejlec('amountPc', 'Mennyiség')}
              {fejlec('requiredDate', 'Határidő')}
              <th className="h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2">
                Terv. óra
              </th>
            </tr>
          </thead>
          <tbody>
            {betoltes ? (
              <tr>
                <td colSpan={6} className="border-t border-border px-[14px] py-[10px] text-[13px] text-fg-2">
                  Betöltés…
                </td>
              </tr>
            ) : hiba ? (
              <tr>
                <td colSpan={6} className="border-t border-border px-[14px] py-[10px] text-[13px] text-bad">
                  A rendelés-lista nem tölthető be.
                </td>
              </tr>
            ) : rendezett.length === 0 ? (
              <tr>
                <td colSpan={6} className="border-t border-border px-[14px] py-[10px] text-[13px] text-fg-2">
                  Minden élő rendelés gépre van osztva.
                </td>
              </tr>
            ) : (
              rendezett.map((r) => (
                <tr
                  key={r.id}
                  draggable={irhat}
                  onDragStart={() => setHuzott({ orderId: r.id, from: null })}
                  // Megszakított húzás után ne ragadjon be a célpont-kiemelés.
                  onDragEnd={() => setHuzott(null)}
                  className={`border-t border-border ${irhat ? 'cursor-grab' : ''}`}
                >
                  <td className="px-[14px] py-[8px] text-[13.5px] font-medium">{r.productName || r.orderNumber}</td>
                  <td className="px-[14px] py-[8px] text-[13px]">{r.customerName}</td>
                  <td className="px-[14px] py-[8px] text-[13px]">{r.orderNumber || r.ownOrderNumber || '—'}</td>
                  <td className="num px-[14px] py-[8px] text-[13px]">{r.amountPc}</td>
                  <td className="num px-[14px] py-[8px] text-[13px]">{r.requiredDate || '—'}</td>
                  <td className="num px-[14px] py-[8px] text-[13px]">
                    {r.plannedProductionHours ?? '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {irhat && rendelesek.length > 0 && (
        <p className="text-[12.5px] text-fg-2">Húzd a sort egy gépkártyára a beosztáshoz.</p>
      )}
    </section>
  )
}
