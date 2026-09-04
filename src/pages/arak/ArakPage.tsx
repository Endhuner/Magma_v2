/**
 * `/aktualis-arak` — Árak: a vevői árlisták EGY lapos táblában, élő
 * anyagárral (11. terv 2. feladat, 67–68. döntés).
 *
 * A képernyő EGY végpontból él (`GET /price-lists/rows`): a párosítást, a
 * terméktörzs-feloldást és a jelöléseket a SZERVER végzi — a kliens csak
 * SZÁMOL, a contracts `calcPriceListItem` magjával. Így a lapnak elég az egy
 * `price-lists: read` jog; `products: read` nem kell.
 *
 * A 67. döntés: árlistánként EGY szerkeszthető „Aktuális anyagár (€/kg)" mező.
 * Az élő adat szerint ez volt az árlisták EGYETLEN valaha végzett szerkesztése
 * (ötször, egyetlen délutánon) — a zamak-jegyzés-nyilvántartó és a negyedéves
 * átlagoló SOSEM futott, ezért nem is épül meg.
 *
 * A 68. döntés maradéka: a `0010` migráció a bájtra azonos duplikátumokat
 * összevonta, de ami eltérő NEVŰ vagy cikkszám nélküli, ahhoz gép nem nyúlt.
 * Azokat ez a lap JELÖLI, és EGY művelettel — a tétel törlésével — az ember
 * dönthet. Teljes tétel-szerkesztő SZÁNDÉKOSAN nincs (YAGNI): az adat Excelből
 * jött, tételt a felületen soha senki nem vett fel.
 */
import { useState, type ReactElement } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MagnifyingGlass, Trash, Warning } from '@phosphor-icons/react'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN2, FLD, TD, TH } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { useCanWrite } from '@/lib/permissions'
import { keys, useUpdate, type Versioned } from '@/lib/queries'
import {
  arSorok,
  euro,
  korrekcioIrany,
  mpErvenyes,
  mpSzam,
  nezetIr,
  nezetOlvas,
  szurtSorok,
  type ArakLista,
  type ArakValasz,
  type SzamoltArSor,
} from './arakSeged'

/** Az árlista sora úgy, ahogy a PATCH-hez kell (a JSON-mezők deszerializálva). */
interface Arlista extends Versioned {
  items: Array<Record<string, unknown>>
  mpHistory: Array<{ label: string; mp: number; setAt: string }>
}

