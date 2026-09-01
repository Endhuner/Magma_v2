/**
 * `/rendelesek/vevok` — Vevők (7. terv 2. feladat).
 *
 * Ez az ELSŐ képernyő, ami az oldalsáv-panel mintáját (51. döntés) használja
 * — a Termékek és a Rendelések (3–4. feladat) ugyanezt az `OldalsavPanel`-t
 * veszi át. Lista + keresés (`?q=`, a backend a name/city/taxNumber/email
 * mezőkben keres) + rendezés (név, város) a megszokott `useList`/`useCreate`/
 * `useUpdate`/`useRemove` hármassal (`@/lib/queries`) — ugyanaz a minta, mint
 * a `SablonokPage`/`FelhasznalokPage`.
 *
 * ÍTÉLET — `fullAddress`: ez a mező kerül ki nyomtatva a szállítólevélre és a
 * CMR-re (`templateRender.ts` a `customerAddress` helyőrzőt KÖZVETLENÜL ebből
 * tölti, nem a négy strukturált mezőből). A panel korábban NEM szerkesztette
 * — a valós adaton ellenőrizve ez azt jelentette, hogy a nyomtatott cím
 * SEHOL nem volt javítható a felületről. A mező NEM derivált a strukturált
 * mezőkből: 11/13 vevő a `"irsz város, utca"` mintát követi, de 2 valódin
 * eltér (Elba Sa más szórenddel/nyelven fűzi az országot; a Sapiroll utca-
 * mezője önmagában tartalmazza a várost is) — egy automatikus összefűzés
 * ezt a 13 valós vevőnél NÉMÁN felülírná. Ezért a panel most szerkeszthetővé
 * teszi (szabad szöveg, `textarea`), de mentéskor SOSEM tölti/szinkronizálja
 * automatikusan a strukturált mezőkből — csak a „Kitöltés a fenti mezőkből”
 * gomb (a 11/13 mintát írja az űrlap-mezőbe, amit a felhasználó szabadon
 * módosíthat vagy figyelmen kívül hagyhat, és csak Mentéskor kerül mentésre).
 *
 * ÍTÉLET — `language` (46. döntés vezérli a sablon-fordítást): a szótár
 * kulcsai kisbetűsek (`hu`/`en`/`de`). A valós adaton a mező `EN`/`HU`
 * (nagybetűs) ÉS egy sorban `Magyar` — a `templateCatalog.ts` `fillTemplate`-
 * je (és az ETL, `scripts/migrate-v1.ts`) mostantól a közös `normalizeLanguage`
 * segéddel (kis-nagybetűtől függetlenül, alias-feloldással) old fel, ez a
 * panel viszont a rekord NYERS értékét jeleníti/szerkeszti — a választó a
 * HELYES kisbetűs halmazt kínálja fel mentésre (`nyelvOpciok`), a rekord
 * eltérő alakú értékét pedig extra opcióként megtartja, hogy egy érintetlen
 * mentés ne írja felül némán.
 */
