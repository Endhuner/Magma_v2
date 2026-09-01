-- 0008_bizonylat_felado — a FELADÓ (saját cég) adata is a bizonylatra fagy.
--
-- MIÉRT: a 0006/0007 a VEVŐT, a nyelvet és a sablont fagyasztotta a jegyre,
-- de a feladó blokk (templateRender `companyInfo` — app_settings 'company')
-- NYOMTATÁSKOR olvasódott: egy székhely- vagy adószám-váltás után a tavalyi
-- szállítólevél és CMR újranyomtatva az ÚJ feladó-adatot hozta — ugyanazzal
-- a sorszámmal. A bizonylat-másolatnak a kiállításkori feladót kell mutatnia,
-- pontosan úgy, ahogy a vevőt is.
--
-- A DÖNTÉS: a pecsét (lib/sequenceStamp.ts) a vevő-pillanatképpel EGY
-- tranzakcióban a feladó ÖT mezőjét (a `companyInfo` teljes kimenete: név,
-- cím, város, ország, adószám) is a jegyre írja. KÜLÖN JELÖLŐ NINCS: a
-- customer_snapshot_at az egyetlen pecsét-pillanat. A 0007 és e migráció
-- közti közjátékban pecsételt jegyeken a jelölő áll, de a feladó-oszlop üres
-- — rájuk (és minden örökölt jegyre) a betöltő a mai beállításra esik vissza,
-- pontosan az eddigi viselkedésre.
--
-- VISSZAMENŐLEG NEM TÖLTÜNK FEL — a 0006 érvelése szerint: a mai beállításból
-- nem tudható, mi állt a kiállításkor; a mai adat befagyasztása épp azt a
-- hazugságot rögzítené, amit a migráció megszüntet.
ALTER TABLE `delivery_notes` ADD `sender_name` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `sender_address` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `sender_city` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `sender_country` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `sender_tax_number` text DEFAULT '' NOT NULL;
