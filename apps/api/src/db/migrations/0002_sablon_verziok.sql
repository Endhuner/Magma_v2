-- 0002_sablon_verziok — sablon-verziótörténet és fordítási szótár (45–46. döntés).
--
-- A template_id-n SZÁNDÉKOSAN nincs idegen kulcs: a lomtárba helyezés törli az
-- eredeti document_templates-sort, és egy FK vagy a történetet törölné
-- (CASCADE), vagy a törlést blokkolná. Az árva verziósor elfogadott ár.
ALTER TABLE `document_templates` ADD `translations` text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
CREATE TABLE `document_template_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`template_id` text NOT NULL,
	`version` integer NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`styles` text DEFAULT '' NOT NULL,
	`layout` text DEFAULT '{}' NOT NULL,
	`translations` text DEFAULT '{}' NOT NULL,
	`supports_items` integer DEFAULT 0 NOT NULL,
	`saved_by` text DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_template_versions_unique_idx` ON `document_template_versions` (`template_id`,`version`);
-- Külön template_id-index SZÁNDÉKOSAN nincs: az egyedi (template_id, version)
-- index bal-prefixe fedi a template_id-lekérdezést, és az ORDER BY version-t is
-- rendezés nélkül szolgálja ki.
