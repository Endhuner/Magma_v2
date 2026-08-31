/**
 * Dátum-formázás — közös segéd a lista-oldalaknak (Lomtár, Mentett fájlok,
 * Változásnapló, Felhasználók) és a jelenlét-képernyőknek (Kioszk, Napi
 * lista, Havi ív), hogy az időbélyegek egységesen jelenjenek meg.
 *
 * ponytail: nincs könyvtár — az `Intl.DateTimeFormat('hu-HU', …)` natívan
 * tudja, amit itt kell. A backend `templateRender`-jének `formatHuDate`-je
 * csak a szerveren él (PDF-hez), ide nem importálható.
 */
const FORMATTER = new Intl.DateTimeFormat('hu-HU', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/**
 * ISO-8601 időbélyeg → `2026. 08. 29. 14:03:11` alakú, magyar formátum.
 * Érvénytelen vagy hiányzó bemenetre `—`.
 */
export function formatHuDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return FORMATTER.format(date)
}

/**
 * ISO-8601 időbélyeg → `HH:MM` helyi idő szerint. Érvénytelen bemenetre `—`.
 *
 * A négy jelenlét-képernyő (Kioszk, Napi lista, Havi ív) mindegyike ezt a
 * formázást írta ki külön-külön — ez az egy hely.
 */
export function formatHuTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(date.getHours())}:${p(date.getMinutes())}`
}
