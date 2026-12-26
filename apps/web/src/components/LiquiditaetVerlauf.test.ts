import { liquiditaetsVorschau } from "@haben/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LiquiditaetVerlauf, zahlungsverhaltenText } from "./LiquiditaetVerlauf.tsx";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => createElement("a", { href: to }, children),
  linkOptions: <T>(options: T) => options,
}));

// Eine Darlehensrate (#1381) im aufgeklappten Zeitraum: Der Inhaber springt zu den Darlehen, die Steuerberatung sieht den Text
const vorschau = liquiditaetsVorschau({
  heute: "2026-11-20",
  horizont: "4w",
  start: 5000_00,
  posten: [
    {
      datum: "2026-11-30",
      betrag: 1000_00,
      richtung: "aus",
      text: "Hausbank, Rate wie zuletzt gezahlt",
      quelle: { art: "darlehen", id: "d1" },
      sicherheit: "erwartet",
    },
  ],
});
const zeile = (rolle: string) => renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau, offen: "2026-11-30", rolle }));

describe("Liquiditätsvorschau: Darlehensrate im Zeitraum", () => {
  it("verlinkt für den Inhaber auf die Darlehen", () => {
    expect(zeile("inhaber")).toContain('Darlehen</span> <a href="/darlehen">Hausbank, Rate wie zuletzt gezahlt</a>');
  });

  it("zeigt der Steuerberatung, die die Darlehen nicht öffnen kann, nur den Text", () => {
    const html = zeile("steuerberatung");
    expect(html).toContain("Darlehen</span> Hausbank, Rate wie zuletzt gezahlt");
    expect(html).not.toContain('href="/darlehen"');
  });
});

describe("Liquiditätsvorschau: Planposten im Zeitraum (#2760)", () => {
  const mitPlanposten = liquiditaetsVorschau({
    heute: "2026-11-20",
    horizont: "4w",
    start: 5000_00,
    posten: [
      { datum: "2026-12-01", betrag: 3000_00, richtung: "aus", text: "Privatentnahme", quelle: { art: "planposten", id: "p1" }, sicherheit: "erwartet" },
    ],
  });
  const html = (rolle: string) => renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau: mitPlanposten, offen: "2026-11-30", rolle }));

  it("öffnet für den Inhaber den Dialog auf derselben Seite, mit Quelle „Von Hand“", () => {
    expect(html("inhaber")).toContain('Von Hand</span> <a href=".">Privatentnahme</a>');
  });

  it("zeigt der Steuerberatung nur den Text", () => {
    expect(html("steuerberatung")).toContain("Von Hand</span> Privatentnahme<");
  });
});

describe("Zahlungsverhalten in der Liquiditätsliste", () => {
  const mitZahlungsverhalten = liquiditaetsVorschau({
    heute: "2026-02-16",
    horizont: "4w",
    start: 5000_00,
    posten: [
      {
        datum: "2026-03-11",
        betrag: 1190_00,
        richtung: "ein",
        text: "RE-2026-011 · Nordwerk Software GmbH",
        quelle: { art: "rechnung", id: "r1" },
        sicherheit: "erwartet",
        zahlungsverhalten: { faellig: "2026-02-27", tage: 12 },
      },
    ],
  });

  it("nennt neben dem Ende im Szenario das ohne, nur wo beide sich unterscheiden (#2539)", () => {
    const ohne = liquiditaetsVorschau({
      heute: mitZahlungsverhalten.heute,
      horizont: mitZahlungsverhalten.horizont,
      start: mitZahlungsverhalten.start,
      posten: [],
    });
    const html = (ohneSzenario?: typeof ohne) =>
      renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau: mitZahlungsverhalten, ohneSzenario, offen: undefined, rolle: "inhaber" }));
    const anders = mitZahlungsverhalten.zeitraeume.filter((z, i) => z.ende !== ohne.zeitraeume[i]!.ende).length;
    expect(anders).toBeLessThan(mitZahlungsverhalten.zeitraeume.length);
    // Je abweichender Zeitraum und in der Zeile Gesamt
    expect(html(ohne).match(/ohne Szenario/g)).toHaveLength(anders + 1);
    expect(html()).not.toContain("ohne Szenario");
  });

  it("nennt Fälligkeit und erwarteten Tag in der Zeile", () => {
    const html = renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau: mitZahlungsverhalten, offen: "2026-03-09", rolle: "inhaber" }));
    expect(html).toContain("fällig 27.02.2026, Kunde zahlt im Schnitt 12 Tage später");
  });

  it("formuliert Tage später und früher", () => {
    expect(zahlungsverhaltenText(1)).toBe("1 Tag später");
    expect(zahlungsverhaltenText(-3)).toBe("3 Tage früher");
  });
});

