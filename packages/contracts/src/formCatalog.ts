/**
 * A két hivatalos nyomtatvány ZÁRT listái (62. döntés, 10. terv 8. feladat).
 *
 * Miért itt, és nem a route-ban: a kategória-feliratok JOGI szövegek az eredeti
 * Intermetal nyilatkozatról, és MINDKÉT oldalnak kellenek — a szervernek a
 * validáláshoz és a PDF-re rajzoláshoz, a kliensnek a választóhoz. Két
 * példányban tartva a leghosszabb felirat első elgépelésekor szétcsúsznának, és
 * a felhasználó egy 400-as hibát kapna egy amúgy helyes választásra. A
 * `templateCatalog.ts` ugyanezt a mintát követi.
 *
 * A `top` a golyó („o") függőleges pozíciója az EREDETI PDF-en (pdfplumber
 * „top", A4 = 841.9 pt magas) — a v3 `formFill.ts` kimért értékei, szó szerint.
 * A kliens ezt nem használja; egy koordináta-szám nem titok, viszont a
 * felirat–pozíció pár így elválaszthatatlan marad.
 */

/** A MOHU gyűjtőhelyi szállítólevél „Szállítás módja" rovata. */
export const MOHU_TRANSPORT_MODES = ['Begyűjtés', 'Áttárolás'] as const
export type MohuTransportMode = (typeof MOHU_TRANSPORT_MODES)[number]

/** Az Intermetal nyilatkozat kilenc hulladék-kategóriája, a jelölő-golyó helyével. */
export const INTERMETAL_CATEGORIES: ReadonlyArray<{ label: string; top: number }> = [
  { label: 'Építési-bontási hulladék', top: 418 },
  { label: 'Kiterjesztett gyártói felelősségi rendszeren kívüli gyártásközi hulladék', top: 429 },
  { label: 'Elektromos, elektronikus berendezések hulladéka', top: 454 },
  { label: 'Elem, akkumulátor hulladék', top: 468 },
  { label: 'Gépjármű (M1/N1 kategória, háromkerekű)', top: 480 },
  { label: 'Egyéb, gépjárműbontásból származó hulladék', top: 548 },
  { label: 'Csomagolási hulladék', top: 559 },
  { label: 'Elkülönítetten gyűjtött intézményi hulladék', top: 571 },
  { label: 'Egyéb, a fentiek alá nem sorolható hulladék', top: 584 },
]

/** Csak a feliratok — a zod `enum` és a kliens választója ezt eszi. */
export const INTERMETAL_CATEGORY_LABELS = INTERMETAL_CATEGORIES.map((c) => c.label) as [
  string,
  ...string[],
]
