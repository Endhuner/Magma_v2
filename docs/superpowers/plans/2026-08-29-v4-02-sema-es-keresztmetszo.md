# ProduktívPro v4 — 2. terv: teljes séma és keresztmetsző szolgáltatások

> **Ágenseknek:** KÖTELEZŐ AL-KÉSZSÉG: a terv végrehajtásához használd a `superpowers:subagent-driven-development` (ajánlott) vagy a `superpowers:executing-plans` készséget, feladatonként haladva. A lépések jelölőnégyzetes (`- [ ]`) szintaxissal követhetők.

**Cél:** A 29 táblás séma, és az a hat szolgáltatás, ami minden modul alatt fut: audit, lomtár, sorszám-foglalás, optimista konkurencia, SSE és mentés — plusz a PDF-motor.

**Architektúra:** A séma két menetben kerül be (váz, majd törzsadat + termelés + sablonok), hogy a migrációk sorszámozva és additívan épüljenek. A keresztmetsző szolgáltatások a `crudFactory`-ban találkoznak: egyetlen helyen dől el, hogy minden mutáció auditál, lomtárba tesz, verziót ellenőriz és eseményt ad ki — nem a hívóhely fegyelmén múlik.

**Tech-stack:** Drizzle ORM + better-sqlite3 · Zod · Fastify 5 · Server-Sent Events · puppeteer-core · vitest

---

## Mielőtt hozzákezdesz

1. **[A 44 kötelező döntés](00-dontesek.md)** — tizennégy mag készült egymástól függetlenül, három illesztési kör 44 ellentmondást talált köztük. A terv az összeegyeztetett állapotra épül; minden lépés megmondja, melyik döntés vonatkozik rá.
2. **[`blocks/`](blocks/README.md)** — 132 referencia-fájl. **Vázlatok**, nem végleges kód.
3. Az előző tervek elkészültek és zöldek: `npm test` és `npm run typecheck` hiba nélkül fut.

---

### 1. feladat: A teljes séma és a migrációk

A **37. döntés** miatt a séma **két menetben** kerül be: a váz-szelet (`users … leave_requests`) már megvan az 1. tervből, most jön a többi 22 tábla. A **31. döntés** miatt viszont a `db-sema-teljes` fájlja a mérvadó tartalmi forrás — a váz-szelet bizonyítottan bájtazonos a két vázlatban, tehát a hét meglévő tábla definíciójához nem kell hozzányúlni, csak kiegészíteni — különben a `schema.ts`, a generált contracts és az `auditLabels` három külön életutat járna.

**Fájlok:**
- Módosít: `apps/api/src/db/schema.ts` (a teljes, 29 táblás verzióra)
- Létrehoz: `apps/api/src/db/migrations/0001_torzsadat_termeles_sablonok.sql` + journal-bejegyzés
- Újragenerál: `packages/contracts/src/generated/schema.ts`
- Teszt: `apps/api/src/db/migrations.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/db/migrations.test.ts`:

```ts
/**
 * A migrációk és a séma EGYÜTT: a `schema.ts` és a `migrations/*.sql` ugyanazt
 * az adatbázist kell hogy leírja. A v3-ban ez a két forrás szabadon elcsúszhatott,
 * mert semmi nem vetette össze őket.
 */
import { is } from 'drizzle-orm'
import { SQLiteTable, getTableName } from 'drizzle-orm/sqlite-core'
import Database from 'better-sqlite3'
import { pino } from 'pino'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from './migrate.js'
import * as schema from './schema.js'

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'migrations')
const log = pino({ level: 'silent' })

/** A `schema.ts` összes tábla-exportjának DB-neve. */
const schemaTableNames = Object.values(schema)
  .filter((value): value is SQLiteTable => is(value, SQLiteTable))
  .map((table) => getTableName(table))
  .sort()

let sqlite: Database.Database

/** Friss, üres adatbázis lemigrálva — minden teszt sajátot kap. */
async function freshDatabase(): Promise<Database.Database> {
  const conn = new Database(':memory:')
  // A SQLite-ban az idegenkulcs-ellenőrzés alapból KI van kapcsolva; a
  // `connection.ts` élesben bekapcsolja, itt ugyanezt kell tennünk, különben az
  // árva-rendelés teszt hamis zöldet adna.
  conn.pragma('foreign_keys = ON')
  await runMigrations({ sqlite: conn, log, dir: MIGRATIONS_DIR })
  return conn
}

function existingTables(conn: Database.Database): string[] {
  const rows = conn
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as Array<{ name: string }>
  return rows.map((r) => r.name).sort()
}

/** Vevő + termék, hogy a rendelés-tesztnek legyen mire hivatkoznia. */
function seedCustomerAndProduct(conn: Database.Database): { customerId: string; productId: string } {
  conn.prepare(`INSERT INTO customers (id, name) VALUES ('vevo-1', 'Teszt Kft.')`).run()
  conn
    .prepare(
      `INSERT INTO products (id, customer_id, customer_name_snapshot, product_name)
       VALUES ('termek-1', 'vevo-1', 'Teszt Kft.', 'Fedél')`
    )
    .run()
  return { customerId: 'vevo-1', productId: 'termek-1' }
}

beforeEach(async () => {
  sqlite = await freshDatabase()
})

afterEach(() => {
  sqlite.close()
})

describe('migrációk', () => {
  it('a schema.ts MINDEN táblája létrejön', () => {
    const created = existingTables(sqlite)

    expect(schemaTableNames.length).toBeGreaterThan(0)
    for (const name of schemaTableNames) {
      expect(created, `hiányzó tábla a migrációk után: ${name}`).toContain(name)
    }
  })

  it('nem jön létre olyan tábla, ami a sémában nincs (a törölt v3-táblák sem)', () => {
    const extra = existingTables(sqlite).filter(
      (name) => name !== '__drizzle_migrations' && !schemaTableNames.includes(name)
    )

    expect(extra, `a migráció olyan táblát hoz létre, ami nincs a schema.ts-ben: ${extra.join(', ')}`)
      .toEqual([])
    // A két kifejezetten törölt tábla nevesítve is, hogy a hiba beszédes legyen.
    expect(existingTables(sqlite)).not.toContain('employees')
    expect(existingTables(sqlite)).not.toContain('customer_sequences')
  })

  it('kétszer futtatva sem marad alkalmazatlan migráció', async () => {
    const status = await runMigrations({ sqlite, log, dir: MIGRATIONS_DIR })

    expect(status.ok).toBe(true)
    expect(status.pending).toEqual([])
    expect(status.orphanFiles).toEqual([])
    expect(status.missingFiles).toEqual([])
  })
})

describe('template_bindings — egy hatókör, egy sablon', () => {
  beforeEach(() => {
    sqlite
      .prepare(`INSERT INTO document_templates (id, kind, name) VALUES ('sablon-1', 'delivery', 'Alap')`)
      .run()
    sqlite
      .prepare(`INSERT INTO document_templates (id, kind, name) VALUES ('sablon-2', 'delivery', 'Másik')`)
      .run()
    sqlite.prepare(`INSERT INTO customers (id, name) VALUES ('vevo-1', 'Teszt Kft.')`).run()
  })

  const insertBinding = (id: string, scope: string, scopeId: string | null, templateId: string): void => {
    sqlite
      .prepare(
        `INSERT INTO template_bindings (id, kind, scope, scope_id, template_id)
         VALUES (?, 'delivery', ?, ?, ?)`
      )
      .run(id, scope, scopeId, templateId)
  }

  it('ugyanahhoz a vevőhöz nem köthető kétszer ugyanaz a sablonfajta', () => {
    insertBinding('kotes-1', 'customer', 'vevo-1', 'sablon-1')

    expect(() => insertBinding('kotes-2', 'customer', 'vevo-1', 'sablon-2')).toThrow(/UNIQUE/i)
  })

  it('fajtánként csak EGY alapértelmezett sablon lehet (a NULL scope_id ellenére)', () => {
    insertBinding('kotes-1', 'default', null, 'sablon-1')

    // Ezt a spec szerinti UNIQUE(kind, scope, scope_id) önmagában NEM fogná meg:
    // a SQLite-ban két NULL nem egyenlő. A részleges index zárja be a rést.
    expect(() => insertBinding('kotes-2', 'default', null, 'sablon-2')).toThrow(/UNIQUE/i)
  })

  it('a default hatókörhöz nem tartozhat azonosító, a vevőihez viszont kötelező', () => {
    expect(() => insertBinding('kotes-1', 'default', 'vevo-1', 'sablon-1')).toThrow(/CHECK/i)
    expect(() => insertBinding('kotes-2', 'customer', null, 'sablon-1')).toThrow(/CHECK/i)
  })

  it('nem létező sablonra nem lehet kötni', () => {
    expect(() => insertBinding('kotes-1', 'customer', 'vevo-1', 'nincs-ilyen')).toThrow(
      /FOREIGN KEY/i
    )
  })
})

