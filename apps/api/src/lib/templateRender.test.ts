import { describe, expect, it, beforeEach } from 'vitest'
import { randomUUID } from 'node:crypto'
import { buildTestApp } from '../test/helpers.js'
import { getSqlite } from '../db/connection.js'
import {
  buildDocumentHtml,
  buildLabelSheet,
  loadTemplateJob,
  renderTemplateHtml,
  resolveTemplate,
} from './templateRender.js'
import { issueDeliveryNote } from './deliveryService.js'

/** Minimális adat-erdő: vevő + termék + rendelés + szállítójegy + sablonok. */
function seedForest() {
  const s = getSqlite()
  const id = { customer: randomUUID(), product: randomUUID(), order: randomUUID(), note: randomUUID(),
    tDefault: randomUUID(), tCustomer: randomUUID(), tLabel: randomUUID(), tPallet: randomUUID() }
  s.prepare(`INSERT INTO customers (id, name, language, city, street, postal_code, country, full_address, tax_number)
             VALUES (?, 'Minta GmbH', 'en', 'Stuttgart', 'Musterstr. 1', '70173', 'DE', 'Musterstr. 1, 70173 Stuttgart', 'DE123')`)
    .run(id.customer)
  s.prepare(`INSERT INTO products (id, customer_id, product_name, drawing_number, pieces_per_box, boxes_per_pallet, weight_per_piece, notes)
             VALUES (?, ?, 'Fedél 42', '42-A', 50, 15, 320, 'törékeny')`)
    .run(id.product, id.customer)
  s.prepare(`INSERT INTO orders (id, customer_id, product_id, product_name, designation, order_number, own_order_number,
               amount_pc, boxes_count, pallets_count, gross_weight_kg, material, required_date)
             VALUES (?, ?, ?, 'Fedél 42', 'Öntvény fedél', 'M-14', '450099', 1500, 30, 2, 480, 'AlSi9Cu3', '2026-09-15')`)
    .run(id.order, id.customer, id.product)
  s.prepare(`INSERT INTO delivery_notes (id, type, order_ids, issue_date, shipped_quantities)
             VALUES (?, 'delivery', ?, '2026-08-29', ?)`)
    .run(id.note, JSON.stringify([id.order]),
      // A séma dokumentált alakja (schema.ts): Record<orderId, { qtyPc, boxes, pallets, grossWeightKg }>
      JSON.stringify({ [id.order]: { qtyPc: 500, boxes: 10, pallets: 1, grossWeightKg: 160 } }))
  const t = s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, ?, ?, ?)`)
  t.run(id.tDefault, 'delivery', 'Alap', '<p>{{customerName}}</p>')
  t.run(id.tCustomer, 'delivery', 'Vevőé', '<p>{{customerCity}}</p>')
  t.run(id.tLabel, 'box-label', 'Címke', '<div>{{designation}}</div>')
  t.run(id.tPallet, 'pallet-label', 'Raklap', '<div>{{palletIndex}}</div>')
  const b = s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, ?, ?, ?, ?)`)
  b.run(randomUUID(), 'delivery', 'default', null, id.tDefault)
  b.run(randomUUID(), 'box-label', 'default', null, id.tLabel)
  b.run(randomUUID(), 'pallet-label', 'default', null, id.tPallet)
  return id
}

