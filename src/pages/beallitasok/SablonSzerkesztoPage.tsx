/**
 * Sablon-szerkesztő — négy fül élő előnézettel (48. döntés) + Verziók fül.
 *
 *  - Elrendezés: lapméret/margók, címke-fajtánál rács — mezőkként a layout JSON-ba.
 *  - Tartalom: body + helyőrző-beszúrók a TEMPLATE_CATALOG-ból, {{#items}} blokkal.
 *  - Szótár: translations kulcs–nyelv rács (hu/en/de).
 *  - Haladó: nyers body + styles.
 *  - Verziók: a verziólista; kiválasztva az ELŐNÉZET a verzió tartalmát
 *    mutatja, a Visszaállítás a tartalmat PATCH-eli vissza (45. döntés —
 *    nincs külön végpont, a 409-út és az automatikus verzió-mentés ingyen jár).
 *
 * Az előnézet NEM szerverhívás: a contracts `fillTemplate`-je fut a katalógus
 * mintaértékeivel — pontosan az a kód, ami a szerveren nyomtatáskor.
 *
 * Hibautak: a `validateTemplateBody` (ugyanaz a kód, mint a szerveren) ÉLŐBEN
 * jelez a Tartalom fülön; a mentés 400-as `fields` térképe (kulcs = helyőrző)
 * ugyanott jelenik meg. A globális mutáció-toast (22. döntés) MARAD: a
 * `meta.csendes` kimenekülő ág mutációnként néma — kikapcsolva a hálózati és
 * 500-as hibák is némák lennének, ami pont a v3 néma hibaútját hozná vissza.
 *
 * A mentés `alap`-ja a PISZKOZAT betöltésekor látott rekord (nem a query friss
 * adata): ha közben más mentett, a verzió-fejléc eltér → 409 → UtkozesDialog,
 * ahogy a 25. döntés kéri — a friss adatra alapozás némán felülírna.
 */
