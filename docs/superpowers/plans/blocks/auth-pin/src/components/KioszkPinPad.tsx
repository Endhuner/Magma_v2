/**
 * Kioszk PIN-panel — maszkolt, érintőbarát.
 *
 * Miért nem a régi `TouchNumpad`: az maszkolatlanul mutatta a beírt értéket, és
 * számként kezelte, ezért levágta a vezető nullákat — egy `0123` PIN-ből `123`
 * lett volna. Itt a PIN string marad, minden karakter megőrződik, és a
 * képernyőn csak pöttyök látszanak.
 *
 * Alap: a projektben telepített shadcn `InputOTP` (input-otp). Ettől a
 * fizikai billentyűzetes gépelés (asztali admin) is működik, tableten viszont a
 * rendszer-billentyűzet nem ugrik fel: érintőeszközön az OTP-mező le van tiltva,
 * és a beírást a saját nagy gombos numpad hajtja.
 */
import { useContext, useEffect, useState } from 'react'
import { OTPInputContext } from 'input-otp'
import { InputOTP, InputOTPGroup } from '@/components/ui/input-otp'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const PIN_MIN = 4
const PIN_MAX = 8

/** Igaz, ha az eszköz elsődlegesen érintős (tablet, telefon). */
function useErintoEszkoz(): boolean {
  const [coarse] = useState<boolean>(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  )
  return coarse
}

/** Egy maszkolt PIN-hely. A karaktert SOHA nem jeleníti meg, csak pöttyöt. */
function MaszkoltHely({ index }: { index: number }) {
  const ctx = useContext(OTPInputContext)
  const slot = ctx?.slots?.[index]
  const kitoltott = slot?.char != null && slot.char !== ''
  return (
    <div
      aria-hidden="true"
      data-filled={kitoltott ? 'true' : 'false'}
      className={cn(
        'relative flex h-14 w-11 items-center justify-center border-y border-r border-border bg-card transition-colors',
        'first:rounded-l-lg first:border-l last:rounded-r-lg',
        slot?.isActive && 'z-10 border-primary ring-2 ring-primary/40',
      )}
    >
      {kitoltott ? (
        <span className="block h-3 w-3 rounded-full bg-foreground" />
      ) : (
        <span className="block h-1 w-3 rounded-full bg-border" />
      )}
    </div>
  )
}

export interface KioszkPinPadProps {
  /** A dolgozó neve — a panel fejlécében. */
  employeeName: string
  /** A megerősítő gomb felirata: 'Érkezés' vagy 'Távozás'. */
  actionLabel: string
  /** Igaz, amíg a szerver válaszára várunk. */
  pending?: boolean
  /** Szerver-hibaüzenet (magyar), pl. 'Hibás PIN'. */
  errorMessage?: string | null
  /** 429 esetén a hátralévő másodpercek — a panel visszaszámol. */
  lockedForSec?: number | null
  /** A megadott PIN átadása a hívónak. */
  onSubmit: (pin: string) => void
  /** Megszakítás — a hívó bezárja a panelt. */
  onCancel: () => void
}

export function KioszkPinPad({
  employeeName,
  actionLabel,
  pending = false,
  errorMessage = null,
  lockedForSec = null,
  onSubmit,
  onCancel,
}: KioszkPinPadProps) {
  const [pin, setPin] = useState('')
  const [hatralevo, setHatralevo] = useState(0)
  const erinto = useErintoEszkoz()

  // Új zárolás érkezett a szervertől → innen számolunk vissza.
  useEffect(() => {
    setHatralevo(lockedForSec ?? 0)
  }, [lockedForSec])

  // Másodpercenkénti visszaszámlálás. Az intervallum minden tickkel újraindul —
  // egy számláló kedvéért ez elhanyagolható.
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

  const beir = (jegy: string) => {
    if (tiltva) return
    // String-összefűzés, NEM szám — a vezető nulla így megmarad.
    setPin((elozo) => (elozo.length >= PIN_MAX ? elozo : elozo + jegy))
  }

  const kuldes = () => {
    if (!kuldheto) return
    onSubmit(pin)
    // A PIN azonnal törlődik a képernyőről, akkor is, ha a válasz még nem jött meg.
    setPin('')
  }

  return (
    <div className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-card p-4 shadow-md">
      <div className="space-y-1 text-center">
        <p className="text-sm text-muted-foreground">{actionLabel} — PIN megadása</p>
        <p className="text-lg font-semibold">{employeeName}</p>
      </div>

      <div className="flex justify-center">
        <InputOTP
          maxLength={PIN_MAX}
          value={pin}
          onChange={(ertek) => setPin(ertek.replace(/\D/g, '').slice(0, PIN_MAX))}
          pattern="^[0-9]*$"
          // Érintőeszközön letiltva, hogy a rendszer-billentyűzet ne takarja el a
          // panelt — a bevitel ilyenkor a lenti numpadról jön.
          disabled={erinto || tiltva}
          autoFocus={!erinto}
          aria-label="PIN kód"
          containerClassName="flex items-center gap-0"
        >
          <InputOTPGroup>
            {Array.from({ length: PIN_MAX }, (_, i) => (
              <MaszkoltHely key={i} index={i} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      </div>

      <p className="text-center text-xs text-muted-foreground" aria-live="polite">
        {pin.length} / 4–8 számjegy
      </p>

      <div className="grid grid-cols-3 gap-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((jegy) => (
          <Button
            key={jegy}
            type="button"
            variant="outline"
            disabled={tiltva}
            className="h-16 text-3xl font-semibold tabular-nums"
            onClick={() => beir(jegy)}
          >
            {jegy}
          </Button>
        ))}
        <Button
          type="button"
          variant="outline"
          disabled={tiltva}
          className="h-16 text-lg font-semibold"
          onClick={() => setPin('')}
          aria-label="PIN törlése"
        >
          Töröl
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={tiltva}
          className="h-16 text-3xl font-semibold tabular-nums"
          onClick={() => beir('0')}
        >
          0
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={tiltva}
          className="h-16 text-2xl font-semibold"
          onClick={() => setPin((elozo) => elozo.slice(0, -1))}
          aria-label="Visszatörlés"
        >
          ⌫
        </Button>
      </div>

      <div aria-live="polite" className="min-h-5 text-center text-sm">
        {zarolva ? (
          <span className="text-destructive">
            Túl sok hibás PIN — próbáld újra {hatralevo} másodperc múlva
          </span>
        ) : errorMessage ? (
          <span className="text-destructive">{errorMessage}</span>
        ) : null}
      </div>

      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-12 flex-1" onClick={onCancel}>
          Mégse
        </Button>
        <Button type="button" className="h-12 flex-1" disabled={!kuldheto} onClick={kuldes}>
          {pending ? 'Rögzítés…' : actionLabel}
        </Button>
      </div>
    </div>
  )
}
