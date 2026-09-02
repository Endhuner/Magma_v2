/**
 * `/gyartas/gepek` — Gép-törzs kártya-listája (9. terv 5. feladat).
 *
 * A v3-ból a gépből a gyakorlatban NÉV + FOTÓ élt — ennyit építünk. Az üres
 * törzsmezők (típus/gyáriszám/kapacitás/olajok/tartozékok) NEM kapnak UI-t
 * (elfogadott YAGNI, 00-dontesek 6. kör) — a séma megtartja a migrált adatot.
 *
 * Aktuális terhelés: a `GET /machine-planning` hozzárendeléseinek tervezett
 * óra-összege gépenként — UGYANAZ a szám, mint a tervező gépkártyáján. Ha a
 * szerepnek nincs `production-planning: read`-je, a terhelés egyszerűen nem
 * jelenik meg — a gép-lista attól még él.
 *
 * Fotó: kliens-oldalon átméretezett base64 data-URL (a v3 megoldása — 4
 * gépnél nem fáj; fájl-tárolásra váltás külön döntés, ha valaha fájna).
 *
 * Írás (új gép / átnevezés / fotócsere / törlés) a mátrix `machines: write`
 * szintje mögött — a v3 `createdBy`-alapú törlési szabálya NEM jön át.
 */
import { useMemo, useState, type ReactElement } from 'react'
import { Plus, Trash } from '@phosphor-icons/react'
import { OldalsavPanel } from '@/components/OldalsavPanel'
import { BTN, BTN2, FLD } from '@/components/tabla'
import { useCanWrite } from '@/lib/permissions'
import { useCreate, useList, useRemove, useUpdate, type Versioned } from '@/lib/queries'

// ---------------------------------------------------------------------------
// Szerver-alakok
// ---------------------------------------------------------------------------

/** A `machines` crudFactory sora — csak a UI-nak kellő szelet. */
interface Gep extends Versioned {
  name: string
  photoUrl: string
}

/** A `GET /machine-planning` sorának a terheléshez kellő szelete. */
interface TervSor {
  machineId: string
  plannedProductionHours: number | null
}

// ---------------------------------------------------------------------------
// Fotó-átméretezés — canvas, base64 JPEG (a v3 megoldása)
// ---------------------------------------------------------------------------

const FOTO_MAX_PX = 640

/** A kiválasztott képfájl átméretezett data-URL-je (leghosszabb él 640 px). */
async function fotoDataUrl(file: File): Promise<string> {
  const nyers = await new Promise<string>((resolve, reject) => {
    const olvaso = new FileReader()
    olvaso.onload = () => resolve(olvaso.result as string)
    olvaso.onerror = () => reject(new Error('A fájl nem olvasható.'))
    olvaso.readAsDataURL(file)
  })
  const kep = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('A fájl nem kép.'))
    img.src = nyers
  })
  const arany = Math.min(1, FOTO_MAX_PX / Math.max(kep.width, kep.height))
  if (arany === 1) return nyers
  const vaszon = document.createElement('canvas')
  vaszon.width = Math.round(kep.width * arany)
  vaszon.height = Math.round(kep.height * arany)
  vaszon.getContext('2d')?.drawImage(kep, 0, 0, vaszon.width, vaszon.height)
  return vaszon.toDataURL('image/jpeg', 0.82)
}

// ---------------------------------------------------------------------------
// Oldal
// ---------------------------------------------------------------------------

type PanelAllapot = { mod: 'uj' } | { mod: 'szerkesztes'; sor: Gep }

