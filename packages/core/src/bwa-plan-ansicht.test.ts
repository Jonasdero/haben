import { describe, expect, it } from "vitest";
import { PLAN_KOSTENARTEN } from "./bwa-plan.ts";
import { einzelnUebernommen, planAnsicht, planAusgenommen, planBestandteile, planKostenartText } from "./bwa-plan-ansicht.ts";
import type { PlanZeile } from "./bwa-plan-zeilen.ts";

const MONATE = ["2027-01-01", "2027-02-01", "2027-03-01"];
const zeile = (teil: Partial<PlanZeile> & Pick<PlanZeile, "kostenart" | "betraege">): PlanZeile => ({
  herkunft: "vorjahr",
  herkunftId: null,
  bezeichnung: "",
  basis: null,
  ausgenommen: null,
  ...teil,
});
const ERLOESE = zeile({ kostenart: "erloese", betraege: [100_000, 200_000, 300_000] });
const MIETE = zeile({ kostenart: "raum", herkunft: "dauerbeleg", herkunftId: "miete", bezeichnung: "Miete", betraege: [50_000, 50_000, 50_000] });
const NEBENKOSTEN = zeile({ kostenart: "raum", betraege: [1_000, 0, 60_000] });
const finde = (zeilen: ReturnType<typeof planAnsicht>, key: string) => zeilen.find((z) => z.key === key);

describe("planAnsicht (#1611)", () => {
  it("zeigt je Zeile der BWA Monate, Jahr und Herkunft, die Monate ergeben das Jahr", () => {
    const ansicht = planAnsicht("form43", [ERLOESE, MIETE, NEBENKOSTEN], MONATE);
    expect(finde(ansicht, "raum")).toEqual({
      key: "raum",
      label: "Raumkosten",
      art: "zeile",
      jahr: 211_000,
      monate: [51_000, 50_000, 110_000],
      herkuenfte: ["dauerbeleg", "vorjahr"],
    });
    for (const z of ansicht)
      expect(
        z.monate.reduce((s, b) => s + b, 0),
        z.key,
      ).toBe(z.jahr);
  });

  it("lässt leere Zeilen und in Form 43 die Umsatzsteuer weg und endet mit dem Ergebnis ohne Umsatzsteuer", () => {
    const ansicht = planAnsicht("form43", [ERLOESE, MIETE], MONATE);
    expect(ansicht.map((z) => z.key)).toEqual(["erloese", "summeErloese", "raum", "summeKosten", "ergebnis"]);
    expect(ansicht.at(-1)).toMatchObject({ label: "Ergebnis ohne Umsatzsteuer", jahr: 450_000, herkuenfte: [] });
  });

  it("zeigt denselben Plan in den Zeilen der Form 01", () => {
    const ansicht = planAnsicht("form01", [ERLOESE, MIETE], MONATE);
    expect(finde(ansicht, "umsatzerloese")?.jahr).toBe(600_000);
    expect(finde(ansicht, "vorlaeufigesErgebnis")?.jahr).toBe(450_000);
    expect(finde(ansicht, "bestandsveraenderungen")).toBeUndefined();
  });

  it("zählt Ausgenommenes nicht und zeigt Summen auch ohne eine einzige Zeile", () => {
    const ansicht = planAnsicht("form43", [{ ...ERLOESE, ausgenommen: "Erstattung" }], MONATE);
    expect(ansicht.map((z) => [z.key, z.jahr])).toEqual([
      ["summeErloese", 0],
      ["summeKosten", 0],
      ["ergebnis", 0],
    ]);
  });
});

