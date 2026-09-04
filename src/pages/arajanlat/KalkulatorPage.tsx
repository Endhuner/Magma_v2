/**
 * `/arajanlat/kalkulator` — darabár-kalkulátor (11. terv 3. feladat, 66. döntés).
 *
 * Ez az oldal SZERVERT NEM HÍV: tiszta számítás a contracts `calcQuote`
 * magjával, plusz egy eszközönként megjegyzett beállítás-blokk. A kapu így
 * kizárólag a `price-lists` mátrix-sor (a nav-bejegyzés `resource`-a) — az
 * árazás pénzügyi adat, operátornak és megtekintőnek alapból `none`.
 *
 * „SZERSZÁMÁR" MEZŐ SINCS: a v3-ban az „Ajánlatba emelés"-t táplálta, és mivel
 * az nem épült meg, a beírt érték SEHOVÁ nem ment — a darabárba nem, sehová.
 * Egy pénzügyi mező, ami némán elnyeli az adatot, rosszabb, mint a hiánya.
 *
 * „AJÁNLATBA EMELÉS" GOMB SZÁNDÉKOSAN NINCS (66. döntés): az Ajánlatok lista,
 * a QuoteDialog és a Quotation-PDF nem épül meg — nincs hova emelni. A
 * kalkulátor önálló számoló, az ajánlat Wordben készül.
 */
import { useState, type ReactElement } from 'react'
import { Plus, Trash, Warning } from '@phosphor-icons/react'
import { calcQuote, DEFAULT_QUOTE_CALC_SETTINGS, type QuoteCalcSettings } from '@produktivpro/contracts'
import { BTN2, FLD } from '@/components/tabla'
import { Mezo } from '@/components/Mezo'
import {
  beallitasBetolt,
  beallitasErvenyes,
  beallitasIr,
  beallitasTorol,
  hu,
  kesz,
  szam,
  utomunkaOsszeg,
  type UtomunkaSor,
} from './kalkulatorSeged'

/** A bemeneti mezők SZÖVEGKÉNT élnek, hogy a félkész bevitel is látszódjon. */
interface Bemenet {
  partNumber: string
  weightG: string
  yearlyQty: string
  cavityCount: string
  cycleTimeS: string
  machineName: string
  mpbEurPerKg: string
}

const URES: Bemenet = {
  partNumber: '',
  weightG: '',
  yearlyQty: '',
  cavityCount: '',
  cycleTimeS: '',
  machineName: DEFAULT_QUOTE_CALC_SETTINGS.machines[0].name,
  mpbEurPerKg: '',
}

