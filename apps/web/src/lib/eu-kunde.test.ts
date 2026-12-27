import { type EuConsumerDetails, type EuRechnung, euSchwelle, type OutgoingTaxDetails } from "@haben/core";
import { describe, expect, it } from "vitest";
import { euErgebnis, euFrage, euHinweisNoetig, nurEuKundeGeaendert, ohneEuKunde } from "./eu-kunde.ts";

const details = (euConsumer?: EuConsumerDetails): OutgoingTaxDetails => ({
  exemption: null,
  ancillary: null,
  foreignPlace: null,
  assetDisposal: false,
  ...(euConsumer ? { euConsumer } : {}),
});
const wien = { land: "AT", plz: "1010" };
const frage = (mehr: Partial<Parameters<typeof euFrage>[0]> = {}) =>
  euFrage({ treatment: "regulaer", details: null, kunde: wien, kleinunternehmer: false, ...mehr });

describe("Frage nach Privatkunde und Art der Leistung (#3656)", () => {
  it("fragt bei einem Kunden im EU-Ausland ohne Reverse Charge, sonst nicht", () => {
    expect(frage()).toEqual({ land: "AT", offen: true, ohneSchwelle: false });
    expect(frage({ treatment: "reverse_charge" })).toBeNull();
    expect(frage({ kunde: { land: "DE", plz: "93047" } })).toBeNull();
    expect(frage({ kunde: { land: "CH", plz: "8001" } })).toBeNull();
    expect(frage({ kunde: null })).toBeNull();
  });

  it("fragt Kleinunternehmer nicht, nach dem Leistungstag wie bei der Umsatzsteuer", () => {
    expect(frage({ kleinunternehmer: true })).toBeNull();
    expect(frage({ kleinunternehmer: true, kleinunternehmerAmLeistungstag: false })).toEqual({ land: "AT", offen: true, ohneSchwelle: false });
  });

  it("ist beantwortet mit „Unternehmen“ oder mit Privatkunde und Art der Leistung", () => {
    expect(frage({ details: details({ isPrivateCustomer: false, supplyKind: null }) })?.offen).toBe(false);
    expect(frage({ details: details({ isPrivateCustomer: true, supplyKind: null }) })?.offen).toBe(true);
    expect(frage({ details: details({ isPrivateCustomer: true, supplyKind: "other_supply" }) })?.offen).toBe(false);
  });

  it("erkennt Live-Angebote an Privatkunden, für die es seit 2025 keine Schwelle gibt", () => {
    const live = details({ isPrivateCustomer: true, supplyKind: "virtual_event" });
    expect(frage({ details: live, leistungstag: "2025-01-01" })?.ohneSchwelle).toBe(true);
    expect(frage({ details: live, leistungstag: "2024-12-31" })?.ohneSchwelle).toBe(false);
    expect(frage({ details: details({ isPrivateCustomer: true, supplyKind: "electronic_or_distance" }), leistungstag: "2026-11-20" })?.ohneSchwelle).toBe(
      false,
    );
  });

  it("entfernt beim Kundenwechsel nur die Antwort", () => {
    const vorher = { ...details({ isPrivateCustomer: true, supplyKind: "virtual_event" }), assetDisposal: true };
    expect(ohneEuKunde(vorher)).toEqual({ ...details(), assetDisposal: true });
    expect(ohneEuKunde(null)).toBeNull();
  });

  it("unterscheidet die Antwort von anderen Steuerangaben", () => {
    const antwort = details({ isPrivateCustomer: false, supplyKind: null });
    expect(nurEuKundeGeaendert(null, antwort)).toBe(true);
    expect(nurEuKundeGeaendert(null, { ...antwort, assetDisposal: true })).toBe(false);
    expect(nurEuKundeGeaendert(null, details())).toBe(false);
  });
});

const rechnung = (netto: number, einordnung: EuRechnung["einordnung"], mehr: Partial<EuRechnung> = {}): EuRechnung => ({
  id: `${einordnung}-${netto}`,
  nummer: "RE-2026-007",
  kunde: "Leopold Beispiel",
  land: "AT",
  leistungstag: "2026-09-20",
  netto,
  einordnung,
  ohneErsatz: null,
  ...mehr,
});
/** Wie formatEuro: geschütztes Leerzeichen vor dem Eurozeichen */
const text = (satz: string) => satz.replace(/\s/g, " ");
const ergebnis = (rechnungen: EuRechnung[]) => text(euErgebnis(euSchwelle(rechnungen, 2026), rechnungen.filter((r) => r.einordnung === "ungeklaert").length));

describe("Ergebnis in einem Satz (#3656)", () => {
  it.each<[string, EuRechnung[], string]>([
    ["ohne Umsätze", [], "Betrifft dich nicht"],
    ["unter der Schwelle", [rechnung(342_000, "schwelle")], "Deutsche Umsatzsteuer gilt: 3.420,00 € von 10.000,00 € netto"],
    ["genau auf der Schwelle", [rechnung(1_000_000, "schwelle")], "Deutsche Umsatzsteuer gilt: 10.000,00 € von 10.000,00 € netto"],
    ["einen Cent darüber", [rechnung(1_000_001, "schwelle")], "Schwelle mit Rechnung RE-2026-007 überschritten"],
    ["schon im Vorjahr", [rechnung(1_000_001, "schwelle", { leistungstag: "2025-04-01" })], "Schwelle schon 2025 überschritten"],
    ["ohne Schwelle", [rechnung(9_900, "ohne_schwelle")], "Ausländische Steuer ohne Schwelle: Live-Angebote in Österreich"],
    ["nur ungeklärt", [rechnung(50_000, "ungeklaert")], "Vorläufig: 1 Rechnung ungeklärt"],
    [
      "alles zusammen",
      [
        rechnung(342_000, "schwelle"),
        rechnung(9_900, "ohne_schwelle"),
        rechnung(8_000, "ohne_schwelle", { land: "FR" }),
        rechnung(1, "ungeklaert"),
        rechnung(2, "ungeklaert"),
      ],
      "Deutsche Umsatzsteuer gilt: 3.420,00 € von 10.000,00 € netto · Ausländische Steuer ohne Schwelle: Live-Angebote in Österreich und Frankreich · vorläufig, 2 Rechnungen ungeklärt",
    ],
  ])("%s", (_name, rechnungen, erwartet) => {
    expect(ergebnis(rechnungen)).toBe(erwartet);
  });

  it("meldet ab 8.000 €, beim Überschreiten und ohne Schwelle, nicht für ungeklärte Rechnungen allein", () => {
    const noetig = (...rechnungen: EuRechnung[]) => euHinweisNoetig(euSchwelle(rechnungen, 2026));
    expect(noetig(rechnung(799_999, "schwelle"))).toBe(false);
    expect(noetig(rechnung(800_000, "schwelle"))).toBe(true);
    expect(noetig(rechnung(1_000_001, "schwelle", { leistungstag: "2025-04-01" }))).toBe(true);
    expect(noetig(rechnung(100, "ohne_schwelle"))).toBe(true);
    expect(noetig(rechnung(100, "ohne_schwelle", { leistungstag: "2025-04-01" }))).toBe(false);
    expect(noetig(rechnung(5_000_000, "ungeklaert"))).toBe(false);
  });
});
