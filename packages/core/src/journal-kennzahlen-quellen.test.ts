import { describe, expect, it } from "vitest";
import { computeInvoiceTotals } from "./invoice.ts";
import { zahlungsAnteil } from "./journal-euer-zahlung.ts";
import { euerAusZeilen } from "./journal-euer.ts";
import { kennzahlenAusJournal, type JournalZeile } from "./journal-kennzahlen.ts";
import { ACCOUNTS, documentPosting, invoicePaymentPosting, invoicePosting, invoiceWriteOffPosting } from "./posting.ts";
import { computeUstva } from "./ustva.ts";
import { verprobeBuchung } from "./ust-verprobung.ts";

/*
 * Referenzfälle für das Journal (#1684). UStAE, Stand 19.10.2026 (https://www.bundesfinanzministerium.de/UStAE).
 * Die Kennzahlen folgen der Anleitung zur UStVA 2026 (journal-kennzahlen-anleitung.test.ts), die EÜR der Zahlung.
 * UStAE 15.3 Abs. 4 prüft vorsteuer-leistungsdatum-vorkasse.test.ts über mehrere Voranmeldungen.
 */
describe.each(["SKR03", "SKR04"] as const)("Referenzfälle aus dem Journal (%s)", (kr) => {
  describe.each(["ist", "soll"] as const)("%s", (v) => {
    // Auch eine zusätzliche, irrtümlich belegte Kennzahl muss auffallen.
    const gemeldet = (...buchungen: JournalZeile[][]) => {
      const journal = kennzahlenAusJournal(kr, v, buchungen);
      const belegt = Object.fromEntries(Object.entries(journal).filter(([, betrag]) => betrag !== 0));
      return { ...belegt, kz83: computeUstva(journal).kz83 };
    };

    it("UStAE 15.4 Abs. 3 Nr. 2, Beispiel: Kleinbetragsrechnung über 149,95 € brutto", () => {
      const beleg = computeInvoiceTotals([{ quantity: 1000, unitPrice: 149_95, taxRate: 1900 }], "brutto");
      expect(beleg.taxes).toEqual([{ rate: 1900, base: 126_01, tax: 23_94 }]);
      const zeilen = documentPosting(beleg, "software", kr, "einzelunternehmen", "bank");
      expect(gemeldet(zeilen)).toEqual({ kz66: 23_94, kz83: -23_94 });
      expect(verprobeBuchung(kr, v, zeilen)).toEqual([]);
    });

    // Nur die Berichtigung im Juli. Im Beispiel waren die Umsätze schon angemeldet (Soll).
    // Zusatzfall Ist: Ohne Zahlung gab es keinen Umsatz zu berichtigen. Kz 50 nach Anleitung zur UStVA 2026.
    it("UStAE 17.1 Abs. 14, Beispiel: Ausfall der Forderung über 119.000 € bei Insolvenz des Kunden", () => {
      const rechnung = computeInvoiceTotals([{ quantity: 1000, unitPrice: 119_000_00, taxRate: 1900 }], "brutto");
      const ausfall = invoiceWriteOffPosting("forderungsausfall", rechnung, rechnung.gross, kr, v);
      expect(gemeldet(ausfall)).toEqual(v === "soll" ? { kz81: -100_000_00, tax81: -19_000_00, kz50: 100_000_00, kz83: -19_000_00 } : { kz83: 0 });
      expect(euerAusZeilen(kr, ausfall).zeilen).toEqual({});
    });

    // Die beiden Beispiele bestimmen den Steuerschuldner. Beträge ergänzt, jeweils 19 % und voller
    // Vorsteuerabzug (UStAE 13b.15 Abs. 1 bzw. 15.10 Abs. 2). Geprüft wird die Steuer im Journal.
    it("UStAE 13b.3 Abs. 10, Beispiel: Heizungsanlage im Bürogebäude des Bauunternehmers", () => {
      const beleg = computeInvoiceTotals([{ quantity: 1000, unitPrice: 8_500_00, taxRate: 1900 }]);
      const zeilen = documentPosting({ ...beleg, gross: beleg.net }, "anlage", kr, "einzelunternehmen", "bank", true, undefined, 0, "bau");
      expect(gemeldet(zeilen)).toEqual({ kz84: 8_500_00, kz85: 1_615_00, kz67: 1_615_00, kz83: 0 });
    });

    // Beim Verbringen geht es hier nur um die Kennzahlen der Erwerbsteuer, keine Zahlung zwischen den Betrieben.
    it("UStAE 1a.2 Abs. 4, Beispiel: innergemeinschaftlicher Erwerb der Maschine im deutschen Zweigbetrieb", () => {
      const beleg = computeInvoiceTotals([{ quantity: 1000, unitPrice: 12_000_00, taxRate: 1900 }]);
      const zeilen = documentPosting({ ...beleg, gross: beleg.net }, "anlage", kr, "einzelunternehmen", "bank", true, undefined, 0, "ig_erwerb");
      expect(gemeldet(zeilen)).toEqual({ kz89: 12_000_00, tax89: 2_280_00, kz61: 2_280_00, kz83: 0 });
    });

    /*
     * Gegenprobe am 13.12.2026 mit kivitendo 4.1.1-unstable, Kontenrahmen Germany-DATEV-SKR03EU und -SKR04EU.
     * https://github.com/kivitendo/kivitendo-erp/tree/d28cf94789b7d50120ae3acd8eab8053987f783b/SL
     * Erfundene Buchungen (ar/ap und acc_trans), je ein Fall am 10. des Monats, Zahlung am selben Tag.
     * Erlöse 8400/4400 und 8300/4300, USt 1776/3806 und 1771/3801, Bürobedarf 4930/6815 mit Vorsteuer
     * 1576/1406, innergemeinschaftliche Lieferung 8125/4125 (jeweils SKR03/SKR04).
     * SL/USTVA.pm, ustva (cash/accrual): 811 und 861 sind die Steuer zu 81 und 86. SL/RP.pm, income_statement
     * (cash): Positionen 1 (Erlöse), 5 und 6 (USt zusammen), 23 (hier Bürobedarf), 27 (Vorsteuer).
     */
    it("kivitendo Januar 2026: Rechnung zu 19 % und 7 % zur Hälfte bezahlt", () => {
      const rechnung = computeInvoiceTotals([
        { quantity: 1000, unitPrice: 200_00, taxRate: 1900 },
        { quantity: 1000, unitPrice: 100_00, taxRate: 700 },
      ]);
      const zeilen = invoicePosting(rechnung, kr, v);
      const zahlung = invoicePaymentPosting(rechnung, 172_50, kr, v);
      expect(gemeldet(zeilen, zahlung)).toEqual(
        v === "ist"
          ? { kz81: 100_00, tax81: 19_00, kz86: 50_00, tax86: 3_50, kz83: 22_50 }
          : { kz81: 200_00, tax81: 38_00, kz86: 100_00, tax86: 7_00, kz83: 45_00 },
      );
      const anteil = zahlungsAnteil(
        kr,
        zeilen.filter((z) => z.account !== ACCOUNTS[kr].forderungen),
        rechnung.gross,
        172_50,
      );
      expect(euerAusZeilen(kr, anteil).zeilen).toEqual({ einnahmenSteuerpflichtig: 150_00, vereinnahmteUst: 22_50 });
    });

    it("kivitendo Februar 2026: Bürobedarf zu 19 % vollständig bezahlt", () => {
      const beleg = computeInvoiceTotals([{ quantity: 1000, unitPrice: 37_20, taxRate: 1900 }]);
      const zeilen = documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank");
      expect(gemeldet(zeilen)).toEqual({ kz66: 7_07, kz83: -7_07 });
      expect(euerAusZeilen(kr, zeilen).zeilen).toEqual({ "ausgabe:buero": 37_20, vorsteuer: 7_07 });
    });

    it("kivitendo März 2026: innergemeinschaftliche Lieferung vollständig bezahlt", () => {
      const rechnung = computeInvoiceTotals([{ quantity: 1000, unitPrice: 720_00, taxRate: 0 }]);
      const zeilen = invoicePosting(rechnung, kr, v, "ig_lieferung");
      const zahlung = invoicePaymentPosting(rechnung, rechnung.gross, kr, v, undefined, "ig_lieferung");
      expect(gemeldet(zeilen, zahlung)).toEqual({ kz41: 720_00, kz83: 0 });
      expect(euerAusZeilen(kr, zeilen).zeilen).toEqual({ einnahmenSteuerfrei: 720_00 });
    });
  });

  // UStAE 13.7 betrifft zu hoch ausgewiesene Steuer (§ 14c UStG) und belegt diesen gewöhnlichen Fall nicht.
  it("Zahlenfall ohne Quelle: Rechnung über 238 € brutto zu 19 % (soll)", () => {
    const rechnung = computeInvoiceTotals([{ quantity: 1000, unitPrice: 238_00, taxRate: 1900 }], "brutto");
    const k = kennzahlenAusJournal(kr, "soll", [invoicePosting(rechnung, kr, "soll")]);
    expect({ kz81: k.kz81, tax81: k.tax81 }).toEqual({ kz81: 200_00, tax81: 38_00 });
  });
});
