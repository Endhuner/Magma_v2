/**
 * `/beallitasok/cegadatok` — a saját cég (feladó) adata.
 *
 * Ez a `company` beállítás-kulcs ÍRÁSI ÚTJA (10. terv 7. feladat): eddig csak
 * a beégetett alapérték élt, kézi DB-szerkesztéssel felülírhatóan. A szerveren
 * a `companySchema` validál (`.strict()`), az írás adminjog.
 *
 * SZABÁLY (fagyasztás, 0008): a módosítás CSAK a jövőbeli pecsétekre hat — egy
 * már kiállított (sorszámozott) bizonylat feladója a `sender_*` oszlopokban áll,
 * és az újranyomtatás onnan olvas. Ez a lap alján kimondva is szerepel, mert a
 * felhasználó a papírt látja, nem a migrációt.
 *
 * SZABÁLY (nincs néma mentés): a piszkozat addig piszkozat, amíg a felhasználó
 * rá nem nyom a Mentésre, és a mentetlen állapot LÁTSZIK.
 *
 * ponytail: nincs űrlap-könyvtár és nincs kliens-oldali séma-másolat — öt lapos
 * szöveges mező. A `name` kötelezőségét a szerver mondja ki; itt csak a gomb
 * tiltása kényelem.
 */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowCounterClockwise } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { BTN, BTN2, FLD } from '@/components/tabla'
import { apiFetch } from '@/lib/apiFetch'
import { keys } from '@/lib/queries'

/** A `GET /settings/company` válasza — a szerver mindig teljes objektumot ad. */
interface Cegadat {
  name: string
  address: string
  city: string
  country: string
  taxNumber: string
}

const MEZOK: Array<{ kulcs: keyof Cegadat; cimke: string; sugo: string }> = [
  { kulcs: 'name', cimke: 'Cégnév *', sugo: 'A bizonylatok feladó-blokkjának első sora.' },
  { kulcs: 'address', cimke: 'Cím', sugo: 'Irányítószám, település, utca — ahogy a papíron áll.' },
  {
    kulcs: 'city',
    cimke: 'Város',
    // Mérve: az ÉLŐ CMR-sablon a berakodási helyre beégetett szöveget nyomtat,
    // a `{{senderCity}}` helyőrzőt nem használja — a régi súgó („a CMR
    // berakodási helyének városa") hazudott. Amíg a sablon nem helyőrzős, ez a
    // mező csak azoknak a sablonoknak szól, amik hivatkoznak rá.
    sugo: 'Csak azokon a sablonokon jelenik meg, amelyek a {{senderCity}} helyőrzőt használják.',
  },
  { kulcs: 'country', cimke: 'Ország', sugo: '' },
  { kulcs: 'taxNumber', cimke: 'Adószám', sugo: '' },
]

