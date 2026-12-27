import { suggestFrequency } from "@haben/core";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: vi.fn() }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../server/functions/vat.ts", () => ({ saveVatFrequency: vi.fn() }));
import { VatFrequencyCard } from "./VatFrequencyCard.tsx";

type Overview = ComponentProps<typeof VatFrequencyCard>["frequency"];

const karte = (stand: Partial<Overview>) =>
  renderToStaticMarkup(
    createElement(VatFrequencyCard, {
      frequency: {
        year: 2027,
        own: [],
        frequency: "monatlich",
        zmJaehrlich: false,
        inherited: false,
        previousYearTax: null,
        taetigkeitAb: null,
        kleinunternehmer: false,
        suggestion: null,
        ...stand,
      },
    }),
  ).replaceAll("\u00a0", " ");

describe("Voranmeldungszeitraum: Text zum Vorschlag (#3892)", () => {
  // Jede Zeile ein Stand, mit dem Vorschlag aus dem Kern: So stehen hier nur Fälle, die vorkommen
  const ohneVorjahr = "Ohne Buchungen im Vorjahr kein Vorschlag; maßgeblich ist die Steuer";
  const satz4 = "im Gründungsjahr und im Folgejahr monatlich (§ 18 Abs. 2 Satz 4 UStG).";
  it.each([
    // Beginn unbekannt: ab 2027 und bis 2020 Satz 4, dazwischen Satz 6 (Abschn. 18.7 Abs. 5 UStAE)
    [2020, null, null, `${ohneVorjahr} 2019, bei Gründung 2019 oder 2020 gilt monatlich.`],
    [2021, null, null, `${ohneVorjahr} 2020, bei Gründung 2020 auf ein Jahr hochgerechnet, bei Gründung 2021 die voraussichtliche Steuer 2021.`],
    [2026, null, null, `${ohneVorjahr} 2025, bei Gründung 2025 auf ein Jahr hochgerechnet, bei Gründung 2026 die voraussichtliche Steuer 2026.`],
    [2027, null, null, `${ohneVorjahr} 2026, bei Gründung 2026 oder 2027 gilt monatlich.`],
    // Älterer Betrieb (Satz 1 bis 3)
    [2020, 2015, null, `${ohneVorjahr} 2019.`],
    [2026, 2015, null, `${ohneVorjahr} 2025.`],
    [2027, 2015, null, `${ohneVorjahr} 2026.`],
    // Gründung im Vorjahr
    [2020, 2019, null, `Vorschlag: monatlich. Tätigkeit 2019 aufgenommen: ${satz4}`],
    [2026, 2025, null, `${ohneVorjahr} 2025, auf ein Jahr hochgerechnet.`],
    [
      2026,
      2025,
      19_000,
      "Vorschlag: vierteljährlich. Steuer 2025 auf ein Jahr hochgerechnet (11 Monate): 207 €, höchstens 2.000 €: vierteljährlich, denn im Jahr nach der Aufnahme der Tätigkeit gibt es keine Befreiung (Abschn. 18.7 Abs. 5 UStAE).",
    ],
    [2027, 2026, null, `Vorschlag: monatlich. Tätigkeit 2026 aufgenommen: ${satz4}`],
    // Gründung im Jahr selbst, auch mit Kosten aus dem Vorjahr
    [2020, 2020, null, `Vorschlag: monatlich. Tätigkeit 2020 aufgenommen: ${satz4}`],
    [2026, 2026, null, "Kein Vorschlag: Im Gründungsjahr 2026 zählt die voraussichtliche Steuer 2026."],
    [2026, 2026, -19_00, "Kein Vorschlag: Im Gründungsjahr 2026 zählt die voraussichtliche Steuer 2026."],
    [2027, 2027, -19_00, `Vorschlag: monatlich. Tätigkeit 2027 aufgenommen: ${satz4}`],
    // Beginn erst nach dem Jahr
    [2026, 2027, null, "Kein Vorschlag: Die Tätigkeit beginnt erst 2027."],
    [2026, 2027, -19_00, "Kein Vorschlag: Die Tätigkeit beginnt erst 2027."],
    [2027, 2028, null, "Kein Vorschlag: Die Tätigkeit beginnt erst 2028."],
  ])("Jahr %s, Tätigkeit ab %s, Steuer des Vorjahres %s: %s", (year, taetigkeitAb, previousYearTax, text) => {
    const suggestion = suggestFrequency({ year, previousYearTax, firstActivity: taetigkeitAb === null ? null : `${taetigkeitAb}-02` });
    expect(karte({ year, taetigkeitAb, previousYearTax, suggestion })).toContain(`>${text}</p>`);
  });

  // Kleinunternehmer (#4038): Satz 4 gilt nicht (Abschn. 18.7 Abs. 1 Satz 4 UStAE), 2021 bis 2026 bleibt es bei Satz 6
  const nichtMonatlich = "Als Kleinunternehmer musst du nicht allein wegen der Gründung monatlich abgeben (Abschn. 18.7 Abs. 1 Satz 4 UStAE).";
  const nurBeiEigenerSteuer =
    "Vorschlag: vierteljährlich. Steuer 2026: 0 €, höchstens 2.000 €: vierteljährlich. Abgeben musst du als Kleinunternehmer nur für Zeiträume, in denen du selbst Umsatzsteuer schuldest, etwa nach § 13b UStG (§ 18 Abs. 4a UStG). Bei „befreit“ nimmt Haben auch diese Voranmeldung nicht an.";
  it.each([
    [2027, 2026, 0, `${nurBeiEigenerSteuer} ${nichtMonatlich}`],
    [2027, 2015, 0, nurBeiEigenerSteuer],
    [2027, 2027, null, `Kein Vorschlag: Vor dem Gründungsjahr 2027 gab es keine Tätigkeit, deren Steuer zählt. ${nichtMonatlich}`],
    [2027, 2026, null, `${ohneVorjahr} 2026. ${nichtMonatlich}`],
    [2027, null, null, `${ohneVorjahr} 2026. ${nichtMonatlich}`],
    [2027, 2015, null, `${ohneVorjahr} 2026.`],
    [2026, 2026, null, "Kein Vorschlag: Im Gründungsjahr 2026 zählt die voraussichtliche Steuer 2026."],
    [2026, 2025, null, `${ohneVorjahr} 2025, auf ein Jahr hochgerechnet.`],
  ])("Kleinunternehmer, Jahr %s, Tätigkeit ab %s, Steuer des Vorjahres %s: %s", (year, taetigkeitAb, previousYearTax, text) => {
    const firstActivity = taetigkeitAb === null ? null : `${taetigkeitAb}-02`;
    const suggestion = suggestFrequency({ year, previousYearTax, firstActivity, kleinunternehmer: true });
    const html = karte({ year, taetigkeitAb, previousYearTax, kleinunternehmer: true, suggestion });
    expect(html).toContain(`>${text}</p>`);
    expect(html).not.toContain("nur steuerfreie Umsätze");
  });

  it.each([
    // [Jahr, Tätigkeit ab, Steuer des Vorjahres, Hinweis]
    [2020, 2019, 0, true],
    [2027, 2026, 0, true],
    [2027, 2027, null, true],
    [2027, null, null, true],
    // Älterer Betrieb, Beginn später oder unbekannt mit Vorschlag nach den Beträgen: Satz 4 zählt nicht
    [2027, 2025, 0, false],
    [2027, 2028, null, false],
    [2027, null, 0, false],
    // 2021 bis 2026 gilt Satz 6
    [2021, 2020, 0, false],
    [2026, 2025, 0, false],
    [2026, null, null, false],
  ])("nur steuerfreie Umsätze (#4038), Jahr %s, Tätigkeit ab %s, Steuer des Vorjahres %s: Hinweis %s", (year, taetigkeitAb, previousYearTax, da) => {
    const suggestion = suggestFrequency({ year, previousYearTax, firstActivity: taetigkeitAb === null ? null : `${taetigkeitAb}-02` });
    // Nur bei Gründung im Vorjahr steht fest, dass es dessen Steuer gibt
    const zaehlt = taetigkeitAb === year - 1 ? "; es zählt die Steuer des Vorjahres" : "";
    const hinweis = `>Hast du nur steuerfreie Umsätze ohne Vorsteuerabzug, musst du nicht allein wegen der Gründung monatlich abgeben${zaehlt} (§ 4 Nr. 8 ff. UStG, Abschn. 18.7 Abs. 1 Satz 4 UStAE). Haben berücksichtigt das hier nicht: mit Steuerberatung abstimmen.</p>`;
    expect(karte({ year, taetigkeitAb, previousYearTax, suggestion }).includes(hinweis)).toBe(da);
  });

  it("unvollständig: der Hinweis steht als eigener Absatz unter dem Vorschlag", () => {
    const suggestion = {
      frequency: "vierteljaehrlich",
      reason: "Steuer 2026: 3.800 €.",
      unvollstaendig: "Unvollständig: Buchungen erst ab Juli 2026.",
    } as const;
    const html = karte({ previousYearTax: 380_000, taetigkeitAb: 2019, suggestion });
    expect(html).toMatch(/Steuer 2026: 3\.800 €\.<\/p><p[^>]*>Unvollständig: Buchungen erst ab Juli 2026\.<\/p>/);
    expect(karte({ previousYearTax: 380_000, suggestion: { ...suggestion, unvollstaendig: null } })).not.toContain("Unvollständig");
  });
});

describe("Zusammenfassende Meldung jährlich (§ 18a Abs. 9 UStG, #2717)", () => {
  it("steht nur bei Befreiung zur Wahl, mit den Voraussetzungen", () => {
    expect(karte({ frequency: "vierteljaehrlich" })).not.toContain("Zusammenfassende Meldung");
    const html = karte({ frequency: "keine" });
    expect(html).toMatch(/role="combobox"[^>]*>(<[^>]+>)*vierteljährlich/);
    expect(html).toMatch(/200\.000 €.*15\.000 €.*Neue Fahrzeuge/);
  });

  it("zeigt die gespeicherte Wahl, auch wenn sie aus dem Vorjahr kommt", () => {
    const html = karte({ frequency: "keine", zmJaehrlich: true, inherited: true });
    expect(html).toContain(
      "Eingestellt: keine Voranmeldung (befreit), Zusammenfassende Meldung jährlich (ohne eigene Einstellung für 2027, aus dem Vorjahr übernommen)",
    );
    expect(html).toMatch(/role="combobox"[^>]*>(<[^>]+>)*jährlich/);
  });
});
