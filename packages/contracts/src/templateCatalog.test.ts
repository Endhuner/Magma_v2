import { describe, expect, it } from 'vitest'
import {
  TEMPLATE_CATALOG,
  deriveSupportsItems,
  extractPlaceholders,
  fillTemplate,
  normalizeLanguage,
  validateTemplateBody,
} from './templateCatalog.ts'
import type { TemplateKind } from './templateCatalog.ts'

describe('katalógus', () => {
  it('mind az öt fajtának van bejegyzése, mintaértékekkel', () => {
    for (const kind of ['delivery', 'cmr', 'box-label', 'pallet-label', 'quote'] as const) {
      const cat = TEMPLATE_CATALOG[kind]
      expect(cat.fields.length).toBeGreaterThan(0)
      for (const f of [...cat.fields, ...cat.itemFields]) {
        expect(f.label.length).toBeGreaterThan(0)
        expect(f.sample.length).toBeGreaterThan(0)
      }
    }
  })

  it('a címke-fajták nem tételesek, a dokumentum-fajták igen', () => {
    expect(TEMPLATE_CATALOG['box-label'].itemFields).toHaveLength(0)
    expect(TEMPLATE_CATALOG['pallet-label'].itemFields).toHaveLength(0)
    expect(TEMPLATE_CATALOG.delivery.itemFields.length).toBeGreaterThan(0)
    expect(TEMPLATE_CATALOG.cmr.itemFields.length).toBeGreaterThan(0)
  })
})

describe('validateTemplateBody — a v1-es CMR-hiba nem születhet újra', () => {
  it('ismeretlen helyőrző → hiba, névvel', () => {
    const issues = validateTemplateBody('delivery', '<p>{{customerNev}}</p>', {})
    expect(issues).toHaveLength(1)
    expect(issues[0].placeholder).toBe('customerNev')
    expect(issues[0].message).toContain('Ismeretlen')
  })

  it('érvényes sablon: nulla hiba', () => {
    const body =
      '<h1>{{sequenceNumber}}</h1>{{#items}}<tr><td>{{index}}</td><td>{{productName}}</td></tr>{{/items}}<p>{{totalWeight}}</p>'
    expect(validateTemplateBody('delivery', body, {})).toHaveLength(0)
  })

  it('lezáratlan ciklus → hiba', () => {
    const issues = validateTemplateBody('delivery', '{{#items}}{{productName}}', {})
    expect(issues.some((i) => i.placeholder === '#items')).toBe(true)
  })

  it('két ciklus → hiba', () => {
    const body = '{{#items}}{{productName}}{{/items}}{{#items}}{{quantity}}{{/items}}'
    expect(validateTemplateBody('delivery', body, {}).length).toBeGreaterThan(0)
  })

  it('ciklus nem-tételes fajtában → hiba', () => {
    const issues = validateTemplateBody('box-label', '{{#items}}{{designation}}{{/items}}', {})
    expect(issues.some((i) => i.placeholder === '#items')).toBe(true)
  })

  it('{{index}} a cikluson kívül → hiba', () => {
    expect(validateTemplateBody('delivery', '<p>{{index}}</p>', {}).length).toBe(1)
  })

  it('{{t.kulcs}} hiányzó szótárbejegyzéssel → hiba; meglévővel → rendben', () => {
    expect(validateTemplateBody('delivery', '{{t.cimke}}', {}).length).toBe(1)
    expect(validateTemplateBody('delivery', '{{t.cimke}}', { cimke: { hu: 'Címke' } })).toHaveLength(0)
  })

  it('a v3 AKTÍV szállítólevél-sablon teljes helyőrző-készlete érvényes', () => {
    // A felmérés kinyert készlete — ha ez bukik, az ETL is elutasítaná az átvételt.
    const used = [
      'boxes', 'customerAddress', 'customerCity', 'customerCountry', 'customerName',
      'customerTaxNumber', 'deliveryDate', 'issueDate', 'orderNumber', 'ownOrderNumber',
      'pallets', 'productName', 'quantity', 'referenceNumber', 'senderAddress',
      'senderName', 'senderTaxNumber', 'sequenceNumber', 'totalBoxes', 'totalPallets',
      'totalQuantity', 'totalWeight', 'weight',
    ]
    const body = `{{#items}}${used.map((u) => `{{${u}}}`).join('')}{{/items}}`
    expect(validateTemplateBody('delivery', body, {})).toHaveLength(0)
  })

  it('a v3 raklap-címke teljes készlete érvényes', () => {
    const used = [
      'palletIndex', 'totalPallets', 'customerName', 'customerCity', 'customerStreet',
      'customerPostalCode', 'orderNo', 'drawingNumber', 'boxesOnPallet', 'piecesPerBox',
      'totalPieces', 'nettoKg', 'bruttoKg',
    ]
    expect(validateTemplateBody('pallet-label', used.map((u) => `{{${u}}}`).join(''), {})).toHaveLength(0)
  })

  it('a v3 doboz-címke teljes készlete érvényes', () => {
    const used = [
      'boxWeight', 'customer', 'designation', 'drawingNumber', 'material',
      'orderNumber', 'piecesPerBox', 'productNotes', 'requiredDate',
    ]
    expect(validateTemplateBody('box-label', used.map((u) => `{{${u}}}`).join(''), {})).toHaveLength(0)
  })

  it('fordított ciklus-sorrend ({{/items}} a {{#items}} előtt) → hiba', () => {
    const issues = validateTemplateBody('delivery', '{{/items}}x{{#items}}', {})
    expect(issues.length).toBeGreaterThan(0)
  })

  it('szóközös vezérlőjelek ({{ #items }} / {{ /items }}) is érvényes ciklusként validálnak', () => {
    expect(validateTemplateBody('delivery', '{{ #items }}x{{ /items }}', {})).toHaveLength(0)
  })

  it('{{t.toString}} üres szótárral is hiányzó kulcs (nem az Object.prototype öröksége)', () => {
    expect(validateTemplateBody('delivery', '{{t.toString}}', {})).toHaveLength(1)
  })
})

