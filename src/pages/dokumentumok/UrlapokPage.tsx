/**
 * `/dokumentumok/urlapok` — a két hivatalos nyomtatvány kitöltése (62. döntés,
 * 10. terv 8. feladat).
 *
 * A kitöltés a SZERVEREN történik az eredeti fájlokra (`POST /forms/…`), a
 * válasz maga a kész xlsx/PDF — a képernyő csak összeszedi a mezőket és
 * letölti a bájtokat. A kitöltés-történet alul: sorra kattintva az adatok
 * visszatöltődnek az űrlapba (másolat-alap), a törlés lomtárba tesz.
 *
 * ponytail: nincs űrlap-könyvtár és nincs kliens-oldali séma-másolat — a
 * kötelezőket az `urlapokSeged` mondja meg, a többit a szerver zod-ja.
 */
import { useMemo, useState, type FormEvent, type ReactElement } from 'react'
import { useMutation } from '@tanstack/react-query'
import { DownloadSimple, Trash } from '@phosphor-icons/react'
import { toast } from 'sonner'
import {
  INTERMETAL_CATEGORIES,
  MOHU_TRANSPORT_MODES,
  MOHU_WASTE_NAMES,
} from '@produktivpro/contracts'
import { TablaAllapotSor } from '@/components/TablaAllapotSor'
import { BTN, BTN2, FLD, TD, TH } from '@/components/tabla'
import { apiFetchBlob } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { useCanWrite } from '@/lib/permissions'
import { keys, useList, useRemove } from '@/lib/queries'
import { queryClient } from '@/lib/queryClient'
import { mohuHianyzoMezok, okmanyszamValasztek, type JegyValasztek } from './urlapokSeged'

// ---------------------------------------------------------------------------
// Szerver-alakok
// ---------------------------------------------------------------------------

interface KitoltesSor {
  id: string
  formType: string
  title: string
  data: Record<string, unknown>
  createdAt: string
}

const TIPUS_CIMKE: Record<string, string> = {
  mohu: 'MOHU szállítólevél',
  intermetal: 'Intermetal nyilatkozat',
}