describe('delivery_notes — a CMR ↔ szállítólevél párosítás', () => {
  it('a jegy nem hivatkozhat önmagára párként', () => {
    expect(() =>
      sqlite
        .prepare(`INSERT INTO delivery_notes (id, type, linked_note_id) VALUES ('jegy-1', 'cmr', 'jegy-1')`)
        .run()
    ).toThrow(/CHECK/i)
  })

  it('a pár kölcsönösen hivatkozhat egymásra, és a mennyiség MINDKÉT jegybe bekerül', () => {
    const shipped = JSON.stringify({ 'rendeles-1': { qtyPc: 10, boxes: 1, pallets: 0, grossWeightKg: 12.5 } })
    sqlite
      .prepare(
        `INSERT INTO delivery_notes (id, type, shipped_quantities) VALUES ('cmr-1', 'cmr', ?), ('szl-1', 'delivery', ?)`
      )
      .run(shipped, shipped)
    sqlite.prepare(`UPDATE delivery_notes SET linked_note_id = 'szl-1' WHERE id = 'cmr-1'`).run()
    sqlite.prepare(`UPDATE delivery_notes SET linked_note_id = 'cmr-1' WHERE id = 'szl-1'`).run()

    const rows = sqlite
      .prepare(`SELECT id, linked_note_id, shipped_quantities FROM delivery_notes ORDER BY id`)
      .all() as Array<{ id: string; linked_note_id: string; shipped_quantities: string }>

    expect(rows).toEqual([
      { id: 'cmr-1', linked_note_id: 'szl-1', shipped_quantities: shipped },
      { id: 'szl-1', linked_note_id: 'cmr-1', shipped_quantities: shipped },
    ])
  })
})

