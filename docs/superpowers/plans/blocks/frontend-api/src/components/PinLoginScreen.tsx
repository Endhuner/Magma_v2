/**
 * Belépőképernyő — névrács + maszkolt PIN.
 *
 * A rács a `GET /api/v1/auth/users-public` listájából épül (id + név + szerep;
 * PIN és e-mail soha nem jön ki). Név választása után a PIN-panel jön.
 *
 * ponytail: a PIN-panel a MEGLÉVŐ `KioszkPinPad` — maszkolt, érintőbarát, a
 * vezető nullát megtartja, és a visszaszámlálás is benne van. Egy második
 * PIN-mező írása itt pontosan az a fajta duplikáció lenne, amiből a v3.5.1-ben
 * négy adatréteg lett.
 *
 * A 429 kezelése: a `retryAfterSec` a panel `lockedForSec` propján megy be, és
 * a panel másodpercenként visszaszámol. A zárolás kulcsa a szerveren
 * `userId + IP`, tehát a rácsban másik névre váltva lehet belépni.
 */
import { useCallback, useEffect, useState } from 'react'
import { KioszkPinPad } from '@/components/KioszkPinPad'
import { ApiError, apiFetch } from '@/lib/apiFetch'
import { useAuth, type AuthUser } from '@/lib/auth'
import { errorToToast } from '@/lib/errorToToast'
import { APP_VERSION } from '@/version'

type ListaAllapot =
  | { fazis: 'toltes' }
  | { fazis: 'kesz'; users: AuthUser[] }
  | { fazis: 'hiba'; uzenet: string }

/** A név kezdőbetűi az avatar-körbe. */
function kezdobetuk(nev: string): string {
  return nev
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((r) => r[0]?.toUpperCase() ?? '')
    .join('')
}

export function PinLoginScreen() {
  const { login } = useAuth()
  const [lista, setLista] = useState<ListaAllapot>({ fazis: 'toltes' })
  const [valasztott, setValasztott] = useState<AuthUser | null>(null)
  const [kuldes, setKuldes] = useState(false)
  const [hiba, setHiba] = useState<string | null>(null)
  const [zarolasSec, setZarolasSec] = useState<number | null>(null)

  const listaTolt = useCallback(() => {
    setLista({ fazis: 'toltes' })
    void apiFetch<AuthUser[]>('/auth/users-public')
      .then((users) => setLista({ fazis: 'kesz', users }))
      .catch((err: unknown) => {
        // Itt a toast is kell: a hivatkozási azonosító nélkül a „nem tölt be a
        // belépő" bejelentés visszakereshetetlen a szerver naplójában.
        errorToToast(err, { fallback: 'Nem sikerült betölteni a felhasználókat.' })
        setLista({
          fazis: 'hiba',
          uzenet:
            err instanceof ApiError
              ? err.message
              : 'Nem sikerült betölteni a felhasználókat.',
        })
      })
  }, [])

  useEffect(listaTolt, [listaTolt])

  const belep = useCallback(
    (pin: string) => {
      if (!valasztott) return
      setKuldes(true)
      setHiba(null)
      void login(valasztott.id, pin)
        .catch((err: unknown) => {
          // A belépési hiba a panelen BELÜL látszik (ott van a visszaszámláló
          // és a fókusz is) — külön toast csak zajt adna ugyanarról.
          if (err instanceof ApiError) {
            setHiba(err.message)
            setZarolasSec(err.status === 429 ? (err.retryAfterSec ?? 60) : null)
          } else {
            setHiba('Váratlan hiba a belépés közben.')
            setZarolasSec(null)
          }
        })
        .finally(() => setKuldes(false))
    },
    [login, valasztott],
  )

  return (
    <div
      data-testid="pin-login"
      className="flex min-h-[100dvh] w-full items-center justify-center bg-bg p-6 text-fg"
    >
      <div className="w-full max-w-[560px]">
        <div className="mb-6 text-center">
          <h1 className="font-serif text-[26px] font-semibold tracking-[-0.012em]">ProduktívPro</h1>
          <p className="mt-1 text-[13px] text-fg-2">
            {valasztott ? 'Add meg a PIN-kódodat' : 'Válaszd ki a nevedet'}
          </p>
        </div>

        {valasztott ? (
          <div className="flex flex-col items-center gap-3">
            <KioszkPinPad
              employeeName={valasztott.name}
              actionLabel="Belépés"
              pending={kuldes}
              errorMessage={hiba}
              lockedForSec={zarolasSec}
              onSubmit={belep}
              onCancel={() => {
                setValasztott(null)
                setHiba(null)
                setZarolasSec(null)
              }}
            />
          </div>
        ) : (
          <div className="rounded-[12px] border border-border bg-surface p-4 shadow-[var(--shadow)]">
            {lista.fazis === 'toltes' && (
              <p className="py-8 text-center text-[14px] text-fg-2" role="status" aria-live="polite">
                Felhasználók betöltése…
              </p>
            )}

            {lista.fazis === 'hiba' && (
              <div className="py-6 text-center">
                <p className="text-[14px] text-bad">{lista.uzenet}</p>
                <button
                  type="button"
                  onClick={listaTolt}
                  className="mt-4 h-[var(--btn)] rounded-[10px] border border-brand bg-brand px-5 font-medium text-brand-fg"
                >
                  Újrapróbálom
                </button>
              </div>
            )}

            {lista.fazis === 'kesz' && lista.users.length === 0 && (
              <p className="py-8 text-center text-[14px] text-fg-2">
                Nincs belépésre kínált felhasználó. Az első admint az indulási bootstrap hozza
                létre — nézd meg a szerver naplóját.
              </p>
            )}

            {lista.fazis === 'kesz' && lista.users.length > 0 && (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {lista.users.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setValasztott(u)
                        setHiba(null)
                        setZarolasSec(null)
                      }}
                      className="flex h-full w-full flex-col items-center gap-2 rounded-[10px] border border-border bg-panel px-3 py-4 text-center transition-colors hover:bg-panel-2"
                    >
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-soft text-[13px] font-semibold text-brand-ink">
                        {kezdobetuk(u.name)}
                      </span>
                      <span className="text-[14px] leading-tight font-medium">{u.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <p className="num mt-6 text-center text-[11px] text-fg-2">ProduktívPro {APP_VERSION}</p>
      </div>
    </div>
  )
}