/** Ma, `YYYY-MM-DD` — az űrlapok alapértelmezett dátuma. */
function maIso(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** A kapott bájtok letöltése a szerver által megadott néven. */
function letolt(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  URL.revokeObjectURL(url)
}

/** Egy `data`-mező kiolvasása stringként — a történet-visszatöltéshez. */
function mezo(data: Record<string, unknown>, kulcs: string): string {
  const ertek = data[kulcs]
  return typeof ertek === 'string' ? ertek : ''
}

const MOHU_URES = {
  date: maIso(),
  transportMode: '' as string,
  orderNumber: '',
  vehiclePlate: '',
  trailerPlate: '',
  netQuantity: '',
  wasteName: '',
}

const INTERMETAL_URES = {
  docNumber: '',
  signerName: '',
  date: maIso(),
  category: '',
}

export function UrlapokPage(): ReactElement {
  const irhat = useCanWrite('pdf-document')
  const [mohu, setMohu] = useState({ ...MOHU_URES })
  const [inter, setInter] = useState({ ...INTERMETAL_URES })

  const tortenet = useList<KitoltesSor>('filled-forms', { limit: 100, sort: '-createdAt' })
  // A jegy-lista csak a datalisthez kell; jog híján 403-at kapunk, és a mező
  // sima szabad szöveggé szelídül (kimondott, kecses leépülés).
  const jegyek = useList<JegyValasztek>('delivery-notes', { limit: 100, sort: '-createdAt' })
  const okmanyszamok = useMemo(
    () => okmanyszamValasztek(jegyek.data?.items ?? [], maIso()),
    [jegyek.data],
  )

  const torol = useRemove('filled-forms')

  const kitoltes = useMutation({
    mutationFn: ({ ut, torzs }: { ut: string; torzs: Record<string, unknown> }) =>
      apiFetchBlob(`/forms/${ut}`, { method: 'POST', body: torzs }),
    onSuccess: async ({ blob, fileName }) => {
      letolt(blob, fileName)
      toast.success('A kitöltött nyomtatvány letöltve.')
      await queryClient.invalidateQueries({ queryKey: keys.resource('filled-forms') })
    },
  })

  const mohuHianyzik = mohuHianyzoMezok(mohu)

  function mohuBekuldes(e: FormEvent): void {
    e.preventDefault()
    if (mohuHianyzik.length > 0) {
      toast.error(`Hiányzó mező: ${mohuHianyzik.join(', ')}.`)
      return
    }
    kitoltes.mutate({ ut: 'mohu', torzs: { ...mohu } })
  }

  function interBekuldes(e: FormEvent): void {
    e.preventDefault()
    if (inter.category === '') {
      toast.error('Válassz hulladék-kategóriát.')
      return
    }
    kitoltes.mutate({ ut: 'intermetal', torzs: { ...inter } })
  }

  /** Egy korábbi kitöltés visszatöltése az űrlapba — másolat-alapnak. */
  function visszatolt(sor: KitoltesSor): void {
    if (sor.formType === 'mohu') {
      setMohu({
        date: mezo(sor.data, 'date') || maIso(),
        transportMode: mezo(sor.data, 'transportMode'),
        orderNumber: mezo(sor.data, 'orderNumber'),
        vehiclePlate: mezo(sor.data, 'vehiclePlate'),
        trailerPlate: mezo(sor.data, 'trailerPlate'),
        netQuantity: mezo(sor.data, 'netQuantity'),
        wasteName: mezo(sor.data, 'wasteName'),
      })
    } else if (sor.formType === 'intermetal') {
      // A 3 örökölt (v3-as) rekord egyike olyan kategória-feliratot tárol, ami
      // a MAI nyomtatványon már nem szerepel („Gyártásközi hulladék (…)") —
      // élőben mérve. Ismeretlen feliratot nem töltünk vissza: a select üresen
      // marad, a felhasználó újra választ, és nem kap 400-at a kitöltésre.
      const kategoria = mezo(sor.data, 'category')
      const ismert = INTERMETAL_CATEGORIES.some((k) => k.label === kategoria)
      setInter({
        docNumber: mezo(sor.data, 'docNumber'),
        signerName: mezo(sor.data, 'signerName'),
        date: mezo(sor.data, 'date') || maIso(),
        category: ismert ? kategoria : '',
      })
      if (kategoria !== '' && !ismert) {
        toast.warning(`A tárolt kategória („${kategoria}") ma már nincs a listán — válassz újat.`)
      }
    }
    toast.info('Az adatok betöltve az űrlapba — módosítsd, majd töltsd ki újra.')
  }

  function torlesIndit(sor: KitoltesSor): void {
    if (!window.confirm(`Biztosan törlöd: „${sor.title}"? A Lomtárba kerül.`)) return
    torol.mutate(sor.id)
  }

  const sorok = tortenet.data?.items ?? []

  return (
    <div className="flex flex-col gap-[18px]">
      {!irhat && (
        <p className="rounded-[var(--radius)] border border-border bg-panel px-4 py-3 text-[13px] text-fg-2">
          A nyomtatványok kitöltéséhez dokumentum-írás jog kell. A korábbi kitöltéseket
          megtekintheted.
        </p>
      )}

      <div className="grid gap-[18px] lg:grid-cols-2">
        {/* ------------------------------------------------------------ MOHU */}
        <section className="flex flex-col gap-[14px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]">
          <header>
            <h2 className="font-serif text-[18px] font-semibold">MOHU gyűjtőhelyi szállítólevél</h2>
            <p className="text-[12.5px] leading-[1.55] text-fg-2">
              Az eredeti hivatalos Excel-nyomtatvány kitöltve — minden formázás és a segédlet-munkalap
              megmarad.
            </p>
          </header>

          <form onSubmit={mohuBekuldes} className="flex flex-col gap-[11px]">
            <label className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Dátum *</span>
              <input
                type="date"
                value={mohu.date}
                onChange={(e) => setMohu({ ...mohu, date: e.target.value })}
                className={FLD}
              />
            </label>

            <div className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Szállítás módja *</span>
              <div className="flex overflow-hidden self-start rounded-[9px] border border-border-2">
                {MOHU_TRANSPORT_MODES.map((mod) => (
                  <button
                    key={mod}
                    type="button"
                    onClick={() => setMohu({ ...mohu, transportMode: mod })}
                    className={`h-[var(--btn)] px-[13px] text-[13px] ${
                      mohu.transportMode === mod
                        ? 'bg-brand font-medium text-brand-fg'
                        : 'bg-surface'
                    }`}
                  >
                    {mod}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Megrendelés száma</span>
              <input
                value={mohu.orderNumber}
                onChange={(e) => setMohu({ ...mohu, orderNumber: e.target.value })}
                className={FLD}
              />
            </label>

            <div className="grid grid-cols-2 gap-[11px]">
              <label className="flex flex-col gap-[5px]">
                <span className="text-[12px] font-medium text-fg-2">Jármű rendszám</span>
                <input
                  value={mohu.vehiclePlate}
                  onChange={(e) => setMohu({ ...mohu, vehiclePlate: e.target.value })}
                  className={FLD}
                />
              </label>
              <label className="flex flex-col gap-[5px]">
                <span className="text-[12px] font-medium text-fg-2">Pótkocsi rendszám</span>
                <input
                  value={mohu.trailerPlate}
                  onChange={(e) => setMohu({ ...mohu, trailerPlate: e.target.value })}
                  className={FLD}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-[11px]">
              <label className="flex flex-col gap-[5px]">
                <span className="text-[12px] font-medium text-fg-2">Nettó mennyiség (kg)</span>
                <input
                  inputMode="decimal"
                  value={mohu.netQuantity}
                  onChange={(e) => setMohu({ ...mohu, netQuantity: e.target.value })}
                  className={FLD}
                />
              </label>
              <label className="flex flex-col gap-[5px]">
                <span className="text-[12px] font-medium text-fg-2">
                  Hulladék megnevezése (ha eltér az alapértelmezettől)
                </span>
                <input
                  list="urlap-hulladeknevek"
                  value={mohu.wasteName}
                  onChange={(e) => setMohu({ ...mohu, wasteName: e.target.value })}
                  className={FLD}
                />
                <datalist id="urlap-hulladeknevek">
                  {MOHU_WASTE_NAMES.map((nev) => (
                    <option key={nev} value={nev} />
                  ))}
                </datalist>
                <span className="text-[11.5px] leading-[1.45] text-fg-2">
                  A HAK-kód és a hivatalos specifikáció csak a listás megnevezésekre töltődik ki
                  magától; egyéni névnél ez a két rovat üresen marad.
                </span>
              </label>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={!irhat || kitoltes.isPending || mohuHianyzik.length > 0}
                className={BTN}
              >
                <DownloadSimple size={15} />
                Kitöltés és letöltés
              </button>
              <button type="button" onClick={() => setMohu({ ...MOHU_URES })} className={BTN2}>
                Ürítés
              </button>
            </div>
          </form>
        </section>

        {/* ------------------------------------------------------ Intermetal */}
        <section className="flex flex-col gap-[14px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]">
          <header>
            <h2 className="font-serif text-[18px] font-semibold">Intermetal fémleadó nyilatkozat</h2>
            <p className="text-[12.5px] leading-[1.55] text-fg-2">
              Az eredeti PDF-nyomtatvány a beírt mezőkkel — a kategória „X"-e a választott sor golyója
              mellé kerül.
            </p>
          </header>

          <form onSubmit={interBekuldes} className="flex flex-col gap-[11px]">
            <label className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Okmány (szállítólevél) száma</span>
              <input
                list="urlap-okmanyszamok"
                value={inter.docNumber}
                onChange={(e) => setInter({ ...inter, docNumber: e.target.value })}
                className={FLD}
                placeholder={
                  okmanyszamok.length > 0 ? 'Válassz a friss szállítólevelekből…' : 'Szabad szöveg'
                }
              />
              <datalist id="urlap-okmanyszamok">
                {okmanyszamok.map((o) => (
                  <option key={o.ertek} value={o.ertek}>
                    {o.felirat}
                  </option>
                ))}
              </datalist>
            </label>

            <label className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Aláíró neve</span>
              <input
                value={inter.signerName}
                onChange={(e) => setInter({ ...inter, signerName: e.target.value })}
                className={FLD}
              />
            </label>

            <label className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Kelt</span>
              <input
                type="date"
                value={inter.date}
                onChange={(e) => setInter({ ...inter, date: e.target.value })}
                className={FLD}
              />
            </label>

            <label className="flex flex-col gap-[5px]">
              <span className="text-[12px] font-medium text-fg-2">Hulladék kategóriája *</span>
              <select
                value={inter.category}
                onChange={(e) => setInter({ ...inter, category: e.target.value })}
                className={FLD}
              >
                <option value="">— válassz —</option>
                {INTERMETAL_CATEGORIES.map((k) => (
                  <option key={k.label} value={k.label}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={!irhat || kitoltes.isPending || inter.category === ''}
                className={BTN}
              >
                <DownloadSimple size={15} />
                Kitöltés és letöltés
              </button>
              <button type="button" onClick={() => setInter({ ...INTERMETAL_URES })} className={BTN2}>
                Ürítés
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* ------------------------------------------------------------ történet */}
      <section className="flex flex-col gap-[12px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]">
        <header>
          <h2 className="font-serif text-[18px] font-semibold">Korábbi kitöltések</h2>
          <p className="text-[12.5px] leading-[1.55] text-fg-2">
            Sorra kattintva az adatok visszatöltődnek az űrlapba — másolat-alapnak. A fájl nem
            tárolódik, a mentett mezőkből bármikor újragenerálható.
          </p>
        </header>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Nyomtatvány</th>
                <th className={TH}>Cím</th>
                <th className={TH}>Kitöltve</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {sorok.length === 0 ? (
                <TablaAllapotSor
                  colSpan={4}
                  isLoading={tortenet.isLoading}
                  error={tortenet.error}
                  uresSzoveg="Még nincs kitöltött nyomtatvány."
                  refetch={tortenet.refetch}
                />
              ) : (
                sorok.map((sor) => (
                  <tr
                    key={sor.id}
                    onClick={() => visszatolt(sor)}
                    className="cursor-pointer hover:bg-panel"
                  >
                    <td className={TD}>{TIPUS_CIMKE[sor.formType] ?? sor.formType}</td>
                    <td className={TD}>{sor.title}</td>
                    <td className={TD}>{formatHuDateTime(sor.createdAt)}</td>
                    <td className={`${TD} text-right`}>
                      {irhat && (
                        <button
                          type="button"
                          aria-label="Törlés"
                          onClick={(e) => {
                            e.stopPropagation()
                            torlesIndit(sor)
                          }}
                          className={BTN2}
                        >
                          <Trash size={15} />
                        </button>
                      )}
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