describe('resolveTemplate — customer > product > default', () => {
  beforeEach(async () => { await buildTestApp() })

  it('kötés nélküli vevőnél a default sablon jön', () => {
    const id = seedForest()
    expect(resolveTemplate('delivery', { customerId: id.customer, productId: null }).id).toBe(id.tDefault)
  })

  it('vevő-kötés felülírja a defaultot', () => {
    const id = seedForest()
    getSqlite()
      .prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'delivery', 'customer', ?, ?)`)
      .run(randomUUID(), id.customer, id.tCustomer)
    expect(resolveTemplate('delivery', { customerId: id.customer, productId: null }).id).toBe(id.tCustomer)
  })

  it('kötés híján tipizált hiba, nem üres oldal', () => {
    seedForest()
    expect(() => resolveTemplate('cmr', { customerId: null, productId: null })).toThrow(/sablon/i)
  })

  it('termék-kötés felülírja a defaultot', () => {
    const id = seedForest()
    getSqlite()
      .prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'delivery', 'product', ?, ?)`)
      .run(randomUUID(), id.product, id.tCustomer)
    expect(resolveTemplate('delivery', { customerId: id.customer, productId: id.product }).id).toBe(id.tCustomer)
  })

  it("kézzel beszúrt üres scope_id-s kötés NEM téríti el a vevő nélküli feloldást", () => {
    const id = seedForest()
    // A beviteli guard megkerülése közvetlen SQL-lel — a feloldásnak ettől
    // függetlenül a defaultot kell adnia, ha nincs vevő/termék a kérésben.
    getSqlite()
      .prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'delivery', 'customer', '', ?)`)
      .run(randomUUID(), id.tCustomer)
    expect(resolveTemplate('delivery', { customerId: null, productId: null }).id).toBe(id.tDefault)
  })
})

describe('loadTemplateJob — delivery', () => {
  beforeEach(async () => { await buildTestApp() })

  it('a tételek a jegy rendeléseiből, a mennyiség a shipped_quantities-ből', () => {
    const id = seedForest()
    const job = loadTemplateJob('delivery', id.note)
    expect(job.language).toBe('en') // a vevő nyelve (46. döntés)
    expect(job.sequenceEntityId).toBe(id.note)
    expect(job.data.items).toHaveLength(1)
    const item = (job.data.items ?? [])[0]
    expect(item.quantity).toBe(500) // shipped qtyPc, NEM az amountPc
    expect(item.boxes).toBe(10) // a shipped-sor boxes mezője, NEM a rendelésé
    expect(item.weight).toBe('160.00')
    expect(job.data.fields.customerName).toBe('Minta GmbH')
    expect(job.data.fields.senderName).toBe('Magma Kft')
    expect(job.data.fields.totalQuantity).toBe(500)
    expect(job.data.fields.totalBoxes).toBe(10) // a tételekből összegzett, nem a rendelés-oszlopból
    expect(job.data.fields.totalWeight).toBe('160.00')
    expect(String(job.data.fields.issueDate)).toBe('2026. 08. 29.')
  })
})

/**
 * A FIX TÁBLÁS (ciklus nélküli) sablon. A kitöltő minden ISMERETLEN mezőt
 * kötőjellel ír ki, a `{{quantity}}` és a `{{weight}}` pedig csak a
 * `{{#items}}` cikluson BELÜL létezett — a cikluson kívül a papír mennyiség
 * és súly nélkül jött ki.
 */
describe('dokumentum-mezők a {{#items}} cikluson KÍVÜL', () => {
  beforeEach(async () => { await buildTestApp() })

  it('a mennyiség, a doboz, a raklap és a súly ciklus nélküli sablonban is kiíródik', () => {
    const id = seedForest()
    const job = loadTemplateJob('delivery', id.note)
    job.template.body = '<p>{{quantity}}|{{boxes}}|{{pallets}}|{{weight}}</p>'
    expect(buildDocumentHtml(job, 'hu')).toContain('<p>500|10|1|160.00</p>')
  })

  it('a cikluson kívüli érték is a KIÁLLÍTÁSKORI pillanatkép, nem a rendelés mai sora', () => {
    const id = seedForest()
    const s = getSqlite()
    s.prepare(`UPDATE delivery_notes SET shipped_quantities = ? WHERE id = ?`).run(
      JSON.stringify({
        [id.order]: { qtyPc: 500, boxes: 10, pallets: 1, grossWeightKg: 160, productName: '42-A' },
      }),
      id.note,
    )
    // A rendelés UTÓLAGOS szerkesztése nem írhatja át a kiadott papírt (FGY-01).
    s.prepare(`UPDATE orders SET product_name = 'ÁTÍRT NÉV' WHERE id = ?`).run(id.order)
    const job = loadTemplateJob('delivery', id.note)
    job.template.body = '<p>{{productName}}</p>'
    expect(buildDocumentHtml(job, 'hu')).toContain('<p>42-A</p>')
  })
})

describe('loadTemplateJob — cmr', () => {
  beforeEach(async () => { await buildTestApp() })

  it('a címzett a recipient JSON-ból, a hiányzó mező a vevőtől; a fuvarozó „Kitöltendő" (61. döntés)', () => {
    const id = seedForest()
    const s = getSqlite()
    const tCmr = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'cmr', 'CMR', '<p>{{recipientName}}</p>')`)
      .run(tCmr)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'cmr', 'default', NULL, ?)`)
      .run(randomUUID(), tCmr)
    const cmrNote = randomUUID()
    s.prepare(`INSERT INTO delivery_notes (id, type, order_ids, issue_date, recipient)
               VALUES (?, 'cmr', ?, '2026-08-29', ?)`)
      .run(cmrNote, JSON.stringify([id.order]), JSON.stringify({ name: 'Empfänger AG' })) // city hiányzik
    const job = loadTemplateJob('cmr', cmrNote)
    expect(job.data.fields.recipientName).toBe('Empfänger AG') // a jegy JSON-jából
    expect(job.data.fields.recipientCity).toBe('Stuttgart') // fallback: a vevő városa
    expect(job.data.fields.carrierName).toBe('Kitöltendő') // kézi kitöltés (61. döntés)
    expect(job.data.fields.carrierAddress).toBe('') // a többi fuvarozó-mező üres marad
  })
})

describe('renderTemplateHtml', () => {
  beforeEach(async () => { await buildTestApp() })

  it('címke-út: dobozonként egy kitöltött cella a teljes ívben', () => {
    const id = seedForest()
    const job = loadTemplateJob('box-label', id.order)
    const html = renderTemplateHtml(job, job.language)
    expect((html.match(/class="label-cell"/g) ?? []).length).toBe(30)
    expect(html).toContain('Öntvény fedél') // a fillTemplate tényleg kitöltötte
  })
})

describe('loadTemplateJob — címkék', () => {
  beforeEach(async () => { await buildTestApp() })

  it('doboz-címke: annyi címke, ahány doboz; a mezők a rendelés+termék+vevő hármasból', () => {
    const id = seedForest()
    const job = loadTemplateJob('box-label', id.order)
    expect(job.sequenceEntityId).toBeNull() // címkének nincs sorszáma (50. döntés)
    expect(job.labels).toHaveLength(30)
    const first = (job.labels ?? [])[0]
    expect(first.fields.designation).toBe('Öntvény fedél')
    expect(first.fields.drawingNumber).toBe('42-A')
    expect(first.fields.customer).toBe('Minta GmbH')
  })

  it('raklap-címke: az utolsó raklapra a MARADÉK doboz jut (v3-algoritmus)', () => {
    const id = seedForest()
    const job = loadTemplateJob('pallet-label', id.order)
    expect(job.labels).toHaveLength(2) // palletsCount
    const [p1, p2] = job.labels ?? []
    expect(p1.fields.boxesOnPallet).toBe(15)
    expect(p2.fields.boxesOnPallet).toBe(15) // 30 doboz, 15/raklap
    expect(p1.fields.totalPieces).toBe(750) // 15 doboz × 50 db
    expect(p1.fields.palletIndex).toBe(1)
    expect(p2.fields.palletIndex).toBe(2)
    // nettoKg: (320 g / 1000) × 750 db = 240 kg; bruttó: 480 × (15/30) = 240
    expect(p1.fields.nettoKg).toBe(240)
    expect(p1.fields.bruttoKg).toBe(240)
    expect(job.warnings).toEqual([])
  })

  /* --- 9. terv: a db/doboz BEFAGYASZTÁSA és a két címke egységesítése --- */

  it('a rendelésen BEFAGYASZTOTT db/doboz nyer a termék MAI értékével szemben', () => {
    const id = seedForest()
    const s = getSqlite()
    // A rendelés 1500 db / 30 doboz, a rögzítéskori db/doboz 50 volt.
    s.prepare(`UPDATE orders SET pieces_per_box = 50 WHERE id = ?`).run(id.order)
    // A termék db/doboza AZÓTA 120-ra változott — a régi papír ettől nem lehet más.
    s.prepare(`UPDATE products SET pieces_per_box = 120 WHERE id = ?`).run(id.product)

    const doboz = loadTemplateJob('box-label', id.order)
    expect((doboz.labels ?? [])[0].fields.piecesPerBox).toBe(50)
    // doboz-súly: 320 g × 50 db = 16,0 kg (nem a 120-as érték 38,4-e)
    expect((doboz.labels ?? [])[0].fields.boxWeight).toBe('16.0')

    const raklap = loadTemplateJob('pallet-label', id.order)
    expect((raklap.labels ?? [])[0].fields.piecesPerBox).toBe(50)
    expect((raklap.labels ?? [])[0].fields.totalPieces).toBe(750)
  })

  it('befagyasztott érték híján a termék MAI adata a tartalék', () => {
    const id = seedForest() // orders.pieces_per_box NULL, products.pieces_per_box 50
    const doboz = loadTemplateJob('box-label', id.order)
    expect((doboz.labels ?? [])[0].fields.piecesPerBox).toBe(50)
  })

  it('ismeretlen db/doboznál MINDKÉT címke ugyanúgy hallgat — nincs 0 és nincs néma 1', () => {
    const id = seedForest()
    getSqlite().prepare(`UPDATE products SET pieces_per_box = NULL WHERE id = ?`).run(id.product)

    const doboz = loadTemplateJob('box-label', id.order)
    // Eddig: piecesPerBox 0 és boxWeight '0.0' — két hamis szám a papíron.
    expect((doboz.labels ?? [])[0].fields.piecesPerBox).toBe('')
    expect((doboz.labels ?? [])[0].fields.boxWeight).toBe('')

    const raklap = loadTemplateJob('pallet-label', id.order)
    // Eddig: a raklapcímke Math.max(1, …)-gyel 1 db/dobozzal SZÁMOLT tovább,
    // tehát ugyanaz a nyomtatás két különböző számot adott.
    expect((raklap.labels ?? [])[0].fields.piecesPerBox).toBe('')
    expect((raklap.labels ?? [])[0].fields.totalPieces).toBe('')
    expect((raklap.labels ?? [])[0].fields.nettoKg).toBe('')
    // A kitöltő az üresből kötőjelet ír — nem nullát.
    expect(renderTemplateHtml(raklap, 'hu')).not.toContain('>0<')
  })

  it('figyelmeztet, ha a nettó súly meghaladná a bruttót — fizikailag lehetetlen papír', () => {
    const id = seedForest()
    // A rendelés bruttója 480 kg marad, a termék darabsúlya viszont 320 → 900 g:
    // 1500 db × 0,9 kg = 1350 kg nettó egy 480 kg-os bruttón.
    getSqlite().prepare(`UPDATE products SET weight_per_piece = 900 WHERE id = ?`).run(id.product)
    const job = loadTemplateJob('pallet-label', id.order)
    expect(job.warnings).toHaveLength(2) // két raklap, mindkettőn
    expect(job.warnings[0]).toMatch(/nettó súly \(675 kg\) meghaladja a bruttót \(240 kg\)/)
  })
})

describe('buildLabelSheet', () => {
  it('rácsba tördel és laponként page-break-et tesz', () => {
    const cells = ['<i>1</i>', '<i>2</i>', '<i>3</i>']
    const html = buildLabelSheet(cells, { gridCols: 2, gridRows: 1 }, '')
    expect(html).toContain('<i>1</i>')
    expect(html).toContain('<i>3</i>')
    // 2 cella / lap → 3 cellából 2 lap (a CSS 'page-break-after' szövege
    // önmagában is előfordul, ezért a LAPOK számát mérjük, nem a CSS-t)
    expect((html.match(/class="label-page"/g) ?? []).length).toBe(2)
  })
})

/**
 * A LAPMÉRET ÉS A MARGÓ BEKÖTÉSE a két HTML-építőbe.
 *
 * A két szabály KISZÁMOLÁSÁT a `packages/contracts/src/templateLayout.test.ts`
 * méri (ott van a függvény, és ott az élő „Raklap v3" layoutja is). ITT csak
 * azt mérjük, ami ennek a modulnak a dolga: hogy a kiszámolt szabályok
 * TÉNYLEG bekerülnek a kimenetbe — mert eddig pont ez maradt el.
 */
describe('a sablon lapmérete és margója bekerül a HTML-be', () => {
  /** Az ÉLES „Raklap v3" layoutja, szó szerint az adatbázisból. */
  const RAKLAP_V3 = {
    gridRows: 5,
    gridCols: 1,
    cellPaddingH: 0,
    cellPaddingV: 0,
    pageSize: 'A4',
    orientation: 'landscape',
    marginTop: 5,
    marginRight: 5,
    marginBottom: 5,
    marginLeft: 1,
  }

  it('a CÍMKELAP megkapja a lapméretet és a margót', () => {
    const html = buildLabelSheet(['<i>1</i>'], RAKLAP_V3, '')
    expect(html).toContain('@page { size: A4 landscape; }')
    expect(html).toContain('padding: 5mm 5mm 5mm 1mm;')
  })

  it('a DOKUMENTUM is megkapja, és a sablon CSS-e UTÁNA jön', () => {
    const html = buildDocumentHtml(
      {
        template: {
          id: 't1',
          kind: 'delivery',
          name: 'Teszt',
          body: '<p>szia</p>',
          styles: 'p { color: red; }',
          layout: { pageSize: 'A5', orientation: 'landscape', marginTop: 8 },
          translations: {},
          supportsItems: false,
        },
        data: { fields: {} },
        labels: null,
      } as unknown as Parameters<typeof buildDocumentHtml>[0],
      'hu',
    )
    expect(html).toContain('@page { size: A5 landscape; }')
    expect(html).toContain('padding: 8mm 0mm 0mm 0mm;')
    // AZ ELRENDEZÉS AZ ERŐSEBB: a lap-szabályai a sablon CSS-e UTÁN jönnek,
    // mert azonos specifikusságon a későbbi győz. Enélkül egy sablonban lévő
    // `body { padding: 0 }` vagy saját `@page` kioltaná — és a valódi
    // sablonjaink közül négyben pontosan ilyen van.
    expect(html.indexOf('p { color: red; }')).toBeLessThan(html.indexOf('@page'))
  })

  it('az ELRENDEZÉS margója ERŐSEBB a sablon saját body-szabályánál', () => {
    // A VALÓDI eset: a „CMR Fuvarlevél Sablon_v2" CSS-e `body { margin: 0;
    // padding: 0; }`-sal kezdődik. Ha a layout szabályai a sablon CSS-e ELŐTT
    // állnak, ez a `padding: 0` KIOLTJA az Elrendezésben beírt margót —
    // ugyanolyan néma csalódás, mint a lapméret volt. A tulajdonos kérése
    // viszont az, hogy „amit az elrendezésnél adunk meg az legyen a mérvadó",
    // ezért a layout szabályai a sablon CSS-e UTÁN mennek ki.
    const html = buildDocumentHtml(
      {
        template: {
          id: 't1',
          kind: 'cmr',
          name: 'CMR',
          body: '<div class="cmr-wrap">x</div>',
          styles: 'body { margin: 0; padding: 0; font-size: 8pt; } .cmr-wrap { width: 100%; }',
          layout: { marginTop: 8, marginRight: 8, marginBottom: 8, marginLeft: 8 },
          translations: {},
          supportsItems: false,
        },
        data: { fields: {} },
        labels: null,
      } as unknown as Parameters<typeof buildDocumentHtml>[0],
      'hu',
    )
    expect(html).toContain('padding: 8mm 8mm 8mm 8mm;')
    // A SORREND a bizonyíték: a sablon `padding: 0`-ja ELŐBB jön, a miénk UTÁNA.
    expect(html.indexOf('padding: 0')).toBeLessThan(html.indexOf('padding: 8mm'))
  })

  it('a böngésző ALAPÉRTELMEZETT body-margója KI VAN NULLÁZVA — ez tolta át az utolsó sort', () => {
    // A tulajdonos panasza: „nyomtatásnál az utolsó sort másik lapra teszi."
    // Ok: a generált dokumentumban EGYETLEN body-szabály sem volt, tehát a
    // böngésző `body { margin: 8px }`-e (2,12 mm fent és lent) érvényesült. A
    // 296,8 mm-es ív 2,12 mm-rel lejjebb kezdődött → az alja 298,9 mm-nél egy
    // 297 mm-es lapon → és `break-inside: avoid` miatt az EGÉSZ utolsó sor
    // átcsúszott. MÉRVE: a javítás előtt a `body` szó elő sem fordult a CSS-ben.
    const iv = buildLabelSheet(['<i>1</i>'], { gridCols: 4, gridRows: 10 }, '')
    expect(iv).toContain('html, body { margin: 0; padding: 0; }')

    const dok = buildDocumentHtml(
      {
        template: {
          id: 't1',
          kind: 'delivery',
          name: 'T',
          body: '<p>x</p>',
          styles: '',
          layout: {},
          translations: {},
          supportsItems: false,
        },
        data: { fields: {} },
        labels: null,
      } as unknown as Parameters<typeof buildDocumentHtml>[0],
      'hu',
    )
    // A dokumentum-úton is kell: a mai sablonok maguk nullázzák, egy ÚJ sablon
    // viszont nem tenné, és ugyanúgy 2 mm-rel elcsúszna a papíron.
    expect(dok).toContain('html, body { margin: 0; padding: 0; }')
    // A GEOMETRIA a sablon CSS-e UTÁN jön (az Elrendezés a mérvadó), tehát a
    // lap-nullázás is utána. A sablon továbbra is állíthat body-SZÍNT: az más
    // tulajdonság, nem ütközik a margóval.
    const stilussal = buildLabelSheet(['<i>1</i>'], { gridCols: 2, gridRows: 2 }, 'body { color: red; }')
    expect(stilussal.indexOf('body { color: red; }')).toBeLessThan(
      stilussal.indexOf('html, body { margin: 0'),
    )
  })

  it('az ELRENDEZÉS geometriája ERŐSEBB a sablon CSS-énél (cellabelső, rács)', () => {
    // A tulajdonos kérdése: „Ezzel nem fogod ütni a korábbit hogy az elrendezés
    // adjon meg méreteket?" — jogos volt. A cella-belső az ELRENDEZÉS mezője
    // (Cellabelső vízsz./függ.), a rács sorai és a lap magassága szintén. Ha a
    // sablon CSS-e ezek UTÁN jönne, egy `.label-cell { padding: 1mm }` csendben
    // kiütné az Elrendezés értékét — és ugyanazon a résen egy
    // `grid-template-rows` is, amivel megint nem töltené ki a lapot.
    const tamado =
      '.label-cell { padding: 1mm; } .label-page { grid-template-rows: repeat(3, auto); height: auto; }'
    const html = buildLabelSheet(['<i>1</i>'], { gridCols: 4, gridRows: 10, cellPaddingH: 2, cellPaddingV: 3 }, tamado)

    // A GEOMETRIA hátul van, tehát az nyer.
    expect(html.indexOf(tamado)).toBeLessThan(html.indexOf('grid-template-rows: repeat(10, 1fr)'))
    expect(html.indexOf(tamado)).toBeLessThan(html.indexOf('padding: 3mm 2mm'))
    expect(html).toContain('height: 296mm')
  })

  it('az ÍV KITÖLTI a lapot: annyi EGYENLŐ sor, amennyit az Elrendezés kér', () => {
    // Az „Etiket_v3(másolat)" valódi layoutja: 4 oszlop × 10 sor, A4 álló,
    // margó nélkül. A tulajdonos kérése: „ki kellene tölteni a teljes a4-es
    // oldalt" és „az oldalak nem lóghatnak át az egyikből a másikba".
    const html = buildLabelSheet(['<i>1</i>'], { gridCols: 4, gridRows: 10 }, '')
    expect(html).toContain('grid-template-columns: repeat(4, 1fr)')
    expect(html).toContain('grid-template-rows: repeat(10, 1fr)')
    // A4 álló = 297 mm, margó 0, mínusz az 1 mm kerekítési tartalék.
    expect(html).toContain('height: 296mm')
    // Egy címke nem törhet két lap közé, és nem nyúlhat a tartalomtól.
    expect(html).toContain('break-inside: avoid')
    expect(html).toContain('height: 100%')
  })

  it('a magasság a TÁJOLÁSBÓL és a MARGÓKBÓL számol, nem beégetett 297', () => {
    // Fekvő A4 = 210 mm magas; 5 + 5 mm margóval 200 mm az ív, mínusz 0.2.
    const html = buildLabelSheet(
      ['<i>1</i>'],
      { gridCols: 1, gridRows: 1, orientation: 'landscape', marginTop: 5, marginBottom: 5 },
      '',
    )
    expect(html).toContain('height: 199mm')
    expect(html).toContain('grid-template-rows: repeat(1, 1fr)')
  })

  it('margó NÉLKÜLI layoutnál nincs padding-szabály (a mai sablonok)', () => {
    const html = buildLabelSheet(['<i>1</i>'], { gridCols: 4, gridRows: 10 }, '')
    expect(html).toContain('@page { size: A4 portrait; }')
    // A `box-sizing` már a CELLA szabályában is szerepel (teljes lapot kitöltő
    // ív), ezért a margó HIÁNYÁT a `body {` kezdetű szabályon mérjük — azt
    // KIZÁRÓLAG a `marginCss` írja ki.
    expect(html).not.toContain('body { box-sizing')
  })
})

/**
 * A bizonylat a KIÁLLÍTÁSKORI vevőadatot mutatja. A vevőtörzs mai sora csak
 * tartalék: a v3-ból migrált jegyeken a pillanatkép nagy része hiányzik.
 */
describe('loadTemplateJob — a papír a jegy pillanatképéből olvas', () => {
  beforeEach(async () => { await buildTestApp() })

  /** A vevő nevet, adószámot, címet, országot és nyelvet vált — a jegy után. */
  function vevoValtozik(customerId: string): void {
    getSqlite()
      .prepare(
        `UPDATE customers SET name = 'Muster Holding AG', tax_number = 'DE999', city = 'Berlin',
                country = 'AT', full_address = 'Neue Str. 9, 10115 Berlin', language = 'de' WHERE id = ?`,
      )
      .run(customerId)
  }

  it('a jegyen befagyasztott adat nyer a vevőtörzs MAI adata felett', () => {
    const id = seedForest()
    getSqlite()
      .prepare(
        `UPDATE delivery_notes SET customer = 'Minta GmbH', customer_address = 'Musterstr. 1, 70173 Stuttgart',
                customer_city = 'Stuttgart', customer_country = 'DE', customer_tax_number = 'DE123',
                customer_language = 'en' WHERE id = ?`,
      )
      .run(id.note)
    vevoValtozik(id.customer)

    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.customerName).toBe('Minta GmbH')
    expect(job.data.fields.customerTaxNumber).toBe('DE123')
    expect(job.data.fields.customerAddress).toBe('Musterstr. 1, 70173 Stuttgart')
    expect(job.data.fields.customerCity).toBe('Stuttgart')
    expect(job.data.fields.customerCountry).toBe('DE')
    // A dokumentum NYELVE is kiállításkor dőlt el — nem újranyomtatáskor.
    expect(job.language).toBe('en')
  })

  it('migrált jegy (üres pillanatkép-mezők) → a vevőtörzs a tartalék', () => {
    const id = seedForest() // a jegy pillanatkép-mezői üresek maradtak
    vevoValtozik(id.customer)
    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.customerName).toBe('Muster Holding AG')
    expect(job.data.fields.customerTaxNumber).toBe('DE999')
    expect(job.language).toBe('de')
  })

  it('részleges pillanatkép: a meglévő mező a jegyről, a hiányzó a törzsből', () => {
    const id = seedForest()
    // A v3-ból örökölt jegyeken CSAK a név van meg — pont ez az eset.
    getSqlite().prepare(`UPDATE delivery_notes SET customer = 'Minta GmbH' WHERE id = ?`).run(id.note)
    vevoValtozik(id.customer)
    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.customerName).toBe('Minta GmbH') // a jegyről
    expect(job.data.fields.customerTaxNumber).toBe('DE999') // a törzsből, mert a jegyen nincs
  })

  it('PILLANATKÉP-JELÖLŐS jegyen az üres mező IS a jegyé — nem esik a törzsre (4.3.1, P2)', () => {
    const id = seedForest()
    // Az új rezsim alatt pecsételt jegy: a jelölő áll, az ország a kiállításkor
    // ÜRES volt. A '' itt nem „nincs pillanatkép", hanem maga a pillanatkép.
    getSqlite()
      .prepare(
        `UPDATE delivery_notes SET customer = 'Minta GmbH', customer_language = 'en',
                customer_snapshot_at = '2026-08-29T10:00:00.000Z' WHERE id = ?`,
      )
      .run(id.note)
    vevoValtozik(id.customer) // a törzsben azóta country = 'AT', taxNumber = 'DE999'

    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.customerCountry).toBe('') // NEM 'AT'
    expect(job.data.fields.customerTaxNumber).toBe('') // NEM 'DE999'
    expect(job.data.fields.customerName).toBe('Minta GmbH')
    expect(job.language).toBe('en')
  })

  it('a CMR címzett-tartaléka is a jegy pillanatképéből jön', () => {
    const id = seedForest()
    const s = getSqlite()
    const tCmr = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'cmr', 'CMR', '<p>{{recipientName}}</p>')`)
      .run(tCmr)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'cmr', 'default', NULL, ?)`)
      .run(randomUUID(), tCmr)
    const cmrNote = randomUUID()
    s.prepare(`INSERT INTO delivery_notes (id, type, order_ids, issue_date, customer, customer_city)
               VALUES (?, 'cmr', ?, '2026-08-29', 'Minta GmbH', 'Stuttgart')`)
      .run(cmrNote, JSON.stringify([id.order]))
    vevoValtozik(id.customer)
    const job = loadTemplateJob('cmr', cmrNote)
    expect(job.data.fields.recipientName).toBe('Minta GmbH')
    expect(job.data.fields.recipientCity).toBe('Stuttgart')
  })
})

