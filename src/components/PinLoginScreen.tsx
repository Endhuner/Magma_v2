/**
 * Belépőképernyő — névrács + maszkolt PIN.
 *
 * A rács a `GET /api/v1/auth/users-public` listájából épül (id + név + szerep;
 * PIN és e-mail soha nem jön ki). Név választása után a PIN-panel jön.
 *
 * ponytail: a PIN-panel itt egy minimális, maszkolt mező + numpad — a
 * frontend-api vázlat a `KioszkPinPad`-ra épített, de az az auth-pin mag
 * shadcn-függő (input-otp, ui/button) komponense, ami a 4. terv (jelenlét)
 * részeként érkezik. Amikor megjön, ez a panel arra cserélendő; a props-alak
 * (pending/errorMessage/onSubmit/onCancel) szándékosan egyezik — egy eltérés:
 * a zárolás itt `lockedFor: { sec }` objektum, mert az új objektum-identitás
 * indítja újra a visszaszámlálót akkor is, ha a szerver ugyanannyi
 * másodpercet ad kétszer egymás után.
 *
 * A 429 kezelése: a `retryAfterSec` alapján a panel másodpercenként
 * visszaszámol. A zárolás kulcsa a szerveren `userId + IP`, tehát a rácsban
 * másik névre váltva lehet belépni.
 */
import { useCallback, useEffect, useState, type ReactElement } from 'react'
import { ApiError, apiFetch } from '@/lib/apiFetch'
import { useAuth, type AuthUser } from '@/lib/auth'
import { errorToToast } from '@/lib/errorToToast'
import { APP_VERSION } from '@/version'

type ListaAllapot =
  | { fazis: 'toltes' }
  | { fazis: 'kesz'; users: AuthUser[] }
  | { fazis: 'hiba'; uzenet: string }

const PIN_MIN = 4
const PIN_MAX = 8

/** A név kezdőbetűi az avatar-körbe. */
function kezdobetuk(nev: string): string {
  return nev
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((r) => r[0]?.toUpperCase() ?? '')
    .join('')
}

interface PinPanelProps {
  employeeName: string
  pending: boolean
  errorMessage: string | null
  /** Zárolás 429-nél. Objektum, hogy az AZONOS másodperc-érték is újraindítson. */
  lockedFor: { sec: number } | null
  onSubmit: (pin: string) => void
  onCancel: () => void
}

/** Maszkolt PIN-panel: string marad (a vezető nulla megőrződik), pöttyök látszanak. */
function PinPanel({
  employeeName,
  pending,
  errorMessage,
  lockedFor,
  onSubmit,
  onCancel,
}: PinPanelProps): ReactElement {
  const [pin, setPin] = useState('')
  const [hatralevo, setHatralevo] = useState(0)

  // Új zárolás érkezett a szervertől → innen számolunk vissza, másodpercenként.
  // A dep az OBJEKTUM: minden 429 új példányt ad, így két azonos
  // `retryAfterSec` között is újraindul a számláló.
  useEffect(() => {
    setHatralevo(lockedFor?.sec ?? 0)
  }, [lockedFor])

  useEffect(() => {
    if (hatralevo <= 0) return
    const id = window.setInterval(() => {
      setHatralevo((s) => (s <= 1 ? 0 : s - 1))
    }, 1000)
    return () => window.clearInterval(id)
  }, [hatralevo])

  const zarolva = hatralevo > 0
  const tiltva = pending || zarolva
  const kuldheto = pin.length >= PIN_MIN && !tiltva

  const kuldes = (): void => {
    if (!kuldheto) return
    onSubmit(pin)
    // A PIN azonnal törlődik a képernyőről, akkor is, ha a válasz még nem jött meg.
    setPin('')
  }

  return (
    <form
      className="w-full max-w-[360px] rounded-[12px] border border-border bg-surface p-5 shadow-[var(--shadow)]"
      onSubmit={(e) => {
        e.preventDefault()
        kuldes()
      }}
    >
      <p className="text-center text-[13px] text-fg-2">Belépés — PIN megadása</p>
      <p className="mt-1 text-center text-[17px] font-semibold">{employeeName}</p>

      <input
        // A `password` típus maszkol; a numerikus billentyűzetet az inputMode kéri.
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        aria-label="PIN kód"
        disabled={tiltva}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX))}
        className="num mt-4 h-[var(--btn)] w-full rounded-[10px] border border-border-2 bg-panel px-4 text-center text-[20px] tracking-[0.4em]"
      />
      <p className="num mt-2 text-center text-[12px] text-fg-2" aria-live="polite">
        {pin.length} / {PIN_MIN}–{PIN_MAX} számjegy
      </p>

      <div aria-live="polite" className="mt-2 min-h-5 text-center text-[13px]">
        {zarolva ? (
          <span className="num text-bad">
            Túl sok hibás PIN — próbáld újra {hatralevo} másodperc múlva
          </span>
        ) : errorMessage ? (
          <span className="text-bad">{errorMessage}</span>
        ) : null}
      </div>

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-[var(--btn)] flex-1 rounded-[10px] border border-border bg-surface font-medium"
        >
          Mégse
        </button>
        <button
          type="submit"
          disabled={!kuldheto}
          className="h-[var(--btn)] flex-1 rounded-[10px] border border-brand bg-brand font-medium text-brand-fg disabled:opacity-50"
        >
          {pending ? 'Belépés…' : 'Belépés'}
        </button>
      </div>
    </form>
  )
}

export function PinLoginScreen(): ReactElement {
  const { login } = useAuth()
  const [lista, setLista] = useState<ListaAllapot>({ fazis: 'toltes' })
  const [valasztott, setValasztott] = useState<AuthUser | null>(null)
  const [kuldes, setKuldes] = useState(false)
  const [hiba, setHiba] = useState<string | null>(null)
  const [zarolas, setZarolas] = useState<{ sec: number } | null>(null)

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
            err instanceof ApiError ? err.message : 'Nem sikerült betölteni a felhasználókat.',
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
            setZarolas(err.status === 429 ? { sec: err.retryAfterSec ?? 60 } : null)
          } else {
            setHiba('Váratlan hiba a belépés közben.')
            setZarolas(null)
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
            <PinPanel
              employeeName={valasztott.name}
              pending={kuldes}
              errorMessage={hiba}
              lockedFor={zarolas}
              onSubmit={belep}
              onCancel={() => {
                setValasztott(null)
                setHiba(null)
                setZarolas(null)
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
                        setZarolas(null)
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