export function ArakPage(): ReactElement {
  const irhat = useCanWrite('price-lists')
  const modosit = useUpdate<Arlista>('price-lists')

  const lekerdezes = useQuery({
    queryKey: [...keys.resource('price-lists'), 'rows'],
    queryFn: () => apiFetch<ArakValasz>('/price-lists/rows'),
  })

  // 52. döntés: a szűrő az ESZKÖZÖN marad meg.
  const [szuro, setSzuro] = useState(nezetOlvas)
  // Árlistánként a MEZŐBE ÍRT anyagár (szöveg, hogy a félkész bevitel is
  // látszódjon). Ami itt van, az még NINCS mentve — a tábla mégis eszerint
  // számol, mert a felhasználó a hatását akarja látni, nem a mentés utáni
  // állapotot.
  const [mpMezo, setMpMezo] = useState<Record<string, string>>({})

  function szurotFrissit(patch: Partial<typeof szuro>): void {
    const kovetkezo = { ...szuro, ...patch }
    setSzuro(kovetkezo)
    nezetIr(kovetkezo)
  }

  const valasz = lekerdezes.data
  const listak = valasz?.lists ?? []
  const osszesSor = valasz?.rows ?? []

  // Csak az ÉRVÉNYES beírt értékek mennek a számolásba: egy félbehagyott
  // „3," nem törölheti ki az összes árat a képernyőről.
  const beirtMp: Record<string, number> = {}
  for (const [id, szoveg] of Object.entries(mpMezo)) {
    const szam = mpSzam(szoveg)
    if (szam !== null && szam >= 0) beirtMp[id] = szam
  }

  const sorok = arSorok(szurtSorok(osszesSor, szuro), beirtMp)
  const kotottDb = osszesSor.filter((s) => s.linked).length

  /** Az anyagár mentése: PATCH + `mpHistory`-bejegyzés (67. döntés). */
  async function mpMentes(lista: ArakLista): Promise<void> {
    const szoveg = mpMezo[lista.id]
    if (!irhat || szoveg === undefined || !mpErvenyes(szoveg)) return
    const mp = mpSzam(szoveg) as number
    if (mp === lista.currentMpEurPerKg) {
      // Nincs változás — ne szülessen üres audit-sor és fölösleges előzmény.
      setMpMezo(({ [lista.id]: _elhagy, ...tobbi }) => tobbi)
      return
    }
    // Az `mpHistory`-hoz hozzá KELL fűzni, nem felülírni — ezért a tárolt sort
    // előbb visszaolvassuk. A `rows` összefoglalója csak az utolsó bejegyzést
    // adja, az egészet nem.
    const alap = await apiFetch<Arlista>(`/price-lists/${lista.id}`)
    modosit.mutate(
      {
        alap,
        patch: {
          currentMpEurPerKg: mp,
          mpHistory: [
            ...(alap.mpHistory ?? []),
            { label: 'Kézi átírás', mp, setAt: new Date().toISOString() },
          ],
        },
      },
      {
        onSuccess: () => {
          setMpMezo(({ [lista.id]: _elhagy, ...tobbi }) => tobbi)
        },
      },
    )
  }

  /**
   * A jelölt tétel törlése — a képernyő EGYETLEN tétel-írása.
   *
   * A tárolt `items` tömböt VISSZAOLVASSUK, és a `sorszam` indexet ejtjük ki: a
   * táblában látszó név és súly a terméktörzsből FELOLDOTT érték lehet, arra
   * párosítani néma adatvesztés lenne. A verzió-fejlécet a visszaolvasott sor
   * `updatedAt`-je adja, tehát közben történt írás 409-cel bukik, nem csendben
   * felülír.
   */
  async function tetelTorles(sor: SzamoltArSor): Promise<void> {
    if (!irhat) return
    const nev = sor.name !== '' ? sor.name : sor.partNumber
    const biztos = window.confirm(
      `Biztosan törlöd az árlistából: „${nev}"? A tétel véglegesen kikerül a(z) ${sor.customer} árlistából.`,
    )
    if (!biztos) return
    const alap = await apiFetch<Arlista>(`/price-lists/${sor.listId}`)
    modosit.mutate({
      alap,
      patch: { items: alap.items.filter((_t, i) => i !== sor.sorszam) },
    })
  }

  return (
    <div className="flex flex-col gap-[14px]">
      <p className="text-[13px] text-fg-2">
        Az <strong>alapár</strong> a szerződéses anyagáron (MPB) készült; az{' '}
        <strong>aktuális ár</strong> a mostani anyagárral (MP) élőben számolódik. A{' '}
        <strong>munkadíj</strong> az anyagár nélküli ár — ugyanaz a képlet MP = 0-val, ezért a
        beírt anyagár nem mozdítja.
        {valasz !== undefined && (
          <>
            {' '}
            {osszesSor.length} tétel, ebből {kotottDb} terméktörzshöz kötve.
          </>
        )}
      </p>

      {/* Vevő-sáv: árlistánként EGY kártya, jobbra a szerkeszthető anyagárral. */}
      <div className="grid gap-[10px] md:grid-cols-2 xl:grid-cols-3">
        {listak.map((lista) => {
          const mezo = mpMezo[lista.id]
          const ervenyes = mezo === undefined || mpErvenyes(mezo)
          return (
            <div
              key={lista.id}
              className="flex flex-col gap-[8px] rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[11px]"
            >
              <div className="text-[14px] font-medium">{lista.customerName}</div>
              <div className="num text-[12px] text-fg-2">
                MPB {euro(lista.mpbEurPerKg, 2)} €/kg · leégés{' '}
                {(lista.burnRate * 100).toLocaleString('hu-HU')}% · {lista.tetelDb} tétel
              </div>
              <div className="text-[12px] text-fg-2">
                Utolsó anyagár-váltás:{' '}
                {lista.utolsoMp === null ? '—' : `${lista.utolsoMp.label} (${euro(lista.utolsoMp.mp, 2)} €/kg)`}
              </div>
              <label className="flex items-center gap-[8px] text-[13px]">
                <span className="text-fg-2">Aktuális anyagár (€/kg)</span>
                {irhat ? (
                  <input
                    value={mezo ?? String(lista.currentMpEurPerKg)}
                    onChange={(e) => setMpMezo({ ...mpMezo, [lista.id]: e.target.value })}
                    onBlur={() => void mpMentes(lista)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                    inputMode="decimal"
                    aria-label={`${lista.customerName} aktuális anyagára (€/kg)`}
                    aria-invalid={!ervenyes}
                    className={`${FLD} num w-[100px] text-right ${ervenyes ? '' : 'border-bad text-bad'}`}
                  />
                ) : (
                  <span className="num font-medium">{euro(lista.currentMpEurPerKg, 2)}</span>
                )}
              </label>
              {!ervenyes && (
                <span className="text-[12px] text-bad">
                  Nem menthető: pozitív szám kell (a tizedesvessző jó).
                </span>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-[10px]">
        <div className="relative">
          <MagnifyingGlass
            size={15}
            className="pointer-events-none absolute top-1/2 left-[11px] -translate-y-1/2 text-fg-2"
          />
          <input
            value={szuro.szoveg}
            onChange={(e) => szurotFrissit({ szoveg: e.target.value })}
            placeholder="Keresés cikkszám, megnevezés vagy vevő szerint…"
            aria-label="Keresés az árlista-tételek között"
            className={`${FLD} min-w-[300px] pl-[32px]`}
          />
        </div>
        <select
          value={szuro.lista}
          onChange={(e) => szurotFrissit({ lista: e.target.value })}
          aria-label="Szűrés árlistára"
          className={FLD}
        >
          <option value="">Minden árlista</option>
          {listak.map((l) => (
            <option key={l.id} value={l.id}>
              {l.customerName}
            </option>
          ))}
        </select>
        <span className="num text-[13px] text-fg-2">{sorok.length} tétel</span>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Vevő</th>
              <th className={TH}>Cikkszám</th>
              <th className={TH}>Megnevezés</th>
              <th className={`${TH} text-right`}>Súly (g)</th>
              <th className={`${TH} text-right`}>Alapár / 100</th>
              <th className={`${TH} text-right`}>Munkadíj / 100</th>
              <th className={`${TH} text-right`}>Korrekció / 100</th>
              <th className={`${TH} text-right`}>Aktuális ár / 100</th>
              <th className={`${TH} text-right`}>Aktuális ár / db</th>
              {irhat && <th className={TH} />}
            </tr>
          </thead>
          <tbody>
            {lekerdezes.isPending || lekerdezes.isError || sorok.length === 0 ? (
              <TablaAllapotSor
                colSpan={irhat ? 10 : 9}
                isLoading={lekerdezes.isPending}
                error={lekerdezes.error}
                uresSzoveg={
                  osszesSor.length === 0
                    ? 'Még nincs árlista.'
                    : 'Nincs a szűrésnek megfelelő tétel.'
                }
                refetch={() => void lekerdezes.refetch()}
              />
            ) : (
              sorok.map((sor) => <Sor key={`${sor.listId}-${sor.sorszam}`} sor={sor} irhat={irhat} onTorles={tetelTorles} />)
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Egy tétel-sor. Külön komponens, mert a jelölések a felét kiteszik. */
function Sor({
  sor,
  irhat,
  onTorles,
}: {
  sor: SzamoltArSor
  irhat: boolean
  onTorles: (sor: SzamoltArSor) => Promise<void>
}): ReactElement {
  const irany = korrekcioIrany(sor.korrekcioPer100)
  const jelolt = sor.duplikatumJelolt || sor.parositatlan
  return (
    <tr className={jelolt ? 'bg-panel' : undefined}>
      <td className={`${TD} text-fg-2`}>{sor.customer}</td>
      <td className={`${TD} num`}>
        {/* A pont azt mondja meg, HONNAN jön a név és a súly — ez a
            `resolveItemSource` két ága, nem díszítés. */}
        <span
          aria-hidden
          title={
            sor.linked
              ? 'A megnevezés és a súly élőben a terméktörzsből jön.'
              : 'Nincs egyező rajzszámú termék — az árlistán TÁROLT adat látszik.'
          }
          className={`mr-[7px] inline-block h-[7px] w-[7px] rounded-full ${sor.linked ? 'bg-ok' : 'bg-fg-2'}`}
        />
        {sor.partNumber !== '' ? sor.partNumber : <span className="text-fg-2">(nincs)</span>}
      </td>
      <td className={`${TD} max-w-[280px]`}>
        <span className="block truncate">{sor.name || '—'}</span>
        {sor.duplikatumJelolt && (
          <span className="inline-flex items-center gap-[5px] text-[11px] text-warn">
            <Warning size={12} />
            azonos cikkszám, eltérő megnevezés — ellenőrizd
          </span>
        )}
        {sor.parositatlan && (
          <span className="text-[11px] text-fg-2">
            cikkszám nélkül — rendeléshez nem párosítható
            {sor.ikerPartNumber !== null &&
              `; azonos nevű, cikkszámos párja: ${sor.ikerPartNumber}`}
          </span>
        )}
      </td>
      <td className={`${TD} num text-right`}>{euro(sor.weightG, 2)}</td>
      <td className={`${TD} num text-right`}>{euro(sor.basePricePer100Eur, 5)}</td>
      <td className={`${TD} num text-right`}>{euro(sor.laborPer100, 5)}</td>
      <td
        className={`${TD} num text-right ${irany === 'warn' ? 'text-warn' : irany === 'ok' ? 'text-ok' : 'text-fg-2'}`}
      >
        {sor.korrekcioPer100 !== null && sor.korrekcioPer100 > 0 ? '+' : ''}
        {euro(sor.korrekcioPer100, 5)}
      </td>
      <td className={`${TD} num text-right font-medium`}>{euro(sor.currentPer100, 5)}</td>
      <td className={`${TD} num text-right font-medium text-brand-ink`}>
        {euro(sor.currentPerPiece, 6)}
      </td>
      {irhat && (
        <td className={`${TD} text-right`}>
          {jelolt && (
            <button
              type="button"
              onClick={() => void onTorles(sor)}
              className={BTN2}
              title="A jelölt tétel törlése az árlistából"
            >
              <Trash size={14} />
              Tétel törlése
            </button>
          )}
        </td>
      )}
    </tr>
  )
}