describe('deriveSupportsItems', () => {
  it('a szerver számolja, nem kézi kapcsoló (47. döntés)', () => {
    expect(deriveSupportsItems('{{#items}}x{{/items}}')).toBe(true)
    expect(deriveSupportsItems('<p>{{customerName}}</p>')).toBe(false)
  })

  it('szóközös {{ #items }} is tételesként ismerhető fel', () => {
    expect(deriveSupportsItems('{{ #items }}x{{ /items }}')).toBe(true)
  })
})

describe('normalizeLanguage — a valós migrált adat (EN/HU/Magyar, sosem kisbetűs)', () => {
  it('nagybetűs kanonikus kódot kisbetűsít', () => {
    expect(normalizeLanguage('EN')).toBe('en')
    expect(normalizeLanguage('HU')).toBe('hu')
    expect(normalizeLanguage('DE')).toBe('de')
  })

  it('a magyar-nyelvű aliasokat kanonikus kódra képezi', () => {
    expect(normalizeLanguage('Magyar')).toBe('hu')
    expect(normalizeLanguage('angol')).toBe('en')
    expect(normalizeLanguage('Német')).toBe('de')
    expect(normalizeLanguage('nemet')).toBe('de')
  })

  it('trimmel', () => {
    expect(normalizeLanguage('  en  ')).toBe('en')
  })

  it('üres bemenet üres marad — ez a "nincs nyelv beállítva" állapot, nem hiba', () => {
    expect(normalizeLanguage('')).toBe('')
    expect(normalizeLanguage('   ')).toBe('')
  })

  it('ismeretlen kódot változatlanul (kisbetűsen, trimmelve) enged át — a fillTemplate hu-fallbackja fogja meg', () => {
    expect(normalizeLanguage('Francia')).toBe('francia')
  })
})

describe('fillTemplate', () => {
  const translations = { cim: { hu: 'Szállítólevél', en: 'Delivery Note' } }

  it('a valós adaton talált hiba javítva: nagybetűs "EN" is angol szöveget ad, nem hu-fallbacket', () => {
    expect(fillTemplate('{{t.cim}}', translations, 'EN', { fields: {} })).toBe('Delivery Note')
  })

  it('a "Magyar" alias is a hu szótárbejegyzést adja', () => {
    expect(fillTemplate('{{t.cim}}', translations, 'Magyar', { fields: {} })).toBe('Szállítólevél')
  })

  it('a "HU" nagybetűs is a hu szótárbejegyzést adja', () => {
    expect(fillTemplate('{{t.cim}}', translations, 'HU', { fields: {} })).toBe('Szállítólevél')
  })

  it('mező, ciklus, index és szótár együtt', () => {
    const body = '<h1>{{t.cim}}</h1>{{#items}}<li>{{index}}: {{productName}} ({{quantity}})</li>{{/items}}<b>{{totalWeight}}</b>'
    const html = fillTemplate(body, translations, 'en', {
      fields: { totalWeight: '12.50' },
      items: [
        { productName: 'Fedél', quantity: 100 },
        { productName: 'Ház', quantity: 50 },
      ],
    })
    expect(html).toBe(
      '<h1>Delivery Note</h1><li>1: Fedél (100)</li><li>2: Ház (50)</li><b>12.50</b>',
    )
  })

  it('a nyelv-fallback hu (46. döntés)', () => {
    expect(fillTemplate('{{t.cim}}', translations, 'de', { fields: {} })).toBe('Szállítólevél')
  })

  it('hiányzó adat kötőjel lesz, nem üres folt (v3-kompatibilis)', () => {
    expect(fillTemplate('<td>{{customerTaxNumber}}</td>', {}, 'hu', { fields: {} })).toBe('<td>-</td>')
  })

  it('MINDEN behelyettesített érték HTML-escape-elt', () => {
    const html = fillTemplate('{{customerName}}', {}, 'hu', {
      fields: { customerName: '<script>alert(1)</script> & "Kft"' },
    })
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('&amp;')
    expect(html).toContain('&quot;Kft&quot;')
  })

  it('{{ t.cim }} szóközökkel is helyettesítődik (nyelvtan-aszimmetria javítva)', () => {
    expect(fillTemplate('{{ t.cim }}', translations, 'hu', { fields: {} })).toBe('Szállítólevél')
  })

  it('szóközös vezérlőjelekkel ({{ #items }}…{{ /items }}) is ciklusként tölt ki', () => {
    const html = fillTemplate('{{ #items }}x{{ /items }}', {}, 'hu', {
      fields: {},
      items: [{}, {}],
    })
    expect(html).toBe('xx')
  })

  it('a 0 érvényes érték, nem hiányzik — nem lesz kötőjel', () => {
    expect(fillTemplate('{{quantity}}', {}, 'hu', { fields: { quantity: 0 } })).toBe('0')
  })

  it('tétel-adatban lévő literális {{index}} nem cserélődik újra (kétmenetes védelem)', () => {
    const html = fillTemplate('{{#items}}{{productName}}{{/items}}', {}, 'hu', {
      fields: {},
      items: [{ productName: '{{index}}' }],
    })
    expect(html).toContain('&#123;&#123;')
  })

  it('extractPlaceholders: egyedi nevek, trimmelt alak', () => {
    expect(extractPlaceholders('{{ a }}{{b}}{{b}}')).toEqual(['a', 'b', 'b'])
  })
})

