import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VorsteuerAnteil, parseVorsteuerAnteil, privatanteilHinweis, steuerSpalte, vorsteuerAnteilWeichtAb, zeilenAnteil } from "./VorsteuerAnteil.tsx";

type Props = ComponentProps<typeof VorsteuerAnteil>;

function render(patch: Partial<Props & Props["beleg"]> = {}) {
  const { value, company, booked, storedDeduction, prozentAmBeleg, saetzeOhneAbzug, unterGrenze, positionen, ...rest } = patch;
  return renderToStaticMarkup(
    createElement(VorsteuerAnteil, {
      beleg: {
        value: value ?? "50",
        company: company ?? { kleinunternehmer: false, ohneVorsteuerabzug: false },
        booked: booked ?? false,
        storedDeduction: storedDeduction ?? true,
        prozentAmBeleg,
        saetzeOhneAbzug,
        unterGrenze,
        positionen,
      },
      rows: [{ key: 1, taxRate: 1900, net: 10_000, tax: 1_900, vorsteuerAnteil: "" }],
      privateShare: 0,
      asset: false,
      onChange() {},
      onRateChange() {},
      ...rest,
    }),
  );
}

describe("Vorsteueranteil im Beleg", () => {
  it.each([
    ["0", 0],
    ["100", 10_000],
    ["12,34", 1234],
    ["0,01", 1],
    [" 50,5 ", 5050],
    // Wie jedes Prozentfeld über parsePercent: „%“ am Ende und ein eindeutiger Dezimalpunkt (#1222)
    ["50 %", 5000],
    ["1.5", 150],
  ])("liest %s direkt als Basispunkte", (text, points) => {
    expect(parseVorsteuerAnteil(text as string)).toBe(points);
  });
  it.each(["", "100,01", "-1", "12,345", "1.000", "1e2", "50 € "])("weist ungültigen Prozenttext %s zurück", (text) => {
    expect(parseVorsteuerAnteil(text)).toBeNull();
  });
  it("zeigt bei 50 % nur 9,50 € Vorsteuer und 109,50 € Aufwand", () => {
    const html = render();
    expect(html).toContain("9,50 €");
    expect(html).toContain("109,50 €");
    expect(html).toContain("Der Anteil folgt der wirtschaftlichen Zuordnung, nicht dem Privatanteil.");
  });
  it("übernimmt die Firmenvorgabe und lässt den Satz den Beleg überschreiben", () => {
    expect(render({ value: "", company: { kleinunternehmer: false, ohneVorsteuerabzug: true } })).toContain("119,00 €");
    expect(render({ rows: [{ key: 1, taxRate: 1900, net: 10_000, tax: 1_900, vorsteuerAnteil: "25" }] })).toContain("4,75 €");
  });
  it("zeigt nicht abziehbare Geschenke ohne Vorsteuer, wie beim Buchen, und lässt die anderen Sätze abziehen", () => {
    const rows = [
      { key: 1, taxRate: 1900, net: 10_000, tax: 1_900, vorsteuerAnteil: "100" },
      { key: 2, taxRate: 700, net: 10_000, tax: 700, vorsteuerAnteil: "" },
    ];
    const html = render({ value: "100", rows, saetzeOhneAbzug: [1900] });
    expect(html).toMatch(/Abziehbare Vorsteuer <strong class="amount">7,00\s€/);
    expect(html).toMatch(/Nicht abziehbare Steuer <span class="amount">19,00\s€/);
    expect(html).toMatch(/Aufwand <span class="amount">219,00\s€/);
    expect(html).toMatch(/<input[^>]*value="0"[^>]*disabled/);
    expect(html).toContain("Nicht abziehbare Geschenke: ohne Vorsteuer (§ 15 Abs. 1a UStG).");
  });
  it("zeigt trotz früherer Fehleingabe die wirksame Sperre unterhalb der Mindestnutzung (#2078)", () => {
    const rows = [{ key: 1, taxRate: 1900, net: 500, tax: 95, vorsteuerAnteil: "110" }];
    const html = render({ rows, saetzeOhneAbzug: [1900], unterGrenze: [1900] });
    expect(html).toMatch(/Abziehbare Vorsteuer <strong class="amount">0,00\s€/);
    expect(html).toMatch(/Aufwand <span class="amount">5,95\s€/);
    expect(html).toContain("Weniger als 10 % betriebliche Nutzung");
    expect(render({ rows })).toContain("Vorschau nach gültiger Eingabe");
  });
  it("liest den Anteil eines Satzes mit Geschenken ungebucht als 0, gebucht wie gespeichert", () => {
    const beleg = { value: "", company: { kleinunternehmer: false, ohneVorsteuerabzug: false }, booked: false, storedDeduction: true, saetzeOhneAbzug: [1900] };
    expect(zeilenAnteil(beleg, "", 1900)).toBe(0);
    expect(zeilenAnteil(beleg, "", 700)).toBe(10_000);
    expect(zeilenAnteil(beleg, "")).toBe(10_000);
    // Gebucht gilt der gespeicherte Anteil; den hat das Buchen für den Satz schon auf 0 gesetzt
    expect(zeilenAnteil({ ...beleg, booked: true }, "0", 1900)).toBe(0);
  });
  it("sperrt KU auch bei eigenen Beleg- und Satzanteilen", () => {
    const html = render({
      company: { kleinunternehmer: true, ohneVorsteuerabzug: false },
      rows: [{ key: 1, taxRate: 1900, net: 10_000, tax: 1_900, vorsteuerAnteil: "100" }],
    });
    expect(html).toMatch(/<input[^>]*value="0"[^>]*disabled/);
    expect(html).toContain("119,00 €");
    expect(html).not.toContain("Abweichend je Steuersatz");
  });
  it("rechnet einen gebuchten gemischten Satz je Betrieb und nennt die Positionsanteile", () => {
    const html = render({
      value: "",
      booked: true,
      positionen: [
        { category: "telefon", taxRate: 1900, tax: 950, vorsteuerAnteil: 10_000 },
        { category: "telefon", taxRate: 1900, tax: 950, vorsteuerAnteil: 0 },
      ],
    });
    expect(html).toMatch(/Abziehbare Vorsteuer <strong class="amount">9,50\s€/);
    expect(html).toMatch(/Nicht abziehbare Steuer <span class="amount">9,50\s€/);
    expect(html).toContain("Vorsteueranteil bei 19 % je Betrieb");
    expect(html).toContain("Der Abzug gilt je Position nach ihrem Betrieb.");
    expect(html).not.toContain("Gespeicherter Beleganteil: 100 %.");
  });

  it("nennt bei gebuchten verschiedenen Sätzen je Betrieb keinen falschen Beleganteil von 100 %", () => {
    const html = render({
      value: "",
      booked: true,
      rows: [
        { key: 1, taxRate: 1900, net: 10_000, tax: 1_900, vorsteuerAnteil: "100" },
        { key: 2, taxRate: 700, net: 10_000, tax: 700, vorsteuerAnteil: "0" },
      ],
      positionen: [
        { category: "buero", taxRate: 1900, tax: 1_900, vorsteuerAnteil: 10_000 },
        { category: "literatur", taxRate: 700, tax: 700, vorsteuerAnteil: 0 },
      ],
    });
    expect(html).toMatch(/Abziehbare Vorsteuer <strong class="amount">19,00\s€/);
    expect(html).toMatch(/Nicht abziehbare Steuer <span class="amount">7,00\s€/);
    expect(html).toContain("Der Abzug gilt je Position nach ihrem Betrieb.");
    expect(html).not.toContain("Gespeicherter Beleganteil: 100 %.");
    expect(html).not.toContain("Leer = Beleganteil (100 %).");
  });

  it("liest alte gebuchte Belege aus ihrem Boolean und ignoriert heutige Firmendaten", () => {
    const html = render({ value: "", booked: true, storedDeduction: false, company: { kleinunternehmer: false, ohneVorsteuerabzug: false } });
    expect(html).toContain("Gespeicherter Beleganteil: 0 %.");
    expect(html).toContain("119,00 €");
    expect(html).toContain("disabled");
    const full = render({ value: "", booked: true, company: { kleinunternehmer: true, ohneVorsteuerabzug: true } });
    expect(full).toContain("Gespeicherter Beleganteil: 100 %.");
    expect(full).toContain("19,00 €");
    expect(full).toContain("100,00 €");
  });
  it("zieht den Privatanteil zuerst ab und rundet negative Steuer symmetrisch", () => {
    expect(render({ privateShare: 20 })).toContain("87,60 €");
    expect(render({ rows: [{ key: 1, taxRate: 1900, net: -10_000, tax: -1_901, vorsteuerAnteil: "" }] })).toContain("-9,51 €");
  });
  it("zeigt bei ungültigem Anteil keine scheinbar gültige Vorschau", () => {
    const html = render({ value: "100,01" });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("Vorschau nach gültiger Eingabe");
  });
  it("zeigt bei ungültigem Privatanteil keine Vorschau, statt mit 0 % zu rechnen (#1221)", () => {
    const html = render({ privateShare: null });
    expect(html).toContain("Vorschau nach gültiger Eingabe");
    expect(html).not.toContain("19,00 €");
  });
});

