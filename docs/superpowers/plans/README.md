# ProduktívPro v4 — implementációs tervek

Öt terv, egymásra épülve. Mindegyik önmagában is működő szoftvert ad — ez a feltétel szabta meg a vágásokat.

| # | Terv | Mi működik a végén |
|---|---|---|
| — | **[Kötelező döntések](00-dontesek.md)** | 44 feloldott ellentmondás; minden terv erre épül |
| 1 | **[Váz, backend alap](2026-08-29-v4-01-vaz-backend-alap.md)** | Futó API: validált konfiguráció, migrált adatbázis, PIN-belépés, őszinte `/ready` |
| 2 | **[Séma és keresztmetsző szolgáltatások](2026-08-29-v4-02-sema-es-keresztmetszo.md)** | 29 táblás séma; audit, lomtár, sorszám-foglalás, konkurencia, SSE, mentés, PDF |
| 3 | **[Felület](2026-08-29-v4-03-felulet.md)** | Beléphető, navigálható alkalmazás; minden hiba eljut a képernyőig |
| 4 | **[Jelenlét](2026-08-29-v4-04-jelenlet.md)** | PIN-es kioszk, napi lista, nyomtatható havi ív, szabadságok, offline sor |
| 5 | **[Adatátvétel (ETL)](2026-08-29-v4-05-etl.md)** | A v3.5.1 adata átvehető úgy, hogy semmi nem romlik el némán |

**[`blocks/`](blocks/README.md)** — 132 referencia-implementáció (~1,2 MB). Ezek **vázlatok**: tizennégy szerző írta őket egymástól függetlenül, és a 44 döntés oldja fel a köztük lévő ellentmondásokat. A tervek minden lépésnél megmondják, melyik döntést kell alkalmazni.

## Forrásdokumentumok

- [Váz + jelenlét terv](../specs/2026-08-29-produktivpro-v4-vaz-jelenlet-design.md) — mit építünk és miért
- [Futtatás, konfiguráció, hibakiszűrés](../specs/2026-08-29-produktivpro-v4-futtatas-es-hibakiszures.md) — 35 env-változó, 11 hibaosztály, lokális runbook
- [`design/`](../../../design/) — a jóváhagyott képernyőtervek forrása

## A vezérelv

A v3.5.1 nem attól romlott el, hogy rossz kód volt benne, hanem attól, hogy **a hibák nem látszottak**: 298 toast-hívás kirenderelt `<Toaster />` nélkül, hiányzó `setErrorHandler`, statikus `/health`, néma `catch`-ek. A v4 minden döntése ide fut vissza — ami elromlik, azt lássuk.
