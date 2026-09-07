/**
 * `/dokumentumok/etikett` — Etikett-áttekintő (10. terv 6. feladat, v3 11.2.1).
 *
 * Dokumentum-készültségi mátrix rendelésenként: Etikett · Raklapcímke · SZL ·
 * CMR. A képernyő a MŰHELYÉ, ezért a KÉPESSÉG-jog nyitja: `pdf-label: read`
 * elég hozzá (a `GET /labels/overview` is az alatt van) — az operátor
 * `orders` lista-joga NEM nyílik meg tőle. A címkén amúgy is látja a
 * rendelés/termék/vevő-nevet (a `KIND_READS` indoklása).
 *
 * A négy oszlop KÉT külön természetű:
 *  - Etikett/Raklap: KÉZI pipa az `orders.label_done_at` /
 *    `pallet_label_done_at` mezőn (a mezők a sémában LÉTEZNEK — 0 migráció).
 *    Váltani csak `orders: write`-tal lehet (alapból admin, a v3-ban is az
 *    admin váltotta). A verzió-horgony az overview `updatedAt`-ja.
 *  - SZL/CMR: SZÁRMAZTATOTT jelző a jegy létéből (`delivery_notes`), NEM
 *    kattintható. Az elavult `orders.delivery_note`/`cmr` héj-mezőt sem a
 *    szerver, sem ez a képernyő nem olvassa.
 *
 * Nyomtatás a meglévő pdf-úton (`POST /generate-pdf`, `pdf-label` jog): az
 * operátornak JÁR. Sikeres nyomtatás után a pipa automatikus kirakása CSAK
 * írási joggal fut — operátornál a nyomtatás megy, a pipát az admin igazítja
 * (a gomb tooltipje ezt ki is mondja).
 *
 * A lekérdezés kulcsa `['orders', 'labels-overview']`: így az orders-SSE
 * (24. döntés) ÉS a pipa-PATCH `onSettled`-je is magától frissíti.
 */
import { useMemo, useState, type ReactElement } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle, Circle, Printer } from '@phosphor-icons/react'
import { BTN2, FLD, TD, TH } from '@/components/tabla'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { apiFetch } from '@/lib/apiFetch'
import { pdfLetoltes, type PdfValasz } from '@/lib/pdfLetoltes'
import { useCanWrite } from '@/lib/permissions'
import { keys, useUpdate, type Versioned } from '@/lib/queries'
import {
  RENDELES_ALLAPOTOK,
  datumMegjelenit,
  evekHataridobol,
  type RendelesAllapot,
} from '../rendelesSeged'
import {
  ALAP_ETIKETT_NEZET,
  pipaAllapot,
  szurtSorok,
  type EtikettNezet,
  type EtikettSor,
} from './etikettSeged'

/** A kézzel váltható két pipa-mező. */
type PipaMezo = 'labelDoneAt' | 'palletLabelDoneAt'

const CIMKE_FAJTA: Record<PipaMezo, 'box-label' | 'pallet-label'> = {
  labelDoneAt: 'box-label',
  palletLabelDoneAt: 'pallet-label',
}