describe("Beschriftung der Steuerspalte (#978)", () => {
  const beleg = { value: "", company: { kleinunternehmer: false, ohneVorsteuerabzug: false }, booked: false, storedDeduction: true };
  const kleinunternehmer = { ...beleg, company: { kleinunternehmer: true, ohneVorsteuerabzug: false } };
  const ohneAbzug = { ...beleg, company: { kleinunternehmer: false, ohneVorsteuerabzug: true } };

  it("heißt ohne Vorsteuerabzug „Umsatzsteuer“: die Steuer auf dem Beleg ist die des Lieferanten, keine Vorsteuer", () => {
    for (const [fall, b, satz] of [
      ["Kleinunternehmer", kleinunternehmer, ""],
      ["Kleinunternehmer mit 100 % am Steuersatz", kleinunternehmer, "100"],
      ["Vorgabe der Firmendaten", ohneAbzug, ""],
      ["0 % am Beleg", { ...beleg, value: "0" }, ""],
      ["0 % am Steuersatz", { ...beleg, value: "100" }, "0"],
      ["gebucht ohne Abzug", { ...beleg, booked: true, storedDeduction: false }, ""],
    ] as const)
      expect(steuerSpalte(null, b, [{ vorsteuerAnteil: satz }]), fall).toBe("Umsatzsteuer");
  });

  it("bleibt mit Vorsteuerabzug „Vorsteuer“, auch bei einem Teilabzug; § 13b und Erwerb unverändert", () => {
    for (const [fall, b, satz] of [
      ["voller Abzug", beleg, ""],
      ["50 % am Beleg", { ...beleg, value: "50" }, ""],
      ["Vorgabe ohne Abzug, aber 100 % am Steuersatz", ohneAbzug, "100"],
      ["gebucht mit Abzug, inzwischen Kleinunternehmer", { ...kleinunternehmer, booked: true }, ""],
    ] as const)
      expect(steuerSpalte(null, b, [{ vorsteuerAnteil: satz }]), fall).toBe("Vorsteuer");
    for (const [art, spalte] of [
      ["eu", "Steuer § 13b"],
      ["drittland", "Steuer § 13b"],
      ["ig_erwerb", "Erwerbsteuer"],
    ] as const)
      expect(steuerSpalte(art, kleinunternehmer, [{ vorsteuerAnteil: "" }]), art).toBe(spalte);
  });

  it("Aufteilung auf Kategorien: „Umsatzsteuer“ nur, wenn kein Steuersatz Vorsteuerabzug hat", () => {
    const satz = (vorsteuerAnteil: string) => ({ vorsteuerAnteil });
    expect(steuerSpalte(null, { ...beleg, value: "0" }, [satz(""), satz("")])).toBe("Umsatzsteuer");
    expect(steuerSpalte(null, { ...beleg, value: "0" }, [satz(""), satz("100")])).toBe("Vorsteuer");
  });
});

