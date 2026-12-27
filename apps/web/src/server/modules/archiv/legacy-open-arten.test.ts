import { describe, expect, it, vi } from "vitest";
import type { LegacySource } from "../../db/schema.ts";

vi.mock("../../db/index.ts", () => ({ db: {}, schema: {} }));
const { hasAsset, namedAccountKinds } = await import("./legacy-open-arten.ts");

/** Was als Beleg übernommen falsch in der EÜR stünde (#3629), alle Beträge erfunden */
type Row = { categoryId: string; name: string; rate: number; net: number; tax: number };
const row = (name: string, net = 100_000, categoryId = "k", tax = 0): Row => ({ categoryId, name, rate: tax ? 1900 : 0, net, tax });
const voucher = (source: LegacySource, positions: Row[], raw: object = {}) => ({
  source,
  direction: "ausgabe" as const,
  raw: raw as Record<string, unknown>,
  positions,
});

describe("Kontoart aus dem Namen der Kategorie", () => {
  const art = (name: string, rechtsform: "einzelunternehmen" | "gmbh" = "einzelunternehmen") =>
    namedAccountKinds(voucher("lexoffice", [row(name)]), rechtsform)?.[0] ?? null;

  it.each([
    ["Privatentnahme", "privat"],
    ["Privatentnahmen allgemein", "privat"],
    ["Privateinlagen", "privat"],
    ["Private Krankenversicherung", "privat"],
    ["Einkommensteuer", "privat"],
    ["Kirchensteuer", "privat"],
    ["Nachzahlungszinsen zur Einkommensteuer", "privat"],
    ["Darlehen", "darlehen"],
    ["Darlehen Tilgung", "darlehen"],
    ["Tilgung", "darlehen"],
    ["Geldtransit", "geldtransit"],
    ["Gewerbesteuer", "ertragsteuern"],
    ["Solidaritätszuschlag", "privat"],
    ["Privat", "privat"],
    ["Umbuchung privat", "privat"],
    // Entnahme und Tilgung bleiben es, auch wenn der Name sagt, wofür
    ["Privatentnahme Miete", "privat"],
    ["Privateinlage Fahrzeug", "privat"],
    ["Tilgung Kfz-Darlehen", "darlehen"],
    ["Tilgung Fahrzeugkredit", "darlehen"],
    ["Tilgungsanteil Darlehen", "darlehen"],
    ["Darlehen Pkw", "darlehen"],
    // Kosten, auch wenn der Name Privates oder ein Darlehen nennt
    ["Restschuldversicherung Darlehen", null],
    ["Rückzahlung Kredit", "darlehen"],
    ["Kreditkartengebühren", null],
    ["Kreditkarte", null],
    ["Akkreditierung", null],
    // Spenden sind Sonderausgabe, Kapitalertragsteuer wird auf die Einkommensteuer angerechnet
    ["Spenden", "privat"],
    ["Kapitalertragsteuer", "privat"],
    ["Kapitalertragssteuer", "privat"],
    ["Abgeltungsteuer", "privat"],
    ["Abgeltungssteuer", "privat"],
    ["Einkommenssteuer", "privat"],
    ["Kreditvermittlung", null],
    ["Kreditinstitute", null],
    ["Rückzahlung Mahngebühren", null],
    ["Tilgungsgebühr", null],
    ["Privatunterricht", null],
    ["Privatpatienten Labor", null],
    ["Kilometergeld Privatwagen", null],
    ["Telefon (privates Handy)", null],
    ["Bereitstellungsprovision Darlehen", null],
    ["Disagio Darlehen", null],
    ["Zinsen Darlehen", null],
    ["Darlehenszinsen", null],
    ["Darlehensgebühren", null],
    ["Private Kfz-Nutzung", null],
    ["Fahrten mit dem Privat-Pkw", null],
    ["Privatanteil Telefon", null],
    ["Werbung Privatkunden", null],
    ["Lohn- und Kirchensteuer", null],
    ["Bürobedarf", null],
  ])("%s: %s", (name, erwartet) => {
    expect(art(name)).toBe(erwartet);
  });

  it("sieht in „Tilgung und Zinsen“ beides, der Beleg lässt sich nicht als Ganzes übernehmen", () => {
    const kinds = (name: string, rechtsform: "einzelunternehmen" | "gmbh") => namedAccountKinds(voucher("lexoffice", [row(name)]), rechtsform);
    expect(kinds("Tilgung und Zinsen", "einzelunternehmen")).toEqual(["darlehen", null]);
    expect(kinds("Kreditrückzahlung mit Zinsen", "einzelunternehmen")).toEqual(["darlehen", null]);
    expect(kinds("Tilgung und Zinsen", "gmbh")).toEqual(["kapital", null]);
    for (const name of ["Zinsen Darlehen", "Tilgungsgebühr", "Kreditzinsen", "Kreditvermittlung"]) expect(kinds(name, "gmbh"), name).toEqual([null]);
    for (const name of ["Kredit", "Kreditrückzahlung", "Rückzahlung Kredit"]) expect(kinds(name, "gmbh"), name).toEqual(["kapital"]);
  });

  it("ordnet bei der GmbH ein wie der Abgleich", () => {
    expect(art("Darlehen", "gmbh")).toBe("kapital");
    expect(art("Verrechnungskonto Gesellschafter", "gmbh")).toBe("gesellschafter");
    expect(art("Gewerbesteuer", "gmbh")).toBe("ertragsteuern");
    expect(art("Bürobedarf", "gmbh")).toBeNull();
  });

  it("lässt eine Position mit Umsatzsteuer Ausgabe, auch neben einer ohne", () => {
    expect(namedAccountKinds(voucher("lexoffice", [row("Privatentnahme", 10_000, "k", 1_900), row("Privatentnahme")]), "einzelunternehmen")).toEqual([
      null,
      "privat",
    ]);
    expect(namedAccountKinds(voucher("lexoffice", [row("Verrechnungskonto Gesellschafter", 10_000, "k", 1_900)]), "gmbh")).toEqual([null]);
  });

  it("liest jede Kategorie eines Betrags und den Schlüssel von Haben", () => {
    const kinds = (source: LegacySource, positions: Row[], raw?: object) => namedAccountKinds(voucher(source, positions, raw), "einzelunternehmen");
    expect(kinds("papierkram-export", [row("", 5_000, "Privatentnahmen allgemein, Unbekanntes")])).toEqual(["privat", null]);
    expect(kinds("papierkram-export", [row("", 5_000, "Werbung Privatkunden, Marketing")])).toEqual([null, null]);
    expect(kinds("fastbill", [row("Unbekanntes")], { CATEGORY: ["Unbekanntes", "Gewerbesteuer"] })).toEqual([null, "ertragsteuern"]);
    expect(kinds("import", [row("Sonstiges", 5_000, "privatentnahme")])).toEqual(["privat"]);
    // Eine Ausgabenkategorie von Haben geht dem Namen vor, „Sonstiges“ sagt nichts, und Steuern bleiben Steuern
    expect(kinds("import", [row("Privat", 5_000, "telefon")])).toEqual([null]);
    expect(kinds("import", [row("Privatentnahme", 5_000, "sonstiges")])).toEqual(["privat"]);
    expect(kinds("import", [row("Gewerbesteuer", 5_000, "beitraege")])).toEqual(["ertragsteuern"]);
    // sevDesk nennt das Buchungskonto, dort zählt kein Name
    expect(kinds("sevdesk", [row("Privatentnahme")])).toBeNull();
  });

  it("sieht bei Papierkram die Entnahme auch bei der GmbH, wenn der Name sagt, wofür", () => {
    expect(namedAccountKinds(voucher("papierkram-export", [row("", 5_000, "Privatentnahme Miete, Unbekanntes")]), "gmbh")).toEqual(["privat", null]);
  });

  it("zählt nur Positionen mit Betrag, auch bei Einnahmen", () => {
    expect(namedAccountKinds({ ...voucher("lexoffice", [row("Gewerbesteuer")]), direction: "einnahme" }, "einzelunternehmen")).toEqual(["ertragsteuern"]);
    expect(namedAccountKinds(voucher("lexoffice", [row("Bürobedarf"), row("Privatentnahme", 0)]), "einzelunternehmen")).toEqual([null]);
    // Nennt die Quelle zu keiner Position einen Betrag, zählen alle
    expect(namedAccountKinds(voucher("lexoffice", [row("Gewerbesteuer", 0)]), "einzelunternehmen")).toEqual(["ertragsteuern"]);
  });
});

