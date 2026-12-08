/**
 * A verzió-frissítés KÖZÖS darabjai: a válasz alakja, a „van-e mit élesíteni"
 * döntés, és a menü jelzésének hookja.
 *
 * MIÉRT ITT, ÉS NEM A LAPON: a `FrissitesPage` lusta-töltött (main.tsx), az
 * oldalsáv viszont mindig ott van. Ha a sáv a lapból importálna, a lap egésze
 * bekerülne a fő csomagba, és a lusta töltés semmit nem érne.
 *
 * A szerver-oldal és az indoklás: `apps/api/src/routes/frissites.ts`.
 */
import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/apiFetch'
import { useAuth } from '@/lib/auth'

export type FrissitesAllapot = 'keszen' | 'frissit' | 'hiba' | 'nincs-figyelo'

export interface FrissitesCommit {
  sha: string
  uzenet: string
}

export interface FrissitesValasz {
  allapot: FrissitesAllapot
  ellenorizve: string | null
  ag: string | null
  /** A verzió a válaszoló API sajátja; a commit `null`, amíg nem volt gombos frissítés. */
  fut: { verzio: string; commit: string | null }
  elerheto: { verzio: string; commit: string } | null
  ujCommitok: FrissitesCommit[]
  naplo: string
}

/** A lap és a menü UGYANAZT a gyorsítótár-bejegyzést olvassa. */
export const FRISSITES_KEY = ['frissites']

export const fetchFrissites = (): Promise<FrissitesValasz> => apiFetch<FrissitesValasz>('/frissites')

/** A menüpont, amelyik a jelzést kapja. */
export const FRISSITES_PATH = '/beallitasok/frissites'

/**
 * Van-e mit élesíteni? Ha a futó commit ismert, az dönt (egy README-javítás is
 * új commit). Ha nem ismert — az első gombos frissítésig —, a verziók eltérése:
 * a CLAUDE.md szabálya szerint minden érdemi változás verziót kap. A tévedés
 * iránya így biztonságos: legfeljebb fölösleges újraépítést ajánl fel.
 */
export function vanUjVerzio(a: Pick<FrissitesValasz, 'fut' | 'elerheto'>): boolean {
  if (a.elerheto === null) return false
  if (a.elerheto.verzio !== a.fut.verzio) return true
  return a.fut.commit !== null && a.fut.commit !== a.elerheto.commit
}

/**
 * A menü jelzése: `true`, ha van élesíthető verzió.
 *
 * CSAK ADMINNAK kérdez (`enabled`): a végpont `requireRole('admin')`, tehát
 * más szerepnél minden kör egy 403 volna — és a menüpontot ők nem is látják.
 *
 * Öt percenként: ez emberléptékű hír („van új verzió"), nem élő adat. A lap
 * nyitva sűrűbben kérdez a saját megfigyelőjével; a két megfigyelő ugyanazt a
 * bejegyzést frissíti, tehát a pötty a lappal együtt él.
 */
export function useVanUjVerzio(): boolean {
  const auth = useAuth()
  const { data } = useQuery({
    queryKey: FRISSITES_KEY,
    queryFn: fetchFrissites,
    enabled: auth.user?.role === 'admin',
    refetchInterval: 5 * 60 * 1000,
  })
  return data !== undefined && vanUjVerzio(data)
}
