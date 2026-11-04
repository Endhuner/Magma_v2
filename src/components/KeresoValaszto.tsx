/**
 * Kereső választó (combobox) — gépeléssel szűkítő lista (8. terv, 1–2. pont).
 *
 * A visszajelzés első és leghangosabb pontja: „Új rendelésnél teljesen
 * hiányoznak a keresések — vevőnél és terméknél egyaránt." A natív `<select>`
 * 13 vevőnél még elmegy, 102 terméknél már nem: nincs benne szűkítés, és a
 * felirat egyetlen sora nem fér el mellette a rajzszám (2. pont).
 *
 * Miért nem külső combobox-könyvtár: a ház eddig minden interakciót kézzel írt
 * meg (`OldalsavPanel` fókuszcsapda, `KioszkPinPad` numpad) — egy downshift-
 * méretű függőség ennél a hatvan sornál nem ad többet, viszont a bundle-be és
 * a frissítési kötelezettségbe beköltözik.
 *
 * A `<label>`-CSAPDA: a hívók a mezőt feliratos `<label>`-be teszik, és a
 * `<label>`-en belüli kattintást a böngésző továbbítja a mezőre. Ezért a
 * lista-sor `onClick`-ja `preventDefault`-ol — e nélkül minden választás
 * azonnal újranyitotta a listát. A részletes indoklás a sor mellett.
 *
 * Az Escape SZÁNDÉKOSAN kétlépcsős: nyitott listánál csak a listát csukja be
 * (`stopPropagation`, hogy az `OldalsavPanel` document-szintű Escape-je ne
 * fusson), zárt listánál felszáll a panelhez, és az zárja be magát.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { CaretDown } from '@phosphor-icons/react'
import { FLD } from './tabla'

/** Egy választható elem. A `mellek` a másodlagos felirat (pl. rajzszám). */
export interface KeresoElem {
  id: string
  /** Fő felirat — ez látszik a mezőben a választás után is. */
  cimke: string
  /** Mellék-felirat; a keresés EBBEN IS keres (2. pont: rajzszám). */
  mellek?: string
}

export interface KeresoValasztoProps {
  elemek: readonly KeresoElem[]
  /** A kiválasztott elem azonosítója, `''` = nincs választás. */
  ertek: string
  onValaszt: (id: string) => void
  /** Kötelező: a mezőnek nincs látható `<label>`-hez kötött id-ja. */
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  /** Üzenet, ha a szűrés semmit nem ad (a beírt szöveg mögé kerül). */
  uresSzoveg?: string
}

/**
 * Kereső-kulcs: ékezet- és kisbetű-érzéketlen, összevont szóközökkel.
 *
 * ponytail: a `scripts/etl/convert.ts` `normalizeName`-jével azonos négy sor.
 * Azt NEM importáljuk: az egy Node-oldali, egyszer futó migrációs eszköz, a
 * webes csomag eddig kizárólag a `@produktivpro/contracts`-ból vesz át kódot.
 * Ha egy MÁSODIK felület is kéri, a közös helye a contracts — akkor költözzön
 * oda mind a kettő, egyszerre.
 */
