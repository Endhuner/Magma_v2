-- 0006_jegy_vevo_pillanatkep — a KIÁLLÍTÁSKORI vevőadat a szállítójegyre kerül.
--
-- MIÉRT: a jegy táblájában a `customer` (kiállításkori vevőnév) MÁR létezett,
-- kifejezetten azzal a szándékkal, hogy a vevő későbbi átnevezése ne írhassa
-- át visszamenőleg a papírt — de a nyomtatás ezt a mezőt nem is olvasta.
-- A szállítólevél és a CMR minden vevő-adatot (név, teljes cím, város, ország,
-- ADÓSZÁM) a vevőtörzs MAI sorából vett, a dokumentum NYELVÉT szintúgy.
-- Következmény: egy tavaly kiadott szállítólevél újranyomtatva a mai cégnevet,
-- a mai adószámot és a mai nyelvet hozta — UGYANAZZAL a sorszámmal. Egy
-- bizonylat-másolatnak a kiszállításkori adatot kell mutatnia; ez adóügyileg
-- és vámügyileg nem részletkérdés.
--
-- A DÖNTÉS: a `customer` mellé kerül a papíron szereplő TÖBBI vevő-adat is,
-- és a pillanatkép a KIÁLLÍTÁS pillanatában íródik — ami a v4-ben a
-- sorszám-pecsételés (`lib/sequenceStamp.ts`): a jegy akkor válik bizonylattá,
-- amikor számot kap.
--
-- VISSZAMENŐLEG NEM TÖLTÜNK FEL. Ez szándékos, és ellentétben áll a 0005
-- migrációval: ott a rögzítéskori db/doboz BIZONYÍTHATÓAN visszaszámolható
-- volt a tárolt dobozszámból. Itt nincs mihez mérni — a mai vevőtörzs-sorból
-- nem derül ki, hogy a tavalyi kiszállításkor is ez a cím és adószám állt-e
-- benne. A mai adat befagyasztása épp azt a hazugságot rögzítené kőbe, amit
-- ez a migráció megszüntetni akar. A meglévő 30 jegy tehát üres pillanatképpel
-- marad, és a nyomtatás rájuk a vevőtörzsre esik vissza — pontosan úgy, ahogy
-- eddig, csak most már dokumentáltan.
--
-- MÉRT HATÁS a 2026-08-31-i éles másolaton: 30 jegy, MIND pecsételt és MIND
-- kitöltött `customer` névvel — tehát a NÉV náluk valódi kiállításkori adat
-- (a v3 a jegy létrehozásakor írta be), és a nyomtatás mostantól ezt fogja
-- használni a vevőtörzs mai neve helyett. A többi mező marad tartalékos.
ALTER TABLE `delivery_notes` ADD `customer_address` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `customer_city` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `customer_country` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `customer_tax_number` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `delivery_notes` ADD `customer_language` text DEFAULT '' NOT NULL;