export function KalkulatorPage(): ReactElement {
  const [b, setB] = useState<Bemenet>(URES)
  const [utomunka, setUtomunka] = useState<UtomunkaSor[]>([])
  const [fixPerPiece, setFixPerPiece] = useState('')
  const [beallitas, setBeallitas] = useState<QuoteCalcSettings>(beallitasBetolt)
  const [beallitasNyitva, setBeallitasNyitva] = useState(false)

  function mezo(patch: Partial<Bemenet>): void {
    setB({ ...b, ...patch })
  }

  /** A beállítás mentése azonnal az eszközre — nincs „Mentés" gomb. Az őr a
   *  KÖZÖS íróban van: a kiürített árfolyam- vagy lövésár-mező a defaultra esik
   *  vissza, nem rögzül nullaként. */
  function beallitastFrissit(kovetkezo: QuoteCalcSettings): void {
    const ervenyes = beallitasErvenyes(kovetkezo)
    setBeallitas(ervenyes)
    beallitasIr(ervenyes)
  }

  function gepetFrissit(index: number, patch: { shotFeeHuf?: number; maxShotWeightG?: number }): void {
    beallitastFrissit({
      ...beallitas,
      machines: beallitas.machines.map((g, i) => (i === index ? { ...g, ...patch } : g)),
    })
  }

  const szamolhato = kesz(b)
  const eredmeny = szamolhato
    ? calcQuote(
        {
          weightG: szam(b.weightG),
          yearlyQty: szam(b.yearlyQty),
          cavityCount: szam(b.cavityCount),
          cycleTimeS: szam(b.cycleTimeS),
          machineName: b.machineName,
          mpbEurPerKg: szam(b.mpbEurPerKg, beallitas.defaultMpbEurPerKg),
        },
        beallitas,
      )
    : null

  const utomunkaEur = utomunkaOsszeg(utomunka, beallitas.eurHuf)
  const fixEur = szam(fixPerPiece)
  const rateteEur = utomunkaEur + fixEur
  const osszDarabEur = eredmeny === null ? null : eredmeny.totalPerPieceEur + rateteEur
  const eviDb = szam(b.yearlyQty)

  return (
    <div className="flex flex-col gap-[14px]">
      <p className="text-[13px] text-fg-2">
        A darabár az <strong>anyagár</strong> (súly × MPB × leégés) és a{' '}
        <strong>munkadíj</strong> (gép lövésára ÷ fészekszám) összege, plusz az utómunka és a fix
        költség. Minden billentyűleütésre újraszámol.
      </p>

      <div className="grid gap-[14px] lg:grid-cols-2">
        {/* ------------------------- BAL: bemenetek ------------------------- */}
        <div className="flex flex-col gap-[12px]">
          <div className="flex flex-col gap-[11px] rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[13px]">
            <div className="flex flex-wrap gap-[11px]">
              <Mezo label="Rajzszám">
                <input
                  value={b.partNumber}
                  onChange={(e) => mezo({ partNumber: e.target.value })}
                  className={`${FLD} min-w-0 font-normal`}
                />
              </Mezo>
              <Mezo label="1 db súlya (g) *">
                <input
                  value={b.weightG}
                  onChange={(e) => mezo({ weightG: e.target.value })}
                  inputMode="decimal"
                  className={`${FLD} num min-w-0 text-right font-normal`}
                />
              </Mezo>
            </div>

            <div className="flex flex-wrap gap-[11px]">
              <Mezo label="Éves mennyiség (db)">
                <input
                  value={b.yearlyQty}
                  onChange={(e) => mezo({ yearlyQty: e.target.value })}
                  inputMode="numeric"
                  className={`${FLD} num min-w-0 text-right font-normal`}
                />
              </Mezo>
              <Mezo label="Fészekszám *">
                <input
                  value={b.cavityCount}
                  onChange={(e) => mezo({ cavityCount: e.target.value })}
                  inputMode="numeric"
                  className={`${FLD} num min-w-0 text-right font-normal`}
                />
              </Mezo>
              <Mezo label="Ciklusidő (s) *">
                <input
                  value={b.cycleTimeS}
                  onChange={(e) => mezo({ cycleTimeS: e.target.value })}
                  inputMode="decimal"
                  className={`${FLD} num min-w-0 text-right font-normal`}
                />
              </Mezo>
            </div>

            <div className="flex flex-wrap gap-[11px]">
              <Mezo label="Öntőgép">
                <select
                  value={b.machineName}
                  onChange={(e) => mezo({ machineName: e.target.value })}
                  className={`${FLD} min-w-0 font-normal`}
                >
                  {beallitas.machines.map((g) => (
                    <option key={g.name} value={g.name}>
                      {g.name} — {hu(g.shotFeeHuf, 0)} HUF/lövés
                    </option>
                  ))}
                </select>
              </Mezo>
              <Mezo label={`MPB anyagár (€/kg) — üresen ${hu(beallitas.defaultMpbEurPerKg, 0)}`}>
                <input
                  value={b.mpbEurPerKg}
                  onChange={(e) => mezo({ mpbEurPerKg: e.target.value })}
                  inputMode="decimal"
                  placeholder={String(beallitas.defaultMpbEurPerKg)}
                  className={`${FLD} num min-w-0 text-right font-normal`}
                />
              </Mezo>
            </div>
          </div>

          {/* ---------------------- utómunka-sorok ---------------------- */}
          <div className="flex flex-col gap-[10px] rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-medium">Utómunka</span>
              <button
                type="button"
                onClick={() => setUtomunka([...utomunka, { nev: '', cycleTimeS: '', hourlyRateHuf: '' }])}
                className={BTN2}
              >
                <Plus size={15} />
                Sor
              </button>
            </div>
            {utomunka.length === 0 ? (
              <p className="text-[13px] text-fg-2">Nincs utómunka-sor.</p>
            ) : (
              utomunka.map((sor, i) => (
                <div key={i} className="flex flex-wrap items-end gap-[9px]">
                  <input
                    value={sor.nev ?? ''}
                    onChange={(e) =>
                      setUtomunka(utomunka.map((s, j) => (j === i ? { ...s, nev: e.target.value } : s)))
                    }
                    placeholder="Megnevezés"
                    aria-label={`${i + 1}. utómunka megnevezése`}
                    className={`${FLD} min-w-[140px] flex-1`}
                  />
                  <input
                    value={sor.cycleTimeS}
                    onChange={(e) =>
                      setUtomunka(utomunka.map((s, j) => (j === i ? { ...s, cycleTimeS: e.target.value } : s)))
                    }
                    placeholder="idő (s)"
                    inputMode="decimal"
                    aria-label={`${i + 1}. utómunka ideje (s)`}
                    className={`${FLD} num w-[92px] text-right`}
                  />
                  <input
                    value={sor.hourlyRateHuf}
                    onChange={(e) =>
                      setUtomunka(
                        utomunka.map((s, j) => (j === i ? { ...s, hourlyRateHuf: e.target.value } : s)),
                      )
                    }
                    placeholder="óradíj (HUF)"
                    inputMode="decimal"
                    aria-label={`${i + 1}. utómunka óradíja (HUF)`}
                    className={`${FLD} num w-[112px] text-right`}
                  />
                  <button
                    type="button"
                    onClick={() => setUtomunka(utomunka.filter((_s, j) => j !== i))}
                    aria-label={`${i + 1}. utómunka-sor törlése`}
                    className={BTN2}
                  >
                    <Trash size={15} />
                  </button>
                </div>
              ))
            )}
            <label className="flex items-center gap-[8px] text-[13px] text-fg-2">
              Egyéb fix költség (€/db)
              <input
                value={fixPerPiece}
                onChange={(e) => setFixPerPiece(e.target.value)}
                inputMode="decimal"
                className={`${FLD} num w-[110px] text-right`}
              />
            </label>
          </div>

          {/* ------------------------ beállítások ------------------------ */}
          <div className="flex flex-col gap-[10px] rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[13px]">
            <button
              type="button"
              onClick={() => setBeallitasNyitva(!beallitasNyitva)}
              aria-expanded={beallitasNyitva}
              className="flex items-center justify-between text-left text-[14px] font-medium"
            >
              Beállítások
              <span className="text-[13px] font-normal text-fg-2">
                {beallitasNyitva ? 'Bezár' : 'Megnyit'}
              </span>
            </button>
            {beallitasNyitva && (
              <>
                <p className="text-[12px] text-fg-2">
                  Ezek a beállítások <strong>ezen az eszközön</strong> maradnak meg (böngésző-tárhely)
                  — nem szerver-beállítások, más gépen a saját értékei állnak.
                </p>
                <div className="flex flex-wrap gap-[11px]">
                  <Mezo label="Árfolyam (HUF/EUR)">
                    <input
                      value={String(beallitas.eurHuf)}
                      onChange={(e) =>
                        beallitastFrissit({ ...beallitas, eurHuf: szam(e.target.value) })
                      }
                      inputMode="decimal"
                      className={`${FLD} num min-w-0 text-right font-normal`}
                    />
                  </Mezo>
                  <Mezo label="Leégés (%)">
                    <input
                      value={String(beallitas.burnRate * 100)}
                      onChange={(e) =>
                        beallitastFrissit({ ...beallitas, burnRate: szam(e.target.value) / 100 })
                      }
                      inputMode="decimal"
                      className={`${FLD} num min-w-0 text-right font-normal`}
                    />
                  </Mezo>
                  <Mezo label="Engusz (%)">
                    <input
                      value={String(beallitas.sprueRate * 100)}
                      onChange={(e) =>
                        beallitastFrissit({ ...beallitas, sprueRate: szam(e.target.value) / 100 })
                      }
                      inputMode="decimal"
                      className={`${FLD} num min-w-0 text-right font-normal`}
                    />
                  </Mezo>
                  <Mezo label="Munkaóra / nap">
                    <input
                      value={String(beallitas.workHoursPerDay)}
                      onChange={(e) =>
                        beallitastFrissit({ ...beallitas, workHoursPerDay: szam(e.target.value) })
                      }
                      inputMode="decimal"
                      className={`${FLD} num min-w-0 text-right font-normal`}
                    />
                  </Mezo>
                </div>
                <div className="flex flex-col gap-[8px]">
                  {beallitas.machines.map((g, i) => (
                    <div key={g.name} className="flex flex-wrap items-center gap-[9px] text-[13px]">
                      <span className="w-[80px] text-fg-2">{g.name}</span>
                      <label className="flex items-center gap-[6px] text-fg-2">
                        lövésár (HUF)
                        <input
                          value={String(g.shotFeeHuf)}
                          onChange={(e) => gepetFrissit(i, { shotFeeHuf: szam(e.target.value) })}
                          inputMode="decimal"
                          aria-label={`${g.name} lövésára (HUF)`}
                          className={`${FLD} num w-[92px] text-right`}
                        />
                      </label>
                      <label className="flex items-center gap-[6px] text-fg-2">
                        max lövéssúly (g)
                        <input
                          value={String(g.maxShotWeightG)}
                          onChange={(e) => gepetFrissit(i, { maxShotWeightG: szam(e.target.value) })}
                          inputMode="decimal"
                          aria-label={`${g.name} maximális lövéssúlya (g)`}
                          className={`${FLD} num w-[92px] text-right`}
                        />
                      </label>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    beallitasTorol()
                    setBeallitas(DEFAULT_QUOTE_CALC_SETTINGS)
                  }}
                  className={`${BTN2} self-start`}
                >
                  Visszaállítás alapértékre
                </button>
              </>
            )}
          </div>
        </div>

        {/* ------------------------ JOBB: eredmény ------------------------ */}
        <div className="flex flex-col gap-[12px]">
          {eredmeny === null ? (
            <div className="rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[13px] text-[13px] text-fg-2">
              Add meg a súlyt, fészekszámot és ciklusidőt.
            </div>
          ) : (
            <>
              {eredmeny.shotWeightExceedsMachine && (
                <div className="flex items-start gap-[9px] rounded-[var(--radius-lg)] border border-bad bg-surface px-[14px] py-[11px] text-[13px] text-bad">
                  <Warning size={17} className="mt-[1px] shrink-0" weight="fill" />
                  <span>
                    A lövés súlya ({hu(eredmeny.shotWeightG, 0)} g) meghaladja a(z){' '}
                    {eredmeny.machine.name} gép kapacitását ({hu(eredmeny.machine.maxShotWeightG, 0)} g)!
                  </span>
                </div>
              )}

              <div className="flex flex-col gap-[9px] rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[13px]">
                <Ertek cimke="Anyagár / 100 db" ertek={`${hu(eredmeny.materialPer100Eur, 4)} €`} />
                <Ertek cimke="Munkadíj / 100 db" ertek={`${hu(eredmeny.laborPer100Eur, 4)} €`} />
                {rateteEur > 0 && (
                  <Ertek cimke="Utómunka + fix / db" ertek={`${hu(rateteEur, 5)} €`} />
                )}
                <div className="mt-[3px] flex items-baseline justify-between border-t border-border pt-[10px]">
                  <span className="text-[14px] font-medium">Össz darabár</span>
                  <span className="num text-right">
                    <strong className="text-[20px]">{hu(osszDarabEur, 5)} €</strong>
                    <span className="ml-[8px] text-[13px] text-fg-2">
                      ({hu(osszDarabEur === null ? null : osszDarabEur * 100, 4)} € / 100 db)
                    </span>
                  </span>
                </div>
                {/* Kerekítés-optika: a fenti tételek KEREKÍTVE látszanak, az
                    össz darabár viszont a kerekítetlen értékekből számol — a
                    kettő az utolsó jegyben eltérhet (3,6677 + 12,1622 =
                    15,8299, a pontos összeg 15,8298). A végösszeget nem
                    rontjuk el a látszatért, inkább kimondjuk. */}
                <p className="text-[12px] text-fg-2">
                  A tételek kerekített értékek; az össz darabár a kerekítetlen
                  tételekből számol, ezért az utolsó jegyben eltérhet a fenti
                  sorok összegétől. A végösszeg a pontosabb.
                </p>
              </div>

              <div className="flex flex-col gap-[9px] rounded-[var(--radius-lg)] border border-border bg-surface px-[14px] py-[13px]">
                <span className="text-[14px] font-medium">Kapacitás</span>
                <Ertek cimke="Lövés súlya engusszal" ertek={`${hu(eredmeny.shotWeightG, 2)} g`} />
                <Ertek
                  cimke="Gép óradíja"
                  ertek={`${hu(eredmeny.machineHourlyHuf, 0)} HUF · ${hu(eredmeny.machineHourlyEur, 2)} €`}
                />
                <Ertek
                  cimke="Kapacitás"
                  ertek={`${hu(eredmeny.piecesPerHour, 0)} db/óra · ${hu(eredmeny.piecesPerDay, 0)} db/nap`}
                />
                {eviDb > 0 && (
                  <>
                    <Ertek
                      cimke="Éves leöntés"
                      ertek={`${hu(eredmeny.daysForYearlyQty, 2)} nap · ${hu(eredmeny.hoursForYearlyQty, 1)} óra`}
                    />
                    <Ertek cimke="Éves anyagigény" ertek={`${hu(eredmeny.yearlyMaterialKg, 1)} kg`} />
                  </>
                )}
              </div>
            </>
          )}

          <p className="text-[12px] leading-[1.6] text-fg-2">
            A <strong>munkadíj a gép lövésárából és a fészekszámból</strong> számol — a ciklusidő és
            a gép óradíja csak kijelzett kapacitás-adat, az árba nem megy bele.
            <br />
            Nyomtatható összefoglaló nincs — az ajánlat Wordben készül (66. döntés).
          </p>
        </div>
      </div>
    </div>
  )
}

/** Egy cimke–érték sor az eredmény-hasábban. */
function Ertek({ cimke, ertek }: { cimke: string; ertek: string }): ReactElement {
  return (
    <div className="flex items-baseline justify-between gap-[10px] text-[13px]">
      <span className="text-fg-2">{cimke}</span>
      <span className="num font-medium">{ertek}</span>
    </div>
  )
}