// Abschlag aus dem Zahlungsplan, Verbindlichkeit zum Skonto-Termin und Nachzahlung (#2538)
describe("Abschlag, Skonto und Nachzahlung in der Liquiditätsliste", () => {
  const vorschau2538 = liquiditaetsVorschau({
    heute: "2026-09-16",
    horizont: "4w",
    start: 5000_00,
    posten: [
      {
        datum: "2026-09-22",
        betrag: 211_32,
        richtung: "aus",
        text: "RE-2026/0815 · Netzwerk Hosting GmbH",
        quelle: { art: "beleg", id: "b1" },
        sicherheit: "fest",
        skonto: { faellig: "2026-09-29", prozent: 200, abzug: 4_31 },
      },
      {
        datum: "2026-09-23",
        betrag: 1400_00,
        richtung: "aus",
        text: "Umsatzsteuer 2025, Abschlusszahlung laut Jahreserklärung",
        quelle: { art: "nachzahlung", id: "ust-2025" },
        sicherheit: "fest",
      },
      {
        datum: "2026-09-24",
        betrag: 2000_00,
        richtung: "aus",
        text: "Gewerbesteuer 2025, Nachzahlung laut Steuerberechnung",
        quelle: { art: "nachzahlung", id: "gewst-2025" },
        sicherheit: "geschaetzt",
      },
      {
        datum: "2026-09-25",
        betrag: 3570_00,
        richtung: "ein",
        text: "1. Anzahlung 30 % · AN-2026-004 · Muster GmbH",
        quelle: { art: "abschlag", id: "a1" },
        sicherheit: "geschaetzt",
      },
    ],
  });
  const html = (rolle: string) => renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau: vorschau2538, offen: "2026-09-21", rolle }));

  it("nennt beim Skonto-Termin Fälligkeit, Satz und Abzug", () => {
    expect(html("inhaber")).toContain("fällig 29.09.2026, 2\u00a0% Skonto (-4,31\u00a0€)");
  });

  it("verlinkt den Abschlag für den Inhaber auf das Angebot, die Steuerberatung sieht den Text", () => {
    expect(html("inhaber")).toContain('Abschlag</span> <a href="/angebote/$id">1. Anzahlung 30 % · AN-2026-004 · Muster GmbH</a>');
    const steuerberatung = html("steuerberatung");
    expect(steuerberatung).toContain("Abschlag</span> 1. Anzahlung 30 % · AN-2026-004 · Muster GmbH");
    expect(steuerberatung).not.toContain("/angebote/");
  });

  it("verlinkt die Nachzahlung der Umsatzsteuer in die Jahreserklärung, die der Gewerbesteuer in den Abschluss", () => {
    expect(html("inhaber")).toContain('<a href="/jahreserklaerung/$jahr">Umsatzsteuer 2025, Abschlusszahlung laut Jahreserklärung</a>');
    expect(html("inhaber")).toContain('<a href="/abschluss/$jahr">Gewerbesteuer 2025, Nachzahlung laut Steuerberechnung</a>');
  });
});

describe("Mindestbestand in der Tabelle der Vorschau", () => {
  const miete = (datum: string) =>
    ({ datum, betrag: 4000_00, richtung: "aus", text: "Miete", quelle: { art: "dauerbeleg", id: "m" }, sicherheit: "erwartet" }) as const;
  // 10.000 €, ab 08.12. 6.000 €, ab 15.12. 2.000 €
  const fallend = liquiditaetsVorschau({ heute: "2026-12-01", horizont: "4w", start: 10_000_00, posten: [miete("2026-12-08"), miete("2026-12-15")] });
  const markiert = (mindestbestand: number | null | undefined) => {
    const html = renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau: fallend, offen: undefined, rolle: "inhaber", mindestbestand }));
    return html
      .split("<tr")
      .flatMap((tr) =>
        tr.includes("Unter Mindestbestand") ? [`${/\d\d\.\d\d\.–\d\d\.\d\d\./.exec(tr)?.[0]} ${/erstmals am \d\d\.\d\d\.(?=<\/span>)/.exec(tr)?.[0]}`] : [],
      );
  };

  it("markiert nur den ersten Zeitraum darunter und nennt den Tag", () => {
    expect(markiert(7000_00)).toEqual(["07.12.–13.12. erstmals am 08.12."]);
    expect(markiert(5000_00)).toEqual(["14.12.–20.12. erstmals am 15.12."]);
  });

  it("auch heute schon darunter: der erste Zeitraum", () => {
    expect(markiert(20_000_00)).toEqual(["01.12.–06.12. erstmals am 01.12."]);
  });

  it("markiert nichts, wenn der Stand darüber bleibt oder es keinen Mindestbestand gibt", () => {
    for (const m of [2000_00, 0, null, undefined]) expect(markiert(m)).toEqual([]);
  });

  it("Mindestbestand 0 € markiert den ersten Zeitraum im Minus", () => {
    const posten = [
      { datum: "2026-12-08", betrag: 4000_00, richtung: "aus", text: "Miete", quelle: { art: "dauerbeleg", id: "m" }, sicherheit: "erwartet" },
    ] as const;
    const minus = liquiditaetsVorschau({ heute: "2026-12-01", horizont: "4w", start: 1000_00, posten: [...posten] });
    const html = renderToStaticMarkup(createElement(LiquiditaetVerlauf, { vorschau: minus, offen: undefined, rolle: "inhaber", mindestbestand: 0 }));
    expect(html.split("<tr").filter((tr) => tr.includes("Unter Mindestbestand"))).toHaveLength(1);
  });

  it("nur Zeiträume ohne Posten tragen liq-ohne-posten, am Handy bleibt dort nur das Ende", () => {
    const zeilen = zeile("inhaber")
      .split("<tbody>")[1]!
      .split("<tr")
      .slice(1)
      .filter((tr) => tr.includes('data-label="Ende"') && tr.includes('scope="row"') && !tr.includes("Gesamt"));
    expect(zeilen.map((tr) => tr.includes("liq-ohne-posten"))).toEqual(zeilen.map((tr) => !/\d Posten/.test(tr)));
    expect(new Set(zeilen.map((tr) => tr.includes("liq-ohne-posten")))).toEqual(new Set([true, false]));
  });
});
