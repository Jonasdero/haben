import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_DESIGN } from "@haben/core";
import { describe, expect, it, vi } from "vitest";
import { type DesignDraft, DesignOptionFields, FontPreviewNote } from "./DesignPanel.tsx";
import type { LayoutHints } from "./LayoutHint.tsx";

// Die Server-Funktion zum Speichern braucht die Umgebung der App; gerendert wird hier nur
vi.mock("../server/functions/logo.ts", () => ({ saveLetterheadDesign: () => undefined }));
// Was die Auswahl „Schrift“ bekommt; ihr Verhalten selbst prüfen Select.test.ts und gestaltung-schrift.spec.ts
type SelectProps = { keepOpen?: boolean; renderLabel?: (item: { key: string; label: string }, state: { active: boolean }) => ReactNode | undefined };
const selectProps: SelectProps[] = [];
vi.mock("./Select.tsx", () => ({
  Select: (props: SelectProps) => {
    selectProps.push(props);
    return null;
  },
}));

/** aria-describedby der Gruppe mit diesem Namen, aus dem HTML gelesen; ein DOM braucht die Prüfung nicht */
function beschreibung(hints: LayoutHints, gruppe: string): string[] {
  const html = renderToStaticMarkup(createElement(() => DesignOptionFields({ design: DEFAULT_DESIGN, onChange: () => {}, logoUpload: null, hints })));
  const tag = new RegExp(`<div[^>]*aria-label="${gruppe}"[^>]*>`).exec(html)?.[0] ?? "";
  return /aria-describedby="([^"]*)"/.exec(tag)?.[1]?.split(" ") ?? [];
}

describe("Hinweise der Gestaltung an den Einstellungen", () => {
  it("verbindet den Hinweis zu „Mitte“ mit der Stelle des Logos", () => {
    const hints = { logoMitte: { aus: false, text: "Wirkt nicht auf Rechnungen: … „Mitte“ steht dort rechts." } } as LayoutHints;
    expect(beschreibung(hints, "Stelle des Logos")).toContain("layout-hint-logoMitte");
  });

  it("nennt beide Hinweise, wenn das Layout einer Art die Stelle gar nicht liest und das einer anderen nur logoLeft", () => {
    const hints = {
      logoPosition: { aus: false, text: "Wirkt nicht auf Rechnungen: …" },
      logoMitte: { aus: false, text: "Wirkt nicht auf Mahnungen: … „Mitte“ steht dort rechts." },
    } as LayoutHints;
    expect(beschreibung(hints, "Stelle des Logos")).toEqual(["layout-hint-logoPosition", "layout-hint-logoMitte"]);
  });

  it("graut „Mitte“ aus, wenn kein Beleg das Logo mittig setzen kann; Links und Rechts bleiben an", () => {
    const html = renderToStaticMarkup(
      createElement(() =>
        DesignOptionFields({
          design: DEFAULT_DESIGN,
          onChange: () => {},
          logoUpload: null,
          hints: { logoMitte: { aus: true, text: "… „Mitte“ steht dort rechts." } } as LayoutHints,
        }),
      ),
    );
    const knopf = (name: string) => new RegExp(`<button[^>]*title="${name}"[^>]*>`).exec(html)?.[0] ?? "";
    expect(knopf("Mitte")).toContain("disabled");
    expect(knopf("Links")).not.toContain("disabled");
    expect(knopf("Rechts")).not.toContain("disabled");
  });
});

describe("Hinweis zur Probe über dem Blatt", () => {
  const note = (preview: object | null, font = DEFAULT_DESIGN.font) =>
    renderToStaticMarkup(createElement(FontPreviewNote, { draft: { preview, design: { ...DEFAULT_DESIGN, font } } as unknown as DesignDraft }));

  it("nennt die Schrift, die das Blatt nur zur Probe zeigt", () => {
    expect(note({ font: "lora" })).toContain("Probe: Lora.");
    expect(note({ font: "layout" }, "inter")).toContain("Probe: Schrift des Layouts.");
  });

  it("fehlt ohne Probe und wenn die Probe die gewählte Schrift ist", () => {
    expect(note(null)).toBe("");
    expect(note({ font: "lora" }, "lora")).toBe("");
  });
});

describe("Auswahl „Schrift“", () => {
  const keepOpenOf = (onPreview: (() => void) | undefined) => {
    selectProps.length = 0;
    renderToStaticMarkup(createElement(() => DesignOptionFields({ design: DEFAULT_DESIGN, onChange: () => {}, logoUpload: null, onPreview })));
    return selectProps.at(-1)?.keepOpen;
  };

  it("bleibt nach der Wahl offen, wo daneben ein Blatt die Probe zeigt", () => {
    expect(keepOpenOf(() => {})).toBe(true);
  });

  it("schließt nach der Wahl in den Einstellungen, ohne Blatt daneben", () => {
    expect(keepOpenOf(undefined)).toBe(false);
  });
});

describe("Einträge der Liste „Schrift“", () => {
  const renderItem = (key: string, label: string, layoutFont?: "inter") => {
    selectProps.length = 0;
    const vorgaben = layoutFont ? ({ font: layoutFont } as Parameters<typeof DesignOptionFields>[0]["vorgaben"]) : undefined;
    renderToStaticMarkup(createElement(() => DesignOptionFields({ design: DEFAULT_DESIGN, onChange: () => {}, logoUpload: null, vorgaben })));
    const itemLabel = selectProps.at(-1)!.renderLabel!({ key, label }, { active: false });
    return itemLabel === undefined ? undefined : renderToStaticMarkup(createElement("div", null, itemLabel));
  };

  it("zeigt Name und Probezeile in der eigenen Schrift, die Probezeile ohne Mittelpunkt und nicht im Namen", () => {
    const html = renderItem("lora", "Lora")!;
    expect(html).toMatch(
      /<span class="letterhead-font" style="font-family:&quot;Belegschrift I&quot;, serif;?"><span class="letterhead-font-name">Lora<\/span>/,
    );
    expect(html).toMatch(/<span class="letterhead-font-sample" aria-hidden="true"[^>]*>Rechnung 1\.234,56 €<\/span>/);
    expect(html).not.toContain("·");
  });

  it("lässt „Wie im Layout“ in der Schrift der Oberfläche, auch wenn das Layout eine festlegt", () => {
    expect(renderItem("layout", "Wie im Layout (Inter)", "inter")).toBeUndefined();
    expect(renderItem("layout", "Wie im Layout")).toBeUndefined();
  });

  it("zeigt im geschlossenen Feld den Wert in der Schrift der Oberfläche", () => {
    const html = renderToStaticMarkup(
      createElement(() => DesignOptionFields({ design: { ...DEFAULT_DESIGN, font: "lora" }, onChange: () => {}, logoUpload: null, onPreview: () => {} })),
    );
    expect(html).not.toContain("--letterhead-font");
    expect(html).not.toContain("letterhead-font-field");
  });
});
