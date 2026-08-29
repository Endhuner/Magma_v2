/**
 * PIN-hash segédek bcrypt-tel.
 *
 * A PIN 4–8 számjegy → kicsi entrópia, ezért kell mellé a `lockout.ts`
 * zárolása. A cost-faktor 10: egy ellenőrzés ~50–100 ms, ami egy belépésnél
 * nem kritikus, brute-force-nál viszont drága.
 *
 * KONSTANS IDŐ: ha nincs felhasználó (vagy inaktív), akkor is lefuttatunk egy
 * bcrypt-összehasonlítást egy VALÓDI dummy hash ellen. A v3.5.1-ben a dummy
 * hash érvénytelen volt (`$2a$10$abcdefghijklmnopqrstuv` — túl rövid), így a
 * bcrypt azonnal elszállt/visszatért, és a válaszidőből meg lehetett
 * állapítani, hogy létezik-e az adott felhasználó.
 */
import bcrypt from 'bcryptjs'

const SALT_ROUNDS = 10

/**
 * Valódi, érvényes bcrypt-hash — csak az időzítés kiegyenlítésére.
 * Egyszer, modulbetöltéskor készül (~80 ms).
 */
const DUMMY_HASH = bcrypt.hashSync('konstans-ido-dummy-pin', SALT_ROUNDS)

export function hashPin(pin: string): string {
  return bcrypt.hashSync(pin, SALT_ROUNDS)
}

/**
 * PIN ellenőrzése. Hiányzó/hibás hash esetén is fut egy teljes bcrypt-kör,
 * hogy a válaszidő ne árulja el a felhasználó létezését.
 */
export function verifyPin(pin: string, hash: string | null | undefined): boolean {
  if (!hash) {
    bcrypt.compareSync(pin, DUMMY_HASH)
    return false
  }
  try {
    return bcrypt.compareSync(pin, hash)
  } catch {
    // Sérült hash a DB-ben: ugyanaz a költség, de sosem enged be.
    bcrypt.compareSync(pin, DUMMY_HASH)
    return false
  }
}
