/**
 * Beállítások → Frissítés. Egy gomb, ami a GitHubra feltolt verziót élesíti.
 *
 * A gomb nem „csinál" semmit: a `POST /api/v1/frissites` letesz egy kérelem-
 * fájlt, a szerveren futó `frissito` konténer pedig azt látja meg, ellenőrzi a
 * commitot, és lefuttatja a `docker/frissites.sh`-t (építés → adatmentés →
 * csere → ellenőrzés). Az indoklás, hogy miért nem az app végzi:
 * `apps/api/src/routes/frissites.ts` fejléce.
 *
 * AZ ÚJ COMMITOK LISTÁJA NEM DEKORÁCIÓ: ez a lap egyetlen érdemi információja
 * ahhoz, hogy a gombot érdemes-e megnyomni. Ne tűnjön el „letisztítás" címén.
 *
 * A csere közben az API ~pár másodpercre eltűnik. A `refetchInterval` ilyenkor
 * tovább kérdez, a `data` pedig a legutóbbi sikeres válaszon marad — ezért
 * látszik a „frissít" állapot akkor is, amikor épp senki nem válaszol. A valódi
 * kapcsolatvesztést a globális `ConnectionBanner` jelzi, nem ez a lap.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { ArrowsClockwise, CheckCircle, Warning } from '@phosphor-icons/react'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/apiFetch'
import { formatHuDateTime } from '@/lib/formatDate'
import { queryClient } from '@/lib/queryClient'

type Allapot = 'keszen' | 'frissit' | 'hiba' | 'nincs-figyelo'

interface Commit {
  sha: string
  uzenet: string
}

interface FrissitesValasz {
  allapot: Allapot
  ellenorizve: string | null
  ag: string | null
  /** A verzió a válaszoló API sajátja; a commit `null`, amíg nem volt gombos frissítés. */
  fut: { verzio: string; commit: string | null }
  elerheto: { verzio: string; commit: string } | null
  ujCommitok: Commit[]
  naplo: string
}

const FRISSITES_KEY = ['frissites']

/** A teljes SHA a gépnek kell (ezt küldi a gomb), a szemnek elég 7 jegy. */
const rovid = (sha: string): string => sha.slice(0, 7)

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