describe('a két rendelésszám felirata', () => {
  /**
   * MIÉRT KEMÉNY KÖVETELMÉNY: a két mező NEVE megtévesztő, és a katalógusban
   * hat helyen fordítva állt a felirat ÉS a mintaérték is. Aki sablont
   * szerkesztett, a „Saját rendelési szám" feliratra kattintva a VEVŐ számát
   * tette a sajátunk helyére egy vevőhöz menő bizonylatra.
   *
   * AZ IGAZSÁG a beviteli űrlap (`src/pages/RendelesekPage.tsx`): ott
   * `ownOrderNumber` a „Saját rendelési szám" és `orderNumber` a „Vevő
   * rendelési száma" — az az egyetlen hely, ahol ember írja be az értéket,
   * tehát az dönti el, mit jelent. A Rendelések lista oszlopfeliratai
   * (`rendelesSeged.ts`) ugyanezt mondják, és a renderelő mindkettőt
   * egyenesen az adatbázis-oszlopra képezi (`lib/templateRender.ts`).
   *
   * Ez a csomag NEM importálhat az appból (tiszta modul, a böngésző is ezt
   * futtatja), ezért a párosítás itt szó szerint áll. Ha az űrlap felirata
   * valaha változik, ez a teszt a hívás helye — nem egy csendes elcsúszás.
   */
  const MIENK = 'Saját rendelési szám'
  const VEVOE = 'Vevő rendelési száma'

  /** [fajta, mezőnév, a felirat KEZDETE, mintaérték] */
  const ESETEK: Array<[TemplateKind, string, string, string]> = [
    ['delivery', 'ownOrderNumber', MIENK, 'M-2026-014'],
    ['delivery', 'orderNumber', VEVOE, '4500123456'],
    ['cmr', 'ownOrderNumber', MIENK, 'M-2026-014'],
    ['cmr', 'orderNumber', VEVOE, '4500123456'],
    // A címke-fajtákon csak a vevő száma szerepel, és a korábbi „Rendelési
    // szám" felirat ezt nem mondta meg — a `pallet-label` ráadásul MÁS
    // mezőnevet használ (`orderNo`) ugyanarra az oszlopra.
    ['box-label', 'orderNumber', VEVOE, '4500123456'],
    ['pallet-label', 'orderNo', VEVOE, '4500123456'],
  ]

  it('minden fajtán a beviteli űrlap jelentését mondja, a mintaértékkel együtt', () => {
    for (const [kind, mezo, feliratKezdet, minta] of ESETEK) {
      const cat = TEMPLATE_CATALOG[kind]
      const talalatok = [...cat.fields, ...cat.itemFields].filter((mf) => mf.name === mezo)
      expect(talalatok.length, `${kind}/${mezo} nincs a katalógusban`).toBeGreaterThan(0)
      for (const mf of talalatok) {
        expect(mf.label, `${kind}/${mezo} felirata`).toContain(feliratKezdet)
        expect(mf.sample, `${kind}/${mezo} mintaértéke`).toBe(minta)
      }
    }
  })

  it('a két felirat SOHA nem keveredhet — egy mező nem kaphatja a másik jelentését', () => {
    for (const kind of ['delivery', 'cmr'] as const) {
      const cat = TEMPLATE_CATALOG[kind]
      for (const mf of [...cat.fields, ...cat.itemFields]) {
        if (mf.name === 'orderNumber') expect(mf.label.startsWith(MIENK)).toBe(false)
        if (mf.name === 'ownOrderNumber') expect(mf.label.startsWith(VEVOE)).toBe(false)
      }
    }
  })
})
