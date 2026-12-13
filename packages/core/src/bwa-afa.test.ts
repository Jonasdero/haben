import { describe, expect, it } from "vitest";
import { afaAnteiligIn, afaBuchungstag, afaMonate, anlagenPosten, gleichmaessig, mitAnlagenverzeichnis, type BwaAnlagenJahr } from "./bwa-afa.ts";
import { monthIndex } from "./afa-stufenplan.ts";
import type { BwaEuerPosten } from "./bwa.ts";

/*
 * AfA monatlich anteilig in der BWA (#1635): Monatsanteile je Methode, Abgang, Sonder-AfA, IAB, Privatnutzung und die
 * gebuchte AfA ohne doppelte Zählung. Alle Beträge erfunden.
 */

const anlage = (a: Partial<BwaAnlagenJahr>): BwaAnlagenJahr => ({
  id: "a1",
  name: "Drehbank",
  kind: "sonstiges",
  method: "linear",
  acquisitionDate: "2026-03-12",
  openingDate: null,
  disposalDate: null,
  usefulLifeMonths: 36,
  jahr: 2026,
  gebucht: false,
  afa: 100_000,
  afaOhneHerabsetzung: 100_000,
  sonderAfa: 0,
  restbuchwert: 0,
  privatnutzung: [],
  entnahme: null,
  ...a,
});

/** Beträge je Datum und Zeile, zum Vergleichen */
const je = (a: BwaAnlagenJahr, gebuchteAfa?: number) => anlagenPosten(a, gebuchteAfa).map((p) => [p.datum, p.zeilen] as const);
const summe = (a: BwaAnlagenJahr, zeile: string, gebuchteAfa?: number) =>
  anlagenPosten(a, gebuchteAfa).reduce((s, p) => s + ((p.zeilen as Record<string, number>)[zeile] ?? 0), 0);
const monatsende = (jahr: number, monate: number[]) => monate.map((m) => new Date(Date.UTC(jahr, m, 0)).toISOString().slice(0, 10));

describe("gleichmaessig", () => {
  it("verteilt auf die Summe gerundet, kein Cent geht verloren", () => {
    expect(gleichmaessig(100_001, 12).reduce((s, b) => s + b, 0)).toBe(100_001);
    expect(gleichmaessig(1_000, 3)).toEqual([333, 334, 333]);
    expect(gleichmaessig(-1_000, 3)).toEqual([-333, -334, -333]);
  });
});

