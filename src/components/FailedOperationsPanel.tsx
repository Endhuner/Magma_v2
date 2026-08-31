/**
 * „Sikertelen műveletek" panel.
 *
 * A hiba-taxonómia „Hálózati / offline hiba" osztályának kötelező eleme: a
 * visszajátszáskor VÉGLEGESEN elutasított (4xx) művelet nem tűnhet el a
 * konzolba. Bekerül ide, ahonnan megnézhető, újrapróbálható vagy eldobható —
 * és az eldobás EMBERI döntés, nem néma elnyelés.
 *
 * A v3.5.1-ben ezek a műveletek nyom nélkül elvesztek: a `removeMany` catch-e
 * üres volt, a nem-409 hibák pedig csendben reloadoltak.
 *
 * A panel önmagát rejti el, ha nincs sikertelen művelet — az üres állapot
 * nem foglal helyet a kioszk-tableten. Ezért állhat az `AppShell`-ben, a
 * tartalom felett: a visszajátszás minden oldalon fut, tehát a hibának is
 * minden oldalon látszania kell.
 *
 * Nincs benne toast: a 22. és 34. döntés szerint a látható felület a
 * visszajelzés, a globális `mutationCache.onError` pedig nem érinti ezt az
 * utat (a visszajátszás nem TanStack-mutáció).
 */
import { ArrowClockwise, SignIn, SignOut, Trash, WarningCircle } from '@phosphor-icons/react'
import type { ReactElement } from 'react'
import { BTN2 } from '@/components/tabla'
import { eldob, eldobMind, ujraprobal, useOfflineQueue } from '@/lib/offlineQueue'

/** Helyi `YYYY-MM-DD HH:MM` — a művelet VALÓDI ideje, nem a visszajátszásé. */
function helyiIdopont(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function FailedOperationsPanel(): ReactElement | null {
  const { sikertelen } = useOfflineQueue()

  if (sikertelen.length === 0) return null

  return (
    <section
      aria-labelledby="sikertelen-cim"
      className="mb-[18px] rounded-[var(--radius-lg)] border border-bad bg-bad-soft"
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-bad/30 px-[var(--cardpad)] py-3">
        <WarningCircle size={18} weight="fill" className="flex-none text-bad" />
        <h2 id="sikertelen-cim" className="font-serif text-[17px] font-semibold text-bad">
          Sikertelen műveletek
        </h2>
        <span className="num text-[13px] text-fg-2">{sikertelen.length} db</span>
        <div className="flex-1" />
        <button type="button" className={BTN2} onClick={eldobMind}>
          Mind eldobása
        </button>
      </header>

      <p className="px-[var(--cardpad)] pt-3 text-[12.5px] text-fg-2">
        Ezeket a rögzítéseket a szerver véglegesen elutasította a visszajátszáskor. Nézd meg az
        okot, majd próbáld újra, vagy dobd el őket — az eldobással az adat végleg elvész.
      </p>

      <ul className="divide-y divide-bad/20 px-[var(--cardpad)] py-2">
        {sikertelen.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 py-3">
            {m.tipus === 'in' ? (
              <SignIn size={18} className="flex-none text-fg-2" />
            ) : (
              <SignOut size={18} className="flex-none text-fg-2" />
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{m.employeeName || m.employeeId}</span>
                <span className="text-[13px] text-fg-2">
                  {m.tipus === 'in' ? 'Érkezés' : 'Távozás'}
                </span>
                <span className="num text-[13px] text-fg-2">{helyiIdopont(m.at)}</span>
              </div>
              <p className="text-[13px] text-bad">
                <span className="num">{m.status > 0 ? m.status : 'hálózat'}</span> — {m.message}
              </p>
            </div>

            <div className="flex flex-none gap-2">
              <button
                type="button"
                className={BTN2}
                onClick={() => ujraprobal(m.id)}
                title="Vissza a sorba, újrapróbálásra"
              >
                <ArrowClockwise size={15} />
                Újra
              </button>
              <button
                type="button"
                className={`${BTN2} text-bad`}
                onClick={() => eldob(m.id)}
                title="Végleges eldobás"
              >
                <Trash size={15} />
                Eldob
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
