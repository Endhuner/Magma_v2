-- 0001_torzsadat_termeles_sablonok — a v4 teljes adatmodellje.
--
-- Törzsadat, rendelés/szállítás, készlet, termelés, dokumentumok és sablonok.
-- Tisztítási döntések, amik ITT lépnek életbe (spec 3.1–3.5):
--   * `employees` és `customer_sequences` NEM jön létre (0 sor, halott táblák),
--   * a `machines.repairs` JSON megszűnik: a javítások a `machine_maintenance`
--     táblába kerülnek `type = 'repair'` sorként,
--   * `saved_templates` + `label_templates` helyett `document_templates` +
--     `template_bindings`,
--   * a vevő NEVE helyett `customer_id` + `customer_name_snapshot`,
--   * a v3-ban TEXT-ként tárolt számok valódi `real`/`integer` oszlopok, és
--     mindegyik mellett `*_raw` áll a nem konvertálható eredeti értéknek.
--
-- A táblák sorrendje a hivatkozási irányt követi (szülő előbb).
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`language` text DEFAULT '' NOT NULL,
	`city` text DEFAULT '' NOT NULL,
	`postal_code` text DEFAULT '' NOT NULL,
	`street` text DEFAULT '' NOT NULL,
	`country` text DEFAULT '' NOT NULL,
	`full_address` text DEFAULT '' NOT NULL,
	`tax_number` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `customers_name_idx` ON `customers` (`name`);
--> statement-breakpoint
CREATE TABLE `materials` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`type` text DEFAULT '' NOT NULL,
	`supplier` text DEFAULT '' NOT NULL,
	`unit_price` real,
	`unit_price_raw` text,
	`unit` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `materials_name_idx` ON `materials` (`name`);