export function CegadatokPage(): ReactElement {
  const queryClient = useQueryClient()

  const lekerdezes = useQuery({
    queryKey: keys.item('settings', 'company'),
    queryFn: () => apiFetch<Cegadat>('/settings/company'),
  })

  // A piszkozat a szerver-adat megérkezéséig `null` — így nem kell a beégetett
  // alapértéket a kliensen MÁSODSZOR is kimondani (egy forrás: a szerver).
  const [piszkozat, setPiszkozat] = useState<Cegadat | null>(null)
  useEffect(() => {
    // Csak az első betöltéskor tölt: egy háttér-frissítés ne írja felül a
    // gépelés alatti piszkozatot.
    setPiszkozat((elozo) => elozo ?? lekerdezes.data ?? null)
  }, [lekerdezes.data])

  const piszkos =
    piszkozat !== null && JSON.stringify(piszkozat) !== JSON.stringify(lekerdezes.data ?? null)

  const mentes = useMutation({
    mutationFn: (ertek: Cegadat) =>
      apiFetch<Cegadat>('/settings/company', { method: 'PUT', body: ertek }),
    onSuccess: async (mentett) => {
      toast.success('Cégadatok mentve')
      setPiszkozat(mentett)
      await queryClient.invalidateQueries({ queryKey: keys.resource('settings') })
    },
  })

  return (
    <div className="flex max-w-[720px] flex-col gap-[18px]">
      {lekerdezes.isError && (
        <p className="rounded-[var(--radius)] border border-bad bg-bad-soft px-4 py-3 text-[13px] text-bad">
          A cégadatok nem tölthetők be. Mentés előtt töltsd újra az oldalt, különben felülírhatod a
          tárolt értékeket.
        </p>
      )}

      <section className="flex flex-col gap-[14px] rounded-[var(--radius-lg)] border border-border bg-surface p-[var(--cardpad)]">
        <header className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-[18px] font-semibold">Cégadatok (feladó)</h2>
            <p className="text-[12.5px] leading-[1.55] text-fg-2">
              Ez az adat kerül a szállítólevelek és CMR-ek feladó-blokkjába.
            </p>
          </div>
          {piszkos && (
            <span className="inline-flex items-center rounded-full bg-warn-soft px-[9px] py-[3px] text-[12px] font-medium text-warn">
              Mentetlen módosítás
            </span>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!piszkos}
              onClick={() => setPiszkozat(lekerdezes.data ?? null)}
              className={BTN2}
            >
              <ArrowCounterClockwise size={15} />
              Elvet
            </button>
            <button
              type="button"
              disabled={!piszkos || mentes.isPending || (piszkozat?.name ?? '') === ''}
              onClick={() => piszkozat && mentes.mutate(piszkozat)}
              className={BTN}
            >
              Mentés
            </button>
          </div>
        </header>

        {piszkozat === null ? (
          <p className="text-[13px] text-fg-2">Betöltés…</p>
        ) : (
          <div className="flex flex-col gap-[11px]">
            {MEZOK.map((mezo) => (
              <label key={mezo.kulcs} className="flex flex-col gap-[5px]">
                <span className="text-[12px] font-medium text-fg-2">{mezo.cimke}</span>
                <input
                  type="text"
                  value={piszkozat[mezo.kulcs]}
                  onChange={(e) => setPiszkozat({ ...piszkozat, [mezo.kulcs]: e.target.value })}
                  className={FLD}
                />
                {mezo.sugo !== '' && (
                  <span className="text-[11.5px] leading-[1.45] text-fg-2">{mezo.sugo}</span>
                )}
              </label>
            ))}
          </div>
        )}

        <p className="rounded-[10px] bg-panel px-[14px] py-[10px] text-[13px] leading-[1.55] text-fg-2">
          A már kiállított (sorszámozott) bizonylatokat nem érinti — a feladó adata a kiállításkor a
          jegyre fagy. A módosítás csak az ezután kiállított papírokon jelenik meg.
        </p>

        {/*
          Mérve (7. feladat ellenőrzése): a két élő szállítólevél-sablon
          láblécében és az élő CMR berakodási helyén a cégadat LITERÁLKÉNT áll,
          nem helyőrzőként — így egy szállítólevél fejléce az új céget, lábléce
          a régit nyomtatta. A sablon-adat javítása a Sablonok képernyőé; itt
          legalább nem érheti meglepetés a felhasználót.
        */}
        <p className="rounded-[10px] border border-warn bg-warn-soft px-[14px] py-[10px] text-[13px] leading-[1.55] text-warn">
          Figyelem: ha egy dokumentum-sablon a cégadatot beírt szövegként tartalmazza (nem{' '}
          <code className="font-mono text-[12px]">{'{{senderName}}'}</code> és társai helyőrzőként),
          azt ez a mentés NEM írja át. Módosítás után nézd át a Sablonok képernyőn a szállítólevél-
          és CMR-sablonok fej- és láblécét.
        </p>
      </section>
    </div>
  )
}
