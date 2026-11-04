/**
 * `/arajanlat/:id` — ajánlati lap: fej + tételsorok (12. terv 2. feladat).
 *
 * A tulajdonos „Csaba" munkalapjának v4-es alakja. A KÉPLET nincs itt: a
 * `calcQuoteRow` / `calcQuoteSheet` adja a contractsból — ugyanaz a mag, amit
 * az Excel-invariánsok mérnek. Ez a lap a fejet, a táblát és a három
 * figyelmeztetést rajzolja.
 *
 * A FEJ FAGYASZT (70. döntés). Az árfolyam, az MPB, a leégés, az engusz, a
 * műszakóra és a gép-tábla a rekord `calc` blobjában él, és a mentéssel
 * BEFAGY: egy kiadott ajánlat számai nem változnak attól, hogy valaki átírja a
 * terméktörzset vagy a Kalkulátor eszköz-beállítását. Ezért olvas a lap
 * KIZÁRÓLAG a betöltött rekordból — a `beallitasBetolt()` csak az ÚJ ajánlat
 * kezdőértékét adja, és azt is a lista oldal teszi.
 *
 * HELYI ÁLLAPOT, KIFEJEZETT „Mentés" GOMBBAL — eltérően az `ArakPage`
 * MP-mezőjétől: ott EGY szám élt EGY soron, itt egy egész tábla. A
 * billentyűnkénti PATCH egy pénzügyi dokumentumon zajos audit-nyomot és
 * felesleges ütközés-esélyt szülne. A mentés a `useUpdate` verzió-fejlécével
 * megy: hiányzó fejléc → 428, elavult → 409 + `UtkozesDialog` (25. döntés).
 *
 * A mentés `alap`-ja a PISZKOZAT betöltésekor látott rekord (nem a query friss
 * adata) — a `SablonSzerkesztoPage` mintája; a friss adatra alapozás némán
 * felülírna.
 */
import { useEffect, useState, type ReactElement } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { CaretLeft, Copy, FloppyDisk, Plus, Trash, Warning } from '@phosphor-icons/react'
import {
  NOMINAL_CYCLE_TIME_S,
  calcQuoteSheet,
  customerMatchesList,
  parseQuoteHead,
  type QuoteRowResult,
  type QuoteSheetHead,
} from '@produktivpro/contracts'
import { KeresoValaszto } from '@/components/KeresoValaszto'
import { Mezo } from '@/components/Mezo'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCanRead, useCanWrite } from '@/lib/permissions'
import { keys, useItem, useUpdate, type ListResult } from '@/lib/queries'
import { termekCimke, termekMellek } from '@/pages/rendelesSeged'
import {
  URES_SOR,
  bemenetbolSor,
  kihagyottSorok,
  kulcsbolSzazalek,
  sorbolBemenet,
  sorokBol,
  szazalekbolKulcs,
  termekbolSor,
  ujSorId,
  type Ajanlat,
  type SorBemenet,
  type TermekElotoltes,
} from './ajanlatSeged'
import { beallitasErvenyes, hu, kesz, szam } from './kalkulatorSeged'

/** A `products` lista sora — a hat előtöltő mező plusz az azonosító. */
interface TermekSor extends TermekElotoltes {
  id: string
}

/** A `customers` lista sora. */
interface VevoSor {
  id: string
  name: string
}

/**
 * Az `price_lists` sora — a vevő aktuális piaci anyagára a JAVASLATHOZ.
 *
 * A párosítás a NÉVEN megy, nem a `customerId`-n: az éles adatban mind a
 * három árlista `customer_id`-ja ÜRES, és az árlisták rövid néven élnek
 * („Seidel"), a vevők teljesen („Seidel Gmbh&co Kg"). Ugyanaz a szóhatáros
 * `customerMatchesList`, amit a rendelés-árazás használ (68. döntés, F4).
 */
interface ArlistaSor {
  id: string
  customerName: string
  currentMpEurPerKg: number
}

const NUM = `${FLD} w-full min-w-[74px] text-right`
const SZOV = `${FLD} w-full min-w-[110px]`
const CIMKE = 'text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2'

/**
 * Egy szűkített lista, ami CSAK akkor kérdez, ha a szerepnek van joga hozzá.
 *
 * A lap a `price-lists` joggal nyílik; a vevő- és termék-választó viszont a
 * `customers` / `products` sorból él. Enélkül egy `price-lists: read`
 * megtekintőnél minden lapnyitás két néma 403-at küldene.
 */
function useSegedLista<T>(resource: string, olvashat: boolean) {
  const params = { limit: 500 }
  return useQuery({
    queryKey: keys.list(resource, params),
    queryFn: () => apiFetch<ListResult<T>>(`/${resource}?limit=500`),
    enabled: olvashat,
  })
}

