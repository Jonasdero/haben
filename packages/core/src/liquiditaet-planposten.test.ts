import { describe, expect, it } from "vitest";
import { liquiditaetsVorschau, quellePfad, type LiquiditaetsPosten } from "./liquiditaet.ts";
import {
  ALLE_PLANPOSTEN,
  ohnePlanposten,
  planpostenAbgelaufenAm,
  planpostenAbgelaufenText,
  planpostenPosten,
  planpostenRhythmusText,
  type Planposten,
} from "./liquiditaet-planposten.ts";
import { rueckblick } from "./liquiditaet-rueckblick.ts";

const planposten = (rest: Partial<Planposten> = {}): Planposten => ({
  id: "p1",
  text: "Privatentnahme",
  richtung: "aus",
  betrag: 300_000,
  ersterTermin: "2026-12-01",
  rhythmus: "P1M",
  ende: null,
  sicherheit: "erwartet",
  ...rest,
});

const tage = (p: Partial<Planposten>, heute: string, bis: string) => planpostenPosten(planposten(p), { heute, bis }).map((x) => x.datum);

describe("Planposten der Liquiditätsvorschau (#2760)", () => {
  it("monatlich ab dem 1. des nächsten Monats: sechsmal in sechs Monaten, am Wochenende nicht verschoben, Quelle „Von Hand“", () => {
    const posten = planpostenPosten(planposten(), { heute: "2026-11-20", bis: "2027-05-19" });
    // 01.05.2027 ist ein Samstag und ein Feiertag
    expect(posten.map((p) => p.datum)).toEqual(["2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01"]);
    expect(posten[0]).toEqual({
      datum: "2026-12-01",
      betrag: 300_000,
      richtung: "aus",
      text: "Privatentnahme",
      quelle: { art: "planposten", id: "p1" },
      sicherheit: "erwartet",
    });
    expect(quellePfad(posten[0]!.quelle)).toBe("/auswertungen/liquiditaet?planposten=p1");
    const vorschau = liquiditaetsVorschau({ heute: "2026-11-20", horizont: "6m", start: 0, posten });
    expect(vorschau.ausgaenge).toBe(1_800_000);
    expect(vorschau.zeitraeume.flatMap((z) => z.posten).every((p) => !p.ueberfaellig)).toBe(true);
  });

  it.each([
    ["einmalig in der Zukunft", { rhythmus: null, ersterTermin: "2026-12-05" }, ["2026-12-05"]],
    ["einmalig heute zählt noch", { rhythmus: null, ersterTermin: "2026-11-20" }, ["2026-11-20"]],
    ["einmalig gestern zählt nicht", { rhythmus: null, ersterTermin: "2026-11-19" }, []],
    ["einmalig nach dem Horizont", { rhythmus: null, ersterTermin: "2027-05-20" }, []],
    ["vierteljährlich, begonnen vor heute", { rhythmus: "P3M", ersterTermin: "2026-01-15" }, ["2027-01-15", "2027-04-15"]],
    ["jährlich, begonnen vor Jahren", { rhythmus: "P1Y", ersterTermin: "2020-02-29" }, ["2027-02-28"]],
    ["monatlich seit mehr als zehn Jahren", { ersterTermin: "2010-01-05", ende: "2027-01-31" }, ["2026-12-05", "2027-01-05"]],
    [
      "am 31. in kürzeren Monaten der letzte Tag",
      { ersterTermin: "2026-10-31", ende: "2027-03-31" },
      ["2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"],
    ],
    ["der Tag des Endes zählt mit", { ende: "2027-01-01" }, ["2026-12-01", "2027-01-01"]],
    ["ein Tag vor dem Termin endet davor", { ende: "2026-12-31" }, ["2026-12-01"]],
  ] satisfies [string, Partial<Planposten>, string[]][])("%s", (_, rest, erwartet) => {
    expect(tage(rest, "2026-11-20", "2027-05-19")).toEqual(erwartet);
  });

  it.each([
    ["einmalig gestern", { rhythmus: null, ersterTermin: "2026-11-19" }, "2026-11-19"],
    ["einmalig heute noch nicht", { rhythmus: null, ersterTermin: "2026-11-20" }, null],
    ["monatlich ohne Ende nie", { ersterTermin: "2020-01-01" }, null],
    ["bis zum Ende kommt noch einer", { ersterTermin: "2026-09-15", ende: "2026-12-20", rhythmus: "P3M" }, null],
    // Das Ende liegt noch vor uns, ein Termin kommt bis dahin aber nicht mehr
    ["kein Termin mehr bis zum Ende", { ersterTermin: "2026-08-15", ende: "2026-12-10", rhythmus: "P3M" }, "2026-11-15"],
  ] satisfies [string, Partial<Planposten>, string | null][])("abgelaufen: %s", (_, rest, erwartet) => {
    expect(planpostenAbgelaufenAm(planposten(rest), "2026-11-20")).toBe(erwartet);
  });

  it("nennt Rhythmus und Ablauf im Klartext", () => {
    expect(planpostenRhythmusText(null)).toBe("einmalig");
    expect(planpostenRhythmusText("P3M")).toBe("vierteljährlich");
    expect(planpostenAbgelaufenText("Laptop", "2026-11-19")).toBe("Planposten „Laptop“ ist abgelaufen, der letzte Termin war am 19.11.2026.");
  });

  it("lässt im Szenario einen oder alle weg, alles andere bleibt", () => {
    const [entnahme] = planpostenPosten(planposten({ rhythmus: null }), { heute: "2026-11-20", bis: "2027-05-19" });
    const [laptop] = planpostenPosten(planposten({ id: "p2", text: "Laptop", rhythmus: null }), { heute: "2026-11-20", bis: "2027-05-19" });
    // Ein Beleg mit derselben ID ist kein Planposten
    const beleg: LiquiditaetsPosten = { ...laptop!, quelle: { art: "beleg", id: "p2" } };
    const posten = [entnahme!, laptop!, beleg];
    expect(ohnePlanposten(posten, "p2")).toEqual([entnahme, beleg]);
    expect(ohnePlanposten(posten, ALLE_PLANPOSTEN)).toEqual([beleg]);
  });

  it("Rückblick: eine geplante und gezahlte Privatentnahme gleicht sich in einer Gruppe aus", () => {
    const { gruende } = rueckblick({
      aufnahme: {
        datum: "2026-11-30",
        start: 1_000_000,
        tage: [1_000_000, 700_000, 700_000, 700_000, 700_000, 700_000, 700_000],
        wochen: [{ von: "2026-11-30", bis: "2026-12-06", quellen: { planposten: -300_000 } }],
      },
      start: 1_000_000,
      bewegungen: [{ datum: "2026-12-02", gruppe: "andere", betrag: -300_000 }],
      bekanntBis: "2026-12-06",
      raster: "woche",
    });
    expect(gruende!.zeilen).toEqual([{ gruppe: "andere", erwartet: -300_000, tatsaechlich: -300_000, abweichung: 0 }]);
  });
});
