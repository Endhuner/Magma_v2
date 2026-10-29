/**
 * Az állapot-színek MÉRÉSE (`tokens.css`).
 *
 * A 6. visszajelzési pont: „Más állapotot más színnel kellene jeleznie. Az egész
 * sort." A hat állapotból eddig három (Felvéve, Kiszállítva, Szünetel) fehér
 * sornak olvasódott, a Kész és a Számlázva pedig 255-ből ~3 fokra állt egymástól.
 *
 * Ez azért kemény követelmény, mert az Állapot OSZLOP ELREJTHETŐ (mentett
 * oszlopkészletek): olyankor a sor színe + a bal éli csík az EGYETLEN jelzés.
 *
 * A teszt a CSS-t olvassa és KISZÁMOLJA a `color-mix(in srgb, ...)` eredményét —
 * nem szemre becsül. Két dolgot őriz egyszerre:
 *   1. a hat sor megkülönböztethető egymástól ÉS a sima felülettől (ΔE),
 *   2. az akadálymentesség nem sérül: a soron a szöveg AA marad (4.5:1).
 */
import { describe, expect, it } from 'vitest'
// A CSS-t nyersen olvassuk (`?raw`) — a mérés a FORRÁS `color-mix` receptjeit
// számolja ki, nem egy böngészőben kirajzolt képet.
import CSS from './tokens.css?raw'

const ALLAPOTOK = ['Felvéve', 'Gyártásban', 'Kész', 'Kiszállítva', 'Számlázva', 'Szünetel'] as const

/** Két nagy felület akkor „más szín", ha a CIE76 ΔE ennél nagyobb. */
const MIN_DE = 5
/** WCAG AA, 13 px szöveg. */
const MIN_KONTRASZT = 4.5

/* ---------------------------- színszámítás ---------------------------- */

type Rgb = [number, number, number]

function hex(h: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
}

/** `color-mix(in srgb, ink p%, felület)` — sRGB-koordináták súlyozott átlaga. */
function kever(ink: Rgb, felulet: Rgb, p: number): Rgb {
  return ink.map((c, i) => c * p + felulet[i] * (1 - p)) as Rgb
}

