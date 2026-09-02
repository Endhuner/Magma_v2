-- 0009_muszak_egyediseg — egy rendelés + nap + műszak hármasra egy rögzítés.
-- A v3 csak kliens-kódban tiltotta a duplikátumot; a próba-adat ellenőrizve
-- (az 55 sorban nincs duplikátum), a migráció biztonságos. A megsértését a
-- classifySqliteError 409-re fordítja.
CREATE UNIQUE INDEX `shifts_order_date_shift_unique_idx`
  ON `production_shifts` (`order_id`, `date`, `shift`);
