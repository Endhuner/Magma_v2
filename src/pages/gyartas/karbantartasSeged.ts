/**
 * A Karbantartás tiszta segédrétege (9. terv 5. feladat) — a következő
 * esedékesség badge-e, hálózat és React nélkül. A nap-különbség a contracts
 * `parseDate`/`isoDate` párjával számol (helyi éjfél — TZ-biztos), a
 * `deadlineUrgency` mintájára.
 */
import { isoDate, parseDate } from '@produktivpro/contracts'

export interface EsedekessegBadge {
  /** A megjelenítés tinta-kulcsa: piros / sárga / semleges. */
  szin: 'destructive' | 'warning' | 'semleges'
  felirat: string
}

/**
 * Lejárt = piros „N napja lejárt”, ma vagy ≤14 nap = sárga, különben a dátum
 * semleges badge-ben. Üres/érvénytelen dátum = nincs badge (nem ismétlődő
 * bejegyzés — a séma szerint az üres string ezt jelenti).
 */
export function esedekessegBadge(
  nextDueAt: string,
  ma: Date = new Date(),
): EsedekessegBadge | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDueAt)) return null
  const diff = Math.round(
    (parseDate(nextDueAt).getTime() - parseDate(isoDate(ma)).getTime()) / 86_400_000,
  )
  if (diff < 0) return { szin: 'destructive', felirat: `${-diff} napja lejárt` }
  if (diff === 0) return { szin: 'warning', felirat: 'ma esedékes' }
  if (diff <= 14) return { szin: 'warning', felirat: `${diff} nap múlva` }
  return { szin: 'semleges', felirat: nextDueAt }
}