describe('orders — nincs árva rendelés', () => {
  const insertOrder = (customerId: string, productId: string): void => {
    sqlite
      .prepare(
        `INSERT INTO orders (id, customer_id, customer_name_snapshot, product_id, product_name)
         VALUES ('rendeles-1', ?, 'Teszt Kft.', ?, 'Fedél')`
      )
      .run(customerId, productId)
  }

  it('ismeretlen vevőre nem menthető rendelés', () => {
    const { productId } = seedCustomerAndProduct(sqlite)

    expect(() => insertOrder('nincs-ilyen-vevo', productId)).toThrow(/FOREIGN KEY/i)
  })

  it('ismeretlen termékre sem menthető rendelés', () => {
    const { customerId } = seedCustomerAndProduct(sqlite)

    expect(() => insertOrder(customerId, 'nincs-ilyen-termek')).toThrow(/FOREIGN KEY/i)
  })

  it('létező vevő + termék mellett viszont menthető', () => {
    const { customerId, productId } = seedCustomerAndProduct(sqlite)

    expect(() => insertOrder(customerId, productId)).not.toThrow()
  })

  it('ismeretlen státuszt a CHECK is elutasít, nem íródik át némán Felvéve-re', () => {
    const { customerId, productId } = seedCustomerAndProduct(sqlite)

    expect(() =>
      sqlite
        .prepare(
          `INSERT INTO orders (id, customer_id, product_id, status)
           VALUES ('rendeles-2', ?, ?, 'Nincs ilyen státusz')`
        )
        .run(customerId, productId)
    ).toThrow(/CHECK/i)
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/db/migrations.test.ts`
Elvárt: BUKÁS — a modul még nem létezik.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/db-sema-teljes/apps/api/src/db/schema.ts`](blocks/db-sema-teljes/apps/api/src/db/schema.ts) (47 KB, 29 tábla) és a két migrációs fájlt.

A tisztítási döntések, amiket a séma megvalósít (spec 3.1–3.5):

| Döntés | Mit jelent |
|---|---|
| `employees`, `customer_sequences` **törölve** | 0 sor mindkettőben; a sorszám szerver-oldali |
| `machines.repairs` + `machine_maintenance` **egyesítve** | ugyanaz a fogalom volt két helyen |
| `document_templates` + `template_bindings` | két sablontábla és öt hozzárendelési hely helyett |
| `customer_id` FK + `customer_name_snapshot` | a névoszlop helyett; az átnevezés így egy sort érint |
| valódi `real`/`integer` + `*_raw` | a `" kg"` utótag és a vesszős tizedes nem tűnhet el némán |
| `delivery_notes.linked_note_id` | a CMR és a párja együtt él vagy együtt törlődik |

**39. döntés:** a `USER_ROLES` és a `PUNCH_SOURCES` EGYETLEN forrása ez a fájl. Az `authPlugin.ts` `export type UserRole = (typeof USER_ROLES)[number]`-ra vált, kézzel írt union nélkül.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/db/migrations.test.ts`
Elvárt: ZÖLD — mind a 29 tábla létrejön, a `template_bindings` UNIQUE-ja fog, és az `orders.customer_id` FK megakadályozza az árva rendelést.

- [ ] **Commit**

```bash
git add apps/api/src/db/schema.ts apps/api/src/db/migrations apps/api/src/db/migrations.test.ts packages/contracts
git commit -m "séma: a teljes 29 táblás modell a tisztítási döntésekkel"
```

---

### 2. feladat: Audit — a kemény invariáns

Ez a rendszer legfontosabb keresztmetsző szabálya: **ha nem tudunk auditálni, adatot sem írunk.** A v3.5.1-ben az audit-hiba egy `console.error` volt a sikeres `201` mellett.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/auditService.ts`, `apps/api/src/lib/auditLabels.ts`, `apps/api/src/routes/auditLog.ts`
- Teszt: `apps/api/src/lib/auditService.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/auditService.test.ts`:

```ts
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppError } from './errors.js'
import { type AuditActor, diffChanges, recordAudit } from './auditService.js'

const AUDIT_DDL = `
  CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    changes TEXT,
    notes TEXT,
    user_id TEXT,
    user_name TEXT NOT NULL DEFAULT '',
    request_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE termekek (id TEXT PRIMARY KEY, nev TEXT NOT NULL);
`

const ACTOR: AuditActor = { userId: 'u1', userName: 'Teszt Elek', requestId: 'req-1' }

let sqlite: Database.Database

beforeEach(() => {
  sqlite = new Database(':memory:')
  sqlite.exec(AUDIT_DDL)
})

afterEach(() => {
  sqlite.close()
})

function auditCount(): number {
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as { n: number }).n
}

function termekCount(): number {
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM termekek').get() as { n: number }).n
}

describe('recordAudit', () => {
  it('bejegyzést ír, és visszaadja az azonosítót', () => {
    const id = recordAudit(
      { entityType: 'product', entityId: 'p1', entityName: 'Fedél', action: 'create', actor: ACTOR },
      sqlite,
    )

    expect(id).not.toBeNull()
    const row = sqlite.prepare('SELECT * FROM audit_log WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    expect(row.entity_type).toBe('product')
    expect(row.user_name).toBe('Teszt Elek')
    expect(row.request_id).toBe('req-1')
  })

  it('üres `update`-nél NEM logol', () => {
    expect(recordAudit({ entityType: 'product', entityId: 'p1', action: 'update', actor: ACTOR }, sqlite)).toBeNull()
    expect(recordAudit({ entityType: 'product', entityId: 'p1', action: 'update', changes: [], actor: ACTOR }, sqlite)).toBeNull()
    expect(auditCount()).toBe(0)
  })

  it('tartalmas `update`-nél logol, és a változásokat JSON-ként tárolja', () => {
    const changes = diffChanges('product', { productName: 'Régi' }, { productName: 'Új' })
    recordAudit({ entityType: 'product', entityId: 'p1', action: 'update', changes, actor: ACTOR }, sqlite)

    const row = sqlite.prepare('SELECT changes FROM audit_log').get() as { changes: string }
    expect(JSON.parse(row.changes)).toEqual([
      { field: 'productName', label: 'Termék', before: 'Régi', after: 'Új' },
    ])
  })

  /**
   * A KEMÉNY INVARIÁNS: ha nem tudunk auditálni, adatot sem írunk.
   * A v3.5.1-ben ez a helyzet `console.error`-t adott a sikeres 201 mellett.
   */
  it('az audit-írás hibája VISSZAGÖRGETI a fő műveletet', () => {
    sqlite.exec('DROP TABLE audit_log')

    const tx = sqlite.transaction(() => {
      sqlite.prepare('INSERT INTO termekek (id, nev) VALUES (?, ?)').run('p1', 'Fedél')
      recordAudit({ entityType: 'product', entityId: 'p1', action: 'create', actor: ACTOR }, sqlite)
    })

    expect(() => tx.immediate()).toThrow(AppError)
    expect(termekCount()).toBe(0)
  })

  it('a sikeres audit-írás mellett a fő művelet is megmarad', () => {
    const tx = sqlite.transaction(() => {
      sqlite.prepare('INSERT INTO termekek (id, nev) VALUES (?, ?)').run('p1', 'Fedél')
      recordAudit({ entityType: 'product', entityId: 'p1', action: 'create', actor: ACTOR }, sqlite)
    })
    tx.immediate()

    expect(termekCount()).toBe(1)
    expect(auditCount()).toBe(1)
  })
})

describe('diffChanges', () => {
  it('kihagyja az id/createdAt/updatedAt mezőket', () => {
    const changes = diffChanges(
      'product',
      { id: 'a', updatedAt: '1', createdAt: '1', nestCount: 2 },
      { id: 'b', updatedAt: '2', createdAt: '2', nestCount: 4 },
    )
    expect(changes.map((c) => c.field)).toEqual(['nestCount'])
    expect(changes[0]?.label).toBe('Fészekszám')
  })

  it('a szám és a szöveg alakú ugyanaz nem változás', () => {
    expect(diffChanges('product', { nestCount: 2 }, { nestCount: '2' })).toEqual([])
  })

  it('a hiányzó értéket „—" jelöli', () => {
    const [change] = diffChanges('customer', { city: 'Győr' }, { city: null })
    expect(change).toEqual({ field: 'city', label: 'Város', before: 'Győr', after: '—' })
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/auditService.test.ts`
Elvárt: BUKÁS — a modul még nem létezik.

- [ ] **3. lépés: valósítsd meg**

Másold be: [`blocks/audit-lomtar-sorszam/apps/api/src/lib/auditService.ts`](blocks/audit-lomtar-sorszam/apps/api/src/lib/auditService.ts) és [`auditLabels.ts`](blocks/audit-lomtar-sorszam/apps/api/src/lib/auditLabels.ts).

Amire figyelj:
- A `recordAudit` **dob**, és a hívó ugyanabban a better-sqlite3 tranzakcióban futtatja a mutációval. Így az audit-hiba visszagörgeti a fő műveletet.
- `action === 'update'` üres `changes`-szel → **nem** logol.
- A magyar címkék a **szerveren** élnek. A v3.5.1-ben a kliensen voltak, ezért aki régebbi bundle-t futtatott, más címkét látott ugyanarra a mezőre.
- Az `ENTITY_LABELS` teljes `Record`, nem `Partial`: új entitás felvétele **fordítási hibát** ad, nem néma `String(x)` visszaesést.

**41. döntés:** a `POST /audit-log/prune` végpont **törlendő**. Senki nem kérte, nincs mögötte méretprobléma (SQLite-ban a napló évekig elfér), viszont van mögötte egy admin-gomb, ami visszafordíthatatlanul megsemmisíti a rendszer nyomvonalát.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/auditService.test.ts`
Elvárt: ZÖLD — külön keresd meg azt az esetet, ahol az audit-hiba visszagörgeti a mutációt.

- [ ] **Commit**

```bash
git add apps/api/src/lib/auditService.ts apps/api/src/lib/auditLabels.ts apps/api/src/routes/auditLog.ts apps/api/src/lib/auditService.test.ts
git commit -m "audit: szerveroldali napló magyar címkékkel, a mutációval közös tranzakcióban"
```

---

### 3. feladat: Lomtár és sorszám-foglalás

**Fájlok:**
- Létrehoz: `apps/api/src/lib/trashService.ts`, `apps/api/src/routes/trash.ts`, `apps/api/src/lib/sequenceService.ts`
- Teszt: `apps/api/src/lib/trashService.test.ts`, `apps/api/src/lib/sequenceService.test.ts`

- [ ] **1. lépés: írd meg a lomtár bukó tesztjét**

`apps/api/src/lib/trashService.test.ts`:

```ts
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IntegrityError } from './errors.js'
import type { AuditActor } from './auditService.js'
import {
  listTrash,
  moveToTrash,
  purgeExpiredTrash,
  purgeTrashItem,
  registerTrashable,
  resetTrashRegistry,
  restoreFromTrash,
} from './trashService.js'

const DDL = `
  CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    changes TEXT,
    notes TEXT,
    user_id TEXT,
    user_name TEXT NOT NULL DEFAULT '',
    request_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE trash (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_name TEXT NOT NULL DEFAULT '',
    payload TEXT NOT NULL,
    deleted_by TEXT,
    deleted_by_name TEXT NOT NULL DEFAULT '',
    deleted_at TEXT NOT NULL
  );
  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    product_name TEXT NOT NULL,
    nest_count INTEGER NOT NULL DEFAULT 1
  );
`

const ACTOR: AuditActor = { userId: 'u1', userName: 'Teszt Elek', requestId: 'req-1' }

let sqlite: Database.Database

function seedProduct(id: string, name = 'Fedél'): void {
  sqlite.prepare('INSERT INTO products (id, product_name, nest_count) VALUES (?, ?, ?)').run(id, name, 4)
}

function productCount(): number {
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM products').get() as { n: number }).n
}

function auditActions(): string[] {
  return (
    sqlite.prepare('SELECT action FROM audit_log ORDER BY created_at, rowid').all() as Array<{
      action: string
    }>
  ).map((r) => r.action)
}

beforeEach(() => {
  sqlite = new Database(':memory:')
  sqlite.exec(DDL)
  resetTrashRegistry()
  registerTrashable('product', { table: 'products', nameColumn: 'product_name' })
})

afterEach(() => {
  sqlite.close()
  resetTrashRegistry()
})

describe('registerTrashable', () => {
  it('elutasítja a nem azonosító alakú tábla- és oszlopnevet', () => {
    expect(() => registerTrashable('order', { table: 'orders; DROP TABLE users', nameColumn: 'id' })).toThrow()
    expect(() => registerTrashable('order', { table: 'orders', nameColumn: 'a b' })).toThrow()
  })
})

describe('moveToTrash', () => {
  it('egy tranzakcióban törli a sort, lomtárba teszi és auditálja', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    expect(productCount()).toBe(0)
    expect(item.entityName).toBe('Fedél')
    expect(item.entityLabel).toBe('Termék')
    expect(listTrash({}, sqlite).total).toBe(1)
    expect(auditActions()).toEqual(['delete'])
  })

  it('nem létező elemre NOT_FOUND, és semmit nem ír', () => {
    expect(() => moveToTrash({ entityType: 'product', entityId: 'nincs', actor: ACTOR }, sqlite)).toThrow()
    expect(listTrash({}, sqlite).total).toBe(0)
    expect(auditActions()).toEqual([])
  })

  it('a lomtár-lista NEM adja ki a payloadot', () => {
    seedProduct('p1')
    moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    const [item] = listTrash({}, sqlite).items
    expect(item).toBeDefined()
    expect(Object.keys(item as object)).not.toContain('payload')
  })
})

describe('restoreFromTrash', () => {
  it('visszateszi a sort minden oszlopával, és `restore`-t auditál', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    const result = restoreFromTrash(item.id, ACTOR, sqlite)

    expect(result.ok).toBe(true)
    const row = sqlite.prepare('SELECT * FROM products WHERE id = ?').get('p1') as Record<string, unknown>
    expect(row).toEqual({ id: 'p1', product_name: 'Fedél', nest_count: 4 })
    expect(listTrash({}, sqlite).total).toBe(0)
    expect(auditActions()).toEqual(['delete', 'restore'])
  })

  it('ismeretlen lomtár-azonosítóra `not-found`', () => {
    expect(restoreFromTrash('nincs-ilyen', ACTOR, sqlite)).toEqual({ ok: false, reason: 'not-found' })
  })

  it('nem regisztrált entitástípusra `unknown-type`', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)
    resetTrashRegistry()

    expect(restoreFromTrash(item.id, ACTOR, sqlite)).toEqual({ ok: false, reason: 'unknown-type' })
  })

  /** A kötelező eset: az eredeti id közben ÚJRA létezik. */
  it('`conflict`, ha az eredeti azonosító időközben újra létrejött', () => {
    seedProduct('p1', 'Fedél')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)
    seedProduct('p1', 'Másik fedél')

    expect(restoreFromTrash(item.id, ACTOR, sqlite)).toEqual({ ok: false, reason: 'conflict' })

    // Az ütközés SEMMIT nem írt felül és semmit nem törölt.
    const row = sqlite.prepare('SELECT product_name FROM products WHERE id = ?').get('p1') as {
      product_name: string
    }
    expect(row.product_name).toBe('Másik fedél')
    expect(listTrash({}, sqlite).total).toBe(1)
    expect(auditActions()).toEqual(['delete'])
  })

  it('sérült payloadra INTEGRITY hibát dob', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)
    sqlite.prepare('UPDATE trash SET payload = ? WHERE id = ?').run('{nem json', item.id)

    expect(() => restoreFromTrash(item.id, ACTOR, sqlite)).toThrow(IntegrityError)
  })
})

describe('purgeTrashItem', () => {
  it('véglegesen töröl, és a `trash` entitásra auditál', () => {
    seedProduct('p1')
    const item = moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    expect(purgeTrashItem(item.id, ACTOR, sqlite)).toBe(true)
    expect(listTrash({}, sqlite).total).toBe(0)

    const last = sqlite
      .prepare('SELECT entity_type, entity_name FROM audit_log ORDER BY rowid DESC LIMIT 1')
      .get() as { entity_type: string; entity_name: string }
    expect(last.entity_type).toBe('trash')
    expect(last.entity_name).toBe('Termék — Fedél')
  })

  it('nem létező elemre `false`, audit nélkül', () => {
    expect(purgeTrashItem('nincs', ACTOR, sqlite)).toBe(false)
    expect(auditActions()).toEqual([])
  })
})

