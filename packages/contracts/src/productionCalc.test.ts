/**
 * A gyártás tiszta számítómagja (9. terv 2. feladat, 1. lépés).
 *
 * Tiszta függvények, se szerver, se DB — a kliens ÉS a szerver ugyanazt a
 * képletet futtatja (a `workCalendar.ts` / `attendanceCalc.ts` precedense).
 */
import { describe, expect, it } from 'vitest'
import {
  SUGGESTED_SHIFT_SHOTS,
  currentShiftNow,
  deadlineUrgency,
  missingShifts,
  ordersToAutoPause,
  previousShiftFor,
  producedFrom,
  splitShift,
} from './productionCalc.ts'
import { workdayFnFor } from './workCalendar.ts'

describe('producedFrom — darab = lövés × fészekszám', () => {
  it('darab = lövés × fészekszám; hiányzó/nem-pozitív fészek = 1', () => {
    expect(producedFrom(1440, 4)).toBe(5760)
    expect(producedFrom(1440, null)).toBe(1440)
    expect(producedFrom(1440, 0)).toBe(1440)
    expect(producedFrom(0, 4)).toBe(0)
  })
})

describe('splitShift — túltermelés-szétosztás (57. döntés)', () => {
  it('túltermelés: a hiányig vág, a maradék folytonos vég-számlálóval megy tovább', () => {
    // A rendelésből 200 db hiányzik, fészek 2 → 100 lövés fedi; a 300 lövésből 200 túlcsordul.
    const s = splitShift({ shotsCount: 300, nestCount: 2, neededPieces: 200, endShotsAbsolute: 5300 })
    expect(s.capped).toEqual({ shotsCount: 100, producedQuantity: 200, endShotsAbsolute: 5100 })
    expect(s.rollover).toEqual({ shotsCount: 200, producedQuantity: 400, endShotsAbsolute: 5300 })
  })

  it('nincs túltermelés → nincs vágás; end nélküli műszak is vágható (end marad null)', () => {
    const nincs = splitShift({ shotsCount: 100, nestCount: 2, neededPieces: 500, endShotsAbsolute: null })
    expect(nincs.rollover).toBeNull()
    expect(nincs.capped).toEqual({ shotsCount: 100, producedQuantity: 200, endShotsAbsolute: null })

    const vagott = splitShift({ shotsCount: 300, nestCount: 2, neededPieces: 200, endShotsAbsolute: null })
    expect(vagott.capped.endShotsAbsolute).toBeNull()
    expect(vagott.rollover?.endShotsAbsolute).toBeNull()
    expect(vagott.rollover?.shotsCount).toBe(200)
  })

  it('nem osztható hiánynál felfelé kerekít — a lövés nem félbevágható', () => {
    const s = splitShift({ shotsCount: 300, nestCount: 2, neededPieces: 199, endShotsAbsolute: null })
    expect(s.capped.shotsCount).toBe(100) // ceil(199/2)
    expect(s.rollover?.shotsCount).toBe(200)
  })
})

describe('currentShiftNow — 14:00 a de/du határ (beégetett, mint a v3-ban)', () => {
  it('14:00 előtt de, utána du', () => {
    expect(currentShiftNow(new Date('2026-09-02T13:59:00'))).toBe('de')
    expect(currentShiftNow(new Date('2026-09-02T14:00:00'))).toBe('du')
  })
})

describe('previousShiftFor — Kezdő-előtöltés', () => {
  it('a kronológiailag előző műszak vég-számlálója; ha annak nincs, nincs javaslat', () => {
    const shifts = [
      { date: '2026-09-01', shift: 'de' as const, endShotsAbsolute: 5000 },
      { date: '2026-09-01', shift: 'du' as const, endShotsAbsolute: null },
    ]
    expect(previousShiftFor(shifts, { date: '2026-09-02', shift: 'de' })?.endShotsAbsolute ?? null).toBeNull()
    expect(previousShiftFor(shifts, { date: '2026-09-01', shift: 'du' })?.endShotsAbsolute).toBe(5000)
  })

  it('üres lista → null', () => {
    expect(previousShiftFor([], { date: '2026-09-02', shift: 'de' })).toBeNull()
  })
})

