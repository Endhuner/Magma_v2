/**
 * Megjelenés — a felhasználó választhat a mostani (v4) és a régi (v3) kinézet
 * közt. 0013.
 *
 * A tulajdonos kérése: „legyen az alap a v3-ból és a másik az alapértelmezett
 * ami a v4-ben van", felhasználónként, hogy mindenki azt használhassa, ami
 * jobban tetszik neki.
 *
 * EZ AZ EGYETLEN NEM-ADMIN KÉPERNYŐ A BEÁLLÍTÁSOK ALATT, és ez szándékos.
 * A `/beallitasok/*` többi oldala admin-jogú (felhasználók, jogosultságok,
 * lomtár, cégadatok), mert azok MÁSOK adatát és jogait írják. Ez a lap
 * kizárólag a BEJELENTKEZETT felhasználó saját kinézetét állítja: a szerver
 * végpontja (`PATCH /auth/me/appearance`) a tokenből vett azonosítóval írja a
 * saját sort, egyetlen oszlopot, és a kérés nem is tartalmaz felhasználó-
 * azonosítót. Tehát nincs mit átállítani másra, és a jogosultsági mátrix
 * sértetlen marad. Ezért nincs a menüpontján `resource` sem.
 *
 * NINCS SZÍN-ELŐNÉZET a két kártyán, és ez nem feledés: a választás AZONNAL
 * átszínezi az EGÉSZ felületet — beleértve ezt a lapot —, tehát a kattintás
 * maga az előnézet. Egy külön minta-négyzet csak egy második, szétcsúszó
 * igazság lenne ugyanarra a palettára.
 *
 * A SŰRŰSÉG (Iroda / Üzem sormagasság) NEM itt van, hanem a fejlécben, és ez
 * is szándékos: az ESZKÖZÖNKÉNT él (`lib/density.ts`), nem felhasználónként —
 * az üzemi tablet akkor is Üzem marad, ha admin lép be rajta. A lap alján egy
 * sor erre is emlékeztet, mert a kettőt könnyű összekeverni.
 */
import { useMutation } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { Check } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { MEGJELENESEK, MEGJELENES_FELIRAT, type Megjelenes } from '@/lib/megjelenes'

/** Egy-egy mondat arról, mit kap a felhasználó. */
const LEIRAS: Record<Megjelenes, string> = {
  v4: 'A jelenlegi kinézet: meleg, krémes felületek, agyagszínű kiemelés.',
  v3: 'A korábbi rendszer kinézete: hűvös kék-szürke felületek, sötétkék kiemelés.',
}

export function MegjelenesPage(): ReactElement {
  const { user, setAppearance } = useAuth()
  const aktualis = user?.appearance ?? 'v4'

  // `useMutation`, hogy a hibát a globális `mutationCache.onError` (22./34.
  // döntés) írja ki toastként — itt szándékosan nincs helyi hibaüzenet.
  const valt = useMutation({
    mutationFn: (megjelenes: Megjelenes) => setAppearance(megjelenes),
    onSuccess: (_adat, megjelenes) => {
      toast.success(`Megjelenés: ${MEGJELENES_FELIRAT[megjelenes]}`)
    },
  })

  return (
    <div className="flex flex-col gap-[14px]">
      <p className="text-[13px] text-fg-2">
        A választás a te felhasználódhoz tartozik, tehát bármelyik gépen bejelentkezve ezt kapod.
        A kollégák beállítását nem érinti.
      </p>

      <div className="flex flex-col gap-[10px] sm:flex-row">
        {MEGJELENESEK.map((megjelenes) => {
          const kivalasztott = megjelenes === aktualis
          return (
            <button
              key={megjelenes}
              type="button"
              aria-pressed={kivalasztott}
              disabled={valt.isPending || kivalasztott}
              onClick={() => valt.mutate(megjelenes)}
              className={`flex flex-1 flex-col items-start gap-[6px] rounded-[var(--radius-lg)] border p-[14px] text-left disabled:opacity-100 ${
                kivalasztott ? 'border-brand bg-brand-soft' : 'border-border bg-surface hover:bg-panel'
              }`}
            >
              <span className="flex w-full items-center justify-between gap-[8px]">
                <span className="text-[14px] font-medium">{MEGJELENES_FELIRAT[megjelenes]}</span>
                {kivalasztott ? (
                  <Check size={16} weight="bold" className="shrink-0 text-brand-ink" aria-hidden="true" />
                ) : null}
              </span>
              <span className="text-[12px] text-fg-2">{LEIRAS[megjelenes]}</span>
              {megjelenes === 'v4' ? (
                <span className="text-[11px] text-fg-2">Alapértelmezett</span>
              ) : null}
            </button>
          )
        })}
      </div>

      <p className="text-[12px] text-fg-2">
        A <strong>sötét mód</strong> és a <strong>sűrűség</strong> (Iroda / Üzem sormagasság) nem itt,
        hanem a fejlécben állítható — azok eszközönként élnek, nem felhasználónként, hogy az üzemi
        tablet akkor is a műhelyre legyen állítva, ha más lép be rajta.
      </p>
    </div>
  )
}
