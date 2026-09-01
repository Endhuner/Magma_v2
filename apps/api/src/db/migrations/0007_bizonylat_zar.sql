-- 0007_bizonylat_zar — a pecsételt bizonylat LEZÁRUL (4.3.1, P2).
--
-- MIÉRT: a 0006 a vevő-adatot fagyasztotta a jegyre, de az átnézés két rést
-- mért ki. (1) Az ÜRES mező kétértelmű volt: a '' egyszerre jelentette azt,
-- hogy „nincs pillanatkép" (v3-ból migrált jegy) és azt, hogy „a kiállításkor
-- tényleg üres volt" — ezért egy kiállításkor üres ország/adószám a vevőtörzs
-- KÉSŐBBI kitöltését mutatta vissza a papíron. (2) A SABLON nem kötődött:
-- az újranyomtatás a document_templates MAI sorából renderelt, tehát egy
-- sablon-szerkesztés visszamenőleg átírta a kiadott bizonylat másolatát.
--
-- A DÖNTÉS: a pecsét (lib/sequenceStamp.ts) mostantól hármat ír egyszerre:
--   - customer_snapshot_at: a pillanatkép-jelölő. Ha áll, a betöltő a jegy
--     mezőit tekinti igazságnak — az üreset is —, és nem esik a törzsre.
--   - template_id + template_version: a kiállításkor feloldott sablon és
--     annak a document_template_versions-be eltett állapota. Az újranyomtatás
--     ezt a verziót tölti be, nem a sablon mai törzsét.
--
-- VISSZAMENŐLEG NEM TÖLTÜNK FEL — a 0006 érvelése szerint: a 30 meglévő jegyen
-- nem tudható, mi állt a kiállításkor. Jelölő és kötés nélkül a betöltő pontosan
-- úgy viselkedik, mint eddig (törzs-tartalék, mai sablon) — dokumentáltan.
ALTER TABLE `delivery_notes` ADD `customer_snapshot_at` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `template_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `template_version` integer;