describe("Monatsanteile je Methode", () => {
  it("linear: Zwölftel ab dem Anschaffungsmonat, am Monatsende", () => {
    const posten = je(anlage({}));
    expect(posten.map(([d]) => d)).toEqual(monatsende(2026, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    expect(posten.every(([, z]) => (z as { afa: number }).afa === 10_000)).toBe(true);
  });

  it("linear: im letzten Jahr nur bis zum Ende der Nutzungsdauer", () => {
    expect(afaMonate(anlage({ jahr: 2029 }))).toEqual([2029 * 12, 2029 * 12 + 1]);
    expect(je(anlage({ jahr: 2029, afa: 20_000, afaOhneHerabsetzung: 20_000 }))).toEqual([
      ["2029-01-31", { afa: 10_000 }],
      ["2029-02-28", { afa: 10_000 }],
    ]);
  });

  it("linear ohne Nutzungsdauer (unvollständige Daten): nur der Anschaffungsmonat", () => {
    expect(afaMonate(anlage({ usefulLifeMonths: null }))).toEqual([2026 * 12 + 2, 2026 * 12 + 2]);
  });

  it("linear mit Übernahme: ab dem Monat der Übernahme", () => {
    expect(afaMonate(anlage({ acquisitionDate: "2024-03-12", openingDate: "2026-07-01", usefulLifeMonths: 60 }))).toEqual([2026 * 12 + 6, 2026 * 12 + 11]);
  });

  it("degressiv: im Anschaffungsjahr zeitanteilig ab dem Anschaffungsmonat, danach zwölf Monate", () => {
    const a = anlage({ method: "degressiv", acquisitionDate: "2025-10-02", usefulLifeMonths: 120, jahr: 2025, afa: 25_000, afaOhneHerabsetzung: 25_000 });
    expect(je(a)).toEqual(monatsende(2025, [10, 11, 12]).map((d, i) => [d, { afa: [8_333, 8_334, 8_333][i] }]));
    expect(afaMonate({ ...a, jahr: 2026 })).toEqual([2026 * 12, 2026 * 12 + 11]);
  });

  it("digital mit Nutzungsdauer (etwa aus einem Import): trotzdem ganz im Anschaffungsmonat", () => {
    expect(je(anlage({ method: "digital", usefulLifeMonths: 36, afa: 240_000, afaOhneHerabsetzung: 240_000 }))).toEqual([["2026-03-31", { afa: 240_000 }]]);
  });

  it("digital und GWG: ganz im Anschaffungsmonat", () => {
    expect(je(anlage({ method: "digital", usefulLifeMonths: null, afa: 240_000, afaOhneHerabsetzung: 240_000 }))).toEqual([["2026-03-31", { afa: 240_000 }]]);
    expect(je(anlage({ method: "gwg", usefulLifeMonths: null, afa: 70_000, afaOhneHerabsetzung: 70_000 }))).toEqual([["2026-03-31", { gwg: 70_000 }]]);
  });

  it("Elektro: das erste Jahr ganz im Anschaffungsmonat, die Folgejahre auf zwölf Monate, im Abgangsjahr bis zum Abgang", () => {
    const a = anlage({ method: "elektro", acquisitionDate: "2026-09-15", usefulLifeMonths: null, afa: 3_000_000, afaOhneHerabsetzung: 3_000_000 });
    expect(je(a)).toEqual([["2026-09-30", { afa: 3_000_000 }]]);
    const folgejahr = je({ ...a, jahr: 2027, afa: 400_000, afaOhneHerabsetzung: 400_000 });
    expect(folgejahr.map(([d]) => d)).toEqual(monatsende(2027, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    expect(summe({ ...a, jahr: 2027, afa: 400_000, afaOhneHerabsetzung: 400_000 }, "afa")).toBe(400_000);
    expect(afaMonate({ ...a, jahr: 2028, disposalDate: "2028-04-20" })).toEqual([2028 * 12, 2028 * 12 + 3]);
  });

  it("Sammelposten: das Fünftel des ersten Jahres ab dem Anschaffungsmonat, danach zwölf Monate, ein Abgang ändert nichts", () => {
    const a = anlage({ method: "sammelposten", acquisitionDate: "2026-06-08", usefulLifeMonths: null, afa: 18_000, afaOhneHerabsetzung: 18_000 });
    expect(je(a)).toEqual(
      monatsende(2026, [6, 7, 8, 9, 10, 11, 12]).map((d, i) => [d, { sammelposten: [2_571, 2_572, 2_571, 2_572, 2_571, 2_572, 2_571][i] }]),
    );
    expect(summe(a, "sammelposten")).toBe(18_000);
    const abgang = { ...a, jahr: 2027, disposalDate: "2027-02-10" };
    expect(afaMonate(abgang)).toEqual([2027 * 12, 2027 * 12 + 11]);
    expect(je(abgang).map(([d]) => d)[0]).toBe("2027-01-31");
    // Gebucht wird am Abgangstag, ohne Restbuchwert (§ 6 Abs. 2a Satz 3 EStG)
    expect(afaBuchungstag(abgang)).toBe("2027-02-10");
  });
});

describe("Abgang, Sonder-AfA, IAB und Privatnutzung", () => {
  it("Abgang: AfA bis zum Abgangsmonat, Restbuchwert, Entnahme und Umsatzsteuer am Abgangstag", () => {
    const a = anlage({
      jahr: 2027,
      disposalDate: "2027-05-10",
      afa: 50_000,
      afaOhneHerabsetzung: 50_000,
      restbuchwert: 150_000,
      entnahme: { wert: 120_000, ust: 22_800 },
    });
    expect(je(a)).toEqual([
      ["2027-01-31", { afa: 10_000 }],
      ["2027-02-28", { afa: 10_000 }],
      ["2027-03-31", { afa: 10_000 }],
      ["2027-04-30", { afa: 10_000 }],
      ["2027-05-10", { afa: 10_000 }],
      ["2027-05-10", { restbuchwert: 150_000 }],
      ["2027-05-10", { anlagenabgang: 120_000 }],
      ["2027-05-10", { ustEntnahmen: 22_800 }],
    ]);
  });

  it("Sonder-AfA nach § 7g nicht verteilt, im Monat der Buchung", () => {
    const posten = je(anlage({ sonderAfa: 40_000 }));
    expect(posten.filter(([, z]) => "sonderAfa" in z)).toEqual([["2026-12-31", { sonderAfa: 40_000 }]]);
    expect(je(anlage({ sonderAfa: 40_000, disposalDate: "2026-11-03", afa: 90_000, afaOhneHerabsetzung: 90_000 })).at(-1)).toEqual([
      "2026-11-03",
      { sonderAfa: 40_000 },
    ]);
  });

  it("IAB: die Monate nach dem Plan ohne Herabsetzung, die Abweichung im Dezember; zusammen die steuerliche AfA", () => {
    const a = anlage({ afa: 60_000, afaOhneHerabsetzung: 100_000 });
    const posten = je(a);
    expect(posten.slice(0, 10).every(([, z]) => (z as { afa: number }).afa === 10_000)).toBe(true);
    expect(posten.at(-1)).toEqual(["2026-12-31", { afa: -40_000 }]);
    expect(summe(a, "afa")).toBe(60_000);
  });

  it("Privatnutzung je Monat zum Monatsende, mit Umsatzsteuer", () => {
    const a = anlage({
      method: "linear",
      privatnutzung: [
        { monat: 3, entnahme: 45_000, ust: 6_840 },
        { monat: 4, entnahme: 45_000, ust: 0 },
      ],
    });
    expect(je(a).filter(([, z]) => !("afa" in z))).toEqual([
      ["2026-03-31", { privateKfz: 45_000 }],
      ["2026-03-31", { ustEntnahmen: 6_840 }],
      ["2026-04-30", { privateKfz: 45_000 }],
    ]);
  });

  it("gebucht: nur die regelmäßige AfA, als gebucht verteilt; Abweichung zum Plan am Tag der Buchung", () => {
    const a = anlage({ gebucht: true, sonderAfa: 40_000, restbuchwert: 1, privatnutzung: [{ monat: 3, entnahme: 45_000, ust: 6_840 }] });
    expect(summe(a, "afa", 100_000)).toBe(100_000);
    expect(je(a, 100_000).every(([, z]) => Object.keys(z).join() === "afa")).toBe(true);
    expect(je(a, 100_000)).toHaveLength(10);
    // Die IAB-Rückabwicklung (assets-buchen.ts) ändert die gebuchte AfA: Die Differenz steht am 31. Dezember
    expect(je(a, 112_000).at(-1)).toEqual(["2026-12-31", { afa: 12_000 }]);
  });
});

describe("mitAnlagenverzeichnis", () => {
  const quelle = (sourceType: string, sourceId: string) => ({
    buchungId: `b-${sourceId}`,
    sourceType,
    sourceId,
    rechnungId: null,
    belegId: null,
    konto: null,
    buchungsdatum: "2026-12-31",
  });
  const posten = (datum: string, zeilen: BwaEuerPosten["zeilen"], sourceType = "asset", sourceId = "a1"): BwaEuerPosten => ({
    datum,
    kontenrahmen: "SKR03",
    zeilen,
    bewirtungNichtAbziehbar: 0,
    geschenkeNichtAbziehbar: 0,
    gewerbesteuerNichtAbziehbar: 0,
    quelle: quelle(sourceType, sourceId),
  });

  it("nimmt die gebuchte AfA vom Buchungstag und verteilt sie; Privatnutzung und von Hand gebuchte AfA bleiben", () => {
    const journal = [
      posten("2026-12-31", { afa: 100_000 }),
      posten("2026-03-31", { privateKfz: 45_000, ustEntnahmen: 6_840 }),
      posten("2026-06-30", { afa: 5_000 }, "manuell", "m1"),
    ];
    const ergebnis = mitAnlagenverzeichnis(journal, [anlage({ gebucht: true })], "SKR03");
    const afa = (p: BwaEuerPosten) => p.zeilen.afa ?? 0;
    expect(ergebnis.filter((p) => p.datum === "2026-12-31").map(afa)).toEqual([0, 10_000]);
    expect(ergebnis.reduce((s, p) => s + afa(p), 0)).toBe(105_000);
    expect(ergebnis.find((p) => p.quelle.sourceType === "manuell")).toEqual(journal[2]);
    expect(ergebnis[1]).toMatchObject({
      zeilen: { privateKfz: 45_000, ustEntnahmen: 6_840 },
      quelle: { anlage: { id: "a1", name: "Drehbank", ausPlan: false } },
    });
    expect(ergebnis.at(-1)?.quelle).toMatchObject({ sourceType: "asset", sourceId: "a1", buchungsdatum: "2026-12-31", anlage: { ausPlan: true } });
  });

  it("ohne Buchung aus dem Plan; eine Buchung im Vorjahr bleibt, wo sie ist", () => {
    const journal = [posten("2025-12-31", { afa: 30_000 })];
    const ergebnis = mitAnlagenverzeichnis(
      journal,
      [anlage({ gebucht: true, jahr: 2025, acquisitionDate: "2025-03-12", afa: 30_000, afaOhneHerabsetzung: 30_000 }), anlage({})],
      "SKR04",
    );
    expect(ergebnis.filter((p) => p.datum.startsWith("2025")).reduce((s, p) => s + (p.zeilen.afa ?? 0), 0)).toBe(30_000);
    expect(ergebnis.filter((p) => p.datum.startsWith("2026")).reduce((s, p) => s + (p.zeilen.afa ?? 0), 0)).toBe(100_000);
    expect(ergebnis.every((p) => p.kontenrahmen === "SKR03" || p.quelle.anlage?.ausPlan)).toBe(true);
  });
});

describe("Hinweis auf die anteilige AfA (#1635)", () => {
  const maerz = { von: "2026-03-01", bis: "2026-03-31" };
  it("nur, wenn eine Anlage im Zeitraum einen Monatsanteil hat", () => {
    expect(afaAnteiligIn([anlage({})], maerz)).toBe(true);
    expect(afaAnteiligIn([anlage({})], { von: "2026-01-01", bis: "2026-02-28" })).toBe(false);
    expect(afaAnteiligIn([anlage({ afa: 0, afaOhneHerabsetzung: 0 })], maerz)).toBe(false);
    // GWG im März: im Juni kein Anteil mehr
    expect(afaAnteiligIn([anlage({ method: "gwg", usefulLifeMonths: null })], { von: "2026-06-01", bis: "2026-06-30" })).toBe(false);
    expect(afaAnteiligIn([], maerz)).toBe(false);
  });

  it("Anschaffung nach dem Jahr: keine Monate, keine Posten", () => {
    const spaeter = anlage({ acquisitionDate: "2027-02-01", afa: 0, afaOhneHerabsetzung: 0 });
    expect(afaMonate(spaeter)).toEqual([monthIndex("2027-02-01"), monthIndex("2027-02-01") - 1]);
    expect(anlagenPosten(spaeter)).toEqual([]);
    expect(afaAnteiligIn([spaeter], { von: "2026-01-01", bis: "2026-12-31" })).toBe(false);
  });
});

describe("Verteilung der regelmäßigen AfA (#1635)", () => {
  const verteilung = (a: BwaAnlagenJahr, gebuchteAfa?: number) => [...new Set(anlagenPosten(a, gebuchteAfa).map((p) => p.verteilung ?? null))];

  it("Monatsanteile anteilig; GWG, Computer und Software und das erste Elektro-Jahr voll im Anschaffungsmonat", () => {
    expect(verteilung(anlage({}))).toEqual(["anteilig"]);
    expect(verteilung(anlage({ method: "sammelposten", usefulLifeMonths: null, afa: 18_000, afaOhneHerabsetzung: 18_000 }))).toEqual(["anteilig"]);
    expect(verteilung(anlage({ method: "digital", afa: 240_000, afaOhneHerabsetzung: 240_000 }))).toEqual(["voll"]);
    expect(verteilung(anlage({ method: "gwg", usefulLifeMonths: null, afa: 70_000, afaOhneHerabsetzung: 70_000 }))).toEqual(["voll"]);
    const elektro = anlage({ method: "elektro", acquisitionDate: "2026-09-15", usefulLifeMonths: null, afa: 3_000_000, afaOhneHerabsetzung: 3_000_000 });
    expect(verteilung(elektro)).toEqual(["voll"]);
    expect(verteilung({ ...elektro, jahr: 2027, afa: 400_000, afaOhneHerabsetzung: 400_000 })).toEqual(["anteilig"]);
  });

  it("die Abweichung am Buchungstag als solche, Sonder-AfA, Abgang und Privatnutzung ohne Verteilung", () => {
    const iab = anlagenPosten(anlage({ afa: 60_000, afaOhneHerabsetzung: 100_000, sonderAfa: 40_000 }));
    expect(iab.filter((p) => p.datum === "2026-12-31").map((p) => [p.zeilen, p.verteilung ?? null])).toEqual([
      [{ afa: 10_000 }, "anteilig"],
      [{ afa: -40_000 }, "abweichung"],
      [{ sonderAfa: 40_000 }, null],
    ]);
    expect(verteilung(anlage({ gebucht: true }), 90_000)).toEqual(["anteilig", "abweichung"]);
    const privat = anlage({ privatnutzung: [{ monat: 3, entnahme: 45_000, ust: 0 }], disposalDate: "2026-11-03", restbuchwert: 5_000 });
    expect(
      anlagenPosten(privat)
        .filter((p) => !("afa" in p.zeilen))
        .map((p) => p.verteilung ?? null),
    ).toEqual([null, null]);
  });

  it("mitAnlagenverzeichnis gibt sie an der Anlage weiter", () => {
    const [p] = mitAnlagenverzeichnis([], [anlage({ method: "digital", afa: 240_000, afaOhneHerabsetzung: 240_000 })], "SKR03");
    expect(p?.quelle.anlage).toEqual({ id: "a1", name: "Drehbank", ausPlan: true, verteilung: "voll" });
  });
});
