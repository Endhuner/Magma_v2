/**
 * A Sablonok képernyő tiszta segédei: a címke-rács CSS a szerver
 * `buildLabelSheet`-jének tükre (oszlop/sor/cella-padding), a 400-as
 * mentéshiba `fields` térképe helyőrző-kulcsos — ez a két nem-triviális rész.
 */
import { describe, expect, it } from 'vitest'
import { labelSheetCss, marginCss } from '@produktivpro/contracts'
import { ApiError } from '@/lib/apiFetch'
import {
  elonezetHtml,
  elrendezesBol,
  helyorzoHibak,
  layoutba,
  mintaAdat,
  szotarObjektum,
  szotarSorok,
} from './sablonSeged'

const ELR = elrendezesBol({})

describe('elonezetHtml', () => {
  it('dokumentum-fajtánál a mintaértékekkel kitöltött lapot ad', () => {
    const html = elonezetHtml('delivery', '<p>{{senderName}}</p>', '', {}, 'hu', ELR)
    expect(html).toContain('<p>Magma Kft</p>')
    expect(html).not.toContain('label-page')
  })

  it('címke-fajtánál a rács-CSS és a cellaszám az Elrendezés értékeit követi', () => {
    const elr = elrendezesBol({ gridCols: 3, gridRows: 8, cellPaddingH: 2, cellPaddingV: 1 })
    const html = elonezetHtml('box-label', '<b>{{designation}}</b>', '', {}, 'hu', elr)
    expect(html).toContain('repeat(3, 1fr)')
    expect(html).toContain('padding: 1mm 2mm')
    // A RENDERELT cellákat számoljuk (`class="label-cell"`), nem a `label-cell`
    // szó minden előfordulását: utóbbi a CSS-SZABÁLYOKAT is beleszámolta, és
    // minden új szabály (pl. az előnézet vágási segédvonala) elrontotta volna
    // a számot anélkül, hogy a cellák száma változott volna.
    expect(html.match(/class="label-cell"/g)?.length).toBe(3 * 8)
  })

  it('a szótár-helyőrző a kért nyelven, hiányra hu-visszaeséssel tölt', () => {
    const szotar = { cim: { hu: 'Szállítólevél', de: 'Lieferschein' } }
    expect(elonezetHtml('delivery', '{{t.cim}}', '', szotar, 'de', ELR)).toContain('Lieferschein')
    expect(elonezetHtml('delivery', '{{t.cim}}', '', szotar, 'en', ELR)).toContain('Szállítólevél')
  })

  it('tételes fajtánál a {{#items}} ciklus három mintasort ad', () => {
    const html = elonezetHtml('delivery', '{{#items}}<i>{{index}}</i>{{/items}}', '', {}, 'hu', ELR)
    expect(html).toContain('<i>1</i><i>2</i><i>3</i>')
  })
})

describe('mintaAdat', () => {
  it('nem tételes fajtánál nincs items', () => {
    expect(mintaAdat('box-label').items).toBeUndefined()
    expect(mintaAdat('delivery').items).toHaveLength(3)
  })
})