--> statement-breakpoint
CREATE TABLE `tools` (
	`id` text PRIMARY KEY NOT NULL,
	`part_number` text DEFAULT '' NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`manufacturer` text DEFAULT '' NOT NULL,
	`size` text DEFAULT '' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`stock` real DEFAULT 0 NOT NULL,
	`unit` text DEFAULT 'db' NOT NULL,
	`price` real DEFAULT 0 NOT NULL,
	`currency` text DEFAULT 'HUF' NOT NULL,
	`purchased_at` text DEFAULT '' NOT NULL,
	`suppliers` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tools_part_number_idx` ON `tools` (`part_number`);
--> statement-breakpoint
-- A v3 `repairs` JSON-oszlopa NINCS itt: a javítási előzmény a
-- machine_maintenance táblába kerül.
CREATE TABLE `machines` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`serial_number` text DEFAULT '' NOT NULL,
	`type` text DEFAULT '' NOT NULL,
	`capacity` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`photo_url` text DEFAULT '' NOT NULL,
	`oils` text DEFAULT '[]' NOT NULL,
	`accessories` text DEFAULT '[]' NOT NULL,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `machines_name_idx` ON `machines` (`name`);
--> statement-breakpoint
CREATE TABLE `machine_maintenance` (
	`id` text PRIMARY KEY NOT NULL,
	`machine_id` text NOT NULL,
	`type` text DEFAULT 'scheduled' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`performed_at` text DEFAULT '' NOT NULL,
	`next_due_at` text DEFAULT '' NOT NULL,
	`cost` real,
	`cost_raw` text,
	`performed_by` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `machine_maintenance_machine_idx` ON `machine_maintenance` (`machine_id`);
--> statement-breakpoint
CREATE INDEX `machine_maintenance_due_idx` ON `machine_maintenance` (`next_due_at`);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`customer_name_snapshot` text DEFAULT '' NOT NULL,
	`drawing_number` text DEFAULT '' NOT NULL,
	`product_name` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`nest_count` integer,
	`nest_count_raw` text,
	`weight_per_piece` real,
	`weight_per_piece_raw` text,
	`material` text DEFAULT '' NOT NULL,
	`surface_treatment` text DEFAULT '' NOT NULL,
	`cycle_time` real,
	`cycle_time_raw` text,
	`post_processing_time` real,
	`post_processing_time_raw` text,
	`post_processing` text DEFAULT '' NOT NULL,
	`box_size` text DEFAULT '' NOT NULL,
	`pieces_per_box` integer,
	`pieces_per_box_raw` text,
	`boxes_per_pallet` integer,
	`boxes_per_pallet_raw` text,
	`article_number` text DEFAULT '' NOT NULL,
	`warehouse` text DEFAULT '' NOT NULL,
	`spru_weight` real,
	`spru_weight_raw` text,
	`auto_update_inventory` integer DEFAULT 1 NOT NULL,
	`low_stock_threshold` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `products_drawing_idx` ON `products` (`drawing_number`);
--> statement-breakpoint
CREATE INDEX `products_customer_idx` ON `products` (`customer_id`);
--> statement-breakpoint
-- Nincs elnyelt státusz: a CHECK a második védvonal a Zod mögött. A v3
-- `orderStatusSchema.catch('Felvéve')` némán átírta az ismeretlen értéket.
CREATE TABLE `orders` (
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
	CONSTRAINT `orders_status_check` CHECK(status IN ('Felvéve','Szünetel','Kiszállítva','Kiszállítva/Számlázva','Csomagolás alatt','Folyamatban','Előkészítve','Javítás alatt','Elkészült','Részben szállítva'))
);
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
--> statement-breakpoint
-- A `linked_note_id` SZÁNDÉKOSAN nem idegenkulcs: a hivatkozás kölcsönös, tehát
-- RESTRICT mellett a pár soha nem lenne törölhető, SET NULL mellett pedig némán
-- elveszne a párosítás. A "vagy mindkettő, vagy egyik sem" szabályt a
-- service-réteg tartja be egyetlen tranzakcióban.
CREATE TABLE `delivery_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`sequence_number` text DEFAULT '' NOT NULL,
	`customer` text DEFAULT '' NOT NULL,
	`order_ids` text DEFAULT '[]' NOT NULL,
	`file_name` text DEFAULT '' NOT NULL,
	`export_date` text DEFAULT '' NOT NULL,
	`issue_date` text,
	`export_data` text,
	`extra_items` text DEFAULT '[]' NOT NULL,
	`recipient` text,
	`shipped_quantities` text,
	`linked_note_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `delivery_notes_linked_not_self` CHECK(linked_note_id IS NULL OR linked_note_id <> id)
);
--> statement-breakpoint
CREATE INDEX `delivery_notes_type_idx` ON `delivery_notes` (`type`);
--> statement-breakpoint
CREATE INDEX `delivery_notes_customer_idx` ON `delivery_notes` (`customer`);
--> statement-breakpoint
CREATE INDEX `delivery_notes_linked_idx` ON `delivery_notes` (`linked_note_id`);
--> statement-breakpoint
CREATE TABLE `inventory_items` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`product_name` text DEFAULT '' NOT NULL,
	`drawing_number` text DEFAULT '' NOT NULL,
	`customer_id` text,
	`customer_name_snapshot` text DEFAULT '' NOT NULL,
	`quantity` integer DEFAULT 0 NOT NULL,
	`total_shots` integer,
	`nest_count` integer,
	`nest_count_raw` text,
	`item_type` text DEFAULT 'termek' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`last_updated` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `inventory_product_idx` ON `inventory_items` (`product_id`);
--> statement-breakpoint
CREATE INDEX `inventory_customer_idx` ON `inventory_items` (`customer_id`);
--> statement-breakpoint
CREATE INDEX `inventory_type_idx` ON `inventory_items` (`item_type`);
--> statement-breakpoint
CREATE TABLE `inventory_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`inventory_item_id` text NOT NULL,
	`type` text NOT NULL,
	`quantity` integer NOT NULL,
	`order_id` text,
	`shift_id` text,
	`notes` text DEFAULT '' NOT NULL,
	`user_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `inv_tx_item_idx` ON `inventory_transactions` (`inventory_item_id`);
--> statement-breakpoint
CREATE INDEX `inv_tx_order_idx` ON `inventory_transactions` (`order_id`);
--> statement-breakpoint
CREATE INDEX `inv_tx_shift_idx` ON `inventory_transactions` (`shift_id`);
--> statement-breakpoint
CREATE INDEX `inv_tx_created_idx` ON `inventory_transactions` (`created_at`);
--> statement-breakpoint
CREATE TABLE `production_shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`date` text NOT NULL,
	`shift` text NOT NULL,
	`shots_count` integer DEFAULT 0 NOT NULL,
	`produced_quantity` integer DEFAULT 0 NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`user_id` text,
	`end_shots_absolute` integer,
	`machine_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `shifts_order_idx` ON `production_shifts` (`order_id`);
--> statement-breakpoint
CREATE INDEX `shifts_date_idx` ON `production_shifts` (`date`);
--> statement-breakpoint
CREATE INDEX `shifts_machine_idx` ON `production_shifts` (`machine_id`);
--> statement-breakpoint
CREATE TABLE `production_defects` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`shift_id` text,
	`quantity` integer DEFAULT 0 NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`date` text NOT NULL,
	`user_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `defects_order_idx` ON `production_defects` (`order_id`);
--> statement-breakpoint
CREATE INDEX `defects_shift_idx` ON `production_defects` (`shift_id`);
--> statement-breakpoint
CREATE INDEX `defects_date_idx` ON `production_defects` (`date`);
--> statement-breakpoint
CREATE TABLE `production_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text,
	`order_id` text NOT NULL,
	`action` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`user_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `plog_order_idx` ON `production_logs` (`order_id`);
--> statement-breakpoint
CREATE INDEX `plog_created_idx` ON `production_logs` (`created_at`);
--> statement-breakpoint
CREATE TABLE `machine_planning_assignments` (
	`id` text PRIMARY KEY NOT NULL,
	`machine_id` text NOT NULL,
	`order_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`planned_hours_override` real,
	`planned_hours_override_raw` text,
	`assigned_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`machine_id`) REFERENCES `machines`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `mpa_machine_idx` ON `machine_planning_assignments` (`machine_id`,`position`);
--> statement-breakpoint
-- Egy rendelés egyszerre CSAK EGY gépen lehet — a v3-ban ezt csak a kód tartotta be.
CREATE UNIQUE INDEX `mpa_order_unique_idx` ON `machine_planning_assignments` (`order_id`);
--> statement-breakpoint
CREATE TABLE `machine_planning_log` (
	`id` text PRIMARY KEY NOT NULL,
	`machine_id` text NOT NULL,
	`order_id` text NOT NULL,
	`action` text NOT NULL,
	`product_name` text DEFAULT '' NOT NULL,
	`designation` text DEFAULT '' NOT NULL,
	`own_order_number` text DEFAULT '' NOT NULL,
	`customer` text DEFAULT '' NOT NULL,
	`from_machine_id` text DEFAULT '' NOT NULL,
	`user_id` text DEFAULT '' NOT NULL,
	`user_name` text DEFAULT '' NOT NULL,
	`timestamp` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mpl_machine_idx` ON `machine_planning_log` (`machine_id`);
--> statement-breakpoint
CREATE INDEX `mpl_order_idx` ON `machine_planning_log` (`order_id`);
--> statement-breakpoint
CREATE INDEX `mpl_timestamp_idx` ON `machine_planning_log` (`timestamp`);
--> statement-breakpoint
CREATE TABLE `document_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`styles` text DEFAULT '' NOT NULL,
	`layout` text DEFAULT '{}' NOT NULL,
	`supports_items` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `document_templates_kind_idx` ON `document_templates` (`kind`);
--> statement-breakpoint
CREATE TABLE `template_bindings` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text,
	`template_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `document_templates`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT `template_bindings_scope_check` CHECK((scope = 'default' AND scope_id IS NULL) OR (scope <> 'default' AND scope_id IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_bindings_unique_idx` ON `template_bindings` (`kind`,`scope`,`scope_id`);
--> statement-breakpoint
-- Fajtánként EGYETLEN alapértelmezett sablon. A fenti UNIQUE ezt nem védi: a
-- SQLite-ban két NULL nem egyenlő, tehát ('delivery','default',NULL) akárhányszor
-- beférne.
CREATE UNIQUE INDEX `template_bindings_default_idx` ON `template_bindings` (`kind`) WHERE scope = 'default';
--> statement-breakpoint
CREATE INDEX `template_bindings_template_idx` ON `template_bindings` (`template_id`);
--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text DEFAULT 'uzenet' NOT NULL,
	`body` text NOT NULL,
	`from_user_id` text DEFAULT '' NOT NULL,
	`from_user_name` text DEFAULT '' NOT NULL,
	`to_user_id` text NOT NULL,
	`to_user_name` text DEFAULT '' NOT NULL,
	`order_id` text DEFAULT '' NOT NULL,
	`order_label` text DEFAULT '' NOT NULL,
	`read_at` text DEFAULT '' NOT NULL,
	`done_at` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `messages_to_idx` ON `messages` (`to_user_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `messages_order_idx` ON `messages` (`order_id`);
--> statement-breakpoint
CREATE TABLE `quotes` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text DEFAULT '' NOT NULL,
	`customer_name` text DEFAULT '' NOT NULL,
	`customer_id` text DEFAULT '' NOT NULL,
	`contact_name` text DEFAULT '' NOT NULL,
	`rfq_number` text DEFAULT '' NOT NULL,
	`email_date` text DEFAULT '' NOT NULL,
	`deadline` text DEFAULT '' NOT NULL,
	`quantity_note` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`done_at` text DEFAULT '' NOT NULL,
	`sent_at` text DEFAULT '' NOT NULL,
	`ordered_at` text DEFAULT '' NOT NULL,
	`material` text DEFAULT '' NOT NULL,
	`yearly_amount` text DEFAULT '' NOT NULL,
	`moq` text DEFAULT '' NOT NULL,
	`mould_leadtime_weeks` text DEFAULT '' NOT NULL,
	`mpb` text DEFAULT '' NOT NULL,
	`payment_terms` text DEFAULT '' NOT NULL,
	`incoterms` text DEFAULT '' NOT NULL,
	`additional_notes` text DEFAULT '' NOT NULL,
	`validity_days` integer DEFAULT 30 NOT NULL,
	`items` text DEFAULT '[]' NOT NULL,
	`calc` text DEFAULT '' NOT NULL,
	`pdf_file_name` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `quotes_number_idx` ON `quotes` (`number`);
--> statement-breakpoint
CREATE INDEX `quotes_customer_idx` ON `quotes` (`customer_id`);
--> statement-breakpoint
CREATE TABLE `price_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_name` text DEFAULT '' NOT NULL,
	`customer_id` text DEFAULT '' NOT NULL,
	`burn_rate` real DEFAULT 0.06 NOT NULL,
	`mpb_eur_per_kg` real DEFAULT 0 NOT NULL,
	`current_mp_eur_per_kg` real DEFAULT 0 NOT NULL,
	`mp_history` text DEFAULT '[]' NOT NULL,
	`items` text DEFAULT '[]' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `price_lists_customer_idx` ON `price_lists` (`customer_id`);
--> statement-breakpoint
CREATE TABLE `product_datasheets` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`doc_id` text DEFAULT '' NOT NULL,
	`effective_date` text DEFAULT '' NOT NULL,
	`prepared_by` text DEFAULT '' NOT NULL,
	`checked_by` text DEFAULT '' NOT NULL,
	`approved_by` text DEFAULT '' NOT NULL,
	`photo_url` text DEFAULT '' NOT NULL,
	`machine_settings` text DEFAULT '[]' NOT NULL,
	`casting_checks` text DEFAULT '[]' NOT NULL,
	`post_operations` text DEFAULT '[]' NOT NULL,
	`final_inspection` text DEFAULT '' NOT NULL,
	`packaging_instructions` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Termékenként EGY adatlap — a v3-ban ezt csak az alkalmazás tartotta be.
CREATE UNIQUE INDEX `datasheet_product_idx` ON `product_datasheets` (`product_id`);
--> statement-breakpoint
CREATE TABLE `filled_forms` (
	`id` text PRIMARY KEY NOT NULL,
	`form_type` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `filled_forms_type_idx` ON `filled_forms` (`form_type`);