export function AjanlatiLapPage(): ReactElement {
  const { id } = useParams<{ id: string }>()
  const irhat = useCanWrite('price-lists')
  const { data, isLoading, error } = useItem<Ajanlat>('quotes', id)
  const mentes = useUpdate<Ajanlat>('quotes')

  const vevok = useSegedLista<VevoSor>('customers', useCanRead('customers'))
  const termekek = useSegedLista<TermekSor>('products', useCanRead('products'))
  const arlistak = useSegedLista<ArlistaSor>('price-lists', true)

  // A piszkozat. Az `alap` a betöltéskori rekord — a verzió-fejléc forrása.
  const [alap, setAlap] = useState<Ajanlat | null>(null)
  const [vevoId, setVevoId] = useState('')
  const [vevoNev, setVevoNev] = useState('')
  const [hivatkozas, setHivatkozas] = useState('')
  const [megjegyzes, setMegjegyzes] = useState('')
  /** MOQ — szabad szöveg a `quotes.moq` oszlopban, a felrakási díj FELTÉTELE. */
  const [moq, setMoq] = useState('')
  const [fej, setFej] = useState<QuoteSheetHead>(() => parseQuoteHead(''))
  const [sorok, setSorok] = useState<SorBemenet[]>([])
  const [piszkos, setPiszkos] = useState(false)
  const [szerszamNyitva, setSzerszamNyitva] = useState(true)
  /** Hány tárolt tételt nem lehetett beolvasni — ilyenkor a mentés TILOS. */
  const [kihagyott, setKihagyott] = useState(0)

  function draftBetolt(rekord: Ajanlat): void {
    setAlap(rekord)
    setVevoId(rekord.customerId)
    setVevoNev(rekord.customerName)
    setHivatkozas(rekord.number)
    setMegjegyzes(rekord.notes)
    setMoq(rekord.moq)
    setFej(parseQuoteHead(rekord.calc))
    setSorok(sorokBol(rekord.items).map(sorbolBemenet))
    setKihagyott(kihagyottSorok(rekord.items))
    setPiszkos(false)
  }

  // Render-közbeni state-igazítás: új id → új piszkozat (a szerkesztő mintája).
  if (data && data.id !== alap?.id) draftBetolt(data)

  // A 409-dialógus „újraküldés" ága után a friss rekord csak a `mentes.data`-n
  // érkezik — enélkül az `alap.updatedAt` elavult maradna. CSAK ELŐRE.
  if (mentes.data && mentes.data.id === alap?.id && mentes.data.updatedAt > alap.updatedAt) {
    setAlap(mentes.data)
    setPiszkos(false)
  }

  /**
   * A számoláshoz használt fej: a két OSZTÓ-beállítás (árfolyam, lövésár)
   * őrén átengedve — ugyanaz a `beallitasErvenyes`, ami a Kalkulátort védi. Egy
   * kiürített árfolyam-mező nem adhat `Infinity` darabárat.
   */
  const szamoloFej: QuoteSheetHead = useMemo(
    () => ({
      // A `...fej` ELÖL: a `beallitasErvenyes` a `QuoteCalcSettings`-et adja
      // vissza, amiben a haszonkulcs és a felrakási díj nincs benne.
      ...fej,
      ...beallitasErvenyes(fej),
      mpbEurPerKg: fej.mpbEurPerKg > 0 ? fej.mpbEurPerKg : fej.defaultMpbEurPerKg,
    }),
    [fej],
  )

  const { rows, totals } = calcQuoteSheet(szamoloFej, sorok.map(bemenetbolSor))
  /** Hány sorban érvényesült ténylegesen a szerszám-beépítés (75. döntés). */
  const beepitettSorok = rows.filter((r) => r.toolInPiecePrice).length

  /**
   * A nem mentett piszkozat védelme lapelhagyáskor (frissítés, fül bezárása).
   *
   * ponytail: az app `BrowserRouter`-t használ, ott nincs `useBlocker` — az
   * alkalmazáson BELÜLI menü-navigációt ezért csak a lap saját „Ajánlatok"
   * gombja kérdezi vissza. Teljes lefedettséghez `createBrowserRouter` kellene
   * (az egész `AppRoot` átállítása), ami ezért az egy dialógusért nem éri meg.
   */
  useEffect(() => {
    if (!piszkos) return
    const ora = (e: BeforeUnloadEvent): void => e.preventDefault()
    window.addEventListener('beforeunload', ora)
    return () => window.removeEventListener('beforeunload', ora)
  }, [piszkos])

  /** A saját „Ajánlatok" gomb — piszkos piszkozatnál visszakérdez. */
  function elhagyhato(e: { preventDefault: () => void }): void {
    if (piszkos && !window.confirm('Nem mentett módosításaid vannak. Biztosan elhagyod a lapot?')) {
      e.preventDefault()
    }
  }

  function fejetIr(patch: Partial<QuoteSheetHead>): void {
    setFej({ ...fej, ...patch })
    setPiszkos(true)
  }

  function sortIr(i: number, patch: Partial<SorBemenet>): void {
    setSorok(sorok.map((s, j) => (j === i ? { ...s, ...patch } : s)))
    setPiszkos(true)
  }

  function sortAd(): void {
    setSorok([...sorok, { ...URES_SOR, id: ujSorId(), machineName: fej.machines[0].name }])
    setPiszkos(true)
  }

  /** Másolás — a két valós Excel-sor UGYANAZ a termék két súllyal. */
  function sortMasol(i: number): void {
    const masolat = { ...sorok[i], id: ujSorId() }
    setSorok([...sorok.slice(0, i + 1), masolat, ...sorok.slice(i + 1)])
    setPiszkos(true)
  }

  function sortTorol(i: number): void {
    setSorok(sorok.filter((_, j) => j !== i))
    setPiszkos(true)
  }

  /**
   * A vevő választása JAVASOL egy MPB-t — soha nem köti (ld. a YAGNI-listát).
   * A javaslat az AKTUÁLIS piaci anyagár (`currentMpEurPerKg`), NEM a
   * szerződéses bázis: a Csaba-lap `AG1 = 3,57` is ez, és új ajánlatnál nincs
   * is még szerződés.
   */
  function vevotValaszt(ujId: string): void {
    const vevo = (vevok.data?.items ?? []).find((v) => v.id === ujId)
    setVevoId(ujId)
    setVevoNev(vevo?.name ?? '')
    const lista = (arlistak.data?.items ?? []).find((a) =>
      customerMatchesList(vevo?.name, a.customerName),
    )
    if (lista && lista.currentMpEurPerKg > 0) setFej({ ...fej, mpbEurPerKg: lista.currentMpEurPerKg })
    setPiszkos(true)
  }

  function ment(): void {
    // A beolvashatatlan tétel a mentéssel VÉGLEG eltűnne: a lap csak azt írja
    // vissza, amit meg tud jeleníteni. Amíg van ilyen, a mentés tilos.
    if (!alap || !irhat || kihagyott > 0) return
    mentes.mutate(
      {
        alap,
        patch: {
          customerId: vevoId,
          customerName: vevoNev,
          number: hivatkozas,
          notes: megjegyzes,
          moq: moq,
          items: sorok.map(bemenetbolSor),
          calc: fej,
        },
      },
      { onSuccess: () => setPiszkos(false) },
    )
  }

  if (isLoading) return <p className="text-fg-2">Betöltés…</p>
  if (error || !alap) {
    return (
      <div className="flex flex-col gap-[12px]">
        <p className="text-bad">Az ajánlat nem tölthető be.</p>
        <Link to="/arajanlat" className={`${BTN2} w-fit`}>
          <CaretLeft size={15} />
          Vissza az ajánlatokhoz
        </Link>
      </div>
    )
  }

  // A FŐ felirat a RAJZSZÁM — ugyanaz a szabály, mint a Rendeléseknél.
  const termekElemek = (termekek.data?.items ?? []).map((t) => ({
    id: t.id,
    cimke: termekCimke(t),
    mellek: termekMellek(t),
  }))

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <Link to="/arajanlat" onClick={elhagyhato} className={BTN2}>
          <CaretLeft size={15} />
          Ajánlatok
        </Link>
        <div className="flex-1" />
        {piszkos && <span className="text-[13px] text-warn">Nem mentett módosítás</span>}
        {irhat && (
          <button
            type="button"
            onClick={ment}
            disabled={mentes.isPending || kihagyott > 0}
            className={BTN}
          >
            <FloppyDisk size={16} />
            Mentés
          </button>
        )}
      </div>

      {kihagyott > 0 && (
        <p className="flex items-center gap-[6px] rounded-[var(--radius-lg)] border border-warn bg-panel px-[12px] py-[10px] text-[13px] text-warn">
          <Warning size={16} />
          {kihagyott} tárolt tételsor nem olvasható be (régi vagy sérült adat), ezért nem is látszik
          a táblában. A mentés le van tiltva, hogy ezek a sorok ne vesszenek el — szólj a
          rendszergazdának.
        </p>
      )}

      {/* ------------------------------------------------------------ *
          FEJ — a KÖZÖS, fagyasztott paraméterek
       * ------------------------------------------------------------ */}
      <section className="flex flex-col gap-[12px] rounded-[var(--radius-lg)] border border-border bg-panel p-[14px]">
        <div className="flex flex-wrap gap-[12px]">
          <div className="flex min-w-[220px] flex-1 flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Vevő
            {vevok.data ? (
              <KeresoValaszto
                elemek={(vevok.data.items ?? []).map((v) => ({ id: v.id, cimke: v.name }))}
                ertek={vevoId}
                onValaszt={vevotValaszt}
                ariaLabel="Vevő"
                placeholder="Vevő keresése…"
                disabled={!irhat}
              />
            ) : (
              <input
                value={vevoNev}
                onChange={(e) => {
                  setVevoNev(e.target.value)
                  setPiszkos(true)
                }}
                disabled={!irhat}
                aria-label="Vevő neve"
                className={SZOV}
              />
            )}
          </div>
          <Mezo label="Hivatkozás">
            <input
              value={hivatkozas}
              onChange={(e) => {
                setHivatkozas(e.target.value)
                setPiszkos(true)
              }}
              disabled={!irhat}
              placeholder="pl. a Word-ajánlat azonosítója"
              className={SZOV}
            />
          </Mezo>
          <Mezo label="Dátum">
            <span className="num flex h-[var(--field)] items-center text-[13px] text-fg-2">
              {formatHuDateTime(alap.createdAt)}
            </span>
          </Mezo>
        </div>
        <p className="text-[12px] text-fg-2">
          A „Hivatkozás" szabad szöveg — a rendszer NEM generál ajánlatszámot.
        </p>

        <div className="flex flex-wrap gap-[12px]">
          <Mezo label="€-árfolyam (HUF)">
            <input
              type="number"
              value={fej.eurHuf}
              onChange={(e) => fejetIr({ eurHuf: szam(e.target.value) })}
              disabled={!irhat}
              className={NUM}
            />
          </Mezo>
          <Mezo label="MPB anyagár (€/kg)">
            <input
              type="number"
              step="0.01"
              value={fej.mpbEurPerKg}
              onChange={(e) => fejetIr({ mpbEurPerKg: szam(e.target.value) })}
              disabled={!irhat}
              className={NUM}
            />
          </Mezo>
          <Mezo label="Leégés (%)">
            <input
              type="number"
              value={Math.round(fej.burnRate * 1000) / 10}
              onChange={(e) => fejetIr({ burnRate: szam(e.target.value) / 100 })}
              disabled={!irhat}
              className={NUM}
            />
          </Mezo>
          <Mezo label="Engusz (%)">
            <input
              type="number"
              value={Math.round(fej.sprueRate * 1000) / 10}
              onChange={(e) => fejetIr({ sprueRate: szam(e.target.value) / 100 })}
              disabled={!irhat}
              className={NUM}
            />
          </Mezo>
          <Mezo label="Műszakóra / nap">
            <input
              type="number"
              value={fej.workHoursPerDay}
              onChange={(e) => fejetIr({ workHoursPerDay: szam(e.target.value) })}
              disabled={!irhat}
              className={NUM}
            />
          </Mezo>
          {/* 74. döntés — a tulajdonos szó szerint: „Igen, ajánlat-szinten". */}
          <Mezo label="Haszonkulcs (%)">
            <input
              type="number"
              step="0.01"
              value={kulcsbolSzazalek(fej.marginRate)}
              onChange={(e) => fejetIr({ marginRate: szazalekbolKulcs(szam(e.target.value)) })}
              disabled={!irhat}
              className={NUM}
            />
          </Mezo>
        </div>

        {/* 76. döntés — „kis mennyiség vagy minta esetén keletkező felrakási
            díj". ALKALOM-díj: a darabárba NEM vetül. A MOQ mellette áll, mert
            a kettő ugyanazt a helyzetet írja le. */}
        <div className="flex flex-wrap gap-[12px]">
          <Mezo label="Felrakási díj (€/alkalom)">
            <input
              type="number"
              step="1"
              value={fej.setupFeeEur === 0 ? '' : fej.setupFeeEur}
              onChange={(e) => fejetIr({ setupFeeEur: szam(e.target.value) })}
              disabled={!irhat}
              placeholder="nincs"
              className={NUM}
            />
          </Mezo>
          <Mezo label="MOQ (min. rendelés)">
            <input
              value={moq}
              onChange={(e) => {
                setMoq(e.target.value)
                setPiszkos(true)
              }}
              disabled={!irhat}
              placeholder="opcionális, pl. 5000 db"
              className={SZOV}
            />
          </Mezo>
        </div>
        {szamoloFej.setupFeeEur > 0 && (
          <p className="text-[12px] text-fg-2">
            A felrakási díj {hu(szamoloFej.setupFeeEur, 2)} € ALKALMANKÉNT, a darabáron KÍVÜL —
            kis mennyiség vagy minta esetén. A darabárban és az éves árbevételben nincs benne, mert
            az alkalmak száma előre nem ismert; az ajánlatba külön sorként írandó.
          </p>
        )}

        <div className="flex flex-col gap-[6px]">
          <span className={CIMKE}>Gépek</span>
          <div className="flex flex-wrap gap-[10px]">
            {fej.machines.map((gep, i) => (
              <div
                key={`${gep.name}-${i}`}
                className="flex items-end gap-[8px] rounded-[9px] border border-border-2 bg-surface p-[8px]"
              >
                <Mezo label="Gép">
                  <input
                    value={gep.name}
                    onChange={(e) =>
                      fejetIr({
                        machines: fej.machines.map((g, j) =>
                          j === i ? { ...g, name: e.target.value } : g,
                        ),
                      })
                    }
                    disabled={!irhat}
                    className={`${FLD} w-[120px]`}
                  />
                </Mezo>
                <Mezo label="HUF/lövés">
                  <input
                    type="number"
                    value={gep.shotFeeHuf}
                    onChange={(e) =>
                      fejetIr({
                        machines: fej.machines.map((g, j) =>
                          j === i ? { ...g, shotFeeHuf: szam(e.target.value) } : g,
                        ),
                      })
                    }
                    disabled={!irhat}
                    className={`${FLD} w-[92px] text-right`}
                  />
                </Mezo>
                <Mezo label="Kiönthető (g)">
                  <input
                    type="number"
                    value={gep.maxShotWeightG}
                    onChange={(e) =>
                      fejetIr({
                        machines: fej.machines.map((g, j) =>
                          j === i ? { ...g, maxShotWeightG: szam(e.target.value) } : g,
                        ),
                      })
                    }
                    disabled={!irhat}
                    className={`${FLD} w-[92px] text-right`}
                  />
                </Mezo>
              </div>
            ))}
          </div>
        </div>

        <p className="text-[12px] text-fg-2">
          Ezek a paraméterek ehhez az ajánlathoz tartoznak, és mentés után nem változnak — akkor
          sem, ha a Kalkulátor beállítását vagy a terméktörzset később átírják.
        </p>
        <p className="text-[12px] text-fg-2">
          Az ár {hu(szamoloFej.mpbEurPerKg, 2)} €/kg zamak anyagáron és {hu(szamoloFej.eurHuf, 0)}{' '}
          HUF/€ árfolyamon készült; anyagár-eltérés súlyarányosan érvényesítve.
        </p>
        {(szamoloFej.eurHuf !== fej.eurHuf || szamoloFej.mpbEurPerKg !== fej.mpbEurPerKg) && (
          <p className="flex items-center gap-[6px] text-[12px] text-warn">
            <Warning size={14} />A táblában látható árak NEM a beírt értékekkel készültek: az üres
            (vagy nulla) mező helyett a rendszer alapértéke számol. Írd be a valódi árfolyamot és
            anyagárat — a mentés addig sem megy át.
          </p>
        )}
      </section>

      {/* ------------------------------------------------------------ *
          TÁBLA — a tételsorok
       * ------------------------------------------------------------ */}
      <div className="flex items-center gap-[10px]">
        <h2 className="text-[14px] font-semibold">Tételsorok</h2>
        <span className="text-[13px] text-fg-2">{sorok.length} sor</span>
        <div className="flex-1" />
        <label className="flex items-center gap-[6px] text-[13px] text-fg-2">
          <input
            type="checkbox"
            checked={szerszamNyitva}
            onChange={(e) => setSzerszamNyitva(e.target.checked)}
          />
          Szerszám-bontás
        </label>
        {irhat && (
          <button type="button" onClick={sortAd} className={BTN2}>
            <Plus size={15} />
            Új sor
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse text-[13px]">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Termék / rajzszám</th>
              <th className={TH}>Megnevezés</th>
              <th className={TH}>Anyag</th>
              <th className={`${TH} text-right`}>Fészek</th>
              <th className={`${TH} text-right`}>db súly (g)</th>
              <th className={`${TH} text-right`}>Ciklus (s)</th>
              <th className={TH}>Gép</th>
              <th className={`${TH} text-right`}>Éves db</th>
              <th className={`${TH} text-right`}>Utómunka €/db</th>
              <th className={`${TH} text-right`}>Bevonat €/db</th>
              <th className={`${TH} text-right`}>Anyagár €/db</th>
              <th className={`${TH} text-right`}>Munkadíj €/db</th>
              <th className={`${TH} text-right`}>Önköltség €/db</th>
              <th className={`${TH} text-right`}>Darabár €/db</th>
              {szerszamNyitva && (
                <>
                  <th className={TH}>Szersz. méret</th>
                  <th className={`${TH} text-right`}>Tömb / acél €</th>
                  <th className={`${TH} text-right`}>Megmunkálás €</th>
                  <th className={`${TH} text-right`}>Csúszka €</th>
                  <th className={`${TH} text-right`}>Melegcsat. €</th>
                  <th className={`${TH} text-right`}>Próbaöntés €</th>
                  <th className={TH}>Darabárba</th>
                  <th className={`${TH} text-right`}>Elszám. db</th>
                </>
              )}
              <th className={`${TH} text-right`}>Szerszámár €</th>
              <th className={`${TH} text-right`}>Óradíj €/h</th>
              <th className={`${TH} text-right`}>Éves gépóra</th>
              <th className={`${TH} text-right`}>Nap</th>
              <th className={TH}>Megjegyzés</th>
              {irhat && <th className={`${TH} text-right`}>Műveletek</th>}
            </tr>
          </thead>
          <tbody>
            {sorok.length === 0 ? (
              <tr>
                <td colSpan={30} className={`${TD} text-fg-2`}>
                  Még nincs tételsor. Az »Új sor« gombbal vehetsz fel egyet.
                </td>
              </tr>
            ) : (
              sorok.map((sor, i) => (
                <SorSzerkeszto
                  key={sor.id}
                  sor={sor}
                  eredmeny={rows[i]}
                  gepek={szamoloFej.machines}
                  termekek={termekek.data?.items ?? []}
                  termekElemek={termekElemek}
                  irhat={irhat}
                  szerszamNyitva={szerszamNyitva}
                  onIr={(patch) => sortIr(i, patch)}
                  onMasol={() => sortMasol(i)}
                  onTorol={() => sortTorol(i)}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* ------------------------------------------------------------ *
          ÖSSZESÍTŐ — a Csaba-lap X/AD oszlopa, helyes néven, EGYSZER
       * ------------------------------------------------------------ */}
      <section className="flex flex-col gap-[12px] rounded-[var(--radius-lg)] border border-border bg-panel p-[14px]">
        <div className="flex flex-wrap gap-[18px]">
          <Osszeg cimke="Szerszámár (külön tétel)" ertek={`${hu(totals.toolPriceEur, 2)} €`} />
          {totals.toolInPriceEur > 0 && (
            <Osszeg
              cimke="Szerszámár a darabárban"
              ertek={`${hu(totals.toolInPriceEur, 2)} €`}
            />
          )}
          {szamoloFej.setupFeeEur > 0 && (
            <Osszeg
              cimke="Felrakási díj / alkalom"
              ertek={`${hu(szamoloFej.setupFeeEur, 2)} €`}
            />
          )}
          {/* ÖNKÖLTSÉG → FEDEZET → ÁRBEVÉTEL, ebben a sorrendben (74. döntés). */}
          <Osszeg cimke="Éves önköltség" ertek={`${hu(totals.yearlyCostEur, 2)} €`} />
          <Osszeg cimke="Éves fedezet" ertek={`${hu(totals.yearlyMarginEur, 2)} €`} />
          <Osszeg cimke="Éves árbevétel" ertek={`${hu(totals.yearlyRevenueEur, 2)} €`} />
          <Osszeg cimke="Éves öntési munkadíj" ertek={`${hu(totals.yearlyLaborEur, 2)} €`} />
          <Osszeg cimke="Éves anyagigény" ertek={`${hu(totals.yearlyMaterialKg, 1)} kg`} />
          <Osszeg cimke="Éves gépóra" ertek={`${hu(totals.hoursForYearlyQty, 2)} h`} />
        </div>
        {/* A lap MINDIG kimondja, milyen módban készült az ár. */}
        <p className="text-[12px] text-fg-2">
          {szamoloFej.marginRate > 0
            ? `Az árak ${hu(kulcsbolSzazalek(szamoloFej.marginRate), 2)}% haszonkulccsal készültek: a darabár az önköltség ${hu(1 + szamoloFej.marginRate, 4)}-szorosa.`
            : 'Haszonkulcs nincs beállítva — a darabár az ÖNKÖLTSÉG (0% fedezet).'}{' '}
          {beepitettSorok === 0
            ? 'A szerszámár minden sorban KÜLÖN tétel, a darabár nem tartalmazza.'
            : beepitettSorok === rows.length
              ? 'A szerszámár MINDEN sorban a darabárba van építve, külön tételként nem szerepel.'
              : `${beepitettSorok} sorban a szerszámár a darabárba építve, ${rows.length - beepitettSorok} sorban külön tétel.`}
        </p>
      </section>

      <Mezo label="Megjegyzés">
        <textarea
          value={megjegyzes}
          onChange={(e) => {
            setMegjegyzes(e.target.value)
            setPiszkos(true)
          }}
          disabled={!irhat}
          rows={3}
          className="w-full rounded-[9px] border border-border-2 bg-surface p-[11px] text-[13px] text-fg"
        />
      </Mezo>
    </div>
  )
}

function Osszeg({ cimke, ertek }: { cimke: string; ertek: string }): ReactElement {
  return (
    <div className="flex flex-col gap-[4px]">
      <span className={CIMKE}>{cimke}</span>
      <span className="num text-[16px] font-semibold">{ertek}</span>
    </div>
  )
}

/** Egy számolt cella — hiányos sornál kötőjel, nem 0 (3. figyelmeztetés). */
function Szamolt({ ertek, tizedes }: { ertek: number | null; tizedes: number }): ReactElement {
  return (
    <td className={`${TD} num text-right`}>{ertek === null ? '—' : hu(ertek, tizedes)}</td>
  )
}

interface SorSzerkesztoProps {
  sor: SorBemenet
  eredmeny: QuoteRowResult | undefined
  gepek: QuoteSheetHead['machines']
  termekek: readonly TermekSor[]
  termekElemek: ReadonlyArray<{ id: string; cimke: string; mellek?: string }>
  irhat: boolean
  szerszamNyitva: boolean
  onIr: (patch: Partial<SorBemenet>) => void
  onMasol: () => void
  onTorol: () => void
}

function SorSzerkeszto({
  sor,
  eredmeny,
  gepek,
  termekek,
  termekElemek,
  irhat,
  szerszamNyitva,
  onIr,
  onMasol,
  onTorol,
}: SorSzerkesztoProps): ReactElement {
  // A HIÁNYOS sor számolt cellái kötőjelet mutatnak, nem 0-t: egy 0 Ft-os
  // darabár úgy néz ki, mint egy kiszámolt ár.
  const merheto = kesz(sor)
  const e = merheto ? eredmeny : undefined
  const gep = eredmeny?.machine
  // A szerszám-mód kiírása FÜGGETLEN a hiányos-sor őrtől: a szerszámár nem
  // függ a fészektől és a súlytól.
  const szerszamJelzes = sor.toolInPiecePrice || eredmeny?.toolInPiecePrice === true

  /** A választott termék hat mezőt tölt — JAVASLAT, felülírható. */
  function termeketValaszt(termekId: string): void {
    const termek = termekek.find((t) => t.id === termekId)
    if (termek) onIr(termekbolSor(sor, termek))
  }

  const kivalasztott = termekek.find((t) => t.drawingNumber === sor.partNumber)?.id ?? ''

  return (
    <>
      <tr className="align-top">
        <td className={TD}>
          {termekElemek.length > 0 ? (
            <div className="flex flex-col gap-[4px]">
              <KeresoValaszto
                elemek={termekElemek}
                ertek={kivalasztott}
                onValaszt={termeketValaszt}
                ariaLabel="Termék"
                placeholder="Termék keresése…"
                disabled={!irhat}
              />
              <input
                value={sor.partNumber}
                onChange={(ev) => onIr({ partNumber: ev.target.value })}
                disabled={!irhat}
                aria-label="Rajzszám"
                className={SZOV}
              />
            </div>
          ) : (
            <input
              value={sor.partNumber}
              onChange={(ev) => onIr({ partNumber: ev.target.value })}
              disabled={!irhat}
              aria-label="Rajzszám"
              className={SZOV}
            />
          )}
        </td>
        <td className={TD}>
          <input
            value={sor.name}
            onChange={(ev) => onIr({ name: ev.target.value })}
            disabled={!irhat}
            aria-label="Megnevezés"
            className={SZOV}
          />
        </td>
        <td className={TD}>
          <input
            value={sor.material}
            onChange={(ev) => onIr({ material: ev.target.value })}
            disabled={!irhat}
            aria-label="Anyag"
            className={`${FLD} w-[86px]`}
          />
        </td>
        <SzamMezo sor={sor} mezo="cavityCount" cimke="Fészekszám" irhat={irhat} onIr={onIr} />
        <SzamMezo sor={sor} mezo="weightG" cimke="db súly (g)" irhat={irhat} onIr={onIr} />
        <SzamMezo sor={sor} mezo="cycleTimeS" cimke="Ciklusidő (s)" irhat={irhat} onIr={onIr} />
        <td className={TD}>
          <select
            value={sor.machineName}
            onChange={(ev) => onIr({ machineName: ev.target.value })}
            disabled={!irhat}
            aria-label="Gép"
            className={FLD}
          >
            {gepek.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name}
              </option>
            ))}
          </select>
          {/* A lövésár KIÍRVA a választó mellé: az Excelben ez soronként kézzel
              írt HUF volt, és pont ez a szám csúszott el a `C23`-ban. */}
          {gep && (
            <div className="num mt-[4px] text-[12px] text-fg-2">
              {gep.name} · {hu(gep.shotFeeHuf, 0)} HUF/lövés
            </div>
          )}
        </td>
        <SzamMezo sor={sor} mezo="yearlyQty" cimke="Éves mennyiség" irhat={irhat} onIr={onIr} />
        <SzamMezo sor={sor} mezo="postProcessEur" cimke="Utómunka €/db" irhat={irhat} onIr={onIr} />
        <SzamMezo sor={sor} mezo="coatingEur" cimke="Bevonat €/db" irhat={irhat} onIr={onIr} />

        <Szamolt ertek={e ? e.materialPerPieceEur : null} tizedes={6} />
        <Szamolt ertek={e ? e.laborPerPieceEur : null} tizedes={6} />
        {/* ÖNKÖLTSÉG és ELADÁSI ár egymás mellett — a kettő különbsége a fedezet
            (74. döntés). 0%-os haszonkulcsnál a két szám azonos. */}
        <Szamolt ertek={e ? e.costPerPieceEur : null} tizedes={6} />
        <td className={`${TD} num text-right font-semibold`}>
          {e ? hu(e.piecePriceEur, 6) : '—'}
        </td>

        {szerszamNyitva && (
          <>
            <td className={TD}>
              <input
                value={sor.toolSizeNote}
                onChange={(ev) => onIr({ toolSizeNote: ev.target.value })}
                disabled={!irhat}
                aria-label="Szerszám mérete"
                className={`${FLD} w-[96px]`}
              />
            </td>
            <SzamMezo sor={sor} mezo="toolBlockEur" cimke="Tömb / acél (€)" irhat={irhat} onIr={onIr} />
            <SzamMezo
              sor={sor}
              mezo="toolMachiningEur"
              cimke="Megmunkálás (€)"
              irhat={irhat}
              onIr={onIr}
            />
            <SzamMezo sor={sor} mezo="toolSlideEur" cimke="Csúszka (€)" irhat={irhat} onIr={onIr} />
            <SzamMezo
              sor={sor}
              mezo="toolHotRunnerEur"
              cimke="Melegcsatorna (€)"
              irhat={irhat}
              onIr={onIr}
            />
            <SzamMezo sor={sor} mezo="toolTrialEur" cimke="Próbaöntés (€)" irhat={irhat} onIr={onIr} />
            {/* 75. döntés — a kapcsoló SORONKÉNTI: a szerszám soronkénti
                tulajdonság (a két valós Excel-sor két külön szerszám). */}
            <td className={TD}>
              <input
                type="checkbox"
                checked={sor.toolInPiecePrice}
                onChange={(ev) => onIr({ toolInPiecePrice: ev.target.checked })}
                disabled={!irhat}
                aria-label="Szerszámár a darabárba építve"
              />
            </td>
            <SzamMezo
              sor={sor}
              mezo="toolAmortQty"
              cimke="Elszámolási darabszám"
              irhat={irhat}
              onIr={onIr}
            />
          </>
        )}
        {/* A szerszámár a BONTÁS TELJES összege (71. döntés) — az Excel `G2`
            a csúszkát és a melegcsatornát kihagyja. Ez a sor NEM hiányos-őrös:
            a szerszámár nem függ a fészektől és a súlytól. */}
        <td className={`${TD} num text-right font-semibold`}>
          {eredmeny ? hu(eredmeny.toolPriceEur, 2) : '—'}
          {eredmeny?.toolInPiecePrice && (
            <div className="text-[11px] font-normal text-fg-2">a darabárban</div>
          )}
        </td>

        <Szamolt ertek={e ? e.machineHourlyEur : null} tizedes={2} />
        <Szamolt ertek={e ? e.hoursForYearlyQty : null} tizedes={2} />
        <Szamolt ertek={e ? e.daysForYearlyQty : null} tizedes={2} />

        <td className={TD}>
          <input
            value={sor.note}
            onChange={(ev) => onIr({ note: ev.target.value })}
            disabled={!irhat}
            aria-label="Megjegyzés"
            className={SZOV}
          />
        </td>
        {irhat && (
          <td className={`${TD} text-right`}>
            <div className="flex justify-end gap-[10px]">
              <button
                type="button"
                title="Sor másolása"
                aria-label={`„${sor.partNumber || 'névtelen'}" sor másolása`}
                onClick={onMasol}
                className="text-fg-2 transition-colors hover:text-fg"
              >
                <Copy size={17} />
              </button>
              <button
                type="button"
                title="Sor törlése"
                aria-label={`„${sor.partNumber || 'névtelen'}" sor törlése`}
                onClick={onTorol}
                className="text-bad transition-colors hover:opacity-70"
              >
                <Trash size={17} />
              </button>
            </div>
          </td>
        )}
      </tr>
      {(szerszamJelzes ||
        (e && (e.shotWeightExceedsMachine || e.cycleTimeOffNominal))) && (
        <tr>
          <td colSpan={30} className="border-t border-border px-[14px] pb-[8px]">
            <div className="flex flex-col gap-[4px] text-[12px] text-warn">
              {/* A MÓD kimondva, soronként: a kiadott ajánlaton nem lehet
                  kétséges, mit tartalmaz a darabár (75. döntés). */}
              {eredmeny?.toolInPiecePrice && (
                <span className="flex items-center gap-[6px]">
                  <Warning size={14} />A szerszámár ({hu(eredmeny.toolPriceEur, 2)} €) BELE van
                  építve a darabárba: {hu(eredmeny.toolAmortQty, 0)} db-ra elosztva{' '}
                  {hu(eredmeny.toolPerPieceEur, 6)} €/db — külön tételként NEM szerepel. Ha a
                  vevő ennél kevesebbet hív le, a szerszám valós darabár-hányada a számított
                  többszöröse lesz (fele akkora lehívásnál a kétszerese).
                </span>
              )}
              {sor.toolInPiecePrice && !eredmeny?.toolInPiecePrice && (
                <span className="flex items-center gap-[6px]">
                  <Warning size={14} />A szerszámár beépítése be van kapcsolva, de nincs
                  elszámolási darabszám (sem éves mennyiség), ezért NEM érvényesült: a szerszámár
                  külön tételként marad. Írd be az elszámolási darabszámot.
                </span>
              )}
              {e && e.shotWeightExceedsMachine && (
                <span className="flex items-center gap-[6px]">
                  <Warning size={14} />A lövéssúly {hu(e.shotWeightG, 0)} g &gt; a(z) {e.machine.name}{' '}
                  gép {hu(e.machine.maxShotWeightG, 0)} g-os korlátja.
                </span>
              )}
              {e && e.cycleTimeOffNominal && (
                <span className="flex items-center gap-[6px]">
                  <Warning size={14} />A ciklusidő ({hu(szam(sor.cycleTimeS), 0)} s) messze van a
                  lövésár mögötti névlegestől ({NOMINAL_CYCLE_TIME_S} s) — a származtatott óradíj{' '}
                  {hu(e.machineHourlyHuf, 0)} HUF a névleges{' '}
                  {hu((e.machine.shotFeeHuf * 3600) / NOMINAL_CYCLE_TIME_S, 0)} helyett. Az ár nem
                  változik, de hosszú ciklusú darabnál a lövésár-alapú munkadíj alulárazhat.
                </span>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

/** A `SorBemenet` szöveg-értékű kulcsai (a `toolInPiecePrice` boolean). */
type SzovegMezo = {
  [K in keyof SorBemenet]: SorBemenet[K] extends string ? K : never
}[keyof SorBemenet]

/** Egy szám-mező a soron. A mezők SZÖVEGKÉNT élnek — a félkész bevitel látszik. */
function SzamMezo({
  sor,
  mezo,
  cimke,
  irhat,
  onIr,
}: {
  sor: SorBemenet
  /** CSAK a szöveges mezők — a boolean kapcsolónak saját cellája van. */
  mezo: SzovegMezo
  cimke: string
  irhat: boolean
  onIr: (patch: Partial<SorBemenet>) => void
}): ReactElement {
  return (
    <td className={TD}>
      <input
        value={sor[mezo]}
        onChange={(e) => onIr({ [mezo]: e.target.value })}
        disabled={!irhat}
        inputMode="decimal"
        aria-label={cimke}
        className={NUM}
      />
    </td>
  )
}