export function GepekPage(): ReactElement {
  const irhat = useCanWrite('machines')

  const gepek = useList<Gep>('machines', { sort: 'name', limit: 100 })
  // Terhelés a tervező hozzárendeléseiből; 403 (nincs tervezés-jog) esetén
  // a szám egyszerűen elmarad.
  const tervek = useList<TervSor>('machine-planning')

  const oraGepenkent = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of tervek.data?.items ?? []) {
      map.set(s.machineId, (map.get(s.machineId) ?? 0) + (s.plannedProductionHours ?? 0))
    }
    return map
  }, [tervek.data])

  const letrehoz = useCreate<Gep>('machines')
  const modosit = useUpdate<Gep>('machines')
  const torol = useRemove('machines')

  const [panel, setPanel] = useState<PanelAllapot | null>(null)
  const [nev, setNev] = useState('')
  const [foto, setFoto] = useState('')
  const [fotoHiba, setFotoHiba] = useState('')

  function ujGepIndit(): void {
    setNev('')
    setFoto('')
    setFotoHiba('')
    setPanel({ mod: 'uj' })
  }

  function szerkesztesIndit(sor: Gep): void {
    setNev(sor.name)
    setFoto(sor.photoUrl)
    setFotoHiba('')
    setPanel({ mod: 'szerkesztes', sor })
  }

  function fotoValasztas(file: File | undefined): void {
    if (!file) return
    setFotoHiba('')
    fotoDataUrl(file).then(setFoto, () => setFotoHiba('A kép nem tölthető be.'))
  }

  function mentes(): void {
    if (!irhat || nev.trim() === '') return
    const patch = { name: nev.trim(), photoUrl: foto }
    if (panel?.mod === 'uj') {
      letrehoz.mutate(patch, { onSuccess: () => setPanel(null) })
    } else if (panel?.mod === 'szerkesztes') {
      modosit.mutate({ alap: panel.sor, patch }, { onSuccess: () => setPanel(null) })
    }
  }

  function torlesIndit(sor: Gep): void {
    if (!irhat) return
    const biztos = window.confirm(`Biztosan törlöd: „${sor.name}"? A gép a Lomtárba kerül.`)
    if (!biztos) return
    torol.mutate(sor.id, { onSuccess: () => setPanel(null) })
  }

  const items = gepek.data?.items ?? []
  const mentesTiltva = nev.trim() === '' || letrehoz.isPending || modosit.isPending

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex items-center gap-[10px]">
        <span className="text-[13px] text-fg-2">{gepek.data ? `${gepek.data.total} gép` : ''}</span>
        <div className="flex-1" />
        {irhat && (
          <button type="button" onClick={ujGepIndit} className={BTN}>
            <Plus size={16} />
            Új gép
          </button>
        )}
      </div>

      {gepek.isPending ? (
        <p className="text-fg-2">Betöltés…</p>
      ) : gepek.isError ? (
        <p className="text-bad">
          A gépek nem tölthetők be.{' '}
          <button
            type="button"
            onClick={() => void gepek.refetch()}
            className="font-medium underline"
          >
            Újrapróbálom
          </button>
        </p>
      ) : items.length === 0 ? (
        <p className="text-fg-2">
          {irhat ? 'Még nincs gép — hozz létre egyet az Új gép gombbal.' : 'Még nincs gép.'}
        </p>
      ) : (
        <div className="grid gap-[12px] sm:grid-cols-2 lg:grid-cols-3">
          {items.map((gep) => {
            const ora = oraGepenkent.get(gep.id)
            return (
              <button
                key={gep.id}
                type="button"
                onClick={() => szerkesztesIndit(gep)}
                className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-surface text-left hover:border-border-2"
              >
                {gep.photoUrl !== '' ? (
                  <img src={gep.photoUrl} alt="" className="h-[150px] w-full object-cover" />
                ) : (
                  <div className="flex h-[150px] w-full items-center justify-center bg-panel text-[13px] text-fg-2">
                    Nincs fotó
                  </div>
                )}
                <div className="flex flex-col gap-[2px] px-[14px] py-[10px]">
                  <span className="font-serif text-[17px] font-semibold">{gep.name}</span>
                  {tervek.data !== undefined && (
                    <span className="text-[12.5px] text-fg-2">
                      Aktuális terhelés: <span className="num">{ora ?? 0}</span> óra
                    </span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      )}

      <OldalsavPanel
        open={panel !== null}
        onClose={() => setPanel(null)}
        title={panel?.mod === 'szerkesztes' ? panel.sor.name : 'Új gép'}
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
          <label className="flex flex-col gap-[6px] text-[13px] font-medium text-fg-2">
            Név
            <input value={nev} onChange={(e) => setNev(e.target.value)} className={FLD} />
          </label>
          <div className="flex flex-col gap-[6px]">
            <span className="text-[13px] font-medium text-fg-2">Fotó</span>
            {foto !== '' && (
              <img
                src={foto}
                alt="A gép fotója"
                className="h-[150px] w-full rounded-[10px] border border-border object-cover"
              />
            )}
            {irhat && (
              <div className="flex items-center gap-[10px]">
                <input
                  type="file"
                  accept="image/*"
                  aria-label="Fotó kiválasztása"
                  onChange={(e) => fotoValasztas(e.target.files?.[0])}
                  className="text-[13px]"
                />
                {foto !== '' && (
                  <button type="button" onClick={() => setFoto('')} className={BTN2}>
                    Fotó törlése
                  </button>
                )}
              </div>
            )}
            {fotoHiba !== '' && <span className="text-[12.5px] text-bad">{fotoHiba}</span>}
          </div>
        </div>
      </OldalsavPanel>
    </div>
  )
}
