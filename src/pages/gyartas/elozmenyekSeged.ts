/**
 * Az Előzmények tiszta segédrétege (9. terv 3. feladat) — minden, ami
 * hálózat és React nélkül tesztelhető: szűrés, rendezés, összesítő.
 *
 * A teljes műszaklista MEMÓRIÁBAN szűrődik (55 sor — lapozás akkor, ha
 * valaha lassul), az összesítő a SZŰRT halmazra számol, a rendeléslista-
 * összesítő idiómája szerint.
 */

/** A `GET /shifts` sorának a szűréshez/rendezéshez kellő szelete. */
export interface SzurhetoSor {
  date: string
  shift: string
  machineId: string | null
  machineName: string
  customerName: string
  productName: string
  designation: string
  orderNumber: string
  ownOrderNumber: string
  notes: string
  shotsCount: number
  producedQuantity: number
}

export interface ElozmenySzuro {
  /** Dátum ettől (YYYY-MM-DD, zárt intervallum). Üres/hiányzó = nincs alsó határ. */
  tol?: string
  /** Dátum eddig. */
  ig?: string
  /** Gép-azonosító — a gép nélküli (null) sor gép-szűrőnél kiesik. */
  gepId?: string
  /** Vevő neve (a lista saját értékkészletéből, pontos egyezés). */
  vevo?: string
  /** Szabadszöveg: termék / rajzszám / vevő / rendelésszám / saját szám / gép / megjegyzés. */
  szoveg?: string
}

export function szurtSorok<T extends SzurhetoSor>(
  sorok: readonly T[],
  szuro: ElozmenySzuro,
): T[] {
  const tu = (szuro.szoveg ?? '').trim().toLowerCase()
  return sorok.filter((s) => {
    if (szuro.tol !== undefined && szuro.tol !== '' && s.date < szuro.tol) return false
    if (szuro.ig !== undefined && szuro.ig !== '' && s.date > szuro.ig) return false
    if (szuro.gepId !== undefined && szuro.gepId !== '' && s.machineId !== szuro.gepId) return false
    if (szuro.vevo !== undefined && szuro.vevo !== '' && s.customerName !== szuro.vevo) return false
    if (tu !== '') {
      const talalat = [
        s.productName,
        s.designation,
        s.customerName,
        s.orderNumber,
        s.ownOrderNumber,
        s.machineName,
        s.notes,
      ].some((mezo) => mezo.toLowerCase().includes(tu))
      if (!talalat) return false
    }
    return true
  })
}

export interface ElozmenyOsszesito {
  muszak: number
  loves: number
  darab: number
  /** Átlag lövés/műszak, egészre kerekítve. Üres halmazon 0. */
  atlagLoves: number
}

/** Az összesítő a KAPOTT (már szűrt) halmazra számol. */
export function osszesito(
  sorok: readonly Pick<SzurhetoSor, 'shotsCount' | 'producedQuantity'>[],
): ElozmenyOsszesito {
  const muszak = sorok.length
  let loves = 0
  let darab = 0
  for (const s of sorok) {
    loves += s.shotsCount
    darab += s.producedQuantity
  }
  return { muszak, loves, darab, atlagLoves: muszak === 0 ? 0 : Math.round(loves / muszak) }
}

/** A rendezhető oszlopok. A `-` előtag csökkenőt jelent (a szerver-sort mintája). */
export type RendezoKulcs = 'datum' | 'loves' | 'darab'

export function rendezettSorok<T extends Pick<SzurhetoSor, 'date' | 'shift' | 'shotsCount' | 'producedQuantity'>>(
  sorok: readonly T[],
  rendezes: string,
): T[] {
  const csokkeno = rendezes.startsWith('-')
  const kulcs = (csokkeno ? rendezes.slice(1) : rendezes) as RendezoKulcs
  const elojel = csokkeno ? -1 : 1
  return [...sorok].sort((a, b) => {
    let d: number
    if (kulcs === 'loves') d = a.shotsCount - b.shotsCount
    else if (kulcs === 'darab') d = a.producedQuantity - b.producedQuantity
    // Dátum+műszak: azonos napon a 'de' megelőzi a 'du'-t — a sima
    // szöveg-összevetés pont ezt adja.
    else d = `${a.date} ${a.shift}`.localeCompare(`${b.date} ${b.shift}`)
    return elojel * d
  })
}