describe("planBestandteile und planAusgenommen (#1611)", () => {
  const notar = zeile({ kostenart: "sonstigeKosten", herkunftId: "notar", bezeichnung: "Notar", betraege: [90_000, 0, 0], ausgenommen: "Einmalig" });

  it("nennt, woraus eine Zeile besteht, die größten zuerst und ohne Ausgenommenes", () => {
    const alle = [NEBENKOSTEN, MIETE, ERLOESE, { ...MIETE, herkunftId: "alt", ausgenommen: "Dauerbeleg beendet" }];
    expect(planBestandteile("form43", alle, "raum").map((b) => [b.zeile.bezeichnung, b.jahr])).toEqual([
      ["Miete", 150_000],
      ["", 61_000],
    ]);
  });

  it("zieht verrechnete kalkulatorische Kosten in Form 43 ab, damit die Bestandteile die Zeile ergeben", () => {
    const alle = [zeile({ kostenart: "sonstigeKosten", betraege: [30_000, 0, 0] }), zeile({ kostenart: "kalkulatorisch", betraege: [10_000, 0, 0] })];
    expect(planBestandteile("form43", alle, "verschiedeneKosten").map((b) => b.jahr)).toEqual([30_000, -10_000]);
    expect(finde(planAnsicht("form43", alle, MONATE), "verschiedeneKosten")?.jahr).toBe(20_000);
    expect(planBestandteile("form01", alle, "kalkulatorisch").map((b) => b.jahr)).toEqual([10_000]);
  });

  it("nennt Ausgenommenes mit seiner Zeile der BWA", () => {
    const klein = { ...notar, herkunftId: "klein", betraege: [100, 0, 0] };
    expect(planAusgenommen("form43", [klein, notar, ERLOESE]).map((a) => [a.label, a.jahr])).toEqual([
      ["Verschiedene Kosten", 90_000],
      ["Verschiedene Kosten", 100],
    ]);
    expect(planAusgenommen("form01", [notar])[0]?.label).toBe("Sonstige Kosten");
  });

  it("erkennt einzeln übernommenes Einmaliges", () => {
    expect(einzelnUebernommen({ ...notar, ausgenommen: null })).toBe(true);
    for (const z of [notar, ERLOESE, MIETE]) expect(einzelnUebernommen(z)).toBe(false);
    // Betriebsfremdes hat keinen Partner; Beendetes trägt anders als die laufende Quelle einen Betrag des Vorjahres
    expect(einzelnUebernommen(zeile({ kostenart: "neutralErtrag", betraege: [5_000, 0, 0] }))).toBe(true);
    expect(einzelnUebernommen({ ...MIETE, basis: [50_000, 50_000, 50_000] })).toBe(true);
    expect(einzelnUebernommen({ ...MIETE, herkunft: "hand", basis: [1, 1, 1] })).toBe(false);
  });
});

describe("Übernommenes und Reihenfolge (#1611)", () => {
  it("lässt sich auch bei übernommenem neutralem Aufwand wieder ausnehmen", () => {
    expect(einzelnUebernommen(zeile({ kostenart: "neutralAufwand", betraege: [5_000, 0, 0] }))).toBe(true);
  });

  it("ordnet nach dem Betrag ohne Vorzeichen: eine große Erstattung steht vor einem kleinen Posten", () => {
    const erstattung = zeile({ kostenart: "raum", herkunftId: "erstattung", betraege: [-90_000, 0, 0], ausgenommen: "Erstattung" });
    const klein = zeile({ kostenart: "raum", herkunftId: "klein", betraege: [100, 0, 0], ausgenommen: "Einmalig" });
    expect(planAusgenommen("form43", [klein, erstattung]).map((a) => a.jahr)).toEqual([-90_000, 100]);
  });
});

describe("planKostenartText (#1611)", () => {
  it("gibt jeder Kostenart einen eigenen Namen, auch wo eine Form zwei zusammenfasst", () => {
    expect(planKostenartText("betrieblicheSteuern")).toBe("Betriebliche Steuern");
    expect(planKostenartText("fremdleistungen")).toBe("Fremdleistungen");
    expect(new Set(PLAN_KOSTENARTEN.map(planKostenartText)).size).toBe(PLAN_KOSTENARTEN.length);
  });
});
