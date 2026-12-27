import { describe, expect, it } from "vitest";
import { type EuRechnung, euEinordnung, euKundenland, euSchwelle, euSchwelleUeberschritten, ossFrist } from "./eu-schwelle.ts";
import type { EuConsumerDetails, OutgoingTaxDetails } from "./outgoing-tax.ts";

const details = (changes: Partial<OutgoingTaxDetails> = {}): OutgoingTaxDetails => ({
  exemption: null,
  ancillary: null,
  foreignPlace: null,
  assetDisposal: false,
  ...changes,
});
const wien = { land: "AT", plz: "1010" };
const antwort = (supplyKind: EuConsumerDetails["supplyKind"]) => details({ euConsumer: { isPrivateCustomer: true, supplyKind } });

const zaehler = { n: 0 };
/** Eine zählende Rechnung nach Österreich; der Zähler hält Nummern und Kennungen auseinander */
function rechnung(leistungstag: string, netto: number, changes: Partial<EuRechnung> = {}): EuRechnung {
  zaehler.n += 1;
  return {
    id: `id-${zaehler.n}`,
    nummer: `RE-${zaehler.n}`,
    kunde: "Testkunde",
    land: "AT",
    leistungstag,
    netto,
    einordnung: "schwelle",
    ohneErsatz: null,
    ...changes,
  };
}

describe("euKundenland: wann eine Rechnung nach Privatkunde und Leistung fragt", () => {
  it("fragt beim Kunden im EU-Ausland ohne Reverse Charge", () => {
    expect(euKundenland("regulaer", null, wien)).toBe("AT");
    expect(euKundenland("steuerfrei", null, wien)).toBe("AT");
    expect(euKundenland("eu_sonstige", null, wien)).toBe("AT");
    // Monaco gilt als Gebiet Frankreichs (§ 1 Abs. 2a UStG)
    expect(euKundenland("regulaer", null, { land: "mc", plz: "98000" })).toBe("MC");
  });

  it("fragt nicht im Inland, im Drittland, in Sondergebieten und ohne Kunden", () => {
    expect(euKundenland("regulaer", null, { land: "DE", plz: "93047" })).toBeNull();
    expect(euKundenland("regulaer", null, { land: "CH", plz: "8001" })).toBeNull();
    expect(euKundenland("regulaer", null, { land: "ES", plz: "38002" })).toBeNull();
    expect(euKundenland("regulaer", null, null)).toBeNull();
  });

  it("fragt nicht, wenn die Behandlung den Fall schon klärt", () => {
    for (const treatment of ["reverse_charge", "ig_lieferung", "ausfuhr", "drittland", "bauleistung_13b", "nicht_steuerbar", "kleinunternehmer"] as const)
      expect(euKundenland(treatment, null, wien), treatment).toBeNull();
  });

  it("nimmt beim Leistungsort in der EU das Land des Leistungsorts", () => {
    const ort = details({ foreignPlace: { country: "FR", noForeignVat: true } });
    expect(euKundenland("eu_sonstige", ort, wien)).toBe("FR");
    expect(euKundenland("regulaer", ort, wien)).toBe("AT");
  });
});

describe("euEinordnung", () => {
  it("ordnet die Antworten zu; ohne Antwort oder ohne Art bleibt die Rechnung ungeklärt", () => {
    expect(euEinordnung("regulaer", antwort("electronic_or_distance"), "2026-05-01")).toBe("schwelle");
    expect(euEinordnung("regulaer", antwort("virtual_event"), "2026-05-01")).toBe("ohne_schwelle");
    expect(euEinordnung("regulaer", antwort("other_supply"), "2026-05-01")).toBe("zaehlt_nicht");
    expect(euEinordnung("regulaer", details({ euConsumer: { isPrivateCustomer: false, supplyKind: null } }), "2026-05-01")).toBe("zaehlt_nicht");
    expect(euEinordnung("regulaer", antwort(null), "2026-05-01")).toBe("ungeklaert");
    expect(euEinordnung("regulaer", details(), "2026-05-01")).toBe("ungeklaert");
    expect(euEinordnung("regulaer", null, "2026-05-01")).toBe("ungeklaert");
  });

  // § 3a Abs. 3 Nr. 3 Satz 2 UStG gilt ab 1. Januar 2025 (Art. 25 Nr. 3 JStG 2024)
  it("kennt den Ort virtueller Teilnahme erst für Leistungen ab 2025", () => {
    expect(euEinordnung("regulaer", antwort("virtual_event"), "2024-12-31")).toBe("zaehlt_nicht");
    expect(euEinordnung("regulaer", antwort("virtual_event"), "2025-01-01")).toBe("ohne_schwelle");
  });

  // Kleinunternehmer fragt Haben nicht; nach dem Wechsel zählen ihre Entgelte zur Schwelle, also sind sie ungeklärt
  it("führt Rechnungen aus der Kleinunternehmerzeit als ungeklärt", () => {
    expect(euEinordnung("kleinunternehmer", null, "2025-05-01")).toBe("ungeklaert");
  });
});

