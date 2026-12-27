import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Bewirtung, BewirtungVorBuchen } from "./-beleg-bewirtung-abschnitt.tsx";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: vi.fn() }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => vi.fn() }));
vi.mock("../../../server/functions/beleg-bewirtung.ts", () => ({ confirmHospitalityFn: vi.fn() }));

/*
 * „Angaben zur Bewirtung“ am gebuchten Beleg (#4055): wer was sieht und ergänzen darf. Der Entwurf mit Eingabe, Bestätigen
 * und Fokus steht in e2e/belege-steuern-bewirtung.spec.ts. Erfundene Namen.
 */

type Fassung = Detail["bewirtung"]["fassungen"][number];

const GEBUCHT = new Date("2026-12-10T19:00:00Z");
const fassung = (extra: Partial<Fassung> = {}) =>
  ({
    id: "f1",
    occasion: "Abstimmung zum Relaunch der Website",
    participants: ["Max Mustermann", "Erika Beispiel, Beispiel GmbH"],
    place: "Gasthaus Zur Linde",
    day: "2026-12-09",
    confirmed: true,
    ...{ gross: 7_020, tip: 600, currency: "EUR" },
    createdAt: new Date("2026-12-10T18:00:00Z"),
    createdByName: "Max Mustermann",
    ...extra,
  }) as Fassung;

function zeige({
  fassungen = [],
  vorhanden = true,
  inhaber = true,
  ...data
}: { fassungen?: Fassung[]; vorhanden?: boolean; inhaber?: boolean } & Partial<Detail>) {
  const f = { locked: true, readOnly: true, busy: false, running: false, bewirtung: { vorhanden } } as unknown as DocumentFormState;
  const detail = {
    zustand: "gebucht",
    document: { id: "b1", lockedAt: GEBUCHT, currency: "EUR", reverseCharge: null, privateShare: 0 },
    amounts: [],
    positionen: [
      { category: "bewirtung", description: "Speisen", taxRate: 700, net: 6_000, tax: 420 },
      { category: "bewirtung", description: "Trinkgeld", taxRate: 0, net: 600, tax: 0 },
    ],
    cancellation: null,
    bewirtung: { fassungen, ich: "Max Mustermann" },
    ...data,
  } as unknown as Detail;
  return renderToStaticMarkup(createElement(Bewirtung, { f, data: detail, inhaber }));
}

describe("Hinweis im Dialog „Beleg buchen?“", () => {
  const dialog = (hinweis: string | null, occasion: string) => {
    const angaben = { ...fassung(), occasion };
    return renderToStaticMarkup(
      createElement(BewirtungVorBuchen, { f: { bewirtung: { hinweisVorBuchen: hinweis, angaben } } as unknown as DocumentFormState }),
    );
  };

  it("nennt die Folge nur, wenn etwas fehlt, und schweigt nach dem Bestätigen", () => {
    expect(dialog("Zur Bewirtung fehlt noch der Anlass.", "")).toMatch(/fehlt noch der Anlass\. Ohne diese Angaben kann das Finanzamt die Kosten streichen\./);
    const offen = dialog("Die Angaben zur Bewirtung sind noch nicht bestätigt.", "Relaunch");
    expect(offen).toContain("danach bestätigen");
    expect(offen).not.toContain("Finanzamt");
    expect(dialog(null, "Relaunch")).toBe("");
  });
});

describe("Angaben zur Bewirtung am gebuchten Beleg", () => {
  it("steht nur bei der Kategorie Bewirtung da, nicht an abgelegten Belegen", () => {
    expect(zeige({ vorhanden: false })).toBe("");
    expect(zeige({ zustand: "abgelegt" })).toBe("");
    expect(zeige({ zustand: "in_vorlage" })).toBe("");
  });

  it("lässt den Inhaber fehlende Angaben ergänzen, die Steuerberatung sieht den leeren Abschnitt nicht", () => {
    const markup = zeige({});
    expect(markup).toContain("Angaben ergänzen");
    expect(markup).toContain("stehen Anlass und Teilnehmer nicht in Haben");
    expect(markup).not.toContain("Bewirtungsbeleg (PDF)");
    expect(zeige({ inhaber: false })).toBe("");
  });

  it("nennt Person und Zeitpunkt, und ob die Angaben erst nach dem Buchen kamen", () => {
    const vorher = zeige({ fassungen: [fassung()] });
    expect(vorher).toMatch(/Bestätigt am 10\.12\.2026, 19:00 von Max Mustermann\./);
    expect(vorher).toMatch(/70,20\s€/);
    expect(vorher).toMatch(/davon 6,00\s€ Trinkgeld/);
    expect(vorher).toContain("/api/bewirtungsbeleg/b1");
    expect(zeige({ fassungen: [fassung({ createdAt: new Date("2026-12-12T08:30:00Z") })] })).toMatch(
      /Bestätigt am 12\.12\.2026, 09:30 von Max Mustermann, nach dem Buchen\./,
    );
    expect(zeige({ fassungen: [fassung({ confirmed: false, occasion: "" })] })).toMatch(/fehlt[\s\S]*Eingetragen, nicht bestätigt am/);
  });

  it("nennt keine Bestätigung, wenn sich der Betrag danach geändert hat", () => {
    const markup = zeige({ fassungen: [fassung({ gross: 6_920, tip: 500 })] });
    expect(markup).toContain("Seit der letzten Bestätigung geändert, danach nicht bestätigt.");
    expect(markup).not.toContain("Bestätigt am");
  });

  it("zeigt der Steuerberatung die Angaben ohne Knopf zum Ändern, ebenso am stornierten Beleg", () => {
    for (const markup of [zeige({ fassungen: [fassung()], inhaber: false }), zeige({ fassungen: [fassung()], cancellation: {} as Detail["cancellation"] })]) {
      expect(markup).toContain("Erika Beispiel, Beispiel GmbH");
      expect(markup).toContain("Bewirtungsbeleg (PDF)");
      expect(markup).not.toContain("Angaben ändern");
    }
  });

  it("führt frühere Fassungen zugeklappt darunter", () => {
    const frueher = fassung({ gross: 6_920, tip: 500, createdAt: new Date("2026-12-11T08:00:00Z") });
    const markup = zeige({ fassungen: [fassung({ id: "f2", occasion: "Abnahme der neuen Website" }), frueher] });
    expect(markup).toContain("Angaben ändern");
    expect(markup).toMatch(/<details><summary>.*Frühere Fassungen/);
    expect(markup).toContain("Abstimmung zum Relaunch der Website");
    // Auch der Betrag gehört dazu: Sonst sähen zwei Fassungen, die sich nur im Trinkgeld unterscheiden, gleich aus
    expect(markup).toMatch(/69,20\s€, davon 5,00\s€ Trinkgeld, von Max Mustermann, nach dem Buchen/);
    expect(zeige({ fassungen: [fassung()] })).not.toContain("Frühere Fassungen");
  });
});
