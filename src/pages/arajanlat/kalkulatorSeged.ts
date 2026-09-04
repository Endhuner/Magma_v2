/**
 * A darabár-kalkulátor tiszta segédrétege (11. terv 3. feladat, 66. döntés).
 *
 * A KÉPLET nincs itt: azt a `calcQuote` és a `postProcessPieceEur` adja a
 * contractsból — ugyanaz a mag, amit az Excel-teszt mér. Itt csak az van, amit
 * a képernyő tesz hozzá: szöveg → szám, a „mérhető-e már" őr, az utómunka-sorok
 * összege és a beállítás ESZKÖZ-szintű megjegyzése.
 *
 * Miért `localStorage` és nem `app_settings` (67–68. döntés YAGNI-pontja): a
 * v3-ban a `quote-calculator-settings` kulcs SOHA nem íródott ki — a
 * defaultokat négy hónap alatt senki nem módosította. Egy szerver-oldali
 * beállítás-végpontnak nulla hívója lenne; ez eszközönként megjegyzett
 * kényelmi állapot, az 52. döntés mintája.
 */
import {
  DEFAULT_QUOTE_CALC_SETTINGS,
  postProcessPieceEur,
  type QuoteCalcSettings,
  type QuoteMachine,
} from '@produktivpro/contracts'

/**
 * Szöveg → szám, magyar tizedesvesszővel. Ami nem szám (üres, betű), az a
 * tartalékot adja — a mezők szövegként élnek, hogy a félkész bevitel is
 * látszódjon.
 *
 * A NEGATÍV is a tartalékra esik. Ezen a lapon egyetlen mező sincs, ahol a
 * mínusznak értelme volna (súly, fészek, ciklusidő, MPB, fix költség, árfolyam,
 * lövésár): egy közös őr itt olcsóbb, mint hívónként — és e nélkül egy elgépelt
 * „-5" MPB néma negatív darabárat adott.
 */
export function szam(nyers: string, tartalek = 0): number {
  const trimmelt = nyers.trim().replace(',', '.')
  if (trimmelt === '') return tartalek
  const ertek = Number(trimmelt)
  return Number.isFinite(ertek) && ertek >= 0 ? ertek : tartalek
}

/** A számításhoz szükséges három mező (a felületen csillaggal jelölve). */
export interface KeszBemenet {
  weightG: string
  cavityCount: string
  cycleTimeS: string
}

/**
 * Van-e már mit számolni. Mind a három > 0 kell: e nélkül a mag ugyan nem
 * robban (`Math.max(1, …)`), de a képernyőn megjelenő szám hazudna.
 */
export function kesz(bemenet: KeszBemenet): boolean {
  return (
    szam(bemenet.weightG) > 0 && szam(bemenet.cavityCount) > 0 && szam(bemenet.cycleTimeS) > 0
  )
}

/** Egy utómunka-sor a felületen (a mezők szövegek). */
export interface UtomunkaSor {
  /** Csak a megjelenítéshez; a számításban nincs szerepe. */
  nev?: string
  cycleTimeS: string
  hourlyRateHuf: string
}

/**
 * Az utómunka-sorok darabár-összege €-ban. A hiányos sor (nulla idő vagy nulla
 * óradíj) KIMARAD — nem nullázza, és nem is robbantja fel az összeget.
 */
export function utomunkaOsszeg(sorok: readonly UtomunkaSor[], eurHuf: number): number {
  let osszeg = 0
  for (const sor of sorok) {
    const cycleTimeS = szam(sor.cycleTimeS)
    const hourlyRateHuf = szam(sor.hourlyRateHuf)
    if (cycleTimeS <= 0 || hourlyRateHuf <= 0) continue
    osszeg += postProcessPieceEur({ cycleTimeS, hourlyRateHuf }, eurHuf)
  }
  return osszeg
}

/* ------------------------------------------------------------------ *
 * A beállítás megjegyzése eszközönként (52. döntés)
 * ------------------------------------------------------------------ */

export const BEALLITAS_KULCS = 'pp-kalkulator-beallitasok'

/** Egy szám a tárolt objektumból, vagy a default. */
function tarolSzam(nyers: Record<string, unknown>, mezo: keyof QuoteCalcSettings): number {
  const ertek = nyers[mezo]
  return typeof ertek === 'number' && Number.isFinite(ertek)
    ? ertek
    : (DEFAULT_QUOTE_CALC_SETTINGS[mezo] as number)
}