describe("euSchwelle", () => {
  it("ohne Rechnungen betrifft es niemanden", () => {
    expect(euSchwelle([], 2026)).toMatchObject({ stufe: "keine", nahe: false, ueberschreitend: null, laender: [] });
    expect(euSchwelle([rechnung("2026-02-01", 500_000, { einordnung: "zaehlt_nicht" })], 2026)).toMatchObject({ stufe: "keine", laender: [] });
  });

  // § 3a Abs. 5 Satz 3 UStG: „nicht überschreitet“
  it("genau 10.000,00 € überschreiten die Schwelle nicht, ein Cent mehr schon", () => {
    const erste = rechnung("2026-03-01", 600_000);
    const genau = euSchwelle([erste, rechnung("2026-06-01", 400_000, { land: "FR" })], 2026);
    expect(genau).toMatchObject({ stufe: "darunter", nahe: true, ueberschreitend: null });
    expect(genau.laufend.schwelle).toBe(1_000_000);

    const zweite = rechnung("2026-06-01", 400_001, { land: "FR" });
    const darueber = euSchwelle([erste, zweite], 2026);
    expect(darueber.stufe).toBe("ueberschritten");
    // UStAE 3a.9a Abs. 1 Satz 1 Nr. 1 Satz 3: Es gilt bereits für den Umsatz, der zur Überschreitung führt
    expect(darueber.ueberschreitend?.id).toBe(zweite.id);
  });

  it("dasselbe für das Vorjahr: erst über 10.000,00 € gilt das ganze laufende Jahr", () => {
    expect(euSchwelle([rechnung("2025-12-31", 1_000_000)], 2026).stufe).toBe("darunter");
    const darueber = euSchwelle([rechnung("2025-12-31", 1_000_001), rechnung("2026-01-01", 100)], 2026);
    expect(darueber).toMatchObject({ stufe: "vorjahr", ueberschreitend: null });
  });

  it("warnt ab 8.000 €", () => {
    expect(euSchwelle([rechnung("2026-03-01", 799_999)], 2026).nahe).toBe(false);
    expect(euSchwelle([rechnung("2026-03-01", 800_000)], 2026).nahe).toBe(true);
  });

  it("die überschreitende Rechnung folgt dem Leistungstag, nicht der Reihenfolge der Liste", () => {
    const spaet = rechnung("2026-11-20", 700_000);
    const frueh = rechnung("2026-02-10", 700_000);
    expect(euSchwelle([spaet, frueh], 2026).ueberschreitend?.id).toBe(spaet.id);
  });

  it("summiert je Land und trennt, was ohne Schwelle ausländische Steuer auslöst und was ungeklärt ist", () => {
    const stand = euSchwelle(
      [
        rechnung("2025-09-01", 126_000),
        rechnung("2026-03-01", 342_000),
        rechnung("2026-04-01", 268_000, { land: "FR" }),
        rechnung("2026-05-01", 35_000, { einordnung: "ohne_schwelle" }),
        rechnung("2026-06-01", 48_000, { land: "FR", einordnung: "ungeklaert" }),
        rechnung("2024-06-01", 999_999),
      ],
      2026,
    );
    expect(stand.vorjahr).toEqual({ schwelle: 126_000, ohne_schwelle: 0, ungeklaert: 0 });
    expect(stand.laufend).toEqual({ schwelle: 610_000, ohne_schwelle: 35_000, ungeklaert: 48_000 });
    expect(stand.laender).toEqual([
      { einordnung: "schwelle", land: "AT", vorjahr: 126_000, laufend: 342_000 },
      { einordnung: "schwelle", land: "FR", vorjahr: 0, laufend: 268_000 },
      { einordnung: "ohne_schwelle", land: "AT", vorjahr: 0, laufend: 35_000 },
      { einordnung: "ungeklaert", land: "FR", vorjahr: 0, laufend: 48_000 },
    ]);
    expect(stand.stufe).toBe("darunter");
  });

  // § 3a Abs. 3 Nr. 3 Satz 2 UStG kennt keine Schwelle, § 3a Abs. 5 Satz 3 nennt diese Leistungen nicht
  it("Streaming zählt nicht zur Schwelle und löst trotzdem ab dem ersten Euro ausländische Steuer aus", () => {
    const stand = euSchwelle([rechnung("2026-05-01", 1, { einordnung: "ohne_schwelle" })], 2026);
    expect(stand).toMatchObject({ stufe: "keine", laufend: { schwelle: 0, ohne_schwelle: 1, ungeklaert: 0 } });
    expect(euSchwelle([rechnung("2026-05-01", 2_000_000, { einordnung: "ohne_schwelle" })], 2026).ueberschreitend).toBeNull();
  });

  it("lässt eine voll stornierte Rechnung weg", () => {
    expect(euSchwelle([rechnung("2026-05-01", 0)], 2026)).toMatchObject({ stufe: "keine", laender: [] });
  });
});

describe("euSchwelleUeberschritten: die Rechnung, die gerade festgeschrieben wird", () => {
  it("fragt erst über 10.000,00 €", () => {
    expect(euSchwelleUeberschritten({ vorjahr: 0, laufend: 900_000 }, 100_000)).toBe(false);
    expect(euSchwelleUeberschritten({ vorjahr: 0, laufend: 900_000 }, 100_001)).toBe(true);
    expect(euSchwelleUeberschritten({ vorjahr: 1_000_000, laufend: 0 }, 1)).toBe(false);
    expect(euSchwelleUeberschritten({ vorjahr: 1_000_001, laufend: 0 }, 1)).toBe(true);
  });
});

describe("ossFrist", () => {
  // BZSt: Registrierung bis zum zehnten Tag des Folgemonats
  it("ist der 10. des Folgemonats, auch über den Jahreswechsel", () => {
    expect(ossFrist("2026-11-24")).toBe("2026-12-10");
    expect(ossFrist("2026-12-31")).toBe("2027-01-10");
  });
});
