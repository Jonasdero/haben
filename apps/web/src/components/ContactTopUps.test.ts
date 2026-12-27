import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ContactTopUp } from "../server/modules/bank/index.ts";

// Link als <a> mit Ziel, Parametern und Suche, damit der Test die Adresse sieht
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params, search }: { children: ReactNode; to: string; params?: { id: string }; search?: Record<string, string> }) =>
    createElement("a", { href: `${to.replace("$id", params?.id ?? "")}${search ? `?${new URLSearchParams(search)}` : ""}` }, children),
}));
import { ContactTopUps } from "./ContactTopUps.tsx";

const aufladung = (id: string, amount: number, verrechnet: number[], counterparty = "Funknetz Mobil"): ContactTopUp => ({
  id,
  transactionId: `umsatz-${id}`,
  date: "2026-01-05",
  counterparty,
  purpose: "Guthaben aufladen",
  amount,
  rest: amount - verrechnet.reduce((s, b) => s + b, 0),
  settlements: verrechnet.map((betrag, i) => ({ id: `${id}-${i}`, documentId: `beleg-${id}-${i}`, number: `FM-${i}`, date: "2026-01-31", amount: betrag })),
});

/** Text ohne Auszeichnungen, geschützte Leerzeichen als normale */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const zeige = (...topUps: ContactTopUp[]) => renderToStaticMarkup(createElement(ContactTopUps, { topUps }));

describe("Restguthaben am Kontakt (#4124)", () => {
  it("nennt Rest, Aufgeladenes und Verrechnetes über alle Aufladungen", () => {
    const html = zeige(aufladung("b", 50_00, []), aufladung("a", 100_00, [11_90, 35_70]));
    expect(text(html)).toContain("102,40 € übrig: 150,00 € aufgeladen, 47,60 € mit Rechnungen verrechnet.");
    expect(html).not.toContain("<details");
  });

  it("führt von der Aufladung zum Umsatz und von der Rechnung zum Beleg", () => {
    const html = zeige(aufladung("a", 100_00, [35_70]));
    expect(html).toContain('href="/bank?umsatz=umsatz-a&amp;konto=alle&amp;filter=alle"');
    expect(html).toContain('href="/belege/beleg-a-0"');
    expect(text(html)).toMatch(/Aufladung · Funknetz Mobil 100,00 € Rest 64,30 €.*Rechnung FM-0 , verrechnet mit der Aufladung vom 05\.01\.2026 -35,70 €/);
  });

  it("klappt verbrauchte Aufladungen ein und zählt sie in der Summe mit", () => {
    const html = zeige(aufladung("b", 50_00, []), aufladung("a", 35_70, [35_70]));
    expect(text(html)).toContain("50,00 € übrig: 85,70 € aufgeladen, 35,70 € mit Rechnungen verrechnet.");
    expect(html).toContain("<details>");
    expect(text(html.slice(html.indexOf("<details>")))).toContain("Verbrauchte Aufladungen 1 Aufladung, 35,70 €");
    expect(html.slice(0, html.indexOf("<details>"))).not.toContain("umsatz-a");
  });

  it("nimmt den Verwendungszweck, wenn die Bank keinen Namen nennt", () => {
    expect(text(zeige(aufladung("a", 10_00, [], "")))).toContain("Aufladung · Guthaben aufladen");
  });
});