describe("Hinweis am Privatanteil (#1261)", () => {
  const beleg = { value: "", company: { kleinunternehmer: false, ohneVorsteuerabzug: false }, booked: false, storedDeduction: true };
  const mitVorsteuer = "Etwa beim Handyvertrag: Nur der betriebliche Teil wird Ausgabe und Vorsteuer.";
  const ohneVorsteuer = "Etwa beim Handyvertrag: Nur der betriebliche Teil wird Ausgabe.";

  const saetze = (...anteile: string[]) => anteile.map((vorsteuerAnteil) => ({ vorsteuerAnteil }));

  it("nennt die Vorsteuer, solange von einem Steuersatz etwas abziehbar ist", () => {
    for (const [fall, b, anteile] of [
      ["voller Abzug", beleg, [""]],
      ["50 % am Beleg", { ...beleg, value: "50" }, [""]],
      ["ein Satz mit 0 %, einer mit Abzug", { ...beleg, value: "0" }, ["", "100"]],
    ] as const)
      expect(privatanteilHinweis(b, saetze(...anteile)), fall).toBe(mitVorsteuer);
  });

  it("nennt ohne Vorsteuerabzug keine Vorsteuer: als Kleinunternehmer, nach der Firmenvorgabe oder mit 0 %", () => {
    for (const [fall, b, satz] of [
      ["Kleinunternehmer", { ...beleg, company: { kleinunternehmer: true, ohneVorsteuerabzug: false } }, ""],
      ["Kleinunternehmer mit 100 % am Steuersatz", { ...beleg, company: { kleinunternehmer: true, ohneVorsteuerabzug: false } }, "100"],
      ["Vorgabe der Firmendaten", { ...beleg, company: { kleinunternehmer: false, ohneVorsteuerabzug: true } }, ""],
      ["0 % am Beleg", { ...beleg, value: "0" }, ""],
      ["gebucht ohne Abzug", { ...beleg, booked: true, storedDeduction: false }, ""],
    ] as const)
      expect(privatanteilHinweis(b, saetze(satz)), fall).toBe(ohneVorsteuer);
  });
});