/**
 * A FELADÓ blokk is a jegy pillanatképéből olvas (0008): a pecsételt
 * bizonylat újranyomtatása a KIÁLLÍTÁSKORI cégadatot mutatja, nem a mai
 * beállítást. Jelölő nélküli (örökölt) és a 0007–0008 közjátékban pecsételt
 * (jelölős, de feladó nélküli) jegy a mai beállításon marad.
 */
describe('loadTemplateJob — a feladó a jegy pillanatképéből olvas', () => {
  beforeEach(async () => { await buildTestApp() })

  function cegBeallitas(value: Record<string, string>): void {
    getSqlite()
      .prepare(
        `INSERT INTO app_settings (key, value) VALUES ('company', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(JSON.stringify(value))
  }

  it('a jegyen befagyasztott feladó nyer a MAI beállítás felett', () => {
    const id = seedForest()
    getSqlite()
      .prepare(
        `UPDATE delivery_notes SET customer_snapshot_at = '2026-08-29T10:00:00.000Z',
                sender_name = 'Régi Kft', sender_address = 'Régi u. 1.', sender_city = 'Győr',
                sender_country = 'HU', sender_tax_number = 'HU111' WHERE id = ?`,
      )
      .run(id.note)
    // A cég AZÓTA költözött és adószámot váltott — a kiadott papír nem követheti.
    cegBeallitas({ name: 'Új Zrt', address: 'Új tér 2.', city: 'Pécs', country: 'HU', taxNumber: 'HU999' })

    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.senderName).toBe('Régi Kft')
    expect(job.data.fields.senderAddress).toBe('Régi u. 1.')
    expect(job.data.fields.senderCity).toBe('Győr')
    expect(job.data.fields.senderCountry).toBe('HU')
    expect(job.data.fields.senderTaxNumber).toBe('HU111')
  })

  it('örökölt jegy (nincs jelölő, nincs feladó-pillanatkép) → a mai beállítás', () => {
    const id = seedForest()
    cegBeallitas({ name: 'Új Zrt', address: 'Új tér 2.', city: 'Pécs', country: 'HU', taxNumber: 'HU999' })
    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.senderName).toBe('Új Zrt')
    expect(job.data.fields.senderTaxNumber).toBe('HU999')
  })

  it('a 0007–0008 közjáték jegye (jelölő áll, feladó üres) → a mai beállítás', () => {
    const id = seedForest()
    getSqlite()
      .prepare(`UPDATE delivery_notes SET customer_snapshot_at = '2026-08-29T10:00:00.000Z' WHERE id = ?`)
      .run(id.note)
    cegBeallitas({ name: 'Új Zrt', address: 'Új tér 2.', city: 'Pécs', country: 'HU', taxNumber: 'HU999' })
    const job = loadTemplateJob('delivery', id.note)
    expect(job.data.fields.senderName).toBe('Új Zrt')
    expect(job.data.fields.senderTaxNumber).toBe('HU999')
  })

  it('a CMR feladó-mezői is a jegy pillanatképéből jönnek', () => {
    const id = seedForest()
    const s = getSqlite()
    const tCmr = randomUUID()
    s.prepare(`INSERT INTO document_templates (id, kind, name, body) VALUES (?, 'cmr', 'CMR', '<p>{{senderName}}</p>')`)
      .run(tCmr)
    s.prepare(`INSERT INTO template_bindings (id, kind, scope, scope_id, template_id) VALUES (?, 'cmr', 'default', NULL, ?)`)
      .run(randomUUID(), tCmr)
    const cmrNote = randomUUID()
    s.prepare(`INSERT INTO delivery_notes (id, type, order_ids, issue_date, customer_snapshot_at,
                 sender_name, sender_address, sender_city, sender_country, sender_tax_number)
               VALUES (?, 'cmr', ?, '2026-08-29', '2026-08-29T10:00:00.000Z',
                 'Régi Kft', 'Régi u. 1.', 'Győr', 'HU', 'HU111')`)
      .run(cmrNote, JSON.stringify([id.order]))
    cegBeallitas({ name: 'Új Zrt', address: 'Új tér 2.', city: 'Pécs', country: 'HU', taxNumber: 'HU999' })
    const job = loadTemplateJob('cmr', cmrNote)
    expect(job.data.fields.senderName).toBe('Régi Kft')
    expect(job.data.fields.senderCity).toBe('Győr')
    expect(job.data.fields.senderTaxNumber).toBe('HU111')
  })
})

/**
 * ILLESZTÉSI VIZSGÁLAT — FGY-01 és lánc-2. A jegy FEJE (vevő, feladó, nyelv,
 * sablon) fagyasztva volt, a TÖRZSE viszont élőben olvasta a rendelést: egy
 * kiadott, sorszámozott szállítólevelet egy későbbi rendelés-szerkesztés
 * visszamenőleg átírt. A részszállítás papírjára ráadásul a TELJES rendelés
 * doboz-, raklap- és bruttósúly-adata került.
 */
describe('loadTemplateJob — a kiadott jegy TÖRZSE is a kiállítás pillanatáé', () => {
  beforeEach(async () => {
    await buildTestApp()
  })

  const actor = { userId: 'u-1', userName: 'Teszt Elek', requestId: null }

  function seedUser(): void {
    getSqlite()
      .prepare(`INSERT INTO users (id, name, role, active) VALUES ('u-1', 'Teszt Elek', 'admin', 1)`)
      .run()
  }

  it('a rendelés utólagos szerkesztése NEM írja át a kiadott papír tételsorát', () => {
    const id = seedForest()
    seedUser()
    const kiallitva = issueDeliveryNote(
      { type: 'delivery', orderIds: [id.order], issueDate: '2026-09-05', shipped: { [id.order]: { qtyPc: 200 } }, confirmShortage: true },
      actor,
    )
    getSqlite()
      .prepare(
        `UPDATE orders SET product_name = 'UJ NEV', designation = 'UJ MEGNEVEZES', material = 'UJ ANYAG',
                own_order_number = 'UJ-SAJAT', amount_pc = 9999, gross_weight_kg = 777, boxes_count = 99
          WHERE id = ?`,
      )
      .run(id.order)

    const job = loadTemplateJob('delivery', kiallitva.note.id)
    const item = (job.data.items ?? [])[0]
    expect(item.productName).toBe('Fedél 42')
    expect(item.designation).toBe('Öntvény fedél')
    expect(item.material).toBe('AlSi9Cu3')
    expect(item.ownOrderNumber).toBe('450099')
    expect(item.quantity).toBe(200)
    expect(item.weight).toBe('64.00')
    expect(job.data.fields.totalWeight).toBe('64.00')
  })

  it('részszállítás: a papírra NEM a teljes rendelés csomagolása kerül', () => {
    const id = seedForest()
    seedUser()
    const kiallitva = issueDeliveryNote(
      { type: 'delivery', orderIds: [id.order], issueDate: '2026-09-05', shipped: { [id.order]: { qtyPc: 200 } }, confirmShortage: true },
      actor,
    )
    const item = (loadTemplateJob('delivery', kiallitva.note.id).data.items ?? [])[0]
    // 1500 db / 30 doboz / 2 raklap / 480 kg → 200 db-ra arányosítva
    expect(item.boxes).toBe(4)
    expect(item.pallets).toBe(1)
    expect(item.weight).toBe('64.00')
  })

  it('pillanatkép NÉLKÜLI (korábban kiállított) jegy is arányosít a fallback-ágon', () => {
    const id = seedForest()
    getSqlite()
      .prepare(`UPDATE delivery_notes SET shipped_quantities = ? WHERE id = ?`)
      .run(JSON.stringify({ [id.order]: { qtyPc: 300 } }), id.note)
    const item = (loadTemplateJob('delivery', id.note).data.items ?? [])[0]
    expect(item.quantity).toBe(300)
    expect(item.boxes).toBe(6)
    expect(item.weight).toBe('96.00')
  })

  it('a TELJES rendelés kiszállításánál a papír bájtra a rendelés csomagolása marad', () => {
    const id = seedForest()
    getSqlite()
      .prepare(`UPDATE delivery_notes SET shipped_quantities = ? WHERE id = ?`)
      .run(JSON.stringify({ [id.order]: { qtyPc: 1500 } }), id.note)
    const item = (loadTemplateJob('delivery', id.note).data.items ?? [])[0]
    expect(item.boxes).toBe(30)
    expect(item.pallets).toBe(2)
    expect(item.weight).toBe('480.00')
  })

  it('kimondja, ha a jegyre a teljes rendelés dobozszáma került részmennyiséghez', () => {
    const id = seedForest()
    getSqlite()
      .prepare(`UPDATE orders SET pieces_per_box = 50 WHERE id = ?`)
      .run(id.order)
    getSqlite()
      .prepare(`UPDATE delivery_notes SET shipped_quantities = ? WHERE id = ?`)
      .run(JSON.stringify({ [id.order]: { qtyPc: 200, boxes: 30, pallets: 2, grossWeightKg: 480 } }), id.note)
    const job = loadTemplateJob('delivery', id.note)
    expect(job.warnings.join(' ')).toMatch(/doboz/i)
  })
})

/**
 * ILLESZTÉSI VIZSGÁLAT (FGY-02) — a raklapcímke féloldalasan volt fagyasztva:
 * a db/doboz a rendelésről jött, a DARABSÚLY és a DOBOZ/RAKLAP viszont a
 * terméktörzs MAI értékéről. Egy törzsadat-javítás így ugyanazon a címkén
 * hamisította a régi papírt.
 */
describe('loadTemplateJob — a raklapcímke a rendelés pillanatképéből számol', () => {
  beforeEach(async () => {
    await buildTestApp()
  })

  it('a termék darabsúlyának és doboz/raklapjának átírása NEM mozdítja a régi címkét', () => {
    const id = seedForest()
    getSqlite()
      .prepare(
        `UPDATE orders SET pieces_per_box = 50, weight_per_piece = 320, boxes_per_pallet = 15
          WHERE id = ?`,
      )
      .run(id.order)
    const elotte = loadTemplateJob('pallet-label', id.order)

    getSqlite()
      .prepare(`UPDATE products SET weight_per_piece = 900, boxes_per_pallet = 2 WHERE id = ?`)
      .run(id.product)
    const utana = loadTemplateJob('pallet-label', id.order)

    expect(utana.labels).toEqual(elotte.labels)
    expect(utana.warnings).toEqual([])
  })

  it('pillanatkép nélküli (0012 előtti) rendelésnél a termék MAI adata a tartalék', () => {
    const id = seedForest()
    const job = loadTemplateJob('pallet-label', id.order)
    // termék: 320 g/db, 15 doboz/raklap; rendelés: 30 doboz, 2 raklap
    expect((job.labels ?? [])[0].fields.boxesOnPallet).toBe(15)
  })
})
