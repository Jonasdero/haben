import { formatEuro } from "@haben/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { formatDateTime } from "../../../lib/format.ts";
import { bewegungText, GbrZuordnungSection, nachAbgabeHinweis, protokollText, zuordnungFehler } from "./-gbr-zuordnung.tsx";

// Der Abschnitt holt Server-Funktionen; hier zählen die Sätze und was der Abschnitt davon zeigt
vi.mock("../../../server/functions/gbr.ts", () => ({ assignGbrPartnerFn: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => async () => ({}) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => createElement("a", { href: to }, children),
  useRouter: () => ({ invalidate: async () => {} }),
}));

/* Nachträgliche Zuordnung (#2540): Betrag der Buchung und Protokoll mit wer, wann, vorher und nachher */

const partners = [
  { number: 1, name: "Testperson A" },
  { number: 2, name: "Testperson B" },
];

describe("Zuordnung von Einlagen und Entnahmen", () => {
  it("nennt Einlage und Entnahme mit Betrag, nur was nicht null ist", () => {
    expect(bewegungText({ einlagen: 0, entnahmen: 11_900 })).toBe(`Entnahme ${formatEuro(11_900)}`);
    expect(bewegungText({ einlagen: 5_000, entnahmen: 0 })).toBe(`Einlage ${formatEuro(5_000)}`);
    expect(bewegungText({ einlagen: 5_000, entnahmen: 2_380 })).toBe(`Einlage ${formatEuro(5_000)}, Entnahme ${formatEuro(2_380)}`);
  });

  it("meldet am Feld, wenn kein oder derselbe Gesellschafter gewählt ist", () => {
    expect(zuordnungFehler(undefined, null)).toBe("Wähle den Gesellschafter der Einlage oder Entnahme.");
    expect(zuordnungFehler(2, 2)).toBe("Die Buchung ist diesem Gesellschafter schon zugeordnet.");
    expect(zuordnungFehler(1, 2)).toBeNull();
    expect(zuordnungFehler(1, null)).toBeNull();
  });

  // Vor dem Zuordnen in einem abgegebenen Jahr warnen, nicht sperren
  it("warnt in einem vermerkten Jahr, dass die Zuordnung die abgegebene Feststellung ändert", () => {
    expect(nachAbgabeHinweis(2025, true)).toBe(
      "Die Anlage EÜR 2025 ist als abgegeben vermerkt. Eine Zuordnung ändert danach Feststellung, Kapitalkonten und Vortrag ins Folgejahr; die Feststellung nennt die Abweichung vom abgegebenen Stand.",
    );
    // Ohne festgehaltenen Stand verspricht der Satz keine Abweichung (#2614)
    expect(nachAbgabeHinweis(2025, false)).toBe(
      "Die Anlage EÜR 2025 ist als abgegeben vermerkt. Eine Zuordnung ändert danach Feststellung, Kapitalkonten und Vortrag ins Folgejahr; die Abweichung vom abgegebenen Stand kann Haben nicht nennen, weil er nicht festgehalten ist.",
    );
  });

  it("zeigt die Warnung im Abschnitt nur in einem vermerkten Jahr", () => {
    const buchung = {
      entryId: "b1",
      date: "2025-03-01",
      description: "Entnahme aus dem Import",
      einlagen: 0,
      entnahmen: 2_380,
      partnerNumber: null,
      protokoll: [],
    };
    const abschnitt = (vermerkt: boolean, festgehalten: boolean) =>
      renderToStaticMarkup(
        createElement(GbrZuordnungSection, {
          report: { year: 2025, rows: partners, abgegeben: festgehalten ? { filedOn: "2026-01-10" } : null },
          buchungen: [buchung],
          vermerkt,
        }),
      );
    expect(abschnitt(true, true)).toContain(nachAbgabeHinweis(2025, true));
    expect(abschnitt(true, false)).toContain(nachAbgabeHinweis(2025, false));
    expect(abschnitt(false, false)).toContain("Einlagen und Entnahmen zuordnen 2025");
    expect(abschnitt(false, false)).not.toContain("als abgegeben vermerkt");
  });

  it("nennt im Protokoll Zeitpunkt, Person, nachher und vorher", () => {
    const createdAt = new Date("2026-02-03T10:15:00Z");
    const eintrag = { version: 2, partnerNumber: 1, previousPartnerNumber: 2, createdBy: "u1", createdByName: "Testnutzerin", createdAt };
    expect(protokollText(eintrag, partners)).toBe(`${formatDateTime(createdAt)}, Testnutzerin: Testperson A statt Testperson B`);
    const erste = { ...eintrag, version: 1, partnerNumber: 2, previousPartnerNumber: null, createdByName: null };
    expect(protokollText(erste, partners)).toBe(`${formatDateTime(createdAt)}, u1: Testperson B statt ohne Gesellschafter`);
    expect(protokollText({ ...eintrag, partnerNumber: 7 }, partners)).toContain("Nr. 7 statt Testperson B");
  });
});
