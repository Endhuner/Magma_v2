/**
 * `/beallitasok/munkanaptar` — Munkanaptár és jelenlét-beállítások.
 *
 * A rés-lista 15. tétele felületi fele: a számítómag PARAMÉTERKÉNT kapja a
 * `WorkCalendarSettings`-t és az `AttendanceSettings`-t, a szerver oldalán az
 * `appSettings.ts` be is tölti őket — de eddig senki nem tudta ŐKET SZERKESZTENI,
 * tehát a rendszer gyakorlatilag mindig az alapértékkel számolt.
 *
 * Két beállítás, egy oldal (a NAV-ban is egy menüpont): a szorzók és a
 * munkanaptár ugyanazt a kérdést válaszolják meg — „mennyit ér egy perc" —, és
 * külön oldalon garantáltan elcsúszna egymástól a kettő megértése.
 *
 * SZABÁLY (kettős validálás): a mentés a szerveren Zod-dal validálódik
 * (`attendanceSettingsSchema` / `workCalendarSchema`), és érvénytelen érték
 * `ValidationError`-t kap `fields` térképpel. Az itteni `min`/`max` és a
 * dátum-alak ellenőrzés kényelem, nem védelem — nem másoljuk le a séma
 * szabályait, hogy ne legyen belőlük második igazságforrás.
 *
 * SZABÁLY (nincs néma mentés): a piszkozat addig piszkozat, amíg a felhasználó
 * rá nem nyom a Mentésre, és a mentetlen állapot LÁTSZIK. A v3.5.1 beállításai
 * néhol azonnal, visszajelzés nélkül mentek el.
 *
 * SZABÁLY (nincs verziófejléc): a `PUT /settings/:key` szándékosan
 * last-write-wins, adminjoggal és audittal — a kötelező verzióellenőrzés a
 * rekord-PATCH-ekre vonatkozik (33. döntés), a beállítás kulcs-szintű blob.
 *
 * SZABÁLY (hibafelület): a lokális `onError`-ok NEM hívnak `errorToToast`-ot
 * (34. döntés) — a globális `mutationCache.onError` az egyetlen kimondó.
 *
 * ponytail: nincs űrlap-könyvtár. Két lapos objektum, tucatnyi mező — egy
 * `useState` piszkozat és két mentő mutáció kevesebb kód, mint a react-hook-form
 * bekötése. Ha ez az oldal egyszer háromszor ekkora lesz, akkor jöhet a könyvtár.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowCounterClockwise, Plus, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { toast } from 'sonner'
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  DEFAULT_WORK_CALENDAR,
  workdayFnFor,
  workdaysBetween,
  type AttendanceSettings,
  type WorkCalendarSettings,
} from '@produktivpro/contracts'
import { BTN2, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys } from '@/lib/queries'

/** 0 = vasárnap … 6 = szombat — a `Date.getDay()` sorrendje. */
const NAPOK: Array<{ ertek: number; cimke: string }> = [
  { ertek: 1, cimke: 'Hétfő' },
  { ertek: 2, cimke: 'Kedd' },
  { ertek: 3, cimke: 'Szerda' },
  { ertek: 4, cimke: 'Csütörtök' },
  { ertek: 5, cimke: 'Péntek' },
  { ertek: 6, cimke: 'Szombat' },
  { ertek: 0, cimke: 'Vasárnap' },
]

const ISO_NAP = /^\d{4}-\d{2}-\d{2}$/

// A Mentés-gombnak (kártyafejlécben) nincs máshol párja — helyi marad.
const BTNSM = 'inline-flex h-8 items-center rounded-[8px] border border-border-2 bg-surface px-[12px] text-[13px] disabled:opacity-50'

/** A mai hónap első és utolsó napja — az élő munkanap-előnézethez. */
function aktualisHonap(): { elso: string; utolso: string; cimke: string } {
  const most = new Date()
  const ev = most.getFullYear()
  const ho = most.getMonth()
  const p = (n: number): string => String(n).padStart(2, '0')
  const utolsoNap = new Date(ev, ho + 1, 0).getDate()
  return {
    elso: `${ev}-${p(ho + 1)}-01`,
    utolso: `${ev}-${p(ho + 1)}-${p(utolsoNap)}`,
    cimke: new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: 'long' }).format(most),
  }
}