describe('layoutba / elrendezesBol', () => {
  it('az ismeretlen layout-kulcsok megmaradnak, az ismertek felülíródnak', () => {
    const eredeti = { egyeb: 'marad', gridCols: 4 }
    const layout = layoutba({ ...ELR, gridCols: 3 }, eredeti)
    expect(layout.egyeb).toBe('marad')
    expect(layout.gridCols).toBe(3)
    expect(layout.pageSize).toBe('A4')
  })

  it('sérült értékekre alapérték jön — a MARGÓ alapja 0, nem 10', () => {
    const elr = elrendezesBol({ gridCols: 'rossz', marginTop: null, orientation: 42 })
    expect(elr.gridCols).toBe(2)
    // A margó alapértéke SZÁNDÉKOSAN 0 (korábban 10 volt). A szerver a
    // hiányzó margót nullának veszi (`templateLayout.marginCss`), mert a
    // meglévő sablonok a margót a saját CSS-ükben kezelik. Ha a fül 10-et
    // MUTATNA, olyan margót ígérne, ami nem nyomtatódik — és aki csak
    // megnyitja és elmenti a sablont, annak hirtelen DUPLA margója lenne.
    // Amit a szerkesztő mutat, az legyen az, ami a papírra kerül.
    expect(elr.marginTop).toBe(0)
    expect(elr.orientation).toBe('portrait')
  })

  it('a vágási segédvonal CSAK az előnézetben van, a nyomtatásban NEM', () => {
    // A tulajdonos kérése: „a keret azt hittem nem lesz rajta csak a
    // nyomtatási képen". Ez előnézet-szemléltetés, mint a szürke asztal — nem
    // a bizonylat tartalma, tehát a szerver nem adja ki.
    const elr = { ...elrendezesBol({}), gridCols: 4, gridRows: 10 }
    const elonezet = elonezetHtml('box-label', '<b>x</b>', '', {}, 'hu', elr)
    expect(elonezet).toContain('outline: 0.2mm dashed')

    // A SZERVER rács-CSS-ében nyoma sincs — ezt a nyomtatás is ebből építi.
    expect(labelSheetCss(layoutba(elr, {}))).not.toContain('outline')

    // `outline`, NEM `border`: a keret a border-box miatt szűkítené a cella
    // tartalmi területét, és az előnézet geometriája elválna a papírtól.
    expect(elonezet).not.toContain('.label-cell { border:')

    // DOKUMENTUM-fajtánál nincs rács, tehát segédvonal sem.
    expect(elonezetHtml('delivery', '<b>x</b>', '', {}, 'hu', elr)).not.toContain('outline: 0.2mm')
  })

  it('az ELŐNÉZET és a NYOMTATÁS ugyanazt a CÍMKE-RÁCSOT kapja', () => {
    // A tulajdonos kérése: a 4×10 töltse ki a teljes A4-et, és „az oldalak nem
    // lóghatnak át az egyikből a másikba". A rács CSS-ét a KÖZÖS
    // `labelSheetCss` adja, és a szerver ugyanazt hívja — ez a teszt azt
    // őrzi, hogy az előnézet tényleg azt használja, nem egy saját másolatot.
    const elr = { ...elrendezesBol({}), gridCols: 4, gridRows: 10 }
    const html = elonezetHtml('box-label', '<b>x</b>', '', {}, 'hu', elr)
    expect(html).toContain(labelSheetCss(layoutba(elr, {})))
    expect(html).toContain('grid-template-rows: repeat(10, 1fr)')
    expect(html).toContain('height: 296mm')
  })

  it('az ELŐNÉZET és a NYOMTATÁS ugyanazt a margó-szabályt kapja', () => {
    // Ez a tulajdonos kérésének a mérése: „amit az elrendezésnél adunk meg az
    // legyen a mérvadó. és az előnézetben is azt mutassa". A két oldal UGYANAZT
    // a `marginCss`-t hívja a közös csomagból, tehát az egyezés szerkezeti —
    // ez a teszt azt őrzi, hogy a hívás tényleg benne van az előnézetben.
    const elr = { ...elrendezesBol({}), orientation: 'landscape' as const, marginTop: 5, marginLeft: 1 }
    const html = elonezetHtml('pallet-label', '<b>x</b>', '', {}, 'hu', elr)
    expect(html).toContain(marginCss(layoutba(elr, {})))
    expect(html).toContain('padding: 5mm 0mm 0mm 1mm;')
    // Fekvő lapnál a doboz is fekvő: 297 mm széles.
    expect(html).toContain('width: 297mm')
  })
})

describe('helyorzoHibak', () => {
  it('400-as ApiError fields térképét adja vissza — a kulcs a helyőrző neve', () => {
    const err = new ApiError('VALIDATION', 'A sablon érvénytelen helyőrzőt tartalmaz.', {
      status: 400,
      fields: { customerNev: 'Ismeretlen helyőrző: customerNev' },
    })
    expect(helyorzoHibak(err)).toEqual({ customerNev: 'Ismeretlen helyőrző: customerNev' })
  })

  it('minden másra üres térkép', () => {
    expect(helyorzoHibak(new Error('x'))).toEqual({})
    expect(helyorzoHibak(new ApiError('INTERNAL', 'hiba', { status: 500 }))).toEqual({})
    expect(helyorzoHibak(new ApiError('VALIDATION', 'hiba', { status: 400 }))).toEqual({})
  })
})

describe('szótár-sorok oda-vissza', () => {
  it('az üres kulcs és az üres nyelvi érték kimarad — a hu-visszaesés élhet', () => {
    const sorok = [
      { key: ' cim ', hu: 'Cím', en: '', de: 'Titel' },
      { key: '', hu: 'árva', en: '', de: '' },
    ]
    expect(szotarObjektum(sorok)).toEqual({ cim: { hu: 'Cím', de: 'Titel' } })
  })

  it('a tárolt objektumból hiánytalan sorok lesznek', () => {
    expect(szotarSorok({ cim: { hu: 'Cím' } })).toEqual([{ key: 'cim', hu: 'Cím', en: '', de: '' }])
  })
})
