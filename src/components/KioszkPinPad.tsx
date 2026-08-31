/**
 * Kioszk PIN-panel — maszkolt, érintőbarát numpad.
 *
 * Miért nem natív `<input>` vagy a régi `TouchNumpad`: a natív mező
 * felugrasztja a rendszer-billentyűzetet, ami az üzemi tableten eltakarná a
 * panelt; a v3.5.1 `TouchNumpad`-ja pedig maszkolatlanul mutatta a beírt
 * PIN-t, és SZÁMKÉNT kezelte — ez levágta a vezető nullát (`0123` → `123`).
 * Itt a PIN STRING marad a beírástól a beküldésig, minden karakter
 * megőrződik, és a képernyőn csak pöttyök látszanak.
 *
 * A zárolás-visszaszámlálás mintája a `PinLoginScreen.tsx`-é: a `lockedFor`
 * OBJEKTUM, hogy az AZONOS másodperc-érték is új visszaszámlálást indítson
 * (két egymást követő 429 ugyanannyi másodperccel is friss kell legyen).
 */
import { useEffect, useState, type ReactElement } from 'react'

const PIN_MIN = 4
const PIN_MAX = 8

/** 4×3 numpad, a jóváhagyott látvány (`design/Main.dc.html`) elrendezése. */
const BILLENTYUK: readonly string[] = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '']

export interface KioszkPinPadProps {
  /** A dolgozó neve — a panel fejlécében. */
  employeeName: string
  /** A megerősítő gomb felirata: „Érkezés” vagy „Távozás”. */
  actionLabel: string
  /** Igaz, amíg a szerver válaszára várunk. */
  pending: boolean
  /** Szerver-hibaüzenet (magyar), pl. „Hibás PIN.” */
  errorMessage: string | null
  /** Zárolás 429-nél. Objektum, hogy az AZONOS másodperc-érték is újraindítson. */
  lockedFor: { sec: number } | null
  /** A megadott PIN átadása a hívónak. */
  onSubmit: (pin: string) => void
  /** Megszakítás — a hívó bezárja a panelt. */
  onCancel: () => void
}

export function KioszkPinPad({
  employeeName,
  actionLabel,
  pending,
  errorMessage,
  lockedFor,
  onSubmit,
  onCancel,
}: KioszkPinPadProps): ReactElement {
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
  const kuldheto = pin.length >= PIN_MIN && pin.length <= PIN_MAX && !tiltva

  const beir = (jegy: string): void => {
    if (tiltva) return
    // String-összefűzés, NEM szám — a vezető nulla így megmarad.
    setPin((elozo) => (elozo.length >= PIN_MAX ? elozo : elozo + jegy))
  }

  const torolUtolso = (): void => {
    if (tiltva) return
    setPin((elozo) => elozo.slice(0, -1))
  }

  const kuldes = (): void => {
    if (!kuldheto) return
    onSubmit(pin)
    // A PIN azonnal törlődik a képernyőről, akkor is, ha a válasz még nem jött meg.
    setPin('')
  }

  return (
    <div className="max-h-[calc(100vh-32px)] w-full max-w-[392px] overflow-y-auto rounded-[12px] border border-border bg-surface p-[26px] shadow-[var(--shadow-lg)]">
      <div className="flex flex-col gap-1 text-center">
        <p className="font-serif text-[22px] font-semibold tracking-[-0.012em]">{employeeName}</p>
        <p className="text-[13px] text-fg-2">{actionLabel} rögzítése — add meg a PIN-kódodat</p>
      </div>

      <div aria-hidden="true" className="my-4 flex min-h-[13px] flex-wrap items-center justify-center gap-3">
        {Array.from({ length: pin.length }, (_, i) => (
          <span key={i} className="h-[13px] w-[13px] rounded-full bg-brand" />
        ))}
      </div>
      <p className="num text-center text-[12px] text-fg-2" aria-live="polite">
        {pin.length} / {PIN_MIN}–{PIN_MAX} számjegy
      </p>

      <div aria-live="polite" className="my-3 min-h-[18px] text-center text-[12.5px] font-medium text-bad">
        {zarolva
          ? `Túl sok hibás PIN — próbáld újra ${hatralevo} másodperc múlva`
          : (errorMessage ?? '')}
      </div>

      <div className="grid grid-cols-3 gap-[9px]">
        {BILLENTYUK.map((b, i) => {
          if (b === '') return <div key={i} aria-hidden="true" />
          if (b === '⌫') {
            return (
              <button
                key={i}
                type="button"
                disabled={tiltva}
                onClick={torolUtolso}
                aria-label="Utolsó számjegy törlése"
                className="h-[var(--btn)] rounded-[11px] border border-border-2 bg-surface text-[18px] font-medium text-fg-2 disabled:opacity-50"
              >
                {b}
              </button>
            )
          }
          return (
            <button
              key={i}
              type="button"
              disabled={tiltva}
              onClick={() => beir(b)}
              className="num h-[var(--btn)] rounded-[11px] border border-border-2 bg-surface text-[22px] font-medium disabled:opacity-50"
            >
              {b}
            </button>
          )
        })}
      </div>

      <div className="mt-4 flex gap-[9px]">
        <button
          type="button"
          onClick={onCancel}
          className="h-[var(--btn)] flex-1 rounded-[10px] border border-border-2 bg-surface font-medium"
        >
          Mégse
        </button>
        <button
          type="button"
          disabled={!kuldheto}
          onClick={kuldes}
          className="h-[var(--btn)] flex-1 rounded-[10px] border border-brand bg-brand font-medium text-brand-fg disabled:opacity-50"
        >
          {pending ? `${actionLabel}…` : actionLabel}
        </button>
      </div>
    </div>
  )
}