describe('purgeExpiredTrash', () => {
  it('csak a megőrzési ablaknál régebbi elemeket törli, és auditálja', () => {
    seedProduct('regi', 'Régi')
    seedProduct('uj', 'Új')
    const regi = moveToTrash({ entityType: 'product', entityId: 'regi', actor: ACTOR }, sqlite)
    moveToTrash({ entityType: 'product', entityId: 'uj', actor: ACTOR }, sqlite)

    const negyvenNapja = new Date(Date.now() - 40 * 86_400_000).toISOString()
    sqlite.prepare('UPDATE trash SET deleted_at = ? WHERE id = ?').run(negyvenNapja, regi.id)

    expect(purgeExpiredTrash(30, ACTOR, sqlite)).toBe(1)
    expect(listTrash({}, sqlite).items.map((i) => i.entityId)).toEqual(['uj'])
    expect(auditActions()).toEqual(['delete', 'delete', 'delete'])
  })

  it('nincs lejárt elem → 0, és nem születik audit-bejegyzés', () => {
    seedProduct('p1')
    moveToTrash({ entityType: 'product', entityId: 'p1', actor: ACTOR }, sqlite)

    expect(purgeExpiredTrash(30, ACTOR, sqlite)).toBe(0)
    expect(auditActions()).toEqual(['delete'])
  })
})
```

- [ ] **2. lépés: írd meg a sorszám bukó tesztjét**

`apps/api/src/lib/sequenceService.test.ts`:

```ts
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { allocateSequence, formatSequence } from './sequenceService.js'

const DDL = `
  CREATE TABLE document_sequences (
    kind TEXT PRIMARY KEY,
    next INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );
`

let root: string
let file: string

function open(): Database.Database {
  const conn = new Database(file)
  conn.pragma('journal_mode = WAL')
  conn.pragma('busy_timeout = 5000')
  return conn
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'pp-seq-'))
  file = path.join(root, 'teszt.sqlite')
  const setup = open()
  setup.exec(DDL)
  setup.close()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('formatSequence', () => {
  it('négy számjegyre tölt, előtaggal', () => {
    expect(formatSequence('delivery', 1)).toBe('SZL0001')
    expect(formatSequence('cmr', 42)).toBe('CMR0042')
  })

  it('nem csonkol a tízezredik jegynél', () => {
    expect(formatSequence('delivery', 10_000)).toBe('SZL10000')
  })
})

describe('allocateSequence', () => {
  it('1-től indul és egyesével lép, fajtánként külön', () => {
    const conn = open()
    expect(allocateSequence('delivery', conn)).toBe('SZL0001')
    expect(allocateSequence('delivery', conn)).toBe('SZL0002')
    expect(allocateSequence('cmr', conn)).toBe('CMR0001')
    expect(allocateSequence('delivery', conn)).toBe('SZL0003')
    conn.close()
  })

  /**
   * A v3.5.1 hibája: a kliens a maximumból számolt, két gép egyidejű exportja
   * ugyanazt a számot adta. Itt KÉT külön kapcsolat (= két folyamat) foglal
   * váltakozva ugyanabból a fájlból — egyetlen szám sem ismétlődhet.
   */
  it('két párhuzamos foglaló nem ad azonos számot', () => {
    const a = open()
    const b = open()
    const kiosztott: string[] = []

    for (let i = 0; i < 50; i++) {
      kiosztott.push(allocateSequence('delivery', a))
      kiosztott.push(allocateSequence('delivery', b))
    }

    a.close()
    b.close()

    expect(new Set(kiosztott).size).toBe(100)
    expect(kiosztott[0]).toBe('SZL0001')
    expect(kiosztott[99]).toBe('SZL0100')
  })

  it('a hívó tranzakciójának visszagörgetésekor a sorszám sem használódik el', () => {
    const conn = open()
    expect(allocateSequence('delivery', conn)).toBe('SZL0001')

    const tx = conn.transaction(() => {
      allocateSequence('delivery', conn)
      throw new Error('a fő művelet elbukott')
    })
    expect(() => tx.immediate()).toThrow('a fő művelet elbukott')

    expect(allocateSequence('delivery', conn)).toBe('SZL0002')
    conn.close()
  })
})
```

- [ ] **3. lépés: futtasd, és győződj meg róla, hogy buknak**

Futtasd: `npx vitest run apps/api/src/lib/trashService.test.ts apps/api/src/lib/sequenceService.test.ts`
Elvárt: BUKÁS.

- [ ] **4. lépés: valósítsd meg**

Másold be: [`trashService.ts`](blocks/audit-lomtar-sorszam/apps/api/src/lib/trashService.ts), [`routes/trash.ts`](blocks/audit-lomtar-sorszam/apps/api/src/routes/trash.ts), [`sequenceService.ts`](blocks/audit-lomtar-sorszam/apps/api/src/lib/sequenceService.ts).

A lomtár: a törlés és a lomtárba tétel **egy tranzakcióban**. A visszaállítás négy kimenetele: `not-found`, `unknown-type`, `conflict` (az eredeti id közben újra létezik), vagy siker. A 30 napos ürítés auditált, és kiírja: `[trash] N rekord véglegesen törölve (>30 nap)`.

A sorszám: egyetlen atomi `UPDATE … RETURNING next - 1` IMMEDIATE tranzakcióban. Ez váltja ki a v3.5.1 kliensoldali `max+1` számolását, ami két egyidejű exportnál **ugyanazt a számot** adta.

- [ ] **5. lépés: futtasd, és győződj meg róla, hogy átmennek**

Futtasd: `npx vitest run apps/api/src/lib/trashService.test.ts apps/api/src/lib/sequenceService.test.ts`
Elvárt: ZÖLD — köztük az az eset, ahol két párhuzamos foglalás nem ad azonos számot.

- [ ] **Commit**

```bash
git add apps/api/src/lib/trashService.ts apps/api/src/routes/trash.ts apps/api/src/lib/sequenceService.ts apps/api/src/lib/trashService.test.ts apps/api/src/lib/sequenceService.test.ts
git commit -m "lomtár és sorszám: soft delete 30 napos ablakkal, tranzakciós sorszám-foglalás"
```

---

### 4. feladat: Optimista konkurencia — 428 és 409

A v3.5.1-ben a verziófejléc **feltételes** volt, tehát a védelem véletlenül kikapcsolható maradt, és a nem-409 hibák némán reloadoltak: a szerkesztés nyom nélkül visszaállt.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/concurrency.ts`
- Módosít: `apps/api/src/lib/errors.ts` (a `current` mező)
- Teszt: `apps/api/src/lib/concurrency.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/concurrency.test.ts`:

```ts
/**
 * A kötelező verzióellenőrzés tesztjei.
 *
 * Amit véd (a futtatási terv „Konkurencia" hibaosztálya):
 *  - hiányzó verzió-fejléc → 428, NEM last-write-wins;
 *  - két egyidejű PATCH közül a második 409-et kap, és megkapja a szerver
 *    aktuális rekordját is (ebből rajzolja a kliens a diff-dialógust).
 */
import { describe, expect, it, vi, type Mock } from 'vitest'
import type { FastifyRequest } from 'fastify'
import {
  assertVersionMatches,
  currentVersionOf,
  readVersionHeader,
  VERSION_HEADER,
} from './concurrency.js'

/** A teszt-kérés: csak az kell belőle, amit az ellenőrzés tényleg használ. */
function keres(version?: string): FastifyRequest {
  const headers: Record<string, string> = {}
  if (version !== undefined) headers[VERSION_HEADER] = version
  return {
    headers,
    url: '/api/v1/orders/o-1',
    method: 'PATCH',
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as unknown as FastifyRequest
}

/** A teszt-kérés napló-mockja, típushelyesen. */
function naploInfo(req: FastifyRequest): Mock {
  return req.log.info as unknown as Mock
}

const V1 = '2026-08-29T07:12:33.123Z'
const V2 = '2026-08-29T07:12:34.456Z'

describe('readVersionHeader', () => {
  it('hiányzó fejléc esetén 428-at dob (nem enged last-write-wins-t)', () => {
    expect.assertions(3)
    try {
      readVersionHeader(keres())
    } catch (err) {
      const e = err as { code: string; statusCode: number; message: string }
      expect(e.code).toBe('PRECONDITION_REQUIRED')
      expect(e.statusCode).toBe(428)
      expect(e.message).toContain(VERSION_HEADER)
    }
  })

  it('üres fejléc ugyanúgy 428', () => {
    expect(() => readVersionHeader(keres('   '))).toThrowError(
      expect.objectContaining({ statusCode: 428 }),
    )
  })

  it('másodperc-pontosságú HTTP-dátumot NEM fogad el (néma adatvesztés volna)', () => {
    expect(() => readVersionHeader(keres('Sat, 29 Aug 2026 07:12:33 GMT'))).toThrowError(
      expect.objectContaining({ statusCode: 428 }),
    )
  })

  it('ISO-8601 UTC időbélyeget elfogad', () => {
    expect(readVersionHeader(keres(V1))).toBe(V1)
    expect(readVersionHeader(keres(` ${V1} `))).toBe(V1)
  })
})

describe('currentVersionOf', () => {
  it('updatedAt nélküli rekordra 500-as belső hibát dob', () => {
    expect(() => currentVersionOf({ id: 'o-1' })).toThrowError(
      expect.objectContaining({ statusCode: 500 }),
    )
  })
})

describe('assertVersionMatches', () => {
  it('egyező verzióval átenged', () => {
    expect(() => assertVersionMatches(keres(V1), { id: 'o-1', updatedAt: V1 })).not.toThrow()
  })

  it('két egyidejű PATCH közül a második 409-et kap a szerver verziójával', () => {
    expect.assertions(5)

    // Mindkét gép UGYANAZT a rekordot töltötte le (V1), és mindkettő V1-re
    // hivatkozik a fejlécében.
    const elso = keres(V1)
    const masodik = keres(V1)

    let szerverRekord: Record<string, unknown> = { id: 'o-1', updatedAt: V1, mennyiseg: 10 }

    // Az első mentés átmegy, és felviszi a verziót V2-re.
    expect(() => assertVersionMatches(elso, szerverRekord)).not.toThrow()
    szerverRekord = { id: 'o-1', updatedAt: V2, mennyiseg: 25 }

    // A második ugyanarról a V1-ről indulna — ez az elveszett módosítás esete.
    try {
      assertVersionMatches(masodik, szerverRekord)
    } catch (err) {
      const e = err as { code: string; statusCode: number; current: unknown }
      expect(e.code).toBe('CONFLICT')
      expect(e.statusCode).toBe(409)
      // A kliens ebből rajzolja a két verzió különbségét mutató dialógust.
      expect(e.current).toEqual(szerverRekord)
    }

    // A 409 INFO szinten naplózódik: sok ütközés munkaszervezési jel.
    expect(naploInfo(masodik)).toHaveBeenCalledTimes(1)
  })

  it('ütközéskor a kliensnek a REDAKTÁLT nézet megy ki, nem a nyers sor', () => {
    expect.assertions(1)
    const nyers = { id: 'u-1', updatedAt: V2, pinHash: 'titok' }
    const nezet = { id: 'u-1', updatedAt: V2 }
    try {
      assertVersionMatches(keres(V1), nyers, nezet)
    } catch (err) {
      expect((err as { current: unknown }).current).toEqual(nezet)
    }
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/concurrency.test.ts`
Elvárt: BUKÁS — a modul még nem létezik.

