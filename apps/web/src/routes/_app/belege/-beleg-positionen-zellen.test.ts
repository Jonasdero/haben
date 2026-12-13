import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PositionState } from "./-beleg-positionen.ts";
import { KostenstelleZelle } from "./-beleg-positionen-zellen.tsx";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";

const f = { readOnly: false, updatePosition: () => {} } as unknown as DocumentFormState;
const p = { key: 1, category: "telefon", kost1Id: "", kost2Id: "" } as unknown as PositionState;
const kost = (id: string, dimension: "kost1" | "kost2", archivedAt: string | null = null) => ({ id, dimension, code: id, name: `Stelle ${id}`, archivedAt });
const zelle = (kostenstellen: ReturnType<typeof kost>[], position = p) =>
  renderToStaticMarkup(createElement(KostenstelleZelle, { f, data: { kostenstellen } as unknown as Detail, p: position, nummer: 1 }));

/** Ziel des `<label>` und der zugängliche Name des Felds, auf das es zeigt */
function nameAmZiel(html: string) {
  const ziel = html.match(/<label[^>]*for="([^"]+)"[^>]*>([^<]*)<\/label>/);
  if (!ziel) return null;
  const feld = html.match(new RegExp(`<button[^>]*id="${ziel[1]}"[^>]*>`))?.[0] ?? "";
  return { label: ziel[2], name: feld.match(/aria-label="([^"]+)"/)?.[1] ?? null };
}

describe("Zelle Kostenstelle am Beleg (#355)", () => {
  it("verbindet den Namen „Kostenstelle“ mit der ersten Auswahl, deren Name mit ihm beginnt", () => {
    expect(nameAmZiel(zelle([kost("10", "kost1")]))).toEqual({ label: "Kostenstelle", name: "Kostenstelle Position 1" });
    expect(nameAmZiel(zelle([kost("10", "kost1"), kost("20", "kost2")]))).toEqual({ label: "Kostenstelle", name: "Kostenstelle KOST1 Position 1" });
  });

  it("nennt mit nur KOST2 die Kostenstelle auch im Namen der Auswahl (WCAG 2.5.3)", () => {
    expect(nameAmZiel(zelle([kost("20", "kost2")]))).toEqual({ label: "Kostenstelle", name: "Kostenstelle KOST2 Position 1" });
  });

  it("zeigt ohne Auswahl keinen Namen ohne Feld", () => {
    const html = zelle([kost("10", "kost1", "2026-01-01")]);
    expect(html).not.toContain("<label");
    expect(html).toContain("position-kost leer");
  });
});