function lin(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function luminancia(c: Rgb): number {
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

function kontraszt(a: Rgb, b: Rgb): number {
  const [x, y] = [luminancia(a), luminancia(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

function lab(c: Rgb): Rgb {
  const [r, g, b] = c.map(lin)
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** CIE76 színkülönbség. Nagy, egyszínű felületekre (egy táblázatsor) elég. */
function deltaE(a: Rgb, b: Rgb): number {
  const [p, q] = [lab(a), lab(b)]
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

/* ------------------------------ CSS-olvasás ---------------------------- */

function blokk(minta: RegExp): string {
  const talalat = minta.exec(CSS)
  if (talalat === null) throw new Error(`A tokens.css-ben nincs ilyen szabály: ${minta}`)
  return talalat[1]
}

function tokenBlokkbol(szoveg: string, nev: string): string | undefined {
  return new RegExp(`--${nev}:\\s*([^;]+);`).exec(szoveg)?.[1].trim()
}

function kotelezoToken(szoveg: string, nev: string): string {
  const ertek = tokenBlokkbol(szoveg, nev)
  if (ertek === undefined) throw new Error(`Hiányzó token: --${nev}`)
  return ertek
}

/** Egy `.pp-row[data-status='X']` szabály tintája és keverési aránya. */
function sorSzabaly(allapot: string, sotet: boolean): { ink?: string; mix?: number } {
  const elotag = sotet ? '\\.dark ' : ''
  const minta = new RegExp(`^${elotag}\\.pp-row\\[data-status='${allapot}'\\]\\s*\\{([^}]*)\\}`, 'm')
  const talalat = minta.exec(CSS)
  if (talalat === null) return {}
  const test = talalat[1]
  const ink = /--ink:\s*(#[0-9a-f]{6})/.exec(test)?.[1]
  const mix = /--row-mix:\s*(\d+)%/.exec(test)?.[1]
  return { ink, mix: mix === undefined ? undefined : Number(mix) }
}

/** A két MEGJELENÉS (0013) — a `users.appearance` értékkészlete. */
const MEGJELENESEK = ['v4', 'v3'] as const
type Megjelenes = (typeof MEGJELENESEK)[number]

interface Tema {
  nev: string
  sotet: boolean
  felulet: Rgb
  fg: Rgb
  /** A soron érvényes MÁSODLAGOS szövegszín — a kontraszt szűk keresztmetszete. */
  sorFg2: Rgb
}

/**
 * Egy token TÉNYLEGES értéke a négy kombináció bármelyikében.
 *
 * MIÉRT LÁNC: a `tokens.css` négy blokkja egymásra épül, és a v3-blokkok csak
 * a SZÍNEKET írják felül — amit nem, azt a gyengébb blokkból kapja. Ugyanazt a
 * sorrendet kell itt leképezni, amit a böngésző kaszkádja ad, különben a
 * mérés nem azt méri, amit a felhasználó lát:
 *
 *   :root  <  .dark  <  [data-appearance='v3']  <  [data-appearance='v3'].dark
 *
 * (A v3-világos és a `.dark` specifikussága EGYENLŐ — a forrás-sorrend dönt, és
 * a v3-blokk van később a fájlban. A v3-sötét két osztályú, tehát mindkettőt
 * veri. A `tokens.css` kommentje ugyanezt írja le.)
 */
function tokenLanc(nev: string, sotet: boolean, megjelenes: Megjelenes): string {
  const lanc: string[] = []
  if (megjelenes === 'v3' && sotet) {
    lanc.push(blokk(/^:root\[data-appearance='v3'\]\.dark\s*\{([^}]*)\}/m))
  }
  if (megjelenes === 'v3') {
    lanc.push(blokk(/^:root\[data-appearance='v3'\]\s*\{([^}]*)\}/m))
  }
  if (sotet) lanc.push(blokk(/^\.dark\s*\{([^}]*)\}/m))
  lanc.push(blokk(/^:root\s*\{([^}]*)\}/m))
  for (const b of lanc) {
    const ertek = tokenBlokkbol(b, nev)
    if (ertek !== undefined) return ertek
  }
  throw new Error(`Hiányzó token a láncban: --${nev} (${megjelenes}, ${sotet ? 'sötét' : 'világos'})`)
}

function temat(sotet: boolean, megjelenes: Megjelenes): Tema {
  const sorMinta = sotet ? /^\.dark \.pp-row\s*\{([^}]*)\}/m : /^\.pp-row\s*\{([^}]*)\}/m
  // A sor felülírhatja a másodlagos szövegszínt; ha nem teszi, a témáé érvényes.
  const sor = sorMinta.exec(CSS)?.[1] ?? ''
  return {
    nev: `${megjelenes} / ${sotet ? 'sötét' : 'világos'}`,
    sotet,
    felulet: hex(tokenLanc('surface', sotet, megjelenes)),
    fg: hex(tokenLanc('fg', sotet, megjelenes)),
    sorFg2: hex(tokenBlokkbol(sor, 'fg-2') ?? tokenLanc('fg-2', sotet, megjelenes)),
  }
}

/** Az állapotsor TÉNYLEGES háttérszíne az adott témában. */
function sorHatter(allapot: string, tema: Tema): Rgb {
  const vilagos = sorSzabaly(allapot, false)
  const sajat = tema.sotet ? sorSzabaly(allapot, true) : vilagos
  const ink = sajat.ink ?? vilagos.ink
  const mix = sajat.mix ?? vilagos.mix
  if (ink === undefined || mix === undefined) {
    throw new Error(`A(z) '${allapot}' sorhoz hiányzik a tinta vagy a keverés (${tema.nev}).`)
  }
  return kever(hex(ink), tema.felulet, mix / 100)
}

/** Egy `.pp-status[data-status='X']` szabály tintája és (ha van) saját szöveg-tintája. */
function jelvenySzabaly(allapot: string): { ink: Rgb; badgeInk?: Rgb } {
  const minta = new RegExp(`\\.pp-status\\[data-status='${allapot}'\\]\\s*\\{([^}]*)\\}`)
  const test = minta.exec(CSS)?.[1]
  const ink = test === undefined ? undefined : /--ink:\s*(#[0-9a-f]{6})/.exec(test)?.[1]
  if (test === undefined || ink === undefined) {
    throw new Error(`A(z) '${allapot}' jelvényhez hiányzik a tinta.`)
  }
  const badge = /--badge-ink:\s*(#[0-9a-f]{6})/.exec(test)?.[1]
  return { ink: hex(ink), badgeInk: badge === undefined ? undefined : hex(badge) }
}

/** A `.pp-status` (ill. `.dark .pp-status`) blokk keverési százaléka(i). */
function jelvenyKeveres(sotet: boolean): { hatter: number; szoveg?: number } {
  const test = blokk(sotet ? /^\.dark \.pp-status\s*\{([^}]*)\}/m : /^\.pp-status\s*\{([^}]*)\}/m)
  const hatter = /background:\s*color-mix\(in srgb,\s*var\(--ink\)\s*(\d+)%/.exec(test)?.[1]
  if (hatter === undefined) throw new Error('A jelvény hátterének keverése nem olvasható ki.')
  const szoveg = /color:\s*color-mix\(in srgb,\s*var\(--ink\)\s*(\d+)%/.exec(test)?.[1]
  return { hatter: Number(hatter), szoveg: szoveg === undefined ? undefined : Number(szoveg) }
}

/** A jelvény TÉNYLEGES szövegszíne: világosban a (badge-)tinta, sötétben fehérített tinta. */
function jelvenySzoveg(allapot: string, tema: Tema): Rgb {
  const { ink, badgeInk } = jelvenySzabaly(allapot)
  if (!tema.sotet) return badgeInk ?? ink
  const { szoveg } = jelvenyKeveres(true)
  if (szoveg === undefined) throw new Error('A sötét jelvény szöveg-keverése nem olvasható ki.')
  return kever(ink, [255, 255, 255], szoveg / 100)
}

/** A jelvény TÉNYLEGES háttere az adott témában. */
function jelvenyHatter(allapot: string, tema: Tema): Rgb {
  const { ink } = jelvenySzabaly(allapot)
  return kever(ink, tema.felulet, jelvenyKeveres(tema.sotet).hatter / 100)
}

/* -------------------------------- mérés -------------------------------- */

// MIND A NÉGY KOMBINÁCIÓ mérése. A v3-megjelenés más FELÜLETET ad, és az
// állapot-tinták ugyanazok maradnak — tehát a keverés eredménye, és vele a ΔE
// meg a kontraszt is más. Enélkül a v3-as felhasználóknál az akadálymentesség
// ellenőrizetlen maradna, és csendben romolhatna.
for (const megjelenes of MEGJELENESEK)
for (const sotet of [false, true]) {
  const tema = temat(sotet, megjelenes)
  const hatterek = new Map(ALLAPOTOK.map((a) => [a, sorHatter(a, tema)]))

  describe(`állapot-sorok — ${tema.nev} téma`, () => {
    it('mind a hat állapot elkülönül egymástól ÉS a sima felülettől', () => {
      const szuk: string[] = []
      for (const [nev, szin] of hatterek) {
        const d = deltaE(szin, tema.felulet)
        if (d < MIN_DE) szuk.push(`${nev} ~ felület: ΔE ${d.toFixed(2)}`)
      }
      for (let i = 0; i < ALLAPOTOK.length; i++) {
        for (let j = i + 1; j < ALLAPOTOK.length; j++) {
          const [a, b] = [ALLAPOTOK[i], ALLAPOTOK[j]]
          const d = deltaE(hatterek.get(a) as Rgb, hatterek.get(b) as Rgb)
          if (d < MIN_DE) szuk.push(`${a} ~ ${b}: ΔE ${d.toFixed(2)}`)
        }
      }
      expect(szuk).toEqual([])
    })

    it('a szöveg minden állapot-soron olvasható marad (AA, 4.5:1)', () => {
      const bukok: string[] = []
      for (const [nev, szin] of hatterek) {
        const k2 = kontraszt(szin, tema.sorFg2)
        const k1 = kontraszt(szin, tema.fg)
        if (k2 < MIN_KONTRASZT) bukok.push(`${nev} másodlagos szöveg: ${k2.toFixed(2)}:1`)
        if (k1 < MIN_KONTRASZT) bukok.push(`${nev} elsődleges szöveg: ${k1.toFixed(2)}:1`)
      }
      expect(bukok).toEqual([])
    })

    it('a sor tintája UGYANAZ, mint a jelvényé — egy fogalom, egy szín', () => {
      for (const allapot of ALLAPOTOK) {
        const jelveny = new RegExp(
          `\\.pp-status\\[data-status='${allapot}'\\]\\s*\\{\\s*--ink:\\s*(#[0-9a-f]{6})`,
        ).exec(CSS)?.[1]
        expect(sorSzabaly(allapot, false).ink).toBe(jelveny)
      }
    })

    /**
     * A JELVÉNY SZÖVEGE is AA (4.3.1, P3): a tokens.css korábbi kommentje
     * mérésre hivatkozott („4.55–5.9:1"), de a Gyártásban jelvény tintája a
     * saját 13%-os hátterén valójában 3.60:1 volt. Ez a teszt mind a hat
     * állapot jelvény-szövegét MÉRI — a komment többé nem tud hazudni.
     */
    it('a jelvény szövege minden állapoton AA (4.5:1) a saját hátterén', () => {
      const bukok: string[] = []
      for (const allapot of ALLAPOTOK) {
        const szoveg = jelvenySzoveg(allapot, tema)
        const hatter = jelvenyHatter(allapot, tema)
        const k = kontraszt(szoveg, hatter)
        if (k < MIN_KONTRASZT) bukok.push(`${allapot} jelvény: ${k.toFixed(2)}:1`)
      }
      expect(bukok).toEqual([])
    })
  })
}
