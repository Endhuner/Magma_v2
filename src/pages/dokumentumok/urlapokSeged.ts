/**
 * A `/dokumentumok/urlapok` képernyő tiszta segédei (10. terv 8. feladat).
 *
 * Csak számítás, semmi React — így a datalist-szűrés és a kötelező mezők
 * szabálya külön tesztelhető.
 */
import { datumMegjelenit } from '../rendelesSeged'

/** Hány napra visszamenőleg kínáljuk az okmányszámokat (62. döntés). */
export const OKMANYSZAM_NAPOK = 10

/** A datalist-hez épp elég a jegyből ennyi — a lista-válasz szűkítése. */
export interface JegyValasztek {
  type: string
  sequenceNumber: string
  customer: string
  createdAt: string
}

export interface OkmanyszamElem {
  ertek: string
  felirat: string
}

/**
 * Az Intermetal okmányszám-mező választéka az elmúlt 10 nap szállítóleveleiből.
 *
 * Kimarad: a CMR (nem okmányszám-forrás — a kísérő SZL viszi a mennyiséget) és
 * a MÉG PECSÉTELETLEN jegy (üres sorszám: a szám az első nyomtatáskor születik,
 * 50. döntés — nem kínálhatunk nem létező számot).
 *
 * Ha a hívónak nincs `delivery-notes` joga, a lista üresen érkezik: a választék
 * is üres lesz, a mező pedig sima szabad szöveg marad — kimondott, kecses
 * leépülés, nem hiba.
 */
export function okmanyszamValasztek(jegyek: JegyValasztek[], ma: string): OkmanyszamElem[] {
  const hatar = new Date(`${ma}T00:00:00.000Z`)
  hatar.setUTCDate(hatar.getUTCDate() - OKMANYSZAM_NAPOK)
  const hatarIso = hatar.toISOString()

  return jegyek
    .filter((j) => j.type === 'delivery' && j.sequenceNumber !== '' && j.createdAt >= hatarIso)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((j) => ({
      ertek: j.sequenceNumber,
      felirat: `${j.sequenceNumber} · ${j.customer || '—'} · ${datumMegjelenit(j.createdAt)}`,
    }))
}

/**
 * A MOHU-nyomtatvány kötelezői. A szerver is validál (zod) — ez csak azért van,
 * hogy a felhasználó a gomb tiltásából LÁSSA, mi hiányzik, 400-as hiba nélkül.
 */
export function mohuHianyzoMezok(urlap: { date: string; transportMode: string }): string[] {
  const hianyzik: string[] = []
  if (urlap.date === '') hianyzik.push('Dátum')
  if (urlap.transportMode === '') hianyzik.push('Szállítás módja')
  return hianyzik
}
