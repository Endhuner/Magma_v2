-- 0003_rendeles_allapotok — a 10 elemű, v3-ból örökölt állapot-készlet helyett
-- a felhasználó által választott hat (53. döntés).
--
-- Képzés:
--   Kiszállítva/Számlázva → Számlázva      Folyamatban       → Gyártásban
--   Elkészült             → Kész           Csomagolás alatt  → Kész
--   Előkészítve           → Gyártásban     Javítás alatt     → Gyártásban
--   Részben szállítva     → Gyártásban
--   Felvéve · Szünetel · Kiszállítva — változatlanul átjön.
--
-- SQLite-ban a CHECK a tábla definíciójában él: a készlet cseréjéhez a táblát
-- újra kell építeni.
--
-- A KÉPZÉS A MÁSOLÁSBAN VAN, nem előtte külön UPDATE-ekben. Külön UPDATE-ként
-- nem is működhetne: a `Gyártásban`-t a RÉGI tábla CHECK-je utasítaná el, a
-- képzetlen régi értéket pedig az ÚJ tábláé. A másoló SELECT CASE-e az egyetlen
-- pont, ahol a sor egyszerre hagyja el a régi és éri el az új szabályt.
--
-- `PRAGMA foreign_keys=OFF` SZÁNDÉKOSAN nincs: a migrate.ts migrációnként egy
-- tranzakcióba csomagol, tranzakción belül pedig ez a pragma NEM hat (némán
-- semmit nem csinálna). Nem is kell: az `orders`-re EGYETLEN idegen kulcs sem
-- mutat, tehát a DROP TABLE-nek nincs gyerektáblája, amit megsérthetne.
--
-- Az oszloplista és a két idegen kulcs BÁJTRA a 0001-ből — csak a CHECK más.
CREATE TABLE `orders_uj` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name_snapshot` text DEFAULT '' NOT NULL,
	`product_id` text NOT NULL,
	`product_name` text DEFAULT '' NOT NULL,
	`designation` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`own_order_number` text DEFAULT '' NOT NULL,
	`material` text DEFAULT '' NOT NULL,
	`order_number` text DEFAULT '' NOT NULL,
	`amount_pc` integer DEFAULT 0 NOT NULL,
	`order_date` text DEFAULT '' NOT NULL,
	`required_date` text DEFAULT '' NOT NULL,
	`pickup_date` text DEFAULT '' NOT NULL,
	`invoiced` text DEFAULT '' NOT NULL,
	`ready` text DEFAULT '' NOT NULL,
	`surface_treatment` text DEFAULT '' NOT NULL,
	`boxes_count` integer,
	`pallets_count` integer,
	`gross_weight_kg` real,
	`gross_weight_kg_raw` text,
	`required_material_kg` real,
	`required_material_kg_raw` text,
	`planned_production_hours` real,
	`planned_production_hours_raw` text,
	`delivery_note` text DEFAULT '' NOT NULL,
	`cmr` text DEFAULT '' NOT NULL,
	`label_done_at` text DEFAULT '' NOT NULL,
	`pallet_label_done_at` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'Felvéve' NOT NULL,
	`pos` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT `orders_status_check` CHECK(status IN ('Felvéve','Gyártásban','Kész','Kiszállítva','Számlázva','Szünetel'))
);
--> statement-breakpoint
INSERT INTO `orders_uj` (
	`id`,
	`customer_id`,
	`customer_name_snapshot`,
	`product_id`,
	`product_name`,
	`designation`,
	`notes`,
	`own_order_number`,
	`material`,
	`order_number`,
	`amount_pc`,
	`order_date`,
	`required_date`,
	`pickup_date`,
	`invoiced`,
	`ready`,
	`surface_treatment`,
	`boxes_count`,
	`pallets_count`,
	`gross_weight_kg`,
	`gross_weight_kg_raw`,
	`required_material_kg`,
	`required_material_kg_raw`,
	`planned_production_hours`,
	`planned_production_hours_raw`,
	`delivery_note`,
	`cmr`,
	`label_done_at`,
	`pallet_label_done_at`,
	`status`,
	`pos`,
	`created_at`,
	`updated_at`
) SELECT
	`id`,
	`customer_id`,
	`customer_name_snapshot`,
	`product_id`,
	`product_name`,
	`designation`,
	`notes`,
	`own_order_number`,
	`material`,
	`order_number`,
	`amount_pc`,
	`order_date`,
	`required_date`,
	`pickup_date`,
	`invoiced`,
	`ready`,
	`surface_treatment`,
	`boxes_count`,
	`pallets_count`,
	`gross_weight_kg`,
	`gross_weight_kg_raw`,
	`required_material_kg`,
	`required_material_kg_raw`,
	`planned_production_hours`,
	`planned_production_hours_raw`,
	`delivery_note`,
	`cmr`,
	`label_done_at`,
	`pallet_label_done_at`,
	-- A képzés ITT történik, a másolás közben: a régi neveket a RÉGI tábla
	-- CHECK-je nem engedné előbb új névre írni, az újakat pedig az ÚJ tábla
	-- CHECK-je nem engedné be képzés nélkül. Egy lépésben mindkettő teljesül.
	CASE `status`
		WHEN 'Kiszállítva/Számlázva' THEN 'Számlázva'
		WHEN 'Folyamatban'           THEN 'Gyártásban'
		WHEN 'Elkészült'             THEN 'Kész'
		WHEN 'Csomagolás alatt'      THEN 'Kész'
		WHEN 'Előkészítve'           THEN 'Gyártásban'
		WHEN 'Javítás alatt'         THEN 'Gyártásban'
		WHEN 'Részben szállítva'     THEN 'Gyártásban'
		ELSE `status`  -- 'Felvéve', 'Szünetel', 'Kiszállítva' — mind az új készlet tagja
	END,
	`pos`,
	`created_at`,
	`updated_at`
FROM `orders`;
--> statement-breakpoint
DROP TABLE `orders`;
--> statement-breakpoint
ALTER TABLE `orders_uj` RENAME TO `orders`;
--> statement-breakpoint
CREATE INDEX `orders_status_idx` ON `orders` (`status`);
--> statement-breakpoint
CREATE INDEX `orders_customer_idx` ON `orders` (`customer_id`);
--> statement-breakpoint
CREATE INDEX `orders_order_number_idx` ON `orders` (`order_number`);
--> statement-breakpoint
CREATE INDEX `orders_product_id_idx` ON `orders` (`product_id`);
--> statement-breakpoint
CREATE INDEX `orders_required_date_idx` ON `orders` (`required_date`);