describe('missingShifts — hiányzó műszakok bannerhez', () => {
  it('7 nap, csak munkanap, csak a gyártás első műszakja utáni napok, a mai nap nem számít', () => {
    // Gyártásban rendelés, első műszak hétfő (2026-08-24 de); ma péntek 2026-08-28.
    // Hiányzik: hétfő du, kedd de+du, szerda de+du, csütörtök de+du — a péntek (ma) nem.
    const order = { status: 'Gyártásban' }
    const shifts = [{ date: '2026-08-24', shift: 'de' as const }]
    const hianyok = missingShifts(order, shifts, workdayFnFor(), new Date('2026-08-28T10:00:00'))
    expect(hianyok).toHaveLength(7)
    expect(hianyok[0]).toEqual({ date: '2026-08-24', shift: 'du' })
    expect(hianyok[6]).toEqual({ date: '2026-08-27', shift: 'du' })
  })

  /**
   * A TULAJDONOS SZABÁLYA (2026-11-03): „ha kimarad egy műszak, viszont az
   * azután következőben nem látszik a hiány, akkor logikusan nem volt az a
   * műszak."
   *
   * MIÉRT KELL EZ: a banner addig minden rögzítés nélküli naptári műszakot
   * hiánynak mondott. A műhelyben viszont a második műszak gyakran nem fut
   * (leállás, átállás, kevés munka) — ez nem elfelejtett rögzítés. A gép
   * ABSZOLÚT számlálója a bizonyíték, és már most is a táblában van: a hiány
   * utáni műszak indulása `endShotsAbsolute − shotsCount`.
   *
   * A hamis hiányoknak ÁRA is volt: a „Műszak rögzítése" gomb a legrégebbi
   * hiányt töltötte elő, tehát egy kitalált hiány elvitte az aznapi rögzítést
   * egy régi napra (ld. `GyartasPage.tsx`).
   */
  const KOZBEN_HIANY = { status: 'Gyártásban' }
  /** Szerda 10:00 — a hétfő du és a kedd du a két vizsgált jelölt. */
  const SZERDA = new Date('2026-08-26T10:00:00')

  it('FOLYTONOS számláló: a közbezárt műszak NEM hiány — nem futott', () => {
    // Hétfő de 0→1000, hétfő du nincs rögzítve, kedd de 1000→1800.
    // A kedd de pont ott indul, ahol a hétfő de véget ért: a hétfő du-ban
    // egyetlen lövés sem ment.
    const hianyok = missingShifts(
      KOZBEN_HIANY,
      [
        { date: '2026-08-24', shift: 'de', shotsCount: 1000, endShotsAbsolute: 1000 },
        { date: '2026-08-25', shift: 'de', shotsCount: 800, endShotsAbsolute: 1800 },
      ],
      workdayFnFor(),
      SZERDA,
    )
    // A kedd du MARAD hiány: utána nincs rögzített műszak, tehát nincs mivel
    // cáfolni. A bizonyíték csak KÖZBEZÁRT hiányra létezik.
    expect(hianyok).toEqual([{ date: '2026-08-25', shift: 'du' }])
  })

  it('a számláló KÖZBEN előrement: valaki gyártott és nem írta be — valódi hiány', () => {
    // Ugyanaz, de a kedd de 1700-ról indul (1800 − 100): a hétfő du alatt
    // 700 lövés ment, amit senki nem rögzített.
    const hianyok = missingShifts(
      KOZBEN_HIANY,
      [
        { date: '2026-08-24', shift: 'de', shotsCount: 1000, endShotsAbsolute: 1000 },
        { date: '2026-08-25', shift: 'de', shotsCount: 100, endShotsAbsolute: 1800 },
      ],
      workdayFnFor(),
      SZERDA,
    )
    expect(hianyok).toEqual([
      { date: '2026-08-24', shift: 'du' },
      { date: '2026-08-25', shift: 'du' },
    ])
  })

  it('számláló-adat NÉLKÜL a hiány marad hiány — bizonyíték nélkül nem hallgatunk el', () => {
    // A v3-ból migrált sorokon nincs vég-állás. Ilyenkor a régi viselkedés él.
    const hianyok = missingShifts(
      KOZBEN_HIANY,
      [
        { date: '2026-08-24', shift: 'de', shotsCount: 1000, endShotsAbsolute: null },
        { date: '2026-08-25', shift: 'de', shotsCount: 800, endShotsAbsolute: 1800 },
      ],
      workdayFnFor(),
      SZERDA,
    )
    expect(hianyok).toEqual([
      { date: '2026-08-24', shift: 'du' },
      { date: '2026-08-25', shift: 'du' },
    ])
  })

  it('nem Gyártásban rendelésre és műszak nélküli rendelésre üres', () => {
    expect(
      missingShifts({ status: 'Felvéve' }, [{ date: '2026-08-24', shift: 'de' }], workdayFnFor(), new Date()),
    ).toEqual([])
    expect(missingShifts({ status: 'Gyártásban' }, [], workdayFnFor(), new Date())).toEqual([])
  })
})

describe('ordersToAutoPause — auto-Szünetel (56. döntés)', () => {
  it('2 teljes munkanap műszak nélkül → szüneteltetendő; a hétvége nem számít', () => {
    // Utolsó műszak: péntek 2026-08-21. Hétfőn (08-24) még 0 eltelt munkanap, kedden 1, szerdán 2.
    const orders = [{ id: 'r1', status: 'Gyártásban' }]
    const utolso = { r1: '2026-08-21' }
    expect(ordersToAutoPause(orders, utolso, workdayFnFor(), new Date('2026-08-25T08:00:00'))).toEqual([])
    expect(ordersToAutoPause(orders, utolso, workdayFnFor(), new Date('2026-08-26T08:00:00'))).toEqual(['r1'])
  })

  it('műszak nélküli rendelést az auto-szünet nem érint; nem-Gyártásban rendelést sem', () => {
    expect(ordersToAutoPause([{ id: 'r2', status: 'Gyártásban' }], {}, workdayFnFor(), new Date())).toEqual([])
    expect(
      ordersToAutoPause(
        [{ id: 'r3', status: 'Szünetel' }],
        { r3: '2026-08-01' },
        workdayFnFor(),
        new Date('2026-08-26T08:00:00'),
      ),
    ).toEqual([])
  })
})

describe('deadlineUrgency — határidő-sürgősség', () => {
  it('késés/≤3 nap piros, ≤7 sárga, különben zöld', () => {
    const ma = new Date('2026-09-02T08:00:00')
    expect(deadlineUrgency('2026-09-01', ma)).toBe('late')
    expect(deadlineUrgency('2026-09-04', ma)).toBe('urgent')
    expect(deadlineUrgency('2026-09-08', ma)).toBe('soon')
    expect(deadlineUrgency('2026-09-20', ma)).toBe('normal')
  })

  it('üres/értelmezhetetlen dátum → normal (a kártya nem színez hamisan)', () => {
    expect(deadlineUrgency('', new Date())).toBe('normal')
  })
})

describe('konstansok', () => {
  it('a műszak-javaslat 1440 lövés (beégetett, elfogadott feltételezés)', () => {
    expect(SUGGESTED_SHIFT_SHOTS).toBe(1440)
  })
})
