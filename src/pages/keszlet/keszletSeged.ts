/**
 * A /keszlet tiszta segédei (10. terv 2. feladat) — helykód-értelmezés,
 * fix küszöbös készlet-státusz (v3 9.2), lowStock-szűrő, kereső és a
 * nézet-megjegyzés (52. döntés mintája, a `rendelesSeged` precedense).
 */

/* ------------------------------------------------------------------ *
 * Helykód — polc nézet
 * ------------------------------------------------------------------ */

export interface PolcHely {
  allvany: string
  szint: number
  rekesz: number
}

/**
 * `ÁLLVÁNY-SZINT-REKESZ` (pl. `A-2-3`) értelmezése. Ami nem illeszkedik
 * (szabad szöveg, üres), az `null` — a polc nézet „Hely nélkül" sávjába kerül.
 */
export function polcHely(location: string): PolcHely | null {
  const m = /^([^-\s]+)-(\d{1,3})-(\d{1,3})$/.exec(location.trim())
  if (!m) return null
  return { allvany: m[1], szint: Number(m[2]), rekesz: Number(m[3]) }
}

/* ------------------------------------------------------------------ *
 * Készlet-státusz — fix küszöbök (v3 9.2)
 * ------------------------------------------------------------------ */

export type KeszletStatusz = 'nincs' | 'alacsony' | 'kozepes' | 'megfelelo'

export const STATUSZ_CIMKE: Record<KeszletStatusz, string> = {
  nincs: 'Nincs',
  alacsony: 'Alacsony',
  kozepes: 'Közepes',
  megfelelo: 'Megfelelő',
}

/** Az „N tétel 50 db alatt" lábléc és a badge közös határa. */
export const ALACSONY_HATAR = 50

export function keszletStatusz(quantity: number): KeszletStatusz {
  if (quantity <= 0) return 'nincs'
  if (quantity < ALACSONY_HATAR) return 'alacsony'
  if (quantity < 200) return 'kozepes'
  return 'megfelelo'
}

/* ------------------------------------------------------------------ *
 * LowStock-banner — termékenkénti küszöb
 * ------------------------------------------------------------------ */

export function alacsonyTetelek<T extends { quantity: number; lowStockThreshold: number | null }>(
  tetelek: readonly T[],
): T[] {
  return tetelek.filter(
    (t) => typeof t.lowStockThreshold === 'number' && t.quantity < t.lowStockThreshold,
  )
}

/* ------------------------------------------------------------------ *
 * Kereső — ékezet-érzéketlen (a KeresoValaszto `kulcs`-mintája)
 * ------------------------------------------------------------------ */

function kulcs(nyers: string): string {
  return nyers
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export interface KeresettTetel {
  productName: string
  drawingNumber: string
  customerNameSnapshot: string
  location: string
}

/** Terméknév / rajzszám / vevő / hely bármelyikére illeszkedő tételek. */
export function szurtTetelek<T extends KeresettTetel>(tetelek: readonly T[], q: string): T[] {
  const tu = kulcs(q)
  if (tu === '') return [...tetelek]
  return tetelek.filter((t) =>
    [t.productName, t.drawingNumber, t.customerNameSnapshot, t.location].some((mezo) =>
      kulcs(mezo).includes(tu),
    ),
  )
}

/* ------------------------------------------------------------------ *
 * Nézet-megjegyzés (52. döntés)
 * ------------------------------------------------------------------ */

const NEZET_KULCS = 'pp-keszlet-nezet'

export type KeszletNezet = 'lista' | 'polc'

/** A mentett nézet, vagy a lista. Sérült/hiányzó tárhelynél is a lista. */
export function nezetOlvas(): KeszletNezet {
  try {
    return localStorage.getItem(NEZET_KULCS) === 'polc' ? 'polc' : 'lista'
  } catch {
    return 'lista'
  }
}

/** A nézet mentése. Privát módban némán elmarad. */
export function nezetIr(nezet: KeszletNezet): void {
  try {
    localStorage.setItem(NEZET_KULCS, nezet)
  } catch {
    // Nem tudjuk elmenteni; a felület ettől még működik.
  }
}
