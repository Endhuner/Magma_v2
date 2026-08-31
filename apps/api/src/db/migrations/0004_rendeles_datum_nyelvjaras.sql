-- 0004_rendeles_datum_nyelvjaras — az `orders` három dátum-oszlopa EGY alakra.
--
-- A valós adatban a rendelés-dátumok két nyelvjárásban állnak: 18 sor
-- `2026-05-26` alakú, 14 sor `2026/07/03` alakú. A séma `YYYY-MM-DD`-t
-- dokumentál (`schema.ts`, orders.orderDate/requiredDate/pickupDate), és a
-- felület `<input type="date">`-je is kizárólag ezt írja — a per-jeles sorok a
-- v1-ből örökölt maradék.
--
-- MIÉRT ADAT-JAVÍTÁS ÉS NEM KÉPERNYŐ-JAVÍTÁS: a `crudFactory` a `required_date`
-- oszlopon SZTRING-összehasonlítással szűr (`?from=`/`?to=`) és rendez
-- (`?sort=requiredDate`). A '-' (0x2D) kisebb, mint a '/' (0x2F), tehát a két
-- nyelvjárás keveredve értelmetlen sorrendet ad (előbb MINDEN kötőjeles sor,
-- utána MINDEN per-jeles, dátumtól függetlenül), és a felső határ némán,
-- üzenet nélkül kizárja a per-jeles sorokat: egy `to=2026-12-31` szűrő a
-- `2026/07/03` határidőt is elhagyná. Ugyanez érintené a szállítólevél-
-- sablonok dátum-formázását és minden későbbi rendelés-nézetet, ezért a
-- javítás egyszer, az adaton történik.
--
-- Idempotens: a `replace` egy már kötőjeles értéken nem változtat. Az
-- `updated_at`-hoz SZÁNDÉKOSAN nem nyúlunk — ez formátum-egységesítés, nem
-- üzleti szerkesztés, tehát nem érvénytelenít nyitott szerkesztéseket.
UPDATE orders
   SET order_date    = replace(order_date, '/', '-'),
       required_date = replace(required_date, '/', '-'),
       pickup_date   = replace(pickup_date, '/', '-')
 WHERE order_date LIKE '%/%' OR required_date LIKE '%/%' OR pickup_date LIKE '%/%';
