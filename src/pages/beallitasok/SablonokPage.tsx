/**
 * Sablonok — lista és kötések (48. döntés, 3. terv 7. feladat).
 *
 * Két nézet egy útvonalon: a sablon-lista (fajta-szűrővel, alapértelmezett-
 * jelöléssel, Új sablon + Másolat művelettel) és a Kötések panel
 * (fajtánkénti alapértelmezett sablon + vevő-/termék-szintű kivételek).
 * A sor-kattintás a szerkesztőbe visz (`/beallitasok/sablonok/:id`).
 *
 * A rossz fajtájú kötést a BACKEND veri vissza 400-zal (templates.ts
 * `assertBindingValid`) — itt csak a kényelem kedvéért szűrjük a választható
 * sablonokat fajtára, szabályt nem duplikálunk: a hibaüzenetet a globális
 * mutáció-toast (22. döntés) mutatja meg.
 */
import { useState, type ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'
import { Copy, Plus, Star, Trash } from '@phosphor-icons/react'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCreate, useList, useRemove, useUpdate } from '@/lib/queries'
import {
  KIND_LABELS,
  KIND_VALUES,
  type KotesRow,
  type KotesScope,
  type SablonRow,
} from './sablonSeged'

export function SablonokPage(): ReactElement {
  const [nezet, setNezet] = useState<'sablonok' | 'kotesek'>('sablonok')

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex gap-[6px] border-b border-border">
        {(
          [
            ['sablonok', 'Sablonok'],
            ['kotesek', 'Kötések'],
          ] as const
        ).map(([kulcs, cimke]) => (
          <button
            key={kulcs}
            type="button"
            onClick={() => setNezet(kulcs)}
            className={`-mb-px border-b-2 px-[13px] py-[9px] text-[14px] font-medium ${
              nezet === kulcs
                ? 'border-brand text-fg'
                : 'border-transparent text-fg-2 hover:text-fg'
            }`}
          >
            {cimke}
          </button>
        ))}
      </div>
      {nezet === 'sablonok' ? <SablonLista /> : <KotesekPanel />}
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Lista
 * ------------------------------------------------------------------ */

function SablonLista(): ReactElement {
  const navigate = useNavigate()
  const [fajta, setFajta] = useState('')
  const [ujNyitva, setUjNyitva] = useState(false)
  const [ujFajta, setUjFajta] = useState<string>('delivery')
  const [ujNev, setUjNev] = useState('')

  const { data, isLoading, error, refetch } = useList<SablonRow>('document-templates', {
    status: fajta,
    limit: 500,
  })
  const kotesek = useList<KotesRow>('template-bindings', { limit: 500 })
  const letrehoz = useCreate<SablonRow>('document-templates')
  const torol = useRemove('document-templates')

  /** Az alapértelmezett kötések cél-sablonjai — a lista jelölője. */
  const defaultIds = new Set(
    (kotesek.data?.items ?? []).filter((k) => k.scope === 'default').map((k) => k.templateId),
  )

  /**
   * Sablon → hány HOZZÁRENDELÉS mutat rá. A törlés-gomb ezen áll: a szerver
   * őre (`templates.ts` beforeDelete) 400-at ad a használatban lévő sablonra,
   * de jobb, ha a gomb eleve nem is kattintható — és ha látszik, MIÉRT.
   */
  const kotesDb = new Map<string, number>()
  for (const k of kotesek.data?.items ?? []) {
    kotesDb.set(k.templateId, (kotesDb.get(k.templateId) ?? 0) + 1)
  }

  function torles(sor: SablonRow): void {
    const biztos = window.confirm(
      `Biztosan törlöd: „${sor.name}"? A sablon a Lomtárba kerül, onnan visszaállítható.`,
    )
    if (biztos) torol.mutate(sor.id)
  }

  const items = data?.items ?? []

  function ujSablon(): void {
    letrehoz.mutate(
      { kind: ujFajta, name: ujNev.trim(), body: '', styles: '', layout: {}, translations: {} },
      {
        onSuccess: (sor) => {
          setUjNyitva(false)
          setUjNev('')
          void navigate(`/beallitasok/sablonok/${sor.id}`)
        },
      },
    )
  }

  function masolat(sor: SablonRow): void {
    letrehoz.mutate({
      kind: sor.kind,
      name: `${sor.name} (másolat)`,
      body: sor.body,
      styles: sor.styles,
      layout: sor.layout,
      translations: sor.translations,
    })
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-[10px]">
        <select value={fajta} onChange={(e) => setFajta(e.target.value)} className={FLD}>
          <option value="">Minden fajta</option>
          {KIND_VALUES.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">{data ? `${data.total} sablon` : ''}</span>
        <button type="button" onClick={() => setUjNyitva(!ujNyitva)} className={BTN}>
          <Plus size={16} />
          Új sablon
        </button>
      </div>

      {ujNyitva && (
        <div className="flex flex-wrap items-center gap-[10px] rounded-[var(--radius-lg)] border border-border bg-panel p-[14px]">
          <select value={ujFajta} onChange={(e) => setUjFajta(e.target.value)} className={FLD}>
            {KIND_VALUES.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            value={ujNev}
            onChange={(e) => setUjNev(e.target.value)}
            placeholder="A sablon neve"
            className={`${FLD} min-w-[220px] flex-1`}
          />
          <button
            type="button"
            onClick={ujSablon}
            disabled={letrehoz.isPending || ujNev.trim() === ''}
            className={BTN}
          >
            Létrehozás
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead className="bg-panel">
            <tr>
              <th className={TH}>Név</th>
              <th className={TH}>Fajta</th>
              <th className={TH}>Utolsó módosítás</th>
              <th className={`${TH} text-right`}>Műveletek</th>
            </tr>
          </thead>
          <tbody>
            {isLoading || error || items.length === 0 ? (
              <TablaAllapotSor
                colSpan={4}
                isLoading={isLoading}
                error={error}
                uresSzoveg="Még nincs sablon — hozz létre egyet az Új sablon gombbal."
                refetch={refetch}
              />
            ) : (
              items.map((sor, i) => (
                <tr
                  key={sor.id}
                  onClick={() => void navigate(`/beallitasok/sablonok/${sor.id}`)}
                  className={`cursor-pointer hover:bg-panel ${i % 2 === 1 ? 'bg-panel' : ''}`}
                >
                  <td className={`${TD} font-medium`}>
                    <span className="inline-flex items-center gap-[8px]">
                      {sor.name || '—'}
                      {defaultIds.has(sor.id) && (
                        <span
                          title="Alapértelmezett sablon"
                          className="inline-flex items-center gap-[4px] rounded-full bg-brand/10 px-[8px] py-[2px] text-[11px] font-medium text-brand"
                        >
                          <Star size={12} weight="fill" />
                          alapértelmezett
                        </span>
                      )}
                    </span>
                  </td>
                  <td className={`${TD} text-fg-2`}>{KIND_LABELS[sor.kind]}</td>
                  <td className={`${TD} num text-fg-2`}>{formatHuDateTime(sor.updatedAt)}</td>
                  <td className={`${TD} text-right`}>
                    <button
                      type="button"
                      title="Másolat"
                      aria-label={`„${sor.name}" másolása`}
                      disabled={letrehoz.isPending}
                      onClick={(e) => {
                        e.stopPropagation()
                        masolat(sor)
                      }}
                      className="text-fg-2 transition-colors hover:text-fg disabled:opacity-50"
                    >
                      <Copy size={17} />
                    </button>
                    {(() => {
                      const db = kotesDb.get(sor.id) ?? 0
                      return (
                        <button
                          type="button"
                          title={
                            db > 0
                              ? `Nem törölhető: ${db} hozzárendelés használja. Előbb a Hozzárendelések fülön bontsd őket.`
                              : 'Törlés (a Lomtárba kerül)'
                          }
                          aria-label={`„${sor.name}" törlése`}
                          disabled={db > 0 || torol.isPending}
                          onClick={(e) => {
                            e.stopPropagation()
                            torles(sor)
                          }}
                          className="ml-[12px] text-fg-2 transition-colors hover:text-bad disabled:opacity-30 disabled:hover:text-fg-2"
                        >
                          <Trash size={17} />
                        </button>
                      )
                    })()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ *
 * Kötések
 * ------------------------------------------------------------------ */

interface NevesSor {
  id: string
  updatedAt: string
  name?: string
  productName?: string
}

const SCOPE_LABELS: Record<Exclude<KotesScope, 'default'>, string> = {
  customer: 'Vevő',
  product: 'Termék',
}

function KotesekPanel(): ReactElement {
  const sablonok = useList<SablonRow>('document-templates', { limit: 500 })
  const kotesek = useList<KotesRow>('template-bindings', { limit: 500 })
  // ponytail: a picker az első 500 vevőt/terméket mutatja (a MAX_LIMIT), és
  // e fölött NÉMÁN csonkol — kereshető combobox (q= szűrős useList), ha a
  // törzsadat valaha túlnövi ezt.
  const vevok = useList<NevesSor>('customers', { limit: 500 })
  const termekek = useList<NevesSor>('products', { limit: 500 })

  const letrehoz = useCreate<KotesRow>('template-bindings')
  const modosit = useUpdate<KotesRow>('template-bindings')
  const torol = useRemove('template-bindings')

  const [ujFajta, setUjFajta] = useState<string>('delivery')
  const [ujScope, setUjScope] = useState<Exclude<KotesScope, 'default'>>('customer')
  const [ujScopeId, setUjScopeId] = useState('')
  const [ujSablonId, setUjSablonId] = useState('')

  const osszesSablon = sablonok.data?.items ?? []
  const osszesKotes = kotesek.data?.items ?? []
  const kivetelek = osszesKotes.filter((k) => k.scope !== 'default')

  const sablonNev = (id: string): string => osszesSablon.find((s) => s.id === id)?.name ?? id
  const alanyNev = (k: KotesRow): string => {
    const lista = k.scope === 'customer' ? vevok.data?.items : termekek.data?.items
    const sor = lista?.find((x) => x.id === k.scopeId)
    return sor?.name ?? sor?.productName ?? k.scopeId ?? '—'
  }

  /** Alapértelmezett-váltás: meglévő kötés PATCH, hiányzó POST, üres DELETE. */
  function defaultValt(kind: string, templateId: string): void {
    const meglevo = osszesKotes.find((k) => k.kind === kind && k.scope === 'default')
    if (templateId === '') {
      if (meglevo) torol.mutate(meglevo.id)
    } else if (meglevo) {
      modosit.mutate({ alap: meglevo, patch: { templateId } })
    } else {
      letrehoz.mutate({ kind, scope: 'default', scopeId: null, templateId })
    }
  }

  function ujKives(): void {
    letrehoz.mutate(
      { kind: ujFajta, scope: ujScope, scopeId: ujScopeId, templateId: ujSablonId },
      {
        onSuccess: () => {
          setUjScopeId('')
          setUjSablonId('')
        },
      },
    )
  }

  const alanyLista = (ujScope === 'customer' ? vevok.data?.items : termekek.data?.items) ?? []
  // Kényelmi szűrés, nem szabály: a rossz fajtát a backend 400-zal így is visszaveri.
  const valaszthatoSablonok = (kind: string): SablonRow[] =>
    osszesSablon.filter((s) => s.kind === kind)

  return (
    <div className="flex flex-col gap-[18px]">
      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[14px] font-semibold">Alapértelmezett sablon fajtánként</h2>
        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
          <table className="w-full border-collapse">
            <thead className="bg-panel">
              <tr>
                <th className={TH}>Fajta</th>
                <th className={TH}>Sablon</th>
              </tr>
            </thead>
            <tbody>
              {KIND_VALUES.map((kind) => {
                const meglevo = osszesKotes.find((k) => k.kind === kind && k.scope === 'default')
                return (
                  <tr key={kind}>
                    <td className={`${TD} font-medium`}>{KIND_LABELS[kind]}</td>
                    <td className={TD}>
                      <select
                        value={meglevo?.templateId ?? ''}
                        onChange={(e) => defaultValt(kind, e.target.value)}
                        aria-label={`${KIND_LABELS[kind]} alapértelmezett sablonja`}
                        className={`${FLD} min-w-[260px]`}
                      >
                        <option value="">— nincs —</option>
                        {valaszthatoSablonok(kind).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name || s.id}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-[8px]">
        <h2 className="text-[14px] font-semibold">Vevő- és termék-szintű kivételek</h2>
        <div className="flex flex-wrap items-center gap-[10px] rounded-[var(--radius-lg)] border border-border bg-panel p-[14px]">
          <select value={ujFajta} onChange={(e) => setUjFajta(e.target.value)} className={FLD}>
            {KIND_VALUES.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <select
            value={ujScope}
            onChange={(e) => {
              setUjScope(e.target.value as Exclude<KotesScope, 'default'>)
              setUjScopeId('')
            }}
            className={FLD}
          >
            <option value="customer">Vevő</option>
            <option value="product">Termék</option>
          </select>
          <select
            value={ujScopeId}
            onChange={(e) => setUjScopeId(e.target.value)}
            aria-label={ujScope === 'customer' ? 'Vevő' : 'Termék'}
            className={`${FLD} min-w-[180px]`}
          >
            <option value="">— {ujScope === 'customer' ? 'vevő' : 'termék'} —</option>
            {alanyLista.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name ?? a.productName ?? a.id}
              </option>
            ))}
          </select>
          <select
            value={ujSablonId}
            onChange={(e) => setUjSablonId(e.target.value)}
            aria-label="Sablon"
            className={`${FLD} min-w-[220px]`}
          >
            <option value="">— sablon —</option>
            {valaszthatoSablonok(ujFajta).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name || s.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={ujKives}
            disabled={letrehoz.isPending || ujScopeId === '' || ujSablonId === ''}
            className={BTN2}
          >
            <Plus size={15} />
            Hozzáadás
          </button>
        </div>

        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface">
          <table className="w-full border-collapse">
            <thead className="bg-panel">
              <tr>
                <th className={TH}>Fajta</th>
                <th className={TH}>Hatókör</th>
                <th className={TH}>Vevő / termék</th>
                <th className={TH}>Sablon</th>
                <th className={`${TH} text-right`}>Törlés</th>
              </tr>
            </thead>
            <tbody>
              {kotesek.isLoading || kotesek.error || kivetelek.length === 0 ? (
                <TablaAllapotSor
                  colSpan={5}
                  isLoading={kotesek.isLoading}
                  error={kotesek.error}
                  uresSzoveg="Nincs kivétel — minden fajtára az alapértelmezett sablon érvényes."
                  refetch={kotesek.refetch}
                />
              ) : (
                kivetelek.map((k, i) => (
                  <tr key={k.id} className={i % 2 === 1 ? 'bg-panel' : undefined}>
                    <td className={TD}>{KIND_LABELS[k.kind]}</td>
                    <td className={`${TD} text-fg-2`}>
                      {SCOPE_LABELS[k.scope as Exclude<KotesScope, 'default'>]}
                    </td>
                    <td className={`${TD} font-medium`}>{alanyNev(k)}</td>
                    <td className={TD}>{sablonNev(k.templateId)}</td>
                    <td className={`${TD} text-right`}>
                      <button
                        type="button"
                        title="Kötés törlése"
                        aria-label={`${KIND_LABELS[k.kind]} kötés törlése`}
                        disabled={torol.isPending}
                        onClick={() => torol.mutate(k.id)}
                        className="text-bad transition-colors hover:opacity-70 disabled:opacity-50"
                      >
                        <Trash size={17} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