function kulcs(nyers: string): string {
  return nyers
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** A teljes felirat (fő + mellék) a keresés alá — így talál a rajzszám is. */
function elemKulcs(elem: KeresoElem): string {
  return kulcs(`${elem.cimke} ${elem.mellek ?? ''}`)
}

export function KeresoValaszto({
  elemek,
  ertek,
  onValaszt,
  ariaLabel,
  placeholder,
  disabled = false,
  uresSzoveg = 'Nincs találat.',
}: KeresoValasztoProps): ReactElement {
  const listaId = useId()
  const [nyitva, setNyitva] = useState(false)
  const [keres, setKeres] = useState('')
  const [aktiv, setAktiv] = useState(0)
  const aktivRef = useRef<HTMLLIElement>(null)

  const valasztott = elemek.find((e) => e.id === ertek) ?? null
  const szuro = kulcs(keres)
  const szurt = szuro === '' ? elemek : elemek.filter((e) => elemKulcs(e).includes(szuro))
  // A billentyűs kijelölés sosem mutathat a lista végén túlra (szűkítés után).
  const aktivIndex = Math.min(aktiv, Math.max(0, szurt.length - 1))

  // 102 termék mellett a kijelölés kigörgetne a képből — a lista utána megy.
  // A `?.()` nem óvatoskodás: a jsdomban nincs `scrollIntoView` (ugyanaz a
  // korlát, amit az `OldalsavPanel` a `showModal`-nál dokumentál).
  useEffect(() => {
    aktivRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [aktivIndex, nyitva])

  function bezar(): void {
    setNyitva(false)
    setKeres('')
    setAktiv(0)
  }

  function valaszt(elem: KeresoElem | undefined): void {
    if (!elem) return
    onValaszt(elem.id)
    bezar()
  }

  function billentyu(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!nyitva) {
        setNyitva(true)
        return
      }
      const lepes = e.key === 'ArrowDown' ? 1 : -1
      setAktiv(Math.min(Math.max(0, aktivIndex + lepes), Math.max(0, szurt.length - 1)))
      return
    }
    if (e.key === 'Enter' && nyitva) {
      e.preventDefault()
      valaszt(szurt[aktivIndex])
      return
    }
    if (e.key === 'Escape' && nyitva) {
      // Csak a listát csukjuk — a panel Escape-je ne vigye vele az űrlapot is.
      e.stopPropagation()
      bezar()
    }
  }

  return (
    <div className="relative">
      <input
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={nyitva}
        aria-controls={listaId}
        aria-autocomplete="list"
        aria-activedescendant={nyitva && szurt.length > 0 ? `${listaId}-${aktivIndex}` : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder}
        // Nyitva a beírt szöveg, zárva a választott elem felirata — a mező így
        // egyszerre kereső és a választás visszajelzése.
        value={nyitva ? keres : (valasztott?.cimke ?? '')}
        onChange={(e) => {
          setKeres(e.target.value)
          setAktiv(0)
          setNyitva(true)
        }}
        onFocus={() => setNyitva(true)}
        onClick={() => setNyitva(true)}
        onBlur={bezar}
        onKeyDown={billentyu}
        className={`${FLD} w-full pr-[30px]`}
      />
      <CaretDown
        size={14}
        className="pointer-events-none absolute top-1/2 right-[10px] -translate-y-1/2 text-fg-2"
      />
      {nyitva && (
        <ul
          id={listaId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute top-[calc(100%+4px)] right-0 left-0 z-50 max-h-[240px] overflow-y-auto rounded-[9px] border border-border bg-surface py-[4px] shadow-[var(--shadow-lg)]"
        >
          {szurt.length === 0 ? (
            <li role="presentation" className="px-[11px] py-[6px] text-[13px] text-fg-2">
              {uresSzoveg}
            </li>
          ) : (
            szurt.map((elem, i) => (
              <li
                key={elem.id}
                ref={i === aktivIndex ? aktivRef : undefined}
                id={`${listaId}-${i}`}
                role="option"
                aria-selected={elem.id === ertek}
                // A `mousedown` alapból elvenné a fókuszt a mezőtől, és a
                // `blur` bezárná a listát a `click` ELŐTT — ezért itt nem
                // engedjük el a fókuszt.
                onMouseDown={(e) => e.preventDefault()}
                // A `preventDefault` ITT NEM elírás és nem óvatoskodás.
                // A hívók a mezőt `<label>`-be csomagolják (`Mezo` a
                // Rendelések/Árajánlat/Készlet képernyőn) — a `<label>`-en
                // BELÜLI kattintás alapértelmezett viselkedése, hogy a
                // böngésző TOVÁBBÍTJA a kattintást a felirathoz tartozó
                // mezőre. Vagyis a sor kiválasztása után a böngésző még
                // egy kattintást küldött a `<input>`-ra, annak `onClick`-ja
                // pedig ÚJRA KINYITOTTA a listát: a lista csak akkor tűnt
                // el, ha a felhasználó máshova kattintott (mérve, Chromium).
                // A `preventDefault` ezt a továbbítást fogja meg.
                onClick={(e) => {
                  e.preventDefault()
                  valaszt(elem)
                }}
                onMouseEnter={() => setAktiv(i)}
                className={`cursor-pointer px-[11px] py-[6px] text-[13px] ${
                  i === aktivIndex ? 'bg-panel' : ''
                }`}
              >
                <span className={elem.id === ertek ? 'font-medium' : ''}>{elem.cimke}</span>
                {elem.mellek !== undefined && elem.mellek !== '' && (
                  <span className="num text-fg-2"> — {elem.mellek}</span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  )
}