import { useMemo, useRef, useState, type ReactElement } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowCounterClockwise, CaretLeft, FloppyDisk } from '@phosphor-icons/react'
import { FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { useItem, useUpdate } from '@/lib/queries'
import {
  KIND_LABELS,
  TEMPLATE_CATALOG,
  validateTemplateBody,
  type TemplateField,
  cimkeFajta,
  elonezetHtml,
  elrendezesBol,
  helyorzoHibak,
  layoutba,
  szotarObjektum,
  szotarSorok,
  type Elrendezes,
  type SablonRow,
  type SzotarSor,
} from './sablonSeged'

type Ful = 'elrendezes' | 'tartalom' | 'szotar' | 'halado' | 'verziok'

const FULEK: Array<[Ful, string]> = [
  ['elrendezes', 'Elrendezés'],
  ['tartalom', 'Tartalom'],
  ['szotar', 'Szótár'],
  ['halado', 'Haladó'],
  ['verziok', 'Verziók'],
]

/** A `GET /document-templates/:id/versions` egy sora (könnyű lista). */
interface VerzioInfo {
  id: string
  templateId: string
  version: number
  name: string
  savedBy: string
  createdAt: string
}

/** A `GET .../versions/:version` teljes tartalma — layout/translations objektum. */
interface VerzioTartalom extends VerzioInfo {
  body: string
  styles: string
  layout: Record<string, unknown>
  translations: Record<string, Record<string, string>>
}

const AREA =
  'min-h-[260px] w-full flex-1 resize-y rounded-[9px] border border-border-2 bg-surface p-[11px] font-mono text-[12.5px] leading-[1.5] text-fg'
const CHIP =
  'rounded-[7px] border border-border-2 bg-surface px-[9px] py-[4px] text-[12px] hover:border-brand hover:text-brand'
const CIMKE = 'text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2'

export function SablonSzerkesztoPage(): ReactElement {
  const { id } = useParams<{ id: string }>()
  const { data, isLoading, error } = useItem<SablonRow>('document-templates', id)
  const mentes = useUpdate<SablonRow>('document-templates')

  const [ful, setFul] = useState<Ful>('tartalom')
  const [nyelv, setNyelv] = useState('hu')

  // A piszkozat. Az `alap` a betöltéskori rekord — a verzió-fejléc forrása
  // (ld. a fájl fejlécét). Render-közbeni state-igazítás: új id → új piszkozat.
  //
  // A 409-dialógus két kimenete és a fagyasztott draft köre:
  //  - „Az én verzióm nyer": az újraküldés a hook belsejében fut, a mi
  //    per-hívásos onSuccess-ünk nélkül — az alap-ot a lenti render-igazítás
  //    szinkronizálja a `mentes.data`-ból (az CSAK a saját sikeres
  //    mutációnkra változik, SSE/mások soha nem írják).
  //  - „A szerveré nyer": a query frissül, de a draft szándékosan fagyott
  //    marad — a képernyő ilyenkor a „Szerver-állapot betöltése" gombot
  //    kínálja (akkor látszik, ha a szerver a mi alapunknál előrébb jár).
  const [alap, setAlap] = useState<SablonRow | null>(null)
  const [nev, setNev] = useState('')
  const [body, setBody] = useState('')
  const [styles, setStyles] = useState('')
  const [elr, setElr] = useState<Elrendezes>(() => elrendezesBol({}))
  const [sorok, setSorok] = useState<SzotarSor[]>([])
  const [szerverHibak, setSzerverHibak] = useState<Record<string, string>>({})
  const [valasztottVerzio, setValasztottVerzio] = useState<number | null>(null)

  /** A teljes draft újratöltése egy rekordból — init, visszaállítás és a
   * „Szerver-állapot betöltése" közös útja. */
  function draftBetolt(sor: SablonRow): void {
    setAlap(sor)
    setNev(sor.name)
    setBody(sor.body)
    setStyles(sor.styles)
    setElr(elrendezesBol(sor.layout))
    setSorok(szotarSorok(sor.translations))
    setSzerverHibak({})
    setValasztottVerzio(null)
  }

  if (data && data.id !== alap?.id) draftBetolt(data)

  // A 409-dialógus „újraküldés" ága után a friss rekord csak a `mentes.data`-n
  // érkezik — enélkül az alap.updatedAt elavult maradna, és minden további
  // mentés feleslegesen 409-ezne. CSAK ELŐRE szinkronizál (`>` és nem `!==`):
  // a „Szerver-állapot betöltése" után az alap újabb lehet a legutóbbi saját
  // mutáció-válasznál, és a `!==` ilyenkor visszahúzná az elavultra.
  if (mentes.data && mentes.data.id === alap?.id && mentes.data.updatedAt > alap.updatedAt) {
    setAlap(mentes.data)
  }

  // Az ISO-időbélyeg lexikografikusan is időrendi: a gomb csak akkor látszik,
  // ha a szerver TÉNYLEG előrébb jár (mentés közbeni átmeneti eltérésre nem).
  const szerverElorebbJar = data !== undefined && alap !== null && data.updatedAt > alap.updatedAt

  const verziok = useQuery({
    queryKey: ['document-templates', 'verziok', id],
    queryFn: () =>
      apiFetch<{ items: VerzioInfo[]; total: number }>(`/document-templates/${id ?? ''}/versions`),
    enabled: typeof id === 'string' && id !== '',
  })
  const verzio = useQuery({
    queryKey: ['document-templates', 'verziok', id, valasztottVerzio],
    queryFn: () =>
      apiFetch<VerzioTartalom>(
        `/document-templates/${id ?? ''}/versions/${valasztottVerzio ?? 0}`,
      ),
    enabled: valasztottVerzio !== null,
  })

  const kind = alap?.kind
  const szotar = useMemo(() => szotarObjektum(sorok), [sorok])

  /** Élő validálás — UGYANAZ a kód, mint a szerver mentéskori ellenőrzése. */
  const eloHibak = useMemo(
    () => (kind ? validateTemplateBody(kind, body, szotar) : []),
    [kind, body, szotar],
  )

  /** A Verziók fülön kiválasztott verzió tartalma — az előnézet forrása ott. */
  const verzioElonezet = ful === 'verziok' && valasztottVerzio !== null ? verzio.data : undefined

  const elonezet = useMemo(() => {
    if (!kind) return ''
    if (verzioElonezet) {
      return elonezetHtml(
        kind,
        verzioElonezet.body,
        verzioElonezet.styles,
        verzioElonezet.translations,
        nyelv,
        elrendezesBol(verzioElonezet.layout),
      )
    }
    return elonezetHtml(kind, body, styles, szotar, nyelv, elr)
  }, [kind, body, styles, szotar, nyelv, elr, verzioElonezet])

  // A szerver-hibatérkép a következő szerkesztésig él — utána az élő
  // validálás (ugyanaz a kód) az igazságforrás.
  function bodyValt(uj: string): void {
    setBody(uj)
    if (Object.keys(szerverHibak).length > 0) setSzerverHibak({})
  }
  function sorokValt(uj: SzotarSor[]): void {
    setSorok(uj)
    if (Object.keys(szerverHibak).length > 0) setSzerverHibak({})
  }

  const bodyRef = useRef<HTMLTextAreaElement>(null)

  function beszur(szoveg: string): void {
    const el = bodyRef.current
    if (!el) {
      bodyValt(body + szoveg)
      return
    }
    const eleje = el.selectionStart
    const vege = el.selectionEnd
    bodyValt(body.slice(0, eleje) + szoveg + body.slice(vege))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(eleje + szoveg.length, eleje + szoveg.length)
    })
  }

  function ment(): void {
    if (!alap) return
    mentes.mutate(
      {
        alap,
        patch: {
          name: nev,
          body,
          styles,
          layout: layoutba(elr, alap.layout),
          translations: szotar,
        },
      },
      {
        onSuccess: (friss) => {
          setAlap(friss)
          setSzerverHibak({})
        },
        onError: (err) => {
          const hibak = helyorzoHibak(err)
          if (Object.keys(hibak).length > 0) {
            setSzerverHibak(hibak)
            setFul('tartalom')
          }
        },
      },
    )
  }

  function visszaallit(v: VerzioTartalom): void {
    if (!alap) return
    const biztos = window.confirm(
      `Visszaállítod a(z) ${v.version}. verziót? Az előnézet jobbra már a verzió tartalmát mutatja; a mostani állapot új verzióként megőrződik.`,
    )
    if (!biztos) return
    mentes.mutate(
      {
        alap,
        patch: {
          name: v.name,
          body: v.body,
          styles: v.styles,
          layout: v.layout,
          translations: v.translations,
        },
      },
      { onSuccess: draftBetolt },
    )
  }

  if (isLoading) return <p className="text-fg-2">Betöltés…</p>
  if (error || !alap || !kind) {
    return (
      <div className="flex flex-col items-start gap-[10px]">
        <p className="text-bad">A sablon nem tölthető be.</p>
        <Link to="/beallitasok/sablonok" className="font-medium underline">
          Vissza a sablonokhoz
        </Link>
      </div>
    )
  }

  const katalogus = TEMPLATE_CATALOG[kind]
  const szotarKulcsok = sorok.map((s) => s.key.trim()).filter((k) => k !== '')

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <Link
          to="/beallitasok/sablonok"
          className="inline-flex items-center gap-[4px] text-[13px] text-fg-2 hover:text-fg"
        >
          <CaretLeft size={15} />
          Sablonok
        </Link>
        <input
          value={nev}
          onChange={(e) => setNev(e.target.value)}
          aria-label="A sablon neve"
          className={`${FLD} min-w-[220px] flex-1 font-medium`}
        />
        <span className="rounded-full bg-panel px-[10px] py-[4px] text-[12px] text-fg-2">
          {KIND_LABELS[kind]}
        </span>
        {eloHibak.length > 0 && (
          <span className="text-[13px] font-medium text-bad">
            {eloHibak.length} helyőrző-hiba
          </span>
        )}
        {szerverElorebbJar && (
          <button
            type="button"
            title="A sablont időközben más módosította — a piszkozat elvetése és a szerver-állapot betöltése"
            onClick={() => {
              if (data) draftBetolt(data)
            }}
            className="inline-flex h-[var(--btn)] items-center gap-[6px] rounded-[9px] border border-border-2 bg-surface px-[13px] text-[13px]"
          >
            <ArrowCounterClockwise size={15} />
            Szerver-állapot betöltése
          </button>
        )}
        <button
          type="button"
          onClick={ment}
          disabled={mentes.isPending}
          className="inline-flex h-[var(--btn)] items-center gap-[8px] rounded-[10px] border border-brand bg-brand px-[15px] text-[14px] font-medium text-brand-fg disabled:opacity-50"
        >
          <FloppyDisk size={16} />
          {mentes.isPending ? 'Mentés…' : 'Mentés'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-[14px] xl:grid-cols-2">
        {/* Bal: fülek */}
        <div className="flex min-w-0 flex-col gap-[10px]">
          <div className="flex gap-[4px] border-b border-border">
            {FULEK.map(([kulcs, cimke]) => (
              <button
                key={kulcs}
                type="button"
                onClick={() => setFul(kulcs)}
                className={`-mb-px border-b-2 px-[11px] py-[8px] text-[13.5px] font-medium ${
                  ful === kulcs
                    ? 'border-brand text-fg'
                    : 'border-transparent text-fg-2 hover:text-fg'
                }`}
              >
                {cimke}
              </button>
            ))}
          </div>

          {ful === 'elrendezes' && <ElrendezesFul kind={kind} elr={elr} setElr={setElr} />}

          {ful === 'tartalom' && (
            <TartalomFul
              katalogusFields={katalogus.fields}
              katalogusItemFields={katalogus.itemFields}
              szotarKulcsok={szotarKulcsok}
              body={body}
              bodyRef={bodyRef}
              bodyValt={bodyValt}
              beszur={beszur}
              eloHibak={eloHibak}
              szerverHibak={szerverHibak}
            />
          )}

          {ful === 'szotar' && <SzotarFul sorok={sorok} sorokValt={sorokValt} />}

          {ful === 'halado' && (
            <div className="flex flex-col gap-[10px]">
              <label className="flex flex-col gap-[5px]">
                <span className={CIMKE}>Nyers body (HTML + helyőrzők)</span>
                <textarea
                  value={body}
                  onChange={(e) => bodyValt(e.target.value)}
                  className={AREA}
                  spellCheck={false}
                />
              </label>
              <label className="flex flex-col gap-[5px]">
                <span className={CIMKE}>Styles (CSS)</span>
                <textarea
                  value={styles}
                  onChange={(e) => setStyles(e.target.value)}
                  className={AREA}
                  spellCheck={false}
                />
              </label>
            </div>
          )}

          {ful === 'verziok' && (
            <VerziokFul
              verziok={verziok.data?.items ?? []}
              isLoading={verziok.isLoading}
              error={verziok.error}
              valasztott={valasztottVerzio}
              valaszt={setValasztottVerzio}
              tartalom={verzio.data}
              tartalomToltodik={verzio.isLoading}
              visszaallit={visszaallit}
              mentesFolyamatban={mentes.isPending}
            />
          )}
        </div>

        {/* Jobb: élő előnézet */}
        <div className="flex min-w-0 flex-col gap-[6px]">
          <div className="flex items-center gap-[10px]">
            <span className={CIMKE}>
              Élő előnézet
              {verzioElonezet ? ` — ${verzioElonezet.version}. verzió` : ''}
            </span>
            <div className="flex-1" />
            <select
              value={nyelv}
              onChange={(e) => setNyelv(e.target.value)}
              aria-label="Előnézet nyelve"
              className={FLD}
            >
              <option value="hu">magyar</option>
              <option value="en">angol</option>
              <option value="de">német</option>
            </select>
          </div>
          <iframe
            title="Élő előnézet"
            sandbox=""
            srcDoc={elonezet}
            className="min-h-[72vh] w-full flex-1 rounded-[var(--radius-lg)] border border-border bg-white"
          />
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Fülek
 * ------------------------------------------------------------------ */

function SzamMezo({
  cimke,
  ertek,
  valt,
}: {
  cimke: string
  ertek: number
  valt: (n: number) => void
}): ReactElement {
  return (
    <label className="flex flex-col gap-[5px]">
      <span className={CIMKE}>{cimke}</span>
      <input
        type="number"
        value={ertek}
        onChange={(e) => valt(Number(e.target.value))}
        className={`${FLD} num w-[110px]`}
      />
    </label>
  )
}

function ElrendezesFul({
  kind,
  elr,
  setElr,
}: {
  kind: SablonRow['kind']
  elr: Elrendezes
  setElr: (e: Elrendezes) => void
}): ReactElement {
  return (
    <div className="flex flex-col gap-[16px]">
      <label className="flex flex-col gap-[5px]">
        {/* A felirat TÁJOLÁS, nem „Lapméret": a választó csak az A4 két
            állását kínálja, és a `layoutba` a lapméretet fixen A4-re írja. A
            korábbi felirat lapméret-választást ígért, ami nem létezett. */}
        <span className={CIMKE}>Tájolás</span>
        <select
          value={elr.orientation}
          onChange={(e) =>
            setElr({ ...elr, orientation: e.target.value === 'landscape' ? 'landscape' : 'portrait' })
          }
          className={`${FLD} w-[160px]`}
        >
          <option value="portrait">A4 álló</option>
          <option value="landscape">A4 fekvő</option>
        </select>
      </label>

      <div className="flex flex-col gap-[8px]">
        <span className={CIMKE}>Margók (mm)</span>
        <div className="flex flex-wrap gap-[10px]">
          <SzamMezo cimke="Felső" ertek={elr.marginTop} valt={(n) => setElr({ ...elr, marginTop: n })} />
          <SzamMezo cimke="Jobb" ertek={elr.marginRight} valt={(n) => setElr({ ...elr, marginRight: n })} />
          <SzamMezo cimke="Alsó" ertek={elr.marginBottom} valt={(n) => setElr({ ...elr, marginBottom: n })} />
          <SzamMezo cimke="Bal" ertek={elr.marginLeft} valt={(n) => setElr({ ...elr, marginLeft: n })} />
        </div>
      </div>

      {cimkeFajta(kind) && (
        <div className="flex flex-col gap-[8px]">
          <span className={CIMKE}>Címke-rács</span>
          <div className="flex flex-wrap gap-[10px]">
            <SzamMezo cimke="Oszlopok" ertek={elr.gridCols} valt={(n) => setElr({ ...elr, gridCols: Math.max(1, n) })} />
            <SzamMezo cimke="Sorok" ertek={elr.gridRows} valt={(n) => setElr({ ...elr, gridRows: Math.max(1, n) })} />
            <SzamMezo cimke="Cellabelső vízsz. (mm)" ertek={elr.cellPaddingH} valt={(n) => setElr({ ...elr, cellPaddingH: n })} />
            <SzamMezo cimke="Cellabelső függ. (mm)" ertek={elr.cellPaddingV} valt={(n) => setElr({ ...elr, cellPaddingV: n })} />
          </div>
          <p className="text-[12.5px] text-fg-2">
            Az előnézet egy ívnyi rácsot mutat — nyomtatáskor a szerver ugyanezekkel az
            értékekkel tördel több ívre.
          </p>
        </div>
      )}
    </div>
  )
}

function BeszuroCsoport({
  cim,
  mezok,
  beszur,
}: {
  cim: string
  mezok: TemplateField[]
  beszur: (szoveg: string) => void
}): ReactElement {
  return (
    <div className="flex flex-col gap-[6px]">
      <span className={CIMKE}>{cim}</span>
      <div className="flex flex-wrap gap-[6px]">
        {mezok.map((mezo) => (
          <button
            key={mezo.name}
            type="button"
            title={`{{${mezo.name}}}`}
            onClick={() => beszur(`{{${mezo.name}}}`)}
            className={CHIP}
          >
            {mezo.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function TartalomFul({
  katalogusFields,
  katalogusItemFields,
  szotarKulcsok,
  body,
  bodyRef,
  bodyValt,
  beszur,
  eloHibak,
  szerverHibak,
}: {
  katalogusFields: TemplateField[]
  katalogusItemFields: TemplateField[]
  szotarKulcsok: string[]
  body: string
  bodyRef: React.RefObject<HTMLTextAreaElement | null>
  bodyValt: (uj: string) => void
  beszur: (szoveg: string) => void
  eloHibak: Array<{ placeholder: string; message: string }>
  szerverHibak: Record<string, string>
}): ReactElement {
  // A szerver-hibák közül csak az kell, amit az élő validálás (ugyanaz a
  // kód) éppen nem mutat — a többi dupla sor lenne.
  const eloKulcsok = new Set(eloHibak.map((h) => h.placeholder))
  const tobbletSzerverHibak = Object.entries(szerverHibak).filter(([k]) => !eloKulcsok.has(k))

  return (
    <div className="flex flex-col gap-[12px]">
      <textarea
        ref={bodyRef}
        value={body}
        onChange={(e) => bodyValt(e.target.value)}
        aria-label="Sablonszöveg"
        className={AREA}
        spellCheck={false}
      />

      {(eloHibak.length > 0 || tobbletSzerverHibak.length > 0) && (
        <div
          role="alert"
          className="flex flex-col gap-[3px] rounded-[var(--radius)] border border-bad/40 bg-bad/10 p-[11px] text-[13px] text-bad"
        >
          {eloHibak.map((hiba) => (
            <div key={hiba.placeholder}>
              <span className="font-mono font-medium">{`{{${hiba.placeholder}}}`}</span> —{' '}
              {hiba.message}
            </div>
          ))}
          {tobbletSzerverHibak.map(([helyorzo, uzenet]) => (
            <div key={helyorzo}>
              <span className="font-mono font-medium">{`{{${helyorzo}}}`}</span> — {uzenet}
            </div>
          ))}
        </div>
      )}

      <BeszuroCsoport cim="Mezők" mezok={katalogusFields} beszur={beszur} />

      {katalogusItemFields.length > 0 && (
        <>
          <div className="flex flex-col gap-[6px]">
            <span className={CIMKE}>Tétel-ciklus</span>
            <div>
              <button
                type="button"
                onClick={() => beszur('{{#items}}\n\n{{/items}}')}
                className={CHIP}
              >
                {'{{#items}} … {{/items}} blokk'}
              </button>
            </div>
          </div>
          <BeszuroCsoport cim="Tétel-mezők (a cikluson belül)" mezok={katalogusItemFields} beszur={beszur} />
        </>
      )}

      {szotarKulcsok.length > 0 && (
        <div className="flex flex-col gap-[6px]">
          <span className={CIMKE}>Szótár</span>
          <div className="flex flex-wrap gap-[6px]">
            {szotarKulcsok.map((kulcs) => (
              <button
                key={kulcs}
                type="button"
                title={`{{t.${kulcs}}}`}
                onClick={() => beszur(`{{t.${kulcs}}}`)}
                className={`${CHIP} font-mono`}
              >
                t.{kulcs}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function SzotarFul({
  sorok,
  sorokValt,
}: {
  sorok: SzotarSor[]
  sorokValt: (uj: SzotarSor[]) => void
}): ReactElement {
  function frissit(i: number, mezo: keyof SzotarSor, ertek: string): void {
    sorokValt(sorok.map((sor, j) => (j === i ? { ...sor, [mezo]: ertek } : sor)))
  }

  return (
    <div className="flex flex-col items-start gap-[10px]">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {['Kulcs', 'Magyar', 'Angol', 'Német', ''].map((cim, i) => (
              <th key={i} className="pb-[6px] pr-[8px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2">
                {cim}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorok.map((sor, i) => (
            <tr key={i}>
              {(['key', 'hu', 'en', 'de'] as const).map((mezo) => (
                <td key={mezo} className="pb-[6px] pr-[8px]">
                  <input
                    value={sor[mezo]}
                    onChange={(e) => frissit(i, mezo, e.target.value)}
                    aria-label={`${sor.key || 'új kulcs'} — ${mezo}`}
                    className={`${FLD} w-full ${mezo === 'key' ? 'font-mono' : ''}`}
                  />
                </td>
              ))}
              <td className="pb-[6px]">
                <button
                  type="button"
                  title="Sor törlése"
                  aria-label={`„${sor.key}" sor törlése`}
                  onClick={() => sorokValt(sorok.filter((_, j) => j !== i))}
                  className="text-fg-2 hover:text-bad"
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorok.length === 0 && (
        <p className="text-[13px] text-fg-2">
          Még nincs szótár-kulcs. A kulcsokra a sablonban {'{{t.kulcs}}'} alakban hivatkozhatsz.
        </p>
      )}
      <button
        type="button"
        onClick={() => sorokValt([...sorok, { key: '', hu: '', en: '', de: '' }])}
        className="inline-flex h-[var(--btn)] items-center gap-[6px] rounded-[9px] border border-border-2 bg-surface px-[13px] text-[13px]"
      >
        Új sor
      </button>
    </div>
  )
}

function VerziokFul({
  verziok,
  isLoading,
  error,
  valasztott,
  valaszt,
  tartalom,
  tartalomToltodik,
  visszaallit,
  mentesFolyamatban,
}: {
  verziok: VerzioInfo[]
  isLoading: boolean
  error: unknown
  valasztott: number | null
  valaszt: (v: number | null) => void
  tartalom: VerzioTartalom | undefined
  tartalomToltodik: boolean
  visszaallit: (v: VerzioTartalom) => void
  mentesFolyamatban: boolean
}): ReactElement {
  if (isLoading) return <p className="text-fg-2">Betöltés…</p>
  if (error) return <p className="text-bad">A verziólista nem tölthető be.</p>
  if (verziok.length === 0) {
    return (
      <p className="text-fg-2">
        Még nincs mentett verzió — az első tartalmi módosítás mentésekor születik.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-[10px]">
      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              {['Verzió', 'Név', 'Ki mentette le', 'Mikor'].map((cim) => (
                <th
                  key={cim}
                  className="h-[34px] px-[12px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2"
                >
                  {cim}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {verziok.map((v) => (
              <tr
                key={v.id}
                onClick={() => valaszt(valasztott === v.version ? null : v.version)}
                className={`cursor-pointer border-t border-border text-[var(--fs-sm)] hover:bg-panel ${
                  valasztott === v.version ? 'bg-brand/10' : ''
                }`}
              >
                <td className="num px-[12px] py-[8px] font-medium">{v.version}.</td>
                <td className="px-[12px] py-[8px]">{v.name || '—'}</td>
                <td className="px-[12px] py-[8px] text-fg-2">{v.savedBy || '—'}</td>
                <td className="num px-[12px] py-[8px] text-fg-2">{formatHuDateTime(v.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {valasztott !== null &&
        (tartalomToltodik ? (
          <p className="text-fg-2">A verzió tartalma töltődik…</p>
        ) : tartalom ? (
          <div className="flex items-center gap-[10px] rounded-[var(--radius)] border border-border bg-panel p-[11px]">
            <p className="flex-1 text-[13px] text-fg-2">
              Az előnézet a(z) {tartalom.version}. verzió tartalmát mutatja.
            </p>
            <button
              type="button"
              onClick={() => visszaallit(tartalom)}
              disabled={mentesFolyamatban}
              className="inline-flex h-[var(--btn)] items-center gap-[8px] rounded-[10px] border border-brand bg-brand px-[15px] text-[14px] font-medium text-brand-fg disabled:opacity-50"
            >
              <ArrowCounterClockwise size={16} />
              Visszaállítás
            </button>
          </div>
        ) : null)}
    </div>
  )
}