describe("Vorschau mit Privatanteil (#1975)", () => {
  const zeile = [{ key: 1, taxRate: 1900 as const, net: 1_002, tax: 190, vorsteuerAnteil: "" }];

  it("zeigt den Aufwand, den die Buchung bucht: 25 % von 11,92 € brutto sind 2,98 € privat, Telefon 7,52 €", () => {
    const html = render({ value: "100", rows: zeile, privateShare: 25 });
    expect(html).toMatch(/Vorsteuer <strong class="amount">1,42/);
    expect(html).toMatch(/Aufwand <span class="amount">7,52/);
  });

  it("ein festgeschriebener Beleg mit Prozentsatz zeigt, wie er gebucht ist: Netto und Steuer je für sich, 7,51 €", () => {
    const html = render({ value: "100", rows: zeile, privateShare: 25, booked: true, prozentAmBeleg: true });
    expect(html).toMatch(/Vorsteuer <strong class="amount">1,42/);
    expect(html).toMatch(/Aufwand <span class="amount">7,51/);
  });

  it("ein gebuchter Beleg mit Positionen zeigt den Aufwand vom Brutto, auch wenn die Ansicht den Prozentsatz daraus ableitet", () => {
    // Mit Prozentsatz gespeichert, dann gebucht: Telefon 7,52 € im Journal; der Prozentsatz der Ansicht kommt aus den Positionen
    const html = render({ value: "100", rows: zeile, privateShare: 25, booked: true, prozentAmBeleg: false });
    expect(html).toMatch(/Aufwand <span class="amount">7,52/);
  });
});

describe("„Steuer und Währung“ offen, wenn ein Anteil abweicht (#1975)", () => {
  it("volle 100 % eines gebuchten Belegs zählen nicht, weniger oder ohne Abzug schon", () => {
    expect(vorsteuerAnteilWeichtAb(false, [null, null])).toBe(false);
    expect(vorsteuerAnteilWeichtAb(false, [10_000, 10_000])).toBe(false);
    expect(vorsteuerAnteilWeichtAb(false, [10_000, 5_000])).toBe(true);
    expect(vorsteuerAnteilWeichtAb(true, [null])).toBe(true);
  });
});