- [ ] **3. lépés: valósítsd meg**

Másold be: [`blocks/konkurencia-sse/apps/api/src/lib/concurrency.ts`](blocks/konkurencia-sse/apps/api/src/lib/concurrency.ts).

**2. döntés:** hiányzó vagy érvénytelen `x-if-unmodified-since` → **`428`** (`PRECONDITION_REQUIRED`), tényleges ütközés → **`409`**. A `PRECONDITION → 412` marad az üzleti előfeltételekre.

**25. döntés — egy pontosan behatárolt bővítés:** a 409 válaszának vinnie kell a szerver aktuális rekordját, különben a két verzió különbségét mutató dialógus nem tud mit mutatni. Ezért:
1. `errors.ts` — `AppErrorOptions.current?: unknown`, és a `toEnvelope` kiírja.
2. `apiFetch.ts` (3. terv) — az `ApiError` kiolvassa ugyanezt.

A boríték továbbra is **egy** forrásból származik; csak egy mezővel bővül.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/concurrency.test.ts`
Elvárt: ZÖLD — hiányzó fejléc 428-at ad, nem last-write-wins-t.

- [ ] **Commit**

```bash
git add apps/api/src/lib/concurrency.ts apps/api/src/lib/errors.ts apps/api/src/lib/concurrency.test.ts
git commit -m "konkurencia: kötelező verzióellenőrzés 428-cal és 409-cel"
```

---

### 5. feladat: SSE — resource-onkénti eseménytípusok

A v3.5.1-ben a `delivery-notes`, a `saved-templates` és a `label-templates` mind az `order` eseményre iratkozott fel. Ezért minden rendelés-mentés újratöltötte a sablonlistákat, egy másik gépen kiállított szállítólevél viszont nem feltétlenül frissült.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/sseBroadcaster.ts`, `apps/api/src/routes/events.ts`
- Teszt: `apps/api/src/lib/sseBroadcaster.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/lib/sseBroadcaster.test.ts`:

```ts
/**
 * Az SSE-kiadó tesztjei.
 *
 * A megerősített v3.5.1-hiba: a kiadó az AUDIT-entitás nevét küldte
 * (`deliveryNote`), a kliens viszont a resource nevére (`delivery-notes`)
 * iratkozott fel — ezért a szállítólevél-lista NEM frissült, a sablonlisták
 * viszont MINDEN rendelés-mentésnél újratöltődtek. Itt egyetlen névtér van, és
 * a rossz alakú név nem megy át némán.
 */
import { describe, expect, it, vi } from 'vitest'
import { broadcast, formatSseFrame, subscribe, subscriberCount } from './sseBroadcaster.js'

describe('broadcast', () => {
  it('az esemény típusa a resource neve (nem az audit-entitásé)', () => {
    const kapott = vi.fn()
    const leiratkozas = subscribe(kapott)

    const esemeny = broadcast('delivery-notes', 'create', 'sz-1')

    expect(esemeny.type).toBe('delivery-notes')
    expect(esemeny.action).toBe('create')
    expect(esemeny.id).toBe('sz-1')
    expect(kapott).toHaveBeenCalledWith(esemeny)

    leiratkozas()
  })

  it('az audit-entitás nevét (camelCase) elutasítja', () => {
    // Ez a sor a v3-hiba: `broadcast(auditEntity, ...)`. Fejlesztéskor
    // azonnal kibukik, nem hónapokkal később, hiányzó frissítésként.
    expect(() => broadcast('deliveryNote', 'update', 'sz-1')).toThrow(TypeError)
    expect(() => broadcast('', 'update', 'sz-1')).toThrow(TypeError)
    expect(() => broadcast('Orders', 'update', 'o-1')).toThrow(TypeError)
  })

  it('leiratkozás után nem kap többet', () => {
    const kapott = vi.fn()
    const leiratkozas = subscribe(kapott)
    const elotte = subscriberCount()

    leiratkozas()
    expect(subscriberCount()).toBe(elotte - 1)

    broadcast('orders', 'delete', 'o-9')
    expect(kapott).not.toHaveBeenCalled()
  })
})

describe('formatSseFrame', () => {
  it('nincs `event:` sor — minden esemény az alapértelmezett típusban megy', () => {
    const keret = formatSseFrame({
      type: 'orders',
      action: 'update',
      id: 'o-1',
      ts: '2026-08-29T07:12:33.123Z',
    })

    expect(keret).toBe(
      'data: {"type":"orders","action":"update","id":"o-1","ts":"2026-08-29T07:12:33.123Z"}\n\n',
    )
    expect(keret).not.toContain('event:')
    // A dupla sortörés zárja a keretet — enélkül a böngésző nem továbbítja.
    expect(keret.endsWith('\n\n')).toBe(true)
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/sseBroadcaster.test.ts`
Elvárt: BUKÁS — a modul még nem létezik.

- [ ] **3. lépés: valósítsd meg**

Másold be: [`sseBroadcaster.ts`](blocks/konkurencia-sse/apps/api/src/lib/sseBroadcaster.ts) és [`routes/events.ts`](blocks/konkurencia-sse/apps/api/src/routes/events.ts).

**A szabály:** minden resource a **saját** esemény-típusát adja ki, és a típusnév **azonos a resource nevével**. Ugyanez a név lesz az URL-szegmens és a kliens query-kulcsa (`keys.resource(r) = [r]`) — ez a három-az-egyben azonosítás szünteti meg a v3.5.1 elcsúszását.

**43. döntés:** a `broadcast` mindig a tranzakción **kívül**, a sikeres commit **után** hívandó. Egy visszagörgetett tranzakcióról nem szabad eseményt kiadni.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/sseBroadcaster.test.ts`
Elvárt: ZÖLD — az esemény típusa a resource nevével egyezik.

- [ ] **Commit**

```bash
git add apps/api/src/lib/sseBroadcaster.ts apps/api/src/routes/events.ts apps/api/src/lib/sseBroadcaster.test.ts
git commit -m "SSE: resource-onkénti eseménytípusok egyetlen kapcsolaton"
```

---

### 6. feladat: CRUD-gyár — ahol a keresztmetsző szabályok találkoznak

Ez az a fájl, ami miatt a többi szabály nem a hívóhely fegyelmén múlik. Minden mutáció itt auditál, tesz lomtárba, ellenőriz verziót és ad ki eseményt.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/crudFactory.ts`
- Létrehoz: `apps/api/src/routes/customers.ts`, `products.ts`, `orders.ts` (az első tényleges hívók)
- Teszt: `apps/api/src/lib/crudFactory.test.ts` (írd meg — ld. lent)

- [ ] **1. lépés: írd meg a végpont-szintű bukó tesztet**

A 14. rés kifejezetten ezt hiányolja: a `concurrency.test.ts` a *függvényt* méri, de nincs teszt, ami **HTTP-szinten** bizonyítaná a 428/409 párt. Írd meg `apps/api/src/lib/crudFactory.test.ts` néven:

