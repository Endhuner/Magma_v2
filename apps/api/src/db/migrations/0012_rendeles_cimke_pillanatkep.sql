-- 0012 — a raklapcímke két hiányzó befagyasztott oszlopa (illesztési vizsgálat,
-- FGY-02). A rendelés a 0005 óta befagyasztja a db/dobozt, ÉPPEN azért, hogy
-- „egy termék-módosítás ne hamisítsa visszamenőleg a régi címkét" — ugyanazon a
-- raklapcímkén viszont a DARABSÚLY és a DOBOZ/RAKLAP továbbra is a terméktörzs
-- MAI értékéről jött. Mérve: a termék darabsúlyát 50 g-ról 80 g-ra írva
-- ugyanannak a rendelésnek a raklapcímkéje „Nettó: 80 kg · Bruttó: 60 kg"-ot
-- nyomtatott (a rendszer maga jelezte, hogy fizikailag lehetetlen, de kiadta);
-- a doboz/raklap 2-ről 5-re írásával a három raklapcímke 2/2/6 kartonról
-- 5/5/0-ra váltott — a harmadik lap üresre fordult.
--
-- Mindkettő NULL-alapértékű bővítés: a meglévő sorok viselkedése változatlan
-- (a betöltő NULL-nál a termék mai adatára esik vissza, pontosan a mai ág).
ALTER TABLE orders ADD COLUMN weight_per_piece REAL;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN boxes_per_pallet INTEGER;
