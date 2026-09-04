-- 0010_arlista_duplikatumok — a v3 Excel-import háromszorosan írta be ugyanazt
-- a tételsort (68. döntés). Mérve az élő adaton: Seidel 35 → 12, Systec 39 → 18,
-- Ela 44 → 44 (tiszta). Összesen 44 sor esik ki a 118-ból.
--
-- CSAK BÁJTRA AZONOS TÉTELT VONUNK ÖSSZE. Ami eltérő árú vagy eltérő NEVŰ, az
-- MARAD — a Systecben 6 ilyen cikkszám van (négy kód-utótagos megnevezés-pár, a
-- 6.50.10.00.20-W1L+R cikkszám alatt KÉT valódi termék: W1L és W1R, és a két
-- üres cikkszámú sor). Azokat gép nem dönti el: az Árak képernyő megjelöli, és
-- az ember törli, ha akarja. Az üres cikkszámú sorok valódi árat hordoznak, és
-- hamis árat nem okozhatnak (normKey('') = '' → a párosítás rajtuk sosem talál).
--
-- A SZABÁLY MÁSIK IMPLEMENTÁCIÓJA a `dedupePriceListItems`
-- (packages/contracts/src/materialPriceCalc.ts) — az ETL-nek KELL, mert a
-- migrációk a sorok betöltése ELŐTT futnak. A kettő a VALÓS adaton ugyanazt
-- adja (ezt a `migrations.test.ts` „0010" blokkja méri a három árlistán), de
-- EGY pontban szándékosan eltér: ez a `GROUP BY` a tétel NYERS JSON-szövegére
-- csoportosít, tehát kulcssorrend-FÜGGŐ, a TS-kulcs viszont rendezi a
-- kulcsneveket. `{a,b}` és `{b,a}` a TS-nek azonos, ITT két külön sor. Az
-- eltérés iránya a helyes: pénzügyi adatban a migráció legyen az ÓVATOSABB.
-- Élesben nem jelentkezik: mindkét író ugyanabból az objektum-alakból
-- szerializál, tehát a kulcssorrend fix — a különbséget külön teszt rögzíti.
--
-- A SORREND: a json_group_array a beágyazott SELECT sorrendjében gyűjt, az
-- pedig az első előfordulás kulcsa (k) szerint rendez — a megmaradó tételek
-- eredeti sorrendben maradnak.
--
-- A json(t.value) SZÁNDÉKOS: enélkül a json_group_array a tétel-objektumot
-- STRINGKÉNT ágyazná be (idézőjelezve), és az items már nem objektum-tömb lenne.
--
-- IDEMPOTENS: a WHERE csak akkor enged, ha VAN mit összevonni — másodszor
-- futtatva sem az items, sem az updated_at nem változik, és audit-sor sem
-- születik.
CREATE TEMP TABLE `arlista_elotte` AS
  SELECT `id`, `customer_name`, json_array_length(`items`) AS `db_elotte` FROM `price_lists`;
--> statement-breakpoint
UPDATE `price_lists` AS pl
SET `items` = COALESCE((
      SELECT json_group_array(json(t.value))
        FROM (SELECT je.value AS value, MIN(je.key) AS k
                FROM json_each(pl.`items`) AS je
               GROUP BY je.value
               ORDER BY k) AS t
    ), '[]'),
    `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE json_array_length(pl.`items`) >
      (SELECT COUNT(DISTINCT je2.value) FROM json_each(pl.`items`) AS je2);
--> statement-breakpoint
-- Az audit NEM opcionális: a törlésnek nyoma és visszakereshetősége kell.
-- A `changes` a v4 AuditFieldChange alakját követi (field/before/after), a
-- régi és az új TÉTELSZÁMMAL — a teljes régi tömböt nem őrizzük meg, arra a
-- mentés-ütemező napi másolata való.
INSERT INTO `audit_log` (`id`, `entity_type`, `entity_id`, `entity_name`, `action`, `changes`, `notes`, `user_id`, `user_name`, `created_at`)
SELECT lower(hex(randomblob(16))), 'priceList', p.`id`, p.`customer_name`, 'update',
       json_array(json_object('field', 'items', 'before', e.`db_elotte`,
                              'after', json_array_length(p.`items`))),
       '0010_arlista_duplikatumok: bájtra azonos duplikált tételsorok összevonása (68. döntés)',
       NULL, 'migráció (0010)', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM `arlista_elotte` AS e JOIN `price_lists` AS p ON p.`id` = e.`id`
 WHERE e.`db_elotte` <> json_array_length(p.`items`);
--> statement-breakpoint
DROP TABLE `arlista_elotte`;