export function EtikettPage(): ReactElement {
  const irhat = useCanWrite('orders')
  const [nezet, setNezet] = useState<EtikettNezet>(ALAP_ETIKETT_NEZET)
  const frissit = (reszlet: Partial<EtikettNezet>): void =>
    setNezet((elozo) => ({ ...elozo, ...reszlet }))

  const attekinto = useQuery({
    queryKey: [...keys.resource('orders'), 'labels-overview'],
    queryFn: () => apiFetch<{ items: EtikettSor[] }>('/labels/overview'),
  })
  const sorok = attekinto.data?.items ?? []
  const szurt = useMemo(() => szurtSorok(sorok, nezet), [sorok, nezet])
  const evek = useMemo(() => evekHataridobol(sorok), [sorok])

  // --- Kézi pipa (a meglévő orders-PATCH) -------------------------------
  const pipaValt = useUpdate<Versioned>('orders')
  function pipaIr(sor: EtikettSor, mezo: PipaMezo, ertek: string): void {
    if (!irhat) return
    pipaValt.mutate({
      alap: { id: sor.id, updatedAt: sor.updatedAt },
      patch: { [mezo]: ertek },
    })
  }

  // --- Nyomtatás (a meglévő pdf-út, `pdf-label` jog) --------------------
  const nyomtatas = useMutation({
    mutationFn: (v: { sor: EtikettSor; mezo: PipaMezo }) =>
      apiFetch<PdfValasz>('/generate-pdf', {
        method: 'POST',
        body: { kind: CIMKE_FAJTA[v.mezo], entityId: v.sor.id },
      }),
    onSuccess: (valasz, v) => {
      pdfLetoltes(valasz)
      // v3-viselkedés: a sikeres nyomtatás kirakja a pipát — de csak írási
      // joggal, és csak ha még nem volt kész (a régi dátumot nem írjuk át).
      if (irhat && v.sor[v.mezo] === '') pipaIr(v.sor, v.mezo, new Date().toISOString())
    },
  })

  /** Kézi pipa-cella: gomb írási joggal, letiltott jelző nélküle. */
  function PipaCella({ sor, mezo, cimke }: { sor: EtikettSor; mezo: PipaMezo; cimke: string }): ReactElement {
    const allapot = pipaAllapot(sor[mezo])
    return (
      <td className={TD}>
        <button
          type="button"
          aria-label={cimke}
          aria-pressed={allapot.kesz}
          disabled={!irhat}
          onClick={() => pipaIr(sor, mezo, allapot.kesz ? '' : new Date().toISOString())}
          title={
            irhat
              ? 'Kézi pipa — kattints a váltáshoz.'
              : 'A pipát az admin állítja (orders: write). A nyomtatás ettől függetlenül megy.'
          }
          // Érintőfelület: a kapcsoló ugyanabban a sorban áll az 52 px-es
          // nyomtatógombokkal — ujjal is célozhatónak kell lennie (FEL-04).
          className="inline-flex min-h-[var(--field)] items-center gap-[6px] px-[4px] text-[13px] disabled:cursor-default disabled:opacity-100"
        >
          {allapot.kesz ? (
            <CheckCircle size={17} weight="fill" className="text-good" />
          ) : (
            <Circle size={17} className="text-fg-2" />
          )}
          <span className={allapot.kesz ? 'text-fg' : 'text-fg-2'}>
            {allapot.kesz ? allapot.cimke : '—'}
          </span>
        </button>
      </td>
    )
  }

  /** Származtatott jelző-cella (SZL/CMR) — nem kapcsoló. */
  function JelzoCella({ kesz }: { kesz: boolean }): ReactElement {
    return (
      <td className={TD}>
        <span className="inline-flex items-center gap-[6px] text-[13px]">
          {kesz ? (
            <CheckCircle size={17} weight="fill" className="text-good" />
          ) : (
            <Circle size={17} className="text-fg-2" />
          )}
          <span className={kesz ? 'text-fg' : 'text-fg-2'}>{kesz ? 'kiállítva' : '—'}</span>
        </span>
      </td>
    )
  }

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex flex-wrap items-center gap-[10px]">
        <input
          value={nezet.q}
          onChange={(e) => frissit({ q: e.target.value })}
          placeholder="Keresés rendelés, termék vagy vevő szerint…"
          aria-label="Keresés az etikett-áttekintőben"
          className={`${FLD} min-w-[280px]`}
        />
        <select
          value={nezet.allapotok[0] ?? ''}
          onChange={(e) =>
            frissit({
              allapotok: e.target.value === '' ? [] : [e.target.value as RendelesAllapot],
            })
          }
          aria-label="Szűrés állapot szerint"
          className={FLD}
        >
          <option value="">Minden állapot</option>
          {RENDELES_ALLAPOTOK.map((allapot) => (
            <option key={allapot} value={allapot}>
              {allapot}
            </option>
          ))}
        </select>
        <select
          value={nezet.ev}
          onChange={(e) => frissit({ ev: e.target.value })}
          aria-label="Szűrés év szerint"
          className={FLD}
        >
          <option value="">Minden év</option>
          {evek.map((ev) => (
            <option key={ev} value={ev}>
              {ev}
            </option>
          ))}
        </select>
        <label className="inline-flex min-h-[var(--field)] items-center gap-[7px] text-[13px] text-fg-2">
          <input
            type="checkbox"
            checked={nezet.keszElrejt}
            onChange={(e) => frissit({ keszElrejt: e.target.checked })}
            className="size-[18px]"
          />
          Kiszállítva/Számlázva elrejtése
        </label>
        <div className="flex-1" />
        <span className="text-[13px] text-fg-2">{szurt.length} rendelés</span>
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-surface">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>Rendelés</th>
              <th className={TH}>Termék</th>
              <th className={TH}>Vevő</th>
              <th className={TH}>Határidő</th>
              <th className={TH}>Etikett</th>
              <th className={TH}>Raklapcímke</th>
              <th className={TH}>SZL</th>
              <th className={TH}>CMR</th>
              <th className={TH}>Nyomtatás</th>
            </tr>
          </thead>
          <tbody>
            {attekinto.isPending || attekinto.isError || szurt.length === 0 ? (
              <TablaAllapotSor
                colSpan={9}
                isLoading={attekinto.isPending}
                error={attekinto.error}
                uresSzoveg={
                  sorok.length === 0
                    ? 'Nincs rendelés.'
                    : 'A szűrőkre egy rendelés sem illik.'
                }
                refetch={() => void attekinto.refetch()}
              />
            ) : (
              szurt.map((sor) => (
                <tr key={sor.id}>
                  {/* Saját szám a fő azonosító, a vevő rendelésszáma alatta —
                      a műhely az egyiket, a kereskedelem a másikat keresi. */}
                  <td className={TD}>
                    <span className="font-medium">{sor.ownOrderNumber || '—'}</span>
                    {sor.orderNumber !== '' && (
                      <span className="ml-[8px] text-[12px] text-fg-2">{sor.orderNumber}</span>
                    )}
                  </td>
                  <td className={TD}>{sor.productName || sor.designation || '—'}</td>
                  <td className={TD}>{sor.customerName || '—'}</td>
                  <td className={TD}>{datumMegjelenit(sor.requiredDate)}</td>
                  <PipaCella sor={sor} mezo="labelDoneAt" cimke="Etikett kész" />
                  <PipaCella sor={sor} mezo="palletLabelDoneAt" cimke="Raklapcímke kész" />
                  <JelzoCella kesz={sor.szl} />
                  <JelzoCella kesz={sor.cmr} />
                  <td className={TD}>
                    <div className="flex gap-[6px]">
                      <button
                        type="button"
                        aria-label="Dobozcímke nyomtatása"
                        title={`Dobozcímke${sor.boxesCount === null ? '' : ` — ${sor.boxesCount} doboz`}`}
                        disabled={nyomtatas.isPending}
                        onClick={() => nyomtatas.mutate({ sor, mezo: 'labelDoneAt' })}
                        className={BTN2}
                      >
                        <Printer size={15} />
                        Doboz
                      </button>
                      <button
                        type="button"
                        aria-label="Raklapcímke nyomtatása"
                        title={`Raklapcímke${sor.palletsCount === null ? '' : ` — ${sor.palletsCount} raklap`}`}
                        disabled={nyomtatas.isPending}
                        onClick={() => nyomtatas.mutate({ sor, mezo: 'palletLabelDoneAt' })}
                        className={BTN2}
                      >
                        <Printer size={15} />
                        Raklap
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
