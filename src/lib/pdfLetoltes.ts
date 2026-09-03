/**
 * A `POST /generate-pdf` válaszának letöltése.
 *
 * A szerver base64-et ad (`apps/api/src/lib/pdf.ts`), a böngészőnek Blob-URL
 * kell hozzá. A MÁSODIK hívóhelynél (Szállítás + Etikett) emeltük ki: egy
 * hely, egy viselkedés — a figyelmeztetéseket is itt mondjuk ki, mert eddig is
 * mindkét képernyő ugyanazt akarta velük.
 */
import { toast } from 'sonner'

export interface PdfValasz {
  filename: string
  pdfBase64: string
  warnings: string[]
  /** Csak a pecsételő fajtáknál (jegy) — az első nyomtatás sorszáma. */
  sequenceNumber?: string
}

export function pdfLetoltes(valasz: PdfValasz): void {
  const bytes = Uint8Array.from(atob(valasz.pdfBase64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = valasz.filename
  a.click()
  URL.revokeObjectURL(url)
  for (const figyelmeztetes of valasz.warnings) toast.warning(figyelmeztetes)
}