/** Csak a teljes, ép gép-sorok maradnak; ha egy sem, a defaultok jönnek. */
function tarolGepek(nyers: unknown): QuoteMachine[] {
  if (!Array.isArray(nyers)) return DEFAULT_QUOTE_CALC_SETTINGS.machines
  const jok = nyers.filter(
    (g): g is QuoteMachine =>
      typeof g === 'object' &&
      g !== null &&
      typeof (g as QuoteMachine).name === 'string' &&
      Number.isFinite((g as QuoteMachine).shotFeeHuf) &&
      Number.isFinite((g as QuoteMachine).maxShotWeightG),
  )
  // Gép nélkül nincs munkadíj — üres listánál a defaultra esünk vissza.
  return jok.length > 0 ? jok : DEFAULT_QUOTE_CALC_SETTINGS.machines
}

/**
 * A két OSZTÓ-beállítás őre, EGY helyen: az árfolyam és a gépek lövésára.
 * Mindkettő nevezőben áll a munkadíj-képletben, tehát a nulla nem „üres”, hanem
 * hazug ár — a kiürített árfolyam-mező korábban ilyet rögzített, és túlélte az
 * újratöltést is (a Beállítások blokk alapból csukva, semmi nem jelezte).
 *
 * Az író ÉS az olvasó is átengedi rajta a beállítást, így a már elrontott
 * böngésző-bejegyzés a következő betöltéskor magától gyógyul.
 */
export function beallitasErvenyes(beallitas: QuoteCalcSettings): QuoteCalcSettings {
  const alap = DEFAULT_QUOTE_CALC_SETTINGS
  return {
    ...beallitas,
    eurHuf: beallitas.eurHuf > 0 ? beallitas.eurHuf : alap.eurHuf,
    machines: beallitas.machines.map((gep) => {
      if (gep.shotFeeHuf > 0) return gep
      // A gépek neve a defaultokból jön (a felületen csak a két szám írható),
      // ezért a névre keresés gyakorlatilag mindig talál.
      const alapGep = alap.machines.find((g) => g.name === gep.name)
      return alapGep ? { ...gep, shotFeeHuf: alapGep.shotFeeHuf } : gep
    }),
  }
}

/**
 * A tárolt beállítás mezőnként ellenőrizve. A paraméter a NYERS szöveg (nem a
 * kulcs), hogy a függvény tiszta és tesztelhető maradjon.
 *
 * Sérült JSON, hiányzó mező, szemét gép-sor: mind a defaultra esik vissza — egy
 * régi böngésző-bejegyzés nem viheti el a lapot.
 */
export function beallitasOlvas(nyersSzoveg: string | null): QuoteCalcSettings {
  if (nyersSzoveg === null) return DEFAULT_QUOTE_CALC_SETTINGS
  try {
    const nyers = JSON.parse(nyersSzoveg) as Record<string, unknown>
    if (typeof nyers !== 'object' || nyers === null) return DEFAULT_QUOTE_CALC_SETTINGS
    return beallitasErvenyes({
      eurHuf: tarolSzam(nyers, 'eurHuf'),
      machines: tarolGepek(nyers.machines),
      burnRate: tarolSzam(nyers, 'burnRate'),
      sprueRate: tarolSzam(nyers, 'sprueRate'),
      workHoursPerDay: tarolSzam(nyers, 'workHoursPerDay'),
      workdaysPerMonth: tarolSzam(nyers, 'workdaysPerMonth'),
      defaultMpbEurPerKg: tarolSzam(nyers, 'defaultMpbEurPerKg'),
    })
  } catch {
    return DEFAULT_QUOTE_CALC_SETTINGS
  }
}

/** A mentett beállítás. Privát módban / letiltott tárhelynél a default. */
export function beallitasBetolt(): QuoteCalcSettings {
  try {
    return beallitasOlvas(localStorage.getItem(BEALLITAS_KULCS))
  } catch {
    return DEFAULT_QUOTE_CALC_SETTINGS
  }
}

/** A beállítás mentése. Privát módban némán elmarad. */
export function beallitasIr(beallitas: QuoteCalcSettings): void {
  try {
    localStorage.setItem(BEALLITAS_KULCS, JSON.stringify(beallitas))
  } catch {
    // Nem tudjuk elmenteni; a kalkulátor pontosan úgy számol.
  }
}

/** A mentés törlése — a „Visszaállítás alapértékre" gombhoz. */
export function beallitasTorol(): void {
  try {
    localStorage.removeItem(BEALLITAS_KULCS)
  } catch {
    // Ld. fent.
  }
}

/* ------------------------------------------------------------------ *
 * Megjelenítés
 * ------------------------------------------------------------------ */

/** Magyar szám, megadott tizedessel; a nem-szám kötőjel. */
export function hu(ertek: number | null | undefined, tizedes: number): string {
  if (ertek === null || ertek === undefined || !Number.isFinite(ertek)) return '—'
  return ertek.toLocaleString('hu-HU', {
    minimumFractionDigits: tizedes,
    maximumFractionDigits: tizedes,
  })
}