export function FrissitesPage(): ReactElement {
  const { data, isLoading, error } = useQuery({
    queryKey: FRISSITES_KEY,
    queryFn: () => apiFetch<FrissitesValasz>('/frissites'),
    // Frissítés közben sűrűbben: a napló élőben nő. Egyébként 20 másodperc
    // elég — a figyelő maga is csak félpercenként néz a GitHubra. Függvény-alak:
    // a lekérdezés a SAJÁT utolsó válaszából dönt (a `data` itt még nem létezik).
    refetchInterval: (q) => (q.state.data?.allapot === 'frissit' ? 3000 : 20000),
  })

  const frissit = useMutation({
    mutationFn: (commit: string) =>
      apiFetch<{ kerve: string }>('/frissites', {
        method: 'POST',
        body: JSON.stringify({ commit }),
      }),
    onSuccess: () => {
      toast.success('A frissítés elindult. Az app pár perc után újraindul.')
      void queryClient.invalidateQueries({ queryKey: FRISSITES_KEY })
    },
  })

  if (isLoading) return <p className="text-[13px] text-fg-2">Betöltés…</p>
  if (error !== null && data === undefined) {
    return <p className="text-[13px] text-bad">A frissítés állapota nem olvasható.</p>
  }
  if (data === undefined) return <p className="text-[13px] text-fg-2">Betöltés…</p>

  const fut = data.fut
  const elerheto = data.elerheto
  const vanUj = vanUjVerzio(data)
  const dolgozik = data.allapot === 'frissit' || frissit.isPending

  return (
    <div className="flex flex-col gap-[14px]">
      {data.allapot === 'nincs-figyelo' && (
        <div
          role="alert"
          className="flex items-start gap-[8px] rounded-[var(--radius)] bg-bad px-[14px] py-[10px] text-[13px] font-medium text-white"
        >
          <Warning size={17} className="mt-[1px] shrink-0" />
          <span>
            A frissítés figyelője nem fut a szerveren, ezért a gomb most nem tud dolgozni. A
            telepítés leírása: <span className="num">docs/DOCKER.md</span>.
          </span>
        </div>
      )}

      {data.allapot === 'hiba' && (
        <div
          role="alert"
          className="flex items-start gap-[8px] rounded-[var(--radius)] bg-bad px-[14px] py-[10px] text-[13px] font-medium text-white"
        >
          <Warning size={17} className="mt-[1px] shrink-0" />
          <span>
            Az utolsó frissítés nem fejeződött be. <strong>A régi verzió fut tovább</strong>, az adat
            érintetlen — a napló alább megmutatja, hol állt meg.
          </span>
        </div>
      )}

      <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-[16px]">
        <div className="flex flex-wrap items-center justify-between gap-[12px]">
          <div className="flex flex-col gap-[4px]">
            <p className="text-[14px]">
              Most fut: <strong className="num">{fut.verzio}</strong>
              {fut.commit !== null && <span className="text-fg-2 num"> ({rovid(fut.commit)})</span>}
            </p>
            {vanUj && elerheto !== null ? (
              <p className="text-[14px]">
                Elérhető: <strong className="num">{elerheto.verzio}</strong>
                <span className="text-fg-2 num"> ({rovid(elerheto.commit)})</span>
                {data.ujCommitok.length > 0 && (
                  <span className="text-fg-2"> · {data.ujCommitok.length} új commit</span>
                )}
              </p>
            ) : (
              <p className="flex items-center gap-[6px] text-[13px] text-fg-2">
                <CheckCircle size={16} />A legfrissebb verzió fut.
              </p>
            )}
            <p className="text-[12px] text-fg-2">
              {data.ag !== null && <>Ág: <span className="num">{data.ag}</span> · </>}
              Ellenőrizve: {formatHuDateTime(data.ellenorizve)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => elerheto !== null && frissit.mutate(elerheto.commit)}
            disabled={!vanUj || dolgozik || data.allapot === 'nincs-figyelo'}
            className="inline-flex h-[var(--btn)] items-center gap-[8px] rounded-[10px] border border-brand bg-brand px-[15px] text-[14px] font-medium text-brand-fg disabled:opacity-50"
          >
            <ArrowsClockwise size={16} className={dolgozik ? 'animate-spin' : undefined} />
            {dolgozik ? 'Frissítés folyamatban…' : 'Frissítés élesítése'}
          </button>
        </div>

        <p className="mt-[12px] border-t border-border pt-[12px] text-[12px] text-fg-2">
          A csere előtt <strong>automatikusan készül adatmentés</strong>, és az építés közben a mostani
          verzió tovább szolgál. A séma-migrációkat viszont <strong>nem lehet visszafelé görgetni</strong>:
          ha a frissítés után vissza kellene állni, ahhoz a mentést is vissza kell tölteni.
        </p>
      </div>

      {vanUj && fut.commit === null && (
        <p className="text-[12px] text-fg-2">
          Hogy pontosan mely commitok kerülnek be, az az első gombos frissítés után látszik — addig
          a szerver nem tudja, melyik commitból épült a mostani verzió.
        </p>
      )}

      {vanUj && data.ujCommitok.length > 0 && (
        <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-[16px]">
          <p className="mb-[8px] text-[13px] font-medium">Mi kerül be</p>
          <ul className="flex flex-col gap-[6px]">
            {data.ujCommitok.map((c) => (
              <li key={c.sha} className="flex gap-[8px] text-[13px]">
                <span className="num shrink-0 text-fg-2">{c.sha}</span>
                <span>{c.uzenet}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.naplo !== '' && (
        <div className="rounded-[var(--radius-lg)] border border-border bg-surface p-[16px]">
          <p className="mb-[8px] text-[13px] font-medium">Napló</p>
          <pre className="num max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius)] bg-panel p-[12px] text-[12px] leading-[1.5]">
            {data.naplo}
          </pre>
        </div>
      )}
    </div>
  )
}
