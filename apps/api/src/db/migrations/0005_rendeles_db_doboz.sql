-- 0005_rendeles_db_doboz — a `db/doboz` BEKERÜL a rendelésbe.
--
-- MIÉRT: a rendszer eddig felemásan fagyasztott. A rendelés rögzítette a
-- MENNYISÉGEKET (darab, dobozszám, raklapszám, bruttó súly, anyagigény,
-- tervezett óra), a NYOMTATOTT CÍMKE viszont mindig frissen olvasta a
-- terméktörzset — onnan jött a db/doboz is. Egy termék-módosítás így
-- visszamenőleg HAMISÍTOTTA a régi papírt: állítsd át a db/dobozt 100-ról
-- 120-ra, és a tavalyi rendelés (1000 db, 10 doboz) újranyomtatott
-- dobozcímkéjén már „120 db/doboz" áll — 10 × 120 = 1200 db egy 1000 db-os
-- rendelésen. A raklapcímkén ugyanez a NETTÓ súlyt tolta el, miközben a
-- BRUTTÓ a rendelés régi értékéből jött: a nettó nagyobb lehetett a bruttónál.
--
-- A DÖNTÉS: nem visszamenőleges újraszámolás (az lezárt, kiszállított munkák
-- adatát írná át), hanem RÖGZÍTÉSKORI BEFAGYASZTÁS — következetesen, a
-- papíron is. Innentől a címke ezt az oszlopot használja, és csak akkor esik
-- vissza a termék MAI értékére, ha itt nincs adat.
ALTER TABLE `orders` ADD `pieces_per_box` integer;
--> statement-breakpoint
-- FELTÖLTÉS — csak ott, ahol a rögzítéskori érték BIZONYÍTHATÓAN visszaszámolható.
--
-- A mai adaton a tárolt dobozszám kivétel nélkül `felkerekít(darab ÷ db/doboz)`
-- a termék jelenlegi db/dobozával (19/19 olyan sor, ahol van dobozszám). Ez az
-- egyezés a bizonyíték arra, hogy a termék db/doboza a rendelés felvétele óta
-- NEM változott — tehát a mai érték egyben a rögzítéskori is, és nyugodtan
-- befagyasztható. Ahol az egyenlőség nem áll (mert időközben módosult a
-- termék), ott a rögzítéskori értéket nem tudjuk visszafejteni: a mező NULL
-- marad, és a címke a termékre esik vissza — pontosan úgy, ahogy eddig.
--
-- A `(a + b - 1) / b` egész-osztásos felkerekítés SZÁNDÉKOS: az SQLite
-- `ceil()`-je fordítási kapcsolótól függ (SQLITE_ENABLE_MATH_FUNCTIONS), az
-- egész-osztás nem.
--
-- MÉRT HATÁS a 2026-08-31-i éles másolaton: 32 rendelésből 22 kapott értéket,
-- 10 maradt NULL — mind a 10-nek EGYÁLTALÁN NINCS dobozszáma, tehát nem volt
-- mihez mérni. Ellenpélda (van dobozszám, de nem jön ki a képlet) nulla darab.
--
-- Az `updated_at`-hoz SZÁNDÉKOSAN nem nyúlunk: ez a meglévő állapot
-- rögzítése, nem üzleti szerkesztés — nem érvénytelenít nyitott szerkesztéseket.
UPDATE `orders`
   SET `pieces_per_box` = (SELECT p.`pieces_per_box` FROM `products` p WHERE p.`id` = `orders`.`product_id`)
 WHERE `boxes_count` IS NOT NULL
   AND `amount_pc` > 0
   AND EXISTS (
         SELECT 1 FROM `products` p
          WHERE p.`id` = `orders`.`product_id`
            AND p.`pieces_per_box` IS NOT NULL
            AND p.`pieces_per_box` > 0
            AND `orders`.`boxes_count` = (`orders`.`amount_pc` + p.`pieces_per_box` - 1) / p.`pieces_per_box`
       );