import { useState, type ReactElement, type ReactNode } from 'react'
import {
  CaretDown,
  CaretUp,
  CaretUpDown,
  MagnifyingGlass,
  Plus,
  Trash,
} from '@phosphor-icons/react'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { useCanWrite } from '@/lib/permissions'
import { useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'

// ---------------------------------------------------------------------------
// Szerver-alak és nyelv-katalógus
// ---------------------------------------------------------------------------

/** A `customers` crudFactory sora (`apps/api/src/routes/customers.ts`) — a
 * `fullAddress` a nyomtatott cím, ld. fejléc-ítélet. */
interface Vevo extends Versioned {
  name: string
  language: string
  city: string
  postalCode: string
  street: string
  country: string
  fullAddress: string
  taxNumber: string
  email: string
}

const NYELV_LABELS: Record<string, string> = { hu: 'Magyar', en: 'Angol', de: 'Német' }
const NYELV_ERTEKEK = ['hu', 'en', 'de']

/** A választó opciói — a kanonikus (kisbetűs) halmaz, plusz a rekord tényleges
 * értéke, ha az egyik kanonikushoz sem egyezik (ld. fejléc-ítélet). */
export function nyelvOpciok(aktualisNyelv: string): string[] {
  if (aktualisNyelv === '' || NYELV_ERTEKEK.includes(aktualisNyelv)) return NYELV_ERTEKEK
  return [...NYELV_ERTEKEK, aktualisNyelv]
}

function nyelvCimke(nyelv: string): string {
  if (nyelv === '') return '—'
  return NYELV_LABELS[nyelv] ?? nyelv
}

// ---------------------------------------------------------------------------
// Űrlap
// ---------------------------------------------------------------------------

interface VevoUrlap {
  name: string
  country: string
  postalCode: string
  city: string
  street: string
  fullAddress: string
  taxNumber: string
  email: string
  language: string
}

const URES_URLAP: VevoUrlap = {
  name: '',
  country: '',
  postalCode: '',
  city: '',
  street: '',
  fullAddress: '',
  taxNumber: '',
  email: '',
  language: 'hu',
}

function urlapVevobol(sor: Vevo): VevoUrlap {
  return {
    name: sor.name,
    country: sor.country,
    postalCode: sor.postalCode,
    city: sor.city,
    street: sor.street,
    fullAddress: sor.fullAddress,
    taxNumber: sor.taxNumber,
    email: sor.email,
    language: sor.language,
  }
}

/** A „Kitöltés a fenti mezőkből” gomb segédfüggvénye — a valós vevőkön mért
 * 11/13-os minta (ld. fejléc-ítélet). Csak a gomb hívja, explicit kattintásra
 * — mentéskor SOSEM fut automatikusan. */
export function nyomtatottCimJavaslat(mezok: {
  postalCode: string
  city: string
  street: string
}): string {
  return `${mezok.postalCode} ${mezok.city}, ${mezok.street}`.trim()
}

function Mezo({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <label className="flex flex-1 flex-col gap-[6px] text-[13px] font-medium text-fg-2">
      {label}
      {children}
    </label>
  )
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

type PanelAllapot = { mod: 'uj' } | { mod: 'szerkesztes'; sor: Vevo }

type RendezesMezo = 'name' | 'city'

export function VevokPage(): ReactElement {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<string>('name')

  const { data, isPending, isError, error, refetch } = useList<Vevo>('customers', {
    q,
    sort,
    limit: 500,
  })
  const items = data?.items ?? []

  const letrehoz = useCreate<Vevo>('customers')
  const modosit = useUpdate<Vevo>('customers')
  const torol = useRemove('customers')

  const [panel, setPanel] = useState<PanelAllapot | null>(null)
  const [urlap, setUrlap] = useState<VevoUrlap>(URES_URLAP)

  function rendezesValt(mezo: RendezesMezo): void {
    setSort((elozo) => (elozo === mezo ? `-${mezo}` : mezo))
  }

  function rendezesIkon(mezo: RendezesMezo): ReactElement {
    if (sort === mezo) return <CaretUp size={12} />
    if (sort === `-${mezo}`) return <CaretDown size={12} />
    return <CaretUpDown size={12} className="text-fg-2" />
  }

  function ujVevoIndit(): void {
    setUrlap(URES_URLAP)
    setPanel({ mod: 'uj' })
  }

  function szerkesztesIndit(sor: Vevo): void {
    setUrlap(urlapVevobol(sor))
    setPanel({ mod: 'szerkesztes', sor })
  }

  // 8. visszajelzési pont: a csak-olvasó szerep NE kapja meg az írás-felületet.
  // A `read` szint a listát és a szerkesztő MEGTEKINTÉSÉT engedi; az új elem, a
  // Mentés és a Törlés `write`-ot kér. A gát a gombokon ÉS a kezelőkben is ott
  // van — a törlésnél a jogosultság-ellenőrzés a `window.confirm` ELŐTT fut,
  // hogy ne kérdezzünk rá egy műveletre, amit úgyis elutasítunk.
  const irhat = useCanWrite('customers')

  function mentes(): void {
    if (!irhat) return
    if (urlap.name.trim() === '') return
    const patch: Record<string, unknown> = { ...urlap, name: urlap.name.trim() }
    if (panel?.mod === 'uj') {
      letrehoz.mutate(patch, { onSuccess: () => setPanel(null) })
    } else if (panel?.mod === 'szerkesztes') {
      modosit.mutate({ alap: panel.sor, patch }, { onSuccess: () => setPanel(null) })
    }
  }

  function torlesIndit(sor: Vevo): void {
    if (!irhat) return
    const biztos = window.confirm(`Biztosan törlöd: „${sor.name}"? A vevő a Lomtárba kerül.`)
    if (!biztos) return
    torol.mutate(sor.id, { onSuccess: () => setPanel(null) })
  }

  const mentesTiltva = urlap.name.trim() === '' || letrehoz.isPending || modosit.isPending

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <div className="relative">
          <MagnifyingGlass
            size={15}
            className="pointer-events-none absolute top-1/2 left-[11px] -translate-y-1/2 text-fg-2"
          />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Keresés név, város, adószám vagy e-mail szerint…"
            aria-label="Vevők keresése"
            className={`${FLD} min-w-[300px] pl-[32px]`}
          />
        </div>
        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">{data ? `${data.total} vevő` : ''}</span>
        {irhat && (
          <button type="button" onClick={ujVevoIndit} className={BTN}>
            <Plus size={16} />
            Új vevő
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('name')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Név {rendezesIkon('name')}
                </button>
              </th>
              <th className={TH}>
                <button
                  type="button"
                  onClick={() => rendezesValt('city')}
                  className="inline-flex items-center gap-[5px]"
                >
                  Város {rendezesIkon('city')}
                </button>
              </th>
              <th className={TH}>Ország</th>
              <th className={TH}>Adószám</th>
              <th className={TH}>Nyelv</th>
              <th className={TH}>E-mail</th>
            </tr>
          </thead>
          <tbody>
            {isPending || isError || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={6}
                isLoading={isPending}
                error={error}
                uresSzoveg={
                  q !== ''
                    ? 'Nincs a keresésnek megfelelő vevő.'
                    : // A gombra csak írás-joggal hivatkozunk — a csak-olvasó nem is látja.
                      irhat
                      ? 'Még nincs vevő — hozz létre egyet az Új vevő gombbal.'
                      : 'Még nincs vevő.'
                }
                refetch={refetch}
              />
            ) : (
              items.map((sor, i) => (
                <tr
                  key={sor.id}
                  onClick={() => szerkesztesIndit(sor)}
                  className={`cursor-pointer hover:bg-panel ${i % 2 === 1 ? 'bg-panel' : ''}`}
                >
                  <td className={`${TD} font-medium`}>{sor.name}</td>
                  <td className={TD}>{sor.city || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{sor.country || '—'}</td>
                  <td className={`${TD} num text-fg-2`}>{sor.taxNumber || '—'}</td>
                  <td className={`${TD} text-fg-2`}>{nyelvCimke(sor.language)}</td>
                  <td className={`${TD} text-fg-2`}>{sor.email || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <OldalsavPanel
        open={panel !== null}
        onClose={() => setPanel(null)}
        title={panel?.mod === 'szerkesztes' ? panel.sor.name : 'Új vevő'}
        footer={
          <div className="flex items-center gap-[10px]">
            {panel?.mod === 'szerkesztes' && irhat && (
              <button
                type="button"
                onClick={() => panel.mod === 'szerkesztes' && torlesIndit(panel.sor)}
                disabled={torol.isPending}
                className={BTN2}
              >
                <Trash size={15} />
                Törlés
              </button>
            )}
            <div className="flex-1" />
            <button type="button" onClick={() => setPanel(null)} className={BTN2}>
              Mégse
            </button>
            {irhat && (
              <button type="button" onClick={mentes} disabled={mentesTiltva} className={BTN}>
                Mentés
              </button>
            )}
          </div>
        }
      >
        <div className="flex flex-col gap-[14px]">
          <Mezo label="Név">
            <input
              value={urlap.name}
              onChange={(e) => setUrlap({ ...urlap, name: e.target.value })}
              className={FLD}
            />
          </Mezo>
          <Mezo label="Ország">
            <input
              value={urlap.country}
              onChange={(e) => setUrlap({ ...urlap, country: e.target.value })}
              className={FLD}
            />
          </Mezo>
          <div className="flex gap-[10px]">
            <div className="w-[130px]">
              <Mezo label="Irányítószám">
                <input
                  value={urlap.postalCode}
                  onChange={(e) => setUrlap({ ...urlap, postalCode: e.target.value })}
                  className={`${FLD} num`}
                />
              </Mezo>
            </div>
            <Mezo label="Város">
              <input
                value={urlap.city}
                onChange={(e) => setUrlap({ ...urlap, city: e.target.value })}
                className={FLD}
              />
            </Mezo>
          </div>
          <Mezo label="Utca">
            <input
              value={urlap.street}
              onChange={(e) => setUrlap({ ...urlap, street: e.target.value })}
              className={FLD}
            />
          </Mezo>
          <div className="flex flex-col gap-[6px]">
            <div className="flex items-center justify-between gap-[10px]">
              <span className="text-[13px] font-medium text-fg-2">Nyomtatott cím</span>
              <button
                type="button"
                onClick={() =>
                  setUrlap({ ...urlap, fullAddress: nyomtatottCimJavaslat(urlap) })
                }
                className={BTN2}
              >
                Kitöltés a fenti mezőkből
              </button>
            </div>
            <textarea
              value={urlap.fullAddress}
              rows={3}
              onChange={(e) => setUrlap({ ...urlap, fullAddress: e.target.value })}
              className="rounded-[9px] border border-border-2 bg-surface px-3 py-2 text-[13px] text-fg"
            />
            <span className="text-[12px] text-fg-2">
              Ez a cím jelenik meg a szállítólevélen és a CMR-en. Ha üresen hagyod, a dokumentumon
              kötőjel (-) jelenik meg helyette.
            </span>
          </div>
          <Mezo label="Adószám">
            <input
              value={urlap.taxNumber}
              onChange={(e) => setUrlap({ ...urlap, taxNumber: e.target.value })}
              className={`${FLD} num`}
            />
          </Mezo>
          <Mezo label="E-mail">
            <input
              type="email"
              value={urlap.email}
              onChange={(e) => setUrlap({ ...urlap, email: e.target.value })}
              className={FLD}
            />
          </Mezo>
          <Mezo label="Nyelv">
            <select
              value={urlap.language}
              onChange={(e) => setUrlap({ ...urlap, language: e.target.value })}
              className={FLD}
            >
              {nyelvOpciok(urlap.language).map((ny) => (
                <option key={ny} value={ny}>
                  {nyelvCimke(ny)}
                </option>
              ))}
            </select>
          </Mezo>
        </div>
      </OldalsavPanel>
    </div>
  )
}
