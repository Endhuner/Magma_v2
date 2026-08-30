/**
 * Tailwind 4 konfiguráció.
 *
 * A színek, betűk és sugarak NEM itt vannak, hanem a `src/main.css`
 * `@theme inline` blokkjában, a `src/styles/tokens.css` tokenjeire kötve —
 * így egyetlen forrás van, és a `.dark` váltás automatikusan átüt.
 *
 * Ami itt marad: a tartalom-útvonalak és a két pointer-alapú breakpoint,
 * amit a sűrűség-réteg mellett néhol utility-ként is használunk
 * (`coarse:...`, `fine:...`).
 *
 * A v3.5.1 `theme.json`-t beolvasó, 30 Radix-színcsaládot deklaráló és
 * `darkMode: ['class', '[data-appearance="dark"]']`-t beállító konfigja
 * törölve — a `data-appearance` szelektor sosem került fel semmire.
 */

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      screens: {
        coarse: { raw: '(pointer: coarse)' },
        fine: { raw: '(pointer: fine)' },
      },
    },
  },
  plugins: [],
}