```ts
import { describe, expect, it, beforeEach } from 'vitest'
import { buildTestApp, seedCustomer } from '../test/helpers.js'

describe('crudFactory — kötelező verzióellenőrzés HTTP-szinten', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>

  beforeEach(async () => { app = await buildTestApp() })

  it('verziófejléc nélküli PATCH 428-at ad, nem írja felül a rekordot', async () => {
    const { id, name } = await seedCustomer(app, { name: 'Eredeti Kft.' })
    const res = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      payload: { name: 'Felülírt Kft.' },
    })
    expect(res.statusCode).toBe(428)
    expect(res.json().error.code).toBe('PRECONDITION_REQUIRED')

    const after = await app.inject({ method: 'GET', url: `/api/v1/customers/${id}` })
    expect(after.json().name).toBe(name)   // a rekord ÉRINTETLEN
  })

  it('elavult verzióval küldött PATCH 409-et ad, és visszaadja a szerver verzióját', async () => {
    const { id, updatedAt } = await seedCustomer(app, { name: 'Eredeti Kft.' })

    const elso = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },
      payload: { name: 'Első módosítás' },
    })
    expect(elso.statusCode).toBe(200)

    const masodik = await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },   // ugyanaz az ELAVULT verzió
      payload: { name: 'Második módosítás' },
    })
    expect(masodik.statusCode).toBe(409)
    expect(masodik.json().error.code).toBe('CONFLICT')
    expect(masodik.json().error.current.name).toBe('Első módosítás')
  })

  it('minden sikeres mutáció auditál', async () => {
    const { id, updatedAt } = await seedCustomer(app, { name: 'Eredeti Kft.' })
    await app.inject({
      method: 'PATCH', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },
      payload: { name: 'Módosított Kft.' },
    })
    const naplo = await app.inject({
      method: 'GET', url: `/api/v1/audit-log?entityType=customer&entityId=${id}`,
    })
    const sorok = naplo.json().items
    expect(sorok).toHaveLength(2)                      // létrehozás + módosítás
    expect(sorok[0].action).toBe('update')
    expect(sorok[0].changes).toContainEqual(
      expect.objectContaining({ field: 'name', before: 'Eredeti Kft.', after: 'Módosított Kft.' }),
    )
  })

  it('a törlés lomtárba tesz, nem semmisít meg', async () => {
    const { id, updatedAt } = await seedCustomer(app, { name: 'Törlendő Kft.' })
    const res = await app.inject({
      method: 'DELETE', url: `/api/v1/customers/${id}`,
      headers: { 'x-if-unmodified-since': updatedAt },
    })
    expect(res.statusCode).toBe(204)

    const lomtar = await app.inject({ method: 'GET', url: '/api/v1/trash' })
    expect(lomtar.json().items).toContainEqual(
      expect.objectContaining({ entityType: 'customer', entityId: id, entityName: 'Törlendő Kft.' }),
    )
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/lib/crudFactory.test.ts`
Elvárt: BUKÁS — nincs `crudFactory`, nincs `customers` route.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`blocks/konkurencia-sse/apps/api/src/lib/crudFactory.ts`](blocks/konkurencia-sse/apps/api/src/lib/crudFactory.ts) (15,6 KB).

**42. döntés — egy hibakezelési stílus:** a route-ok `schema.parse(req.body)`-t hívnak, és a dobott Zod-hibát a **központi** `setErrorHandler` fordítja borítékká. A `safeParse`-blokkok és a duplikált mezőhiba-építők törlendők. Az 1. döntés kifejezetten egyetlen normalizálási pontot ír elő.

**43. döntés:** a `UserRole` a sémából jön (`(typeof USER_ROLES)[number]`), nem az `authPlugin` kézzel írt uniójából.

A 3. rés miatt a gyárnak **tényleges hívói** is kellenek — enélkül a lista-, verzió- és SSE-viselkedés csak elméletben létezik. Kezdd hárommal: `customers`, `products`, `orders`.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/lib/crudFactory.test.ts`
Elvárt: ZÖLD — mind a négy eset.

- [ ] **Commit**

```bash
git add apps/api/src/lib/crudFactory.ts apps/api/src/routes/customers.ts apps/api/src/routes/products.ts apps/api/src/routes/orders.ts apps/api/src/lib/crudFactory.test.ts
git commit -m "CRUD-gyár: audit, lomtár, verzióellenőrzés és SSE egy helyen"
```

---

### 7. feladat: PDF-motor — szerveroldali sablon-kitöltéssel

A v3.5.1-ben a hiányzó Chromium ENOENT-500 volt a szerveren és néma `return false` a kliensen. A sablon-kitöltés pedig a kliensen történt, ezért gépenként más sablonnal nyomtatott.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/pdfEngine.ts`, `apps/api/src/routes/pdf.ts`
- Teszt: `apps/api/src/routes/pdf.test.ts`

- [ ] **1. lépés: írd meg a bukó tesztet**

`apps/api/src/routes/pdf.test.ts`:

```ts
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'

const workDir = mkdtempSync(path.join(tmpdir(), 'pp-pdf-'))
/** Közönséges FÁJL — az alá eső archívum-mappa létrehozása ENOTDIR-rel bukik. */
const blocker = path.join(workDir, 'blokkolo')
writeFileSync(blocker, 'nem mappa')

const state = vi.hoisted(() => ({
  pdfEngine: 'chromium' as 'chromium' | 'off',
  pdfChromiumPath: '/hamis/chrome' as string | null,
  pdfArchiveDir: null as string | null,
}))

vi.mock('../config.js', () => ({
  config: {
    get pdfEngine() {
      return state.pdfEngine
    },
    get pdfChromiumPath() {
      return state.pdfChromiumPath
    },
    get pdfArchiveDir() {
      return state.pdfArchiveDir
    },
    degraded: { pdf: 'Nem található Chromium (PDF_ENGINE=auto → off)' },
  },
}))

// A guard viselkedése itt nem tárgy: a route-ot hitelesített kérésként nézzük.
vi.mock('../lib/authGuards.js', () => ({
  requireAuth: async () => {},
}))

vi.mock('puppeteer-core', () => ({
  default: {
    launch: async () => ({
      newPage: async () => ({
        emulateMediaType: async () => {},
        setContent: async () => {},
        // '%PDF' fejléc — ennyi elég, hogy a bájtok útját követni tudjuk.
        pdf: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      }),
      close: async () => {},
    }),
  },
}))

const { registerErrorHandler } = await import('../lib/errorHandler.js')
const { pdfRoutes, safePdfFilename } = await import('./pdf.js')

async function buildTestApp() {
  const app = Fastify({ logger: false })
  registerErrorHandler(app)
  await app.register(pdfRoutes, { prefix: '/api/v1' })
  await app.ready()
  return app
}

afterEach(() => {
  state.pdfEngine = 'chromium'
  state.pdfChromiumPath = '/hamis/chrome'
  state.pdfArchiveDir = null
})

describe('POST /api/v1/generate-pdf', () => {
  it("'off' módban 503-at ad a TELEPÍTŐ PARANCCSAL — nem ENOENT-500-at", async () => {
    state.pdfEngine = 'off'
    state.pdfChromiumPath = null
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<h1>Szia</h1>', filename: 'teszt.pdf' },
    })

    expect(res.statusCode).toBe(503)
    const body = res.json() as { error: { code: string; message: string; requestId: string } }
    expect(body.error.code).toBe('UNAVAILABLE')
    expect(body.error.message).toBe(
      'PDF-motor nincs beállítva ezen a gépen. Telepítés: npx @puppeteer/browsers install chrome@stable',
    )
    expect(body.error.requestId).toBeTruthy()
    await app.close()
  })

  it('az archiválás hibája NEM buktatja el a választ, de bekerül a warnings-ba', async () => {
    // Egy közönséges fájl ALÁ mutat: a mkdir garantáltan elszáll.
    state.pdfArchiveDir = path.join(blocker, 'archivum')
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<h1>Szia</h1>', filename: 'szallitolevel.pdf' },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json() as {
      filename: string
      sizeBytes: number
      pdfBase64: string
      warnings: string[]
    }
    // A PDF attól még visszament.
    expect(body.filename).toBe('szallitolevel.pdf')
    expect(Buffer.from(body.pdfBase64, 'base64').toString('latin1')).toBe('%PDF')
    expect(body.sizeBytes).toBe(4)
    // …de az archiválás hibája nem néma.
    expect(body.warnings).toHaveLength(1)
    expect(body.warnings[0]).toContain('Az archiválás sikertelen:')
    await app.close()
  })

  it('sikeres archiválásnál üres a warnings', async () => {
    state.pdfArchiveDir = path.join(workDir, 'archivum-ok')
    const app = await buildTestApp()

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<h1>Szia</h1>', filename: 'cimke.pdf' },
    })

    expect(res.statusCode).toBe(200)
    expect((res.json() as { warnings: string[] }).warnings).toEqual([])
    await app.close()
  })

  it('a fájlnévről leválik az útvonal, és mindig .pdf lesz belőle', async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { html: '<p>x</p>', filename: '../../etc/passwd' },
    })

    expect(res.statusCode).toBe(200)
    expect((res.json() as { filename: string }).filename).toBe('passwd.pdf')
    await app.close()
  })

  it('hiányzó html → 400 mezőnkénti hibával', async () => {
    const app = await buildTestApp()
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/generate-pdf',
      payload: { filename: 'x.pdf' },
    })

    expect(res.statusCode).toBe(400)
    const body = res.json() as { error: { code: string; fields?: Record<string, string> } }
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.fields?.html).toBeTruthy()
    await app.close()
  })
})

describe('safePdfFilename', () => {
  it('leválasztja az útvonalat, szűri a karaktereket, .pdf-re végződik', () => {
    expect(safePdfFilename('../../etc/passwd')).toBe('passwd.pdf')
    expect(safePdfFilename('/abs/út/SZL-0001.pdf')).toBe('SZL-0001.pdf')
    expect(safePdfFilename('árvíz;tűrő*tükör')).toBe('_rv_z_t_r__t_k_r.pdf')
    expect(safePdfFilename('.rejtett')).toBe('rejtett.pdf')
    expect(safePdfFilename('   ')).toBe('dokumentum.pdf')
  })
})
```

