import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConfirmFact } from "./ConfirmDialog.tsx";

// Der Dialog hängt in einem Portal und rendert auf dem Server nichts; hier zählt sein Inhalt
vi.mock("./ConfirmDialog.tsx", () => ({
  ConfirmDialog: ({ title, facts, children }: { title: string; facts: ConfirmFact[]; children: unknown }) =>
    createElement("section", null, title, ...facts.map((f) => ` ${f.label} ${f.value} `), children as never),
}));

import { EuSchwelleDialog } from "./EuSchwelleDialog.tsx";

const dialog = (stand: { vorjahr: number; laufend: number; rechnung: number }) =>
  renderToStaticMarkup(createElement(EuSchwelleDialog, { jahr: 2026, stand, fokusDanach: { current: null }, onClose: () => {}, onConfirm: () => {} }))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("Rückfrage über der Schwelle für Privatkunden im EU-Ausland (#3656)", () => {
  it("nennt bei der Rechnung, die darüber führt, die Anmeldung bis zum 10. des Folgemonats", () => {
    const text = dialog({ vorjahr: 0, laufend: 1_000_000, rechnung: 1 });
    // Kurze Namen: Am Handy bliebe neben einem langen kein Platz für den Betrag
    expect(text).toContain("Bisher 2026 10.000,00 €");
    expect(text).toContain("Mit dieser Rechnung 10.000,01 €");
    expect(text).toContain("spätestens am 10. des Monats nach der Leistung. Dann gilt er schon für diese Rechnung.");
  });

  // Abschn. 18j.1 Abs. 1 Satz 7 UStAE: Die Frist hängt an der ersten Überschreitung, nicht an jeder weiteren Rechnung
  it("verweist nach der Überschreitung auf die Frist der Rechnung, die darüber geführt hat", () => {
    const text = dialog({ vorjahr: 0, laufend: 1_000_001, rechnung: 5_000 });
    expect(text).not.toContain("Dann gilt er schon für diese Rechnung");
    expect(text).toContain(
      "Die Frist für den One-Stop-Shop richtet sich nach der Rechnung, mit der du die Schwelle überschritten hast: Sie endet am 10. des Monats nach deren Leistung.",
    );
  });

  it("sagt nach einem Vorjahr über der Schwelle, ab wann eine neue Anmeldung gilt", () => {
    const text = dialog({ vorjahr: 1_000_001, laufend: 0, rechnung: 5_000 });
    expect(text).toContain("Vorjahr 2025 10.000,01 €");
    expect(text).not.toContain("Dann gilt er schon für diese Rechnung");
    expect(text).toContain("gilt eine neue Anmeldung ab dem nächsten Quartal");
    expect(text).toContain("Nur wenn du die Schwelle erst im Dezember 2025 überschritten hast, wirkt sie bis zum 10. Januar 2026 noch zurück.");
  });
});