export function MunkanaptarPage(): ReactElement {
  const queryClient = useQueryClient()

  const naptarQuery = useQuery({
    queryKey: keys.item('settings', 'work-calendar'),
    queryFn: () => apiFetch<WorkCalendarSettings>('/settings/work-calendar'),
  })
  const beallitasQuery = useQuery({
    queryKey: keys.item('settings', 'attendance-settings'),
    queryFn: () => apiFetch<AttendanceSettings>('/settings/attendance-settings'),
  })

  const [naptar, setNaptar] = useState<WorkCalendarSettings>(DEFAULT_WORK_CALENDAR)
  const [beallitas, setBeallitas] = useState<AttendanceSettings>(DEFAULT_ATTENDANCE_SETTINGS)

  /**
   * A szerver-adat megérkezésekor EGYSZER betöltjük a piszkozatba — a
   * `betoltve` őr zárja ki, hogy egy háttér-frissítés (pl. másik admin
   * mentése nyomán az SSE újra lekérdez) menet közben, gépelés alatt némán
   * felülírja a piszkozatot. `useRef`, nem a `piszkos` állapot: a piszkozat
   * és a szerver-adat ELSŐ összevetése még a betöltés előtt is „piszkosnak"
   * látszana (az alapérték eltér a valódi mentett értéktől), ami a
   * `!piszkos` feltételt már az első betöltésnél leblokkolná.
   *
   * ponytail: ha a piszkozat piszkíthatatlan (a felhasználó nem nyúlt hozzá),
   * egy KÉSŐBBI háttér-frissítés így sem szinkronizál — a felület ilyenkor
   * elavult marad, amíg a felhasználó újra nem tölti az oldalt. Ha ez zavaró
   * lesz, a felső korlát egy „frissült — töltsd újra" sáv, nem egy második
   * automatikus szinkron, ami visszahozná a jelenlegi hibát.
   */
  const naptarBetoltve = useRef(false)
  useEffect(() => {
    if (naptarQuery.data && !naptarBetoltve.current) {
      setNaptar(naptarQuery.data)
      naptarBetoltve.current = true
    }
  }, [naptarQuery.data])

  const beallitasBetoltve = useRef(false)
  useEffect(() => {
    if (beallitasQuery.data && !beallitasBetoltve.current) {
      setBeallitas(beallitasQuery.data)
      beallitasBetoltve.current = true
    }
  }, [beallitasQuery.data])

  const naptarPiszkos = useMemo(
    () => JSON.stringify(naptar) !== JSON.stringify(naptarQuery.data ?? null),
    [naptar, naptarQuery.data],
  )
  const beallitasPiszkos = useMemo(
    () => JSON.stringify(beallitas) !== JSON.stringify(beallitasQuery.data ?? null),
    [beallitas, beallitasQuery.data],
  )

  /** A jelenlét minden számát a naptár/pótlék adja — mindhárom lekérdezés-kör frissül. */
  const frissitesUtan = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: keys.resource('settings') })
    await queryClient.invalidateQueries({ queryKey: keys.resource('attendance') })
    await queryClient.invalidateQueries({ queryKey: keys.resource('leave') })
  }

  const naptarMentes = useMutation({
    mutationFn: (ertek: WorkCalendarSettings) =>
      apiFetch<WorkCalendarSettings>('/settings/work-calendar', { method: 'PUT', body: ertek }),
    onSuccess: async () => {
      toast.success('Munkanaptár mentve')
      await frissitesUtan()
    },
  })

  const beallitasMentes = useMutation({
    mutationFn: (ertek: AttendanceSettings) =>
      apiFetch<AttendanceSettings>('/settings/attendance-settings', {
        method: 'PUT',
        body: ertek,
      }),
    onSuccess: async () => {
      toast.success('Jelenlét-beállítások mentve')
      await frissitesUtan()
    },
  })

  // --- Kézi kivétel-listák ------------------------------------------------
  const [ujMunkanap, setUjMunkanap] = useState('')
  const [ujPihenonap, setUjPihenonap] = useState('')

  const kivetelHozzaad = (mezo: 'extraWorkdays' | 'extraOffdays', datum: string): void => {
    if (!ISO_NAP.test(datum)) {
      toast.error('Adj meg dátumot ÉÉÉÉ-HH-NN alakban')
      return
    }
    if (naptar[mezo].includes(datum)) return
    setNaptar({ ...naptar, [mezo]: [...naptar[mezo], datum].sort() })
  }

  const kivetelTorol = (mezo: 'extraWorkdays' | 'extraOffdays', datum: string): void => {
    setNaptar({ ...naptar, [mezo]: naptar[mezo].filter((d) => d !== datum) })
  }

  /**
   * Élő előnézet: hány munkanap lenne a mostani hónapban a PISZKOZAT szerint.
   * Ugyanazt a `workdaysBetween` + `workdayFnFor` magot hívja, amit a szerver
   * is — így a mentés előtt látszik, ha egy kivétel nem azt csinálja, amit a
   * felhasználó gondolt.
   */
  const honap = useMemo(aktualisHonap, [])
  const munkanapokSzama = useMemo(
    () => workdaysBetween(honap.elso, honap.utolso, workdayFnFor(naptar)),
    [naptar, honap],
  )

  const betoltesHiba = naptarQuery.isError || beallitasQuery.isError

  return (
    <div className="flex max-w-[900px] flex-col gap-[18px]">
      {betoltesHiba && (
        <p className="rounded-[var(--radius)] border border-bad bg-bad-soft px-4 py-3 text-[13px] text-bad">
          A beállítások nem tölthetők be. A szerkesztő az alapértékeket mutatja — mentés előtt
          töltsd újra az oldalt, különben felülírhatod a tárolt értékeket.
        </p>
      )}

      {/* ================= Munkanaptár ================= */}
      <Kartya
        cim="Munkanaptár"
        leiras="Mely napok munkanapok. Döntési sorrend: kézi pihenőnap → kézi munkanap → hétnap → magyar munkaszüneti nap."
        piszkos={naptarPiszkos}
        mentesFut={naptarMentes.isPending}
        onMentes={() => naptarMentes.mutate(naptar)}
        onVisszaall={() => setNaptar(naptarQuery.data ?? DEFAULT_WORK_CALENDAR)}
      >
        <fieldset className="flex flex-col gap-[7px]">
          <legend className="pb-1 text-[12px] font-medium text-fg-2">Heti munkarend</legend>
          <div className="flex flex-wrap gap-[6px]">
            {NAPOK.map((nap) => {
              const be = naptar.workdays.includes(nap.ertek)
              return (
                <label
                  key={nap.ertek}
                  className={`flex cursor-pointer items-center gap-2 rounded-full border px-[11px] py-[5px] text-[13px] ${
                    be
                      ? 'border-brand bg-brand-soft font-medium text-brand-ink'
                      : 'border-border-2 text-fg-2'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={be}
                    onChange={() =>
                      setNaptar({
                        ...naptar,
                        workdays: be
                          ? naptar.workdays.filter((d) => d !== nap.ertek)
                          : [...naptar.workdays, nap.ertek].sort((a, b) => a - b),
                      })
                    }
                  />
                  {nap.cimke}
                </label>
              )
            })}
          </div>
        </fieldset>

        <label className="flex items-center gap-[9px] text-[14px]">
          <input
            type="checkbox"
            checked={naptar.observeHolidays}
            onChange={(e) => setNaptar({ ...naptar, observeHolidays: e.target.checked })}
            className="h-4 w-4"
          />
          Magyar munkaszüneti napok figyelembevétele (fix + mozgó ünnepek)
        </label>

        <div className="grid gap-[14px] sm:grid-cols-2">
          <KivetelLista
            cim="Extra munkanapok"
            sugo="Ledolgozott szombat — munkanapnak számít akkor is, ha hétvégére esik."
            datumok={naptar.extraWorkdays}
            ertek={ujMunkanap}
            onErtek={setUjMunkanap}
            onHozzaad={() => {
              kivetelHozzaad('extraWorkdays', ujMunkanap)
              setUjMunkanap('')
            }}
            onTorol={(d) => kivetelTorol('extraWorkdays', d)}
          />
          <KivetelLista
            cim="Extra pihenőnapok"
            sugo="Céges leállás — nem munkanap, még akkor sem, ha hétköznap."
            datumok={naptar.extraOffdays}
            ertek={ujPihenonap}
            onErtek={setUjPihenonap}
            onHozzaad={() => {
              kivetelHozzaad('extraOffdays', ujPihenonap)
              setUjPihenonap('')
            }}
            onTorol={(d) => kivetelTorol('extraOffdays', d)}
          />
        </div>

        <p className="rounded-[10px] bg-panel px-[14px] py-[10px] text-[13px] text-fg-2">
          Előnézet a mentetlen beállítással: <span className="text-fg">{honap.cimke}</span> hónapban{' '}
          <span className="num font-semibold text-fg">{munkanapokSzama}</span> munkanap.
        </p>
      </Kartya>

      {/* ================= Pótlékok és keret ================= */}
      <Kartya
        cim="Jelenlét-beállítások"
        leiras="A pótlék-sávok és a szorzók. Minden perc pontosan EGY sávba esik, a saját naptári napja és órája szerint — a szorzók nem halmozódnak."
        piszkos={beallitasPiszkos}
        mentesFut={beallitasMentes.isPending}
        onMentes={() => beallitasMentes.mutate(beallitas)}
        onVisszaall={() => setBeallitas(beallitasQuery.data ?? DEFAULT_ATTENDANCE_SETTINGS)}
      >
        <div className="grid gap-[14px] sm:grid-cols-2">
          <Mezo
            cimke="Délutáni pótlék kezdete (óra)"
            sugo="Ettől az órától délutáni a perc, ha nem esik éjszakai vagy hétvégi sávba."
          >
            <input
              type="number"
              min={0}
              max={23}
              value={beallitas.afternoonStartHour}
              onChange={(e) =>
                setBeallitas({ ...beallitas, afternoonStartHour: Number(e.target.value) })
              }
              className={`${FLD} num`}
            />
          </Mezo>
          <Mezo cimke="Délutáni szorzó" sugo="Alapérték: 1,15">
            <input
              type="number"
              step="0.01"
              min={1}
              max={10}
              value={beallitas.afternoonMultiplier}
              onChange={(e) =>
                setBeallitas({ ...beallitas, afternoonMultiplier: Number(e.target.value) })
              }
              className={`${FLD} num`}
            />
          </Mezo>

          <Mezo
            cimke="Éjszakai ablak kezdete (óra)"
            sugo="Az ablak átnyúlhat éjfélen (pl. 22 → 6)."
          >
            <input
              type="number"
              min={0}
              max={23}
              value={beallitas.nightStartHour}
              onChange={(e) =>
                setBeallitas({ ...beallitas, nightStartHour: Number(e.target.value) })
              }
              className={`${FLD} num`}
            />
          </Mezo>
          <Mezo cimke="Éjszakai ablak vége (óra, kizárólagos)" sugo="Ez az óra már nem éjszakai.">
            <input
              type="number"
              min={0}
              max={23}
              value={beallitas.nightEndHour}
              onChange={(e) => setBeallitas({ ...beallitas, nightEndHour: Number(e.target.value) })}
              className={`${FLD} num`}
            />
          </Mezo>

          <Mezo cimke="Éjszakai szorzó" sugo="Alapérték: 1,30">
            <input
              type="number"
              step="0.01"
              min={1}
              max={10}
              value={beallitas.nightMultiplier}
              onChange={(e) =>
                setBeallitas({ ...beallitas, nightMultiplier: Number(e.target.value) })
              }
              className={`${FLD} num`}
            />
          </Mezo>
          <Mezo
            cimke="Hétvégi / ünnepnapi szorzó"
            sugo="A legerősebb sáv: a hétvégi éjszakai perc is ezt kapja, nem a kettő szorzatát."
          >
            <input
              type="number"
              step="0.01"
              min={1}
              max={10}
              value={beallitas.weekendMultiplier}
              onChange={(e) =>
                setBeallitas({ ...beallitas, weekendMultiplier: Number(e.target.value) })
              }
              className={`${FLD} num`}
            />
          </Mezo>

          <Mezo
            cimke="Éves szabadságkeret (munkanap)"
            sugo="A túllépés csak figyelmeztet a Szabadságok oldalon, nem tilt."
          >
            <input
              type="number"
              min={0}
              max={365}
              value={beallitas.yearlyLeaveDays}
              onChange={(e) =>
                setBeallitas({ ...beallitas, yearlyLeaveDays: Number(e.target.value) })
              }
              className={`${FLD} num`}
            />
          </Mezo>
        </div>

        <p className="rounded-[10px] bg-panel px-[14px] py-[10px] text-[13px] text-fg-2">
          Jelenlegi sorrend: nem munkanap → ×{beallitas.weekendMultiplier} · {beallitas.nightStartHour}
          :00–{beallitas.nightEndHour}:00 → ×{beallitas.nightMultiplier} ·{' '}
          {beallitas.afternoonStartHour}:00-tól → ×{beallitas.afternoonMultiplier} · egyébként ×1,00.
        </p>
      </Kartya>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Részek
// ---------------------------------------------------------------------------

function Kartya({
  cim,
  leiras,
  piszkos,
  mentesFut,
  onMentes,
  onVisszaall,
  children,
}: {
  cim: string
  leiras: string
  piszkos: boolean
  mentesFut: boolean
  onMentes: () => void
  onVisszaall: () => void
  children: ReactNode
}): ReactElement {
  return (
    <section className="flex flex-col gap-[14px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-serif text-[18px] font-semibold">{cim}</h2>
          <p className="text-[12.5px] leading-[1.55] text-fg-2">{leiras}</p>
        </div>
        {/* A mentetlen állapot LÁTSZIK — nincs néma automatikus mentés. */}
        {piszkos && (
          <span className="inline-flex items-center rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-medium text-warn">
            Mentetlen módosítás
          </span>
        )}
        <div className="flex gap-2">
          <button type="button" disabled={!piszkos} onClick={onVisszaall} className={BTN2}>
            <ArrowCounterClockwise size={15} />
            Elvet
          </button>
          <button type="button" disabled={!piszkos || mentesFut} onClick={onMentes} className={BTNSM}>
            Mentés
          </button>
        </div>
      </header>
      {children}
    </section>
  )
}

function Mezo({
  cimke,
  sugo,
  children,
}: {
  cimke: string
  sugo: string
  children: ReactNode
}): ReactElement {
  return (
    <label className="flex flex-col gap-[5px]">
      <span className="text-[12px] font-medium text-fg-2">{cimke}</span>
      {children}
      <span className="text-[11.5px] leading-[1.45] text-fg-2">{sugo}</span>
    </label>
  )
}

function KivetelLista({
  cim,
  sugo,
  datumok,
  ertek,
  onErtek,
  onHozzaad,
  onTorol,
}: {
  cim: string
  sugo: string
  datumok: string[]
  ertek: string
  onErtek: (v: string) => void
  onHozzaad: () => void
  onTorol: (datum: string) => void
}): ReactElement {
  return (
    <div className="flex flex-col gap-[7px]">
      <span className="text-[12px] font-medium text-fg-2">{cim}</span>
      <div className="flex gap-2">
        <input
          type="date"
          value={ertek}
          onChange={(e) => onErtek(e.target.value)}
          aria-label={`${cim} — új dátum`}
          className={`${FLD} num flex-1`}
        />
        <button type="button" onClick={onHozzaad} className={BTNSM}>
          <Plus size={15} />
          Hozzáad
        </button>
      </div>
      <span className="text-[11.5px] leading-[1.45] text-fg-2">{sugo}</span>
      {datumok.length === 0 ? (
        <span className="text-[12.5px] text-fg-2">Nincs kivétel.</span>
      ) : (
        <ul className="flex flex-wrap gap-[6px]">
          {datumok.map((d) => (
            <li key={d}>
              <button
                type="button"
                onClick={() => onTorol(d)}
                aria-label={`${d} törlése`}
                title="Törlés"
                className="num inline-flex items-center gap-1.5 rounded-full border border-border-2 bg-panel px-[10px] py-[3px] text-[12.5px]"
              >
                {d}
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
