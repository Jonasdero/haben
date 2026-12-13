import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type HistoryEntry, HistoryList, factsText, outcomeError, outcomeStatus } from "./HistoryList.tsx";

const liste = (entries: HistoryEntry[], label?: string) => renderToStaticMarkup(createElement(HistoryList, { entries, label }));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

const fehlschlag: HistoryEntry = {
  id: "a",
  title: "Übermittlung",
  facts: ["Kz 83 474,75 €", null],
  error: outcomeError({ ok: false, code: 610101292, message: "Das Zertifikat ist abgelaufen." }),
  status: outcomeStatus(false, new Date("2026-12-09T08:31:00+01:00")),
};
const erfolg: HistoryEntry = {
  id: "b",
  title: "Übermittlung",
  facts: ["Kz 83 474,75 €", "Ticket lx90"],
  error: outcomeError({ ok: true, code: 0, message: "Übermittelt." }),
  protocolHref: "/api/protokoll/b",
  status: outcomeStatus(true, new Date("2026-12-09T08:40:00+01:00")),
};

describe("outcomeStatus", () => {
  it("nennt Erfolg ruhig mit „OK“ und den Zeitpunkt als Auskunft", () => {
    expect(outcomeStatus(true, new Date("2026-12-09T08:40:00+01:00"))).toEqual({ label: "OK", tone: "ok", detail: "09.12.2026, 08:40" });
  });

  it("nennt einen Fehler dringend und kurz, ohne Code im Wort", () => {
    expect(outcomeStatus(false, new Date("2026-12-09T08:31:00+01:00"))).toEqual({
      label: "Fehler",
      tone: "danger",
      emphasis: "urgent",
      detail: "09.12.2026, 08:31",
    });
  });
});

describe("factsText", () => {
  it("trennt die Angaben mit Komma, nicht mit Mittelpunkt, und lässt Leeres weg", () => {
    expect(factsText(["2 Zeilen", false, "", null, undefined, "Ticket bz7c"])).toBe("2 Zeilen, Ticket bz7c");
  });

  it("gibt null ohne Angaben", () => {
    expect(factsText(undefined)).toBeNull();
    expect(factsText([null, false])).toBeNull();
  });
});

describe("HistoryList", () => {
  it("setzt Art links und Status mit Zeitpunkt rechts an die Kante, den Fehler mit Code in eine Zeile darunter", () => {
    const html = liste([fehlschlag]);
    expect(html).toContain('class="history-row verlauf-zeile"');
    expect(html).toContain("status-edge");
    expect(html).toContain("status-urgent");
    expect(html).toMatch(/<span class="status-text">Fehler<\/span>/);
    expect(html).toContain('<span class="small verlauf-fehler">Das Zertifikat ist abgelaufen. <span class="muted">Code 610101292</span></span>');
    expect(text(html)).toBe("Übermittlung Kz 83 474,75 € Das Zertifikat ist abgelaufen. Code 610101292 Fehler 09.12.2026, 08:31");
  });

  it("stellt das Protokoll ans Ende der Angaben und zeigt bei Erfolg keine Fehlerzeile", () => {
    const html = liste([erfolg]);
    expect(html).toMatch(/Kz 83 474,75 €, Ticket lx90 <a href="\/api\/protokoll\/b" target="_blank" rel="noreferrer">Protokoll<\/a><\/span>/);
    expect(html).not.toContain("verlauf-fehler");
    expect(text(html)).toBe("Übermittlung Kz 83 474,75 €, Ticket lx90 Protokoll OK 09.12.2026, 08:40");
  });

  it("zeigt einen Fehler ohne Code nur mit der Meldung (PDF-Abruf)", () => {
    const html = liste([
      { id: "d", title: "PDF-Abruf", error: { message: "Kein PDF erhalten." }, status: outcomeStatus(false, new Date("2026-12-09T08:30:00+01:00")) },
    ]);
    expect(html).toContain('<span class="small verlauf-fehler">Kein PDF erhalten. </span>');
    expect(text(html)).toBe("PDF-Abruf Kein PDF erhalten. Fehler 09.12.2026, 08:30");
  });

  it("lässt die Zeile der Angaben ohne Angaben und Protokoll weg", () => {
    const html = liste([{ id: "c", title: "Prüfung", status: outcomeStatus(true, new Date("2026-12-09T08:30:00+01:00")) }]);
    expect(html).not.toContain("verlauf-angaben");
    expect(text(html)).toBe("Prüfung OK 09.12.2026, 08:30");
  });

  it("benennt die Liste mit label als Gruppe, sonst trägt die Überschrift darüber den Namen", () => {
    expect(liste([erfolg], "Verlauf der E-Bilanz")).toContain('<div class="verlauf-liste" role="group" aria-label="Verlauf der E-Bilanz">');
    expect(liste([erfolg])).toContain('<div class="verlauf-liste">');
  });

  it("kürzt lange Verläufe wie jede Liste (TrimmedList)", () => {
    const entries = Array.from({ length: 8 }, (_, i) => ({ ...erfolg, id: `e${i}` }));
    const html = liste(entries);
    expect(html).toContain("3 weitere");
  });
});
