/**
 * Közös tábla- és űrlap-osztálynevek.
 *
 * A lista-oldalak (Lomtár, Mentett fájlok, Változásnapló, Sablonok, a
 * jelenlét-oldalak) ugyanazt a táblafejlécet, cellát, mezőt és gombot
 * rajzolják — hét helyen egymástól lassan elcsúszó másolat helyett egy hely.
 *
 * Az oldal-specifikus eltérés KOMPOZÍCIÓVAL megy, nem új konstanssal:
 * `` `${TD} text-right` ``. Ahol egy oldalnak valódi, nem véletlen eltérés
 * kell (pl. a Változásnapló többsoros, nem fix magasságú cellája), ott
 * marad a saját, helyi konstans — ez a fájl a VALÓDI duplikátumokat szünteti
 * meg, nem kényszerít mindent egyetlen alakra.
 */
export const TH =
  'h-[38px] px-[14px] text-left text-[12px] font-medium uppercase tracking-[0.05em] text-fg-2'

export const TD = 'h-[var(--row)] border-t border-border px-[14px] text-[var(--fs-sm)]'

export const FLD =
  'h-[var(--field)] rounded-[9px] border border-border-2 bg-surface px-[11px] text-[13px] text-fg'

export const BTN =
  'inline-flex h-[var(--btn)] items-center gap-[8px] rounded-[10px] border border-brand bg-brand px-[15px] text-[14px] font-medium text-brand-fg disabled:opacity-50'

export const BTN2 =
  'inline-flex h-[var(--btn)] items-center gap-[6px] rounded-[9px] border border-border-2 bg-surface px-[13px] text-[13px] disabled:opacity-40'