describe("Anlagegut", () => {
  const named = (name: string, net: number, source: LegacySource = "lexoffice", categoryId = "k") =>
    hasAsset(voucher(source, [row(name, net, categoryId, 1)]), new Map());

  it.each([
    ["Maschinen", 300_000, true],
    ["Pkw", 2_000_000, true],
    ["Büroeinrichtung", 100_000, true],
    ["Sonstige Betriebs- und Geschäftsausstattung", 80_001, true],
    // Bis 800 € netto ist der ganze Betrag im Jahr der Anschaffung abziehbar (§ 6 Abs. 2 EStG)
    ["Büroeinrichtung", 80_000, false],
    ["Anschaffungen", 20_000, false],
    ["Anlagevermögen", 20_000, true],
    // Schon ab 250,01 € über fünf Jahre verteilt (§ 6 Abs. 2a EStG)
    ["Wirtschaftsgüter Sammelposten", 50_000, true],
    ["Büromaschinen", 100_000, true],
    ["Kraftfahrzeuge", 2_000_000, true],
    ["Geringwertige Anlagegüter", 30_000, false],
    ["Anlagegüter bis 800 € (GWG)", 30_000, false],
    ["Geringwertige Wirtschaftsgüter Sammelposten", 30_000, true],
    ["Firmenwagen", 2_000_000, true],
    ["Fahrzeugkauf", 2_000_000, true],
    // Grund und Boden, Gebäude und Finanzanlagen sind nie geringwertig (§ 6 Abs. 2 EStG: nur bewegliche abnutzbare)
    ["Grundstücke", 50_000, true],
    ["Grund und Boden", 50_000, true],
    ["Betriebsgebäude", 50_000, true],
    ["Beteiligungen", 50_000, true],
    ["Finanzanlagen", 50_000, true],
    ["Wertpapiere", 50_000, true],
    ["Geschäfts- oder Firmenwert", 50_000, true],
    ["Praxiswert", 50_000, true],
    ["Immaterielle Wirtschaftsgüter", 50_000, true],
    ["Wertpapiere und Anleihen", 50_000, true],
    ["Vermietete Gebäude", 50_000, true],
    ["Nutzfahrzeuge", 300_000, true],
    ["Produktionsmaschinen", 300_000, true],
    ["Technische Anlagen", 300_000, true],
    ["Pkw – Anschaffungskosten", 2_000_000, true],
    // Nebenkosten der Anschaffung gehören zu den Anschaffungskosten (§ 255 Abs. 1 Satz 2 HGB)
    ["Pkw – Anschaffungsnebenkosten", 2_000_000, true],
    ["Anschaffungsnebenkosten", 300_000, true],
    // Gutschrift: Die Grenze gilt für die Anschaffung, deren Betrag der Beleg nicht nennt
    ["Maschinen", -10_000, true],
    ["Reparatur Maschinen", -10_000, false],
    // Laufende Kosten
    ["Mietfahrzeuge", 300_000, false],
    ["Vermietung Nutzfahrzeuge", 300_000, false],
    ["Suchmaschinen-Marketing", 300_000, false],
    ["Miete Maschinen", 300_000, false],
    ["Leihwagen", 300_000, false],
    ["Pkw-Reparaturkosten", 300_000, false],
    ["Gebäudereinigung", 100_000, false],
    ["Gebäudeversicherung", 100_000, false],
    ["Hausmeister Gebäude", 100_000, false],
    ["Pacht Grundstück", 100_000, false],
    ["Grundstücksaufwendungen", 100_000, false],
    ["Umsatzbeteiligung Vertrieb", 100_000, false],
    ["Depotgebühren Wertpapiere", 100_000, false],
    ["Treibstoff Pkw", 100_000, false],
    ["Kraftstoff Fahrzeuge", 100_000, false],
    ["Fahrzeug (Tanken)", 100_000, false],
    ["Maut Lkw", 100_000, false],
    ["TÜV Fahrzeuge", 100_000, false],
    ["Ersatzteile Maschinen", 100_000, false],
    ["Betriebsstoffe Maschinen", 100_000, false],
    ["Reparatur Maschinen", 300_000, false],
    ["Pkw-Leasing", 300_000, false],
    ["Laufende Fahrzeug-Betriebskosten", 300_000, false],
    ["Software und Lizenzen", 300_000, false],
    ["Bürobedarf", 300_000, false],
  ])("%s über %i Cent: %s", (name, net, erwartet) => {
    expect(named(name, net)).toBe(erwartet);
  });

  it("erkennt den Schlüssel von Haben", () => {
    expect(named("Elektronik/IT", 90_000, "accountable", "anlage")).toBe(true);
    expect(named("Laptop", 90_000, "import", "anlage")).toBe(true);
    expect(named("Laptop", 90_000, "moco", "anlage")).toBe(false);
    expect(named("Pkw", 100_000, "import", "kfzBetrieb")).toBe(false);
    expect(named("Pkw", 100_000, "import", "sonstiges")).toBe(true);
  });

  it.each([
    ["0210", "0440", true], // Maschinen
    ["0320", "0520", true], // Pkw
    ["0485", "0675", true], // Sammelposten: über fünf Jahre
    ["0480", "0670", false], // GWG
    ["4930", "6815", false],
  ])("sevDesk nach dem Buchungskonto: %s und %s: %s", (number03, number, erwartet) => {
    const raw = { positions: [{ accountDatev: { id: "x", number03, number } }] };
    expect(hasAsset(voucher("sevdesk", [row("", 30_000, "x", 5_700)], raw), new Map())).toBe(erwartet);
  });

  it("zählt nur Ausgaben und Positionen mit Betrag", () => {
    expect(hasAsset({ ...voucher("lexoffice", [row("Maschinen", 300_000)]), direction: "einnahme" }, new Map())).toBe(false);
    const raw = {
      positions: [{ accountDatev: { id: "x", number03: "4930", number: "6815" } }, { accountDatev: { id: "x", number03: "0210", number: "0440" } }],
    };
    expect(hasAsset(voucher("sevdesk", [row("", 5_000, "x", 950), row("", 0, "x")], raw), new Map())).toBe(false);
  });

  it("zählt einen Rabatt auf dem Beleg nicht als Gutschrift", () => {
    expect(hasAsset(voucher("lexoffice", [row("Maschinen", 75_000), row("Maschinen", -5_000)]), new Map())).toBe(false);
  });

  it("zählt eine Position ohne Betrag neben anderem nicht, bei sevDesk eine nur mit Steuer schon", () => {
    expect(hasAsset(voucher("lexoffice", [row("Bürobedarf", 5_000), row("Anlagevermögen", 0)]), new Map())).toBe(false);
    const raw = { positions: [{ accountDatev: { id: "x", number03: "0210", number: "0440" } }] };
    expect(hasAsset(voucher("sevdesk", [row("", 0, "x", 1_900)], raw), new Map())).toBe(true);
  });

  it("liest jede Kategorie eines Betrags", () => {
    expect(hasAsset(voucher("papierkram-export", [row("", 300_000, "Unbekanntes, Maschinen")]), new Map())).toBe(true);
    expect(hasAsset(voucher("fastbill", [row("Unbekanntes", 300_000)], { CATEGORY: ["Unbekanntes", "Maschinen"] }), new Map())).toBe(true);
  });

  it("sieht eine Anlage neben anderem", () => {
    expect(hasAsset(voucher("lexoffice", [row("Bürobedarf", 5_000), row("Maschinen", 300_000)]), new Map())).toBe(true);
  });
});
