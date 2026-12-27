import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Notice } from "../lib/use-action.ts";

// Der FormDialog hängt sich nur im Browser an den body; mit `offen` steht sein Inhalt direkt im Markup
const dialog = vi.hoisted(() => ({ offen: false }));
vi.mock("./FormDialog.tsx", () => ({
  FormDialog: ({ children }: { children: ReactNode }) => (dialog.offen ? createElement("div", { "data-dialog": true }, children) : null),
}));

const { TrimmedList, shownAtFirst, trimMode } = await import("./TrimmedList.tsx");

beforeEach(() => {
  dialog.offen = false;
});

const liste = (anzahl: number, notice?: Notice) =>
  renderToStaticMarkup(
    createElement(TrimmedList<number>, {
      items: Array.from({ length: anzahl }, (_, i) => i + 1),
      renderItem: (n) => createElement("p", { key: n }, `Eintrag ${n}`),
      noun: "Aufgaben",
      title: "Zu erledigen",
      notice,
    }),
  );
const eintraege = (html: string) => html.match(/<p>Eintrag \d+<\/p>/g)?.length ?? 0;

describe("trimMode", () => {
  it("zeigt bis 6 Einträge alle", () => {
    expect(trimMode(0)).toBe("all");
    expect(trimMode(6)).toBe("all");
  });

  it("klappt von 7 bis 20 den Rest in der Liste auf", () => {
    expect(trimMode(7)).toBe("inline");
    expect(trimMode(20)).toBe("inline");
  });

  it("öffnet ab 21 einen Dialog", () => {
    expect(trimMode(21)).toBe("dialog");
    expect(trimMode(500)).toBe("dialog");
  });
});

describe("shownAtFirst", () => {
  it("zählt bis 6 alle, darüber die ersten 5", () => {
    expect(shownAtFirst(6)).toBe(6);
    expect(shownAtFirst(7)).toBe(5);
    expect(shownAtFirst(40)).toBe(5);
  });
});

describe("TrimmedList", () => {
  it("zeigt 6 Einträge ganz, ohne Knopf", () => {
    const html = liste(6);
    expect(eintraege(html)).toBe(6);
    expect(html).not.toContain("<button");
  });

  it("zeigt bei 7 die ersten 5 und die Zeile „2 weitere“, der Rest steht zugeklappt verborgen dahinter", () => {
    const html = liste(7);
    const [vorn, rest] = html.split('class="trimmed-more"');
    expect(eintraege(vorn!)).toBe(5);
    expect(html).toMatch(/aria-expanded="false" aria-controls="([^"]+)">2 weitere<\/button><div id="\1" class="trimmed-rest" hidden="">/);
    expect(eintraege(rest!)).toBe(2);
  });

  it("zeigt bei 21 die ersten 5 und den Link zum Dialog, der Dialog steht geschlossen nicht im Dokument", () => {
    const html = liste(21);
    expect(eintraege(html)).toBe(5);
    expect(html).toMatch(/aria-haspopup="dialog"[^>]*>Alle 21 Aufgaben<\/button>/);
    expect(html).not.toContain("data-dialog");
  });

  it("zeigt das Ergebnis einer Aktion nur im Dialog, nicht noch einmal in der Liste", () => {
    const meldung: Notice = { tone: "ok", text: "Aufgabe erledigt." };
    expect(liste(21, meldung)).not.toContain("Aufgabe erledigt.");
    dialog.offen = true;
    const [seite, imDialog] = liste(21, meldung).split("data-dialog");
    expect(seite).not.toContain("Aufgabe erledigt.");
    expect(imDialog).toMatch(/role="status"[^>]*>Aufgabe erledigt\.</);
  });

  it("baut kein natives Aufklappen", () => {
    for (const anzahl of [3, 12, 30]) expect(liste(anzahl)).not.toMatch(/<details|<summary/);
  });
});