- [ ] **2. lépés: futtasd, és győződj meg róla, hogy bukik**

Futtasd: `npx vitest run apps/api/src/routes/pdf.test.ts`
Elvárt: BUKÁS — a modul még nem létezik.

- [ ] **3. lépés: valósítsd meg**

Vedd alapul: [`pdfEngine.ts`](blocks/pdf-mentes/apps/api/src/lib/pdfEngine.ts) és [`routes/pdf.ts`](blocks/pdf-mentes/apps/api/src/routes/pdf.ts).

**44. döntés — a bemenet változik.** A blokk `{ html, filename }`-t vár, vagyis a sablon-kitöltés a kliensen maradna. A spec 11. rése viszont szerveroldali kitöltést ír elő. Ezért a végpont bemenete **`{ kind, entityId }`** (opcionálisan `overrides`), a HTML a szerveren áll össze a feloldott sablonból (`template_bindings`: `customer` > `product` > `default`), és a szükséges sorszám **ugyanabban a tranzakcióban** foglalódik az `allocateSequence`-szel.

Ez oldja meg egyszerre a v3.5.1 három baját: a gépenként eltérő sablont, a kliensoldali `max+1` sorszámot, és azt, hogy a készültség-pipa attól függött, kinyílt-e egy böngészőablak.

Amire még figyelj:
- `PDF_ENGINE=off` → **`503`** a telepítő paranccsal a magyar üzenetben, nem 500 + stack.
- Path-traversal: `path.basename` + karakterszűrés + `.pdf`.
- Az archiválás hibája **nem** fatális a válaszra: a PDF visszamegy, és a válasz kap egy `warnings` tömböt. Nem néma.

- [ ] **4. lépés: futtasd, és győződj meg róla, hogy átmegy**

Futtasd: `npx vitest run apps/api/src/routes/pdf.test.ts`
Elvárt: ZÖLD — az archiválás hibája nem bukatja el a választ, de warnings-ba kerül.

- [ ] **Commit**

```bash
git add apps/api/src/lib/pdfEngine.ts apps/api/src/routes/pdf.ts apps/api/src/routes/pdf.test.ts
git commit -m "PDF: szerveroldali sablon-kitöltés, őszinte 503 hiányzó motornál"
```

---

### 8. feladat: Mentés — egy implementáció, látható napló

A v3.5.1-ben két mentési út volt: a shell `cp`-je, ami WAL-módú fájlt a `-wal` társfájl nélkül másolt (tehát **hiányos** mentést adott), és a Node-os `.backup()`. A naplója egy külön fájlba ment, amit soha senki nem nézett meg.

**Fájlok:**
- Létrehoz: `apps/api/src/lib/cron.ts`, `backupService.ts`, `backupScheduler.ts`, `routes/backup.ts`
- Teszt: `apps/api/src/lib/cron.test.ts`, `backupScheduler.test.ts`, `routes/backup.test.ts`

- [ ] **1. lépés: írd meg a cron bukó tesztjét**

`apps/api/src/lib/cron.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { cronMatches, isValidCron, nextCronRun, parseCron } from './cron.js'

describe('cron-nyelvtan', () => {
  it("a '0 6,18 * * *' napi kétszer, 6 és 18 órakor illeszkedik", () => {
    const cron = parseCron('0 6,18 * * *')
    expect(cronMatches(cron, new Date(2026, 7, 29, 6, 0))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 18, 0))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 18, 1))).toBe(false)
    expect(cronMatches(cron, new Date(2026, 7, 29, 7, 0))).toBe(false)
  })

  it('a következő futás a megadott időpont UTÁN van, percre pontosan', () => {
    const cron = parseCron('0 6,18 * * *')
    expect(nextCronRun(cron, new Date(2026, 7, 29, 12, 30, 45))).toEqual(
      new Date(2026, 7, 29, 18, 0, 0, 0),
    )
    // Este 18:00 UTÁN a következő már a másnap reggeli.
    expect(nextCronRun(cron, new Date(2026, 7, 29, 18, 0, 0))).toEqual(
      new Date(2026, 7, 30, 6, 0, 0, 0),
    )
  })

  it('a */15 lépés és a tartomány is működik', () => {
    const cron = parseCron('*/15 9-17 * * *')
    expect(cronMatches(cron, new Date(2026, 7, 29, 9, 15))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 17, 45))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 29, 18, 0))).toBe(false)
    expect(cronMatches(cron, new Date(2026, 7, 29, 9, 20))).toBe(false)
  })

  it('a cron 7-es vasárnapja ugyanaz, mint a 0', () => {
    const cron = parseCron('0 3 * * 7')
    // 2026-08-30 vasárnap.
    expect(cronMatches(cron, new Date(2026, 7, 30, 3, 0))).toBe(true)
    expect(cronMatches(cron, new Date(2026, 7, 31, 3, 0))).toBe(false)
  })

  it('szűkített nap ÉS hét esetén VAGY-kapcsolat (POSIX-szabály)', () => {
    const cron = parseCron('0 6 1 * 1')
    // 2026-09-01 kedd → csak a hónap napja illeszkedik.
    expect(cronMatches(cron, new Date(2026, 8, 1, 6, 0))).toBe(true)
    // 2026-09-07 hétfő → csak a hét napja illeszkedik.
    expect(cronMatches(cron, new Date(2026, 8, 7, 6, 0))).toBe(true)
    // 2026-09-02 szerda → egyik sem.
    expect(cronMatches(cron, new Date(2026, 8, 2, 6, 0))).toBe(false)
  })

  it('a soha nem illeszkedő kifejezésre null jön vissza (nem végtelen ciklus)', () => {
    // Február 30. nem létezik.
    expect(nextCronRun(parseCron('0 6 30 2 *'), new Date(2026, 0, 1))).toBeNull()
  })

  it('az érvénytelen kifejezés dob, és az isValidCron ugyanarra mond nemet', () => {
    for (const bad of ['0 6 * *', '61 6 * * *', '0 6 0 * *', '0 6 * * *  extra', '*/0 6 * * *']) {
      expect(isValidCron(bad)).toBe(false)
    }
    expect(() => parseCron('0 6 * *')).toThrow(/öt mezős/)
    // Amit az ütemező megért, azt a config is elfogadja — egy nyelvtan van.
    for (const good of ['0 6,18 * * *', '*/15 9-17 * * 1-5', '0 3 * * 7']) {
      expect(isValidCron(good)).toBe(true)
      expect(() => parseCron(good)).not.toThrow()
    }
  })
})
```

- [ ] **2. lépés: írd meg az ütemező bukó tesztjét**

`apps/api/src/lib/backupScheduler.test.ts`:

```ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import type { FastifyBaseLogger } from 'fastify'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const backupDir = mkdtempSync(path.join(tmpdir(), 'pp-backup-'))

const state = vi.hoisted(() => ({
  sqliteBroken: true,
}))

vi.mock('../config.js', () => ({
  config: {
    backupDir,
    backupEnabled: true,
    backupCron: '0 6,18 * * *',
    backupRetentionDays: 30,
    timezone: 'Europe/Budapest',
  },
  localTimeIn: (_zone: string, at: Date) => at.toISOString().slice(0, 16),
}))

// A mentés az adatbázis-kapcsolaton keresztül megy: a hibás kapcsolat az
// egyetlen valósághű módja, hogy az ütemezett mentés elbukjon.
vi.mock('../db/connection.js', async () => {
  const { writeFileSync } = await import('node:fs')
  return {
    getSqlite: () => {
      if (state.sqliteBroken) throw new Error('[db] az adatbázis még nincs megnyitva')
      // A valódi `.backup()` fájlt ír — a `createBackup` `statSync`-je erre épül.
      return { backup: async (dest: string) => writeFileSync(dest, 'SQLite format 3 \0') }
    },
  }
})

const { backupHealth, resetBackupHealth } = await import('./backupService.js')
const {
  nextBackupRunAt,
  runScheduledBackup,
  startBackupScheduler,
  stopBackupScheduler,
} = await import('./backupScheduler.js')

/** Néma napló — a teszt az állapotot nézi, nem a sorokat. */
const log = { info: () => {}, warn: () => {}, error: () => {} } as unknown as FastifyBaseLogger

/**
 * A `/ready` `backupDir` blokkja pontosan úgy összefűzve, ahogy a health-route
 * teszi: az indulási önteszt írhatóság-mérése + a mentés-egészség.
 */
function readyBackupCheck() {
  // A `runSelfTest().backupDir` alakja (itt a mappa írható).
  const self = { ok: true, path: backupDir, writable: true, reason: undefined as string | undefined }
  const health = backupHealth()
  return {
    ...self,
    ...health,
    ok: self.ok && health.ok,
    reason: self.reason ?? health.reason,
  }
}

async function buildReadyApp() {
  const app = Fastify({ logger: false })
  app.get('/api/v1/ready', async (_req, reply) => {
    const checks = { backupDir: readyBackupCheck() }
    const degraded = !checks.backupDir.ok
    reply.status(degraded ? 503 : 200)
    return { status: degraded ? 'degraded' : 'ok', checks }
  })
  await app.ready()
  return app
}

beforeEach(() => {
  resetBackupHealth()
  stopBackupScheduler()
  state.sqliteBroken = true
})

describe('két egymást követő sikertelen mentés degradálja a /ready-t', () => {
  it('egy hiba után még ok, kettő után 503', async () => {
    const app = await buildReadyApp()

    // Kiinduló állapot: nincs hiba.
    expect((await app.inject({ method: 'GET', url: '/api/v1/ready' })).statusCode).toBe(200)

    // Első hiba: még nem degradál — egy elszálló mentés lehet pillanatnyi zavar.
    await runScheduledBackup(log)
    const first = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(first.statusCode).toBe(200)
    expect(
      (first.json() as { checks: { backupDir: { consecutiveFailures: number } } }).checks.backupDir
        .consecutiveFailures,
    ).toBe(1)

    // Második hiba: innentől degraded — a UI rendszer-sávja pirosra vált.
    await runScheduledBackup(log)
    const second = await app.inject({ method: 'GET', url: '/api/v1/ready' })
    expect(second.statusCode).toBe(503)
    const body = second.json() as {
      status: string
      checks: { backupDir: { ok: boolean; writable: boolean; reason?: string } }
    }
    expect(body.status).toBe('degraded')
    expect(body.checks.backupDir.ok).toBe(false)
    // A mappa írható — a degradálás oka KIMONDOTTAN a mentés-hiba.
    expect(body.checks.backupDir.writable).toBe(true)
    expect(body.checks.backupDir.reason).toContain('egymást követő sikertelen mentés')

    await app.close()
  })

  it('egy sikeres mentés nullázza a számlálót', async () => {
    await runScheduledBackup(log)
    await runScheduledBackup(log)
    expect(backupHealth().ok).toBe(false)

    state.sqliteBroken = false
    await runScheduledBackup(log)

    const health = backupHealth()
    expect(health.ok).toBe(true)
    expect(health.consecutiveFailures).toBe(0)
    expect(health.lastBackup).not.toBeNull()
  })

  it('a sikertelen mentés nem dob — az ütemező életben marad', async () => {
    await expect(runScheduledBackup(log)).resolves.toBeUndefined()
  })
})

describe('az ütemező indítása', () => {
  it('kiszámolja és megjegyzi a KÖVETKEZŐ futás időpontját', () => {
    const lines: string[] = []
    const chatty = {
      info: (m: string) => lines.push(m),
      warn: () => {},
      error: () => {},
    } as unknown as FastifyBaseLogger

    startBackupScheduler(chatty)
    const next = nextBackupRunAt()
    expect(next).not.toBeNull()
    expect(next!.getTime()).toBeGreaterThan(Date.now())
    expect([6, 18]).toContain(next!.getHours())
    expect(lines.some((l) => l.startsWith('[backup] következő mentés:'))).toBe(true)

    // Idempotens: a második hívás nem tol el és nem duplikál.
    startBackupScheduler(chatty)
    expect(nextBackupRunAt()!.getTime()).toBe(next!.getTime())

    stopBackupScheduler()
    expect(nextBackupRunAt()).toBeNull()
  })
})
```

- [ ] **3. lépés: futtasd, és győződj meg róla, hogy buknak**

Futtasd: `npx vitest run apps/api/src/lib/cron.test.ts apps/api/src/lib/backupScheduler.test.ts`
Elvárt: BUKÁS.

- [ ] **4. lépés: valósítsd meg**

Másold be a négy fájlt a [`blocks/pdf-mentes/`](blocks/README.md) alól.

**35. döntés — egy cron-nyelvtan.** A `lib/cron.ts` az egyetlen értelmező, és a `config.ts` **innen** re-exportálja az `isValidCron`-t. Ugyanaz a szabály, mint a 6. döntésnél: egy fogalomnak egy implementációja. Két cron-nyelvtan azt jelentené, hogy a config elfogadja azt, amit az ütemező máshogy ért — és a mentés némán rossz időben futna.

**A többi, ami a v3.5.1-hez képest változik:**
- Egyetlen mentési implementáció: `better-sqlite3` online `.backup()`.
- Az indulási napló **mindig** kiírja a következő futás időpontját.
- A mentés naplója a **fő stdout-ra** megy.
- **Két egymást követő** sikertelen mentés után a `/ready` degradál, és a UI rendszer-sávja pirosra vált.
- [ ] **5. lépés: futtasd, és győződj meg róla, hogy átmennek**

Futtasd: `npx vitest run apps/api/src/lib/cron.test.ts apps/api/src/lib/backupScheduler.test.ts apps/api/src/routes/backup.test.ts`
Elvárt: ZÖLD — köztük az az eset, ahol a letöltő végpont elutasítja a `../` tartalmú nevet.

- [ ] **Commit**

```bash
git add apps/api/src/lib/cron.ts apps/api/src/lib/backupService.ts apps/api/src/lib/backupScheduler.ts apps/api/src/routes/backup.ts apps/api/src/lib/cron.test.ts apps/api/src/lib/backupScheduler.test.ts apps/api/src/routes/backup.test.ts
git commit -m "mentés: egyetlen online .backup() implementáció látható naplóval"
```

---

### 9. feladat: A `/ready` és a `buildApp` befejezése

Az 1. terv `buildApp`-ja most kap route-okat. A 36. döntés miatt a `/ready` `backupDir` blokkja **két forrás összefűzése**: az önteszt adja az írhatóságot, a `backupHealth()` a `lastBackup`-ot és a `consecutiveFailures`-t — a route nem számol újra semmit.

**Fájlok:**
- Módosít: `apps/api/src/index.ts`, `apps/api/src/routes/health.ts`
- Létrehoz: `apps/api/src/lib/staticSpa.ts`

- [ ] **1. lépés: kösd be az új route-okat**

A regisztrációs sorrend az 1. tervben rögzített; ide jönnek az új modulok:

```ts
await app.register(async (api) => {
  await api.register(healthRoutes)
  await api.register(clientErrorRoutes)
  await api.register(authRoutes)
  await api.register(eventsRoutes)        // SSE
  await api.register(auditLogRoutes)
  await api.register(trashRoutes)
  await api.register(backupRoutes)
  await api.register(pdfRoutes)
  await api.register(customerRoutes)
  await api.register(productRoutes)
  await api.register(orderRoutes)
}, { prefix: '/api/v1' })

// A statikus SPA MINDIG utolsó — a fallbackje elnyelne mindent, ami elé kerülne.
if (config.staticDir) await registerStaticSpa(app)
```

- [ ] **2. lépés: javítsd a `/ready` `backupDir` blokkját**

**36. döntés:** a route nem végez saját fájlrendszer-próbát. A blokk így áll össze:

```ts
const onteszt = runSelfTest()
const mentes = backupHealth()
checks.backupDir = {
  ok: onteszt.backupDir.writable && mentes.consecutiveFailures < 2,
  writable: onteszt.backupDir.writable,
  lastBackup: mentes.lastBackup,
  consecutiveFailures: mentes.consecutiveFailures,
}
```

- [ ] **3. lépés: írd meg a statikus SPA-kiszolgálót**

`apps/api/src/lib/staticSpa.ts` — a `STATIC_DIR`-ből szolgálja az `index.html`-t SPA-fallbackkel.

**Fontos:** a fallback **nem nyelheti el a `/api/`-t** — ott az `apiNotFoundHandler` ad `404`-et a hibaborítékban. A v3.5.1-ben a Vite SPA-fallbackje mindenre `200`-at adott, ezért a kapcsolat-figyelő dev-ben sosem látott offline állapotot.

- [ ] **4. lépés: ellenőrizd prod-szerűen**

```bash
npm run build
NODE_ENV=production JWT_SECRET=$(openssl rand -hex 48) DATA_DIR=./data-prodteszt \
  SEED_ADMIN_PIN=1234 STATIC_DIR=./dist CORS_ORIGIN=http://localhost:5050 PORT=5050 npm start
```

Elvárt: `http://localhost:5050` kiszolgálja az SPA-t Vite nélkül, a `/api/v1/ready` pedig JSON-t ad — nem az `index.html`-t.

- [ ] **Commit**

```bash
git add apps/api/src/index.ts apps/api/src/routes/health.ts apps/api/src/lib/staticSpa.ts
git commit -m "szerver: az összes route bekötve, ready két forrásból, statikus SPA"
```

---

## Végállapot

```bash
npm run lint && npm run typecheck && npm test
npm run contracts:check
npm run dev:api
curl -s localhost:5050/api/v1/ready | python3 -m json.tool
```

Ami ekkor **működik**: 29 táblás séma, minden mutáció auditál és lomtárba tesz, a verzióellenőrzés nem kapcsolható ki véletlenül, az SSE resource-onként frissít, a mentés egyetlen implementáción megy látható naplóval, és a PDF a szerveren tölti ki a sablont.

Ami **még nincs**: bármilyen felület (3. terv), a jelenlét (4. terv), az adatátvétel (5. terv).
