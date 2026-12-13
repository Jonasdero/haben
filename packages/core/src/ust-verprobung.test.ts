import { describe, expect, it } from "vitest";
import { allocateSplitTax, documentSplitPosting } from "./document-split.ts";
import { totalsFromTaxes } from "./invoice.ts";
import { documentPosting, invoicePaymentPosting, invoicePosting, settlementTaxShares, ACCOUNTS, type Kontenrahmen, type TaxShare } from "./posting.ts";
import { zeilenFuersJournal } from "./kontenaenderungen.ts";
import { verprobeBuchung } from "./ust-verprobung.ts";

const rechnung = totalsFromTaxes([
  { rate: 1900, base: 100_00, tax: 19_00 },
  { rate: 700, base: 33_33, tax: 2_33 },
]);

describe.each(["SKR03", "SKR04"] as const)("Umsatzsteuer-Verprobung %s", (kr: Kontenrahmen) => {
  it("Rechnung bei Soll, Rechnung und Zahlung bei Ist stimmen", () => {
    expect(verprobeBuchung(kr, "soll", invoicePosting(rechnung, kr, "soll"))).toEqual([]);
    expect(verprobeBuchung(kr, "ist", invoicePosting(rechnung, kr, "ist"))).toEqual([]);
    // Teilzahlung: Anteil je Satz gerundet, innerhalb eines Cents
    expect(verprobeBuchung(kr, "ist", invoicePaymentPosting(rechnung, 50_00, kr, "ist"))).toEqual([]);
  });

  // § 15 Abs. 4 UStG (#926): Abziehbar ist nur der Anteil, der Rest steht mit „keineVSt“ auf dem Aufwand. Fall von
  // thomas-baumeister in #1144: 1.000 € zu 19 % mit 60 % Abzug, Vorsteuer 114 € statt 190 €
  it("Beleg mit anteiligem Vorsteuerabzug (§ 15 Abs. 4 UStG) stimmt, je Zeile und als Firmenvorgabe", () => {
    const beleg = totalsFromTaxes([{ rate: 1900, base: 1_000_00, tax: 190_00, vorsteuerAnteil: 6000 }]);
    expect(verprobeBuchung(kr, "soll", documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank"))).toEqual([]);
    const ohneAnteil = totalsFromTaxes([{ rate: 1900, base: 1_000_00, tax: 190_00 }]);
    expect(verprobeBuchung(kr, "ist", documentPosting(ohneAnteil, "buero", kr, "einzelunternehmen", "bank", 6000))).toEqual([]);
    // Zwei Sätze, einer anteilig, einer voll
    const zwei = totalsFromTaxes([
      { rate: 1900, base: 1_000_00, tax: 190_00, vorsteuerAnteil: 6000 },
      { rate: 700, base: 200_00, tax: 14_00 },
    ]);
    expect(verprobeBuchung(kr, "soll", documentPosting(zwei, "buero", kr, "einzelunternehmen", "bank"))).toEqual([]);
    // Gutschrift dazu: alle Beträge negativ
    const gutschrift = totalsFromTaxes([{ rate: 1900, base: -1_000_00, tax: -190_00, vorsteuerAnteil: 6000 }]);
    expect(verprobeBuchung(kr, "soll", documentPosting(gutschrift, "buero", kr, "einzelunternehmen", "bank"))).toEqual([]);
  });

  it("anteiliger Vorsteuerabzug: mehr Vorsteuer als Bemessungsgrundlage mal Satz fällt weiter auf", () => {
    const beleg = totalsFromTaxes([{ rate: 1900, base: 1_000_00, tax: 190_00, vorsteuerAnteil: 6000 }]);
    const zeilen = documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank").map((z) =>
      z.account === ACCOUNTS[kr].vorsteuer[1900] ? { ...z, debit: 200_00 } : z,
    );
    expect(verprobeBuchung(kr, "soll", zeilen)).toEqual([{ satz: 1900, art: "vorsteuer", bemessung: 1_000_00, steuer: 200_00, erwartet: 190_00 }]);
  });

  // #1230: Auch eine Position zu 0 % bucht „keineVSt“ (inputTaxCode(0)). Sie ist kein nicht abziehbarer Anteil: Zu wenig
  // Vorsteuer auf einer 19-%-Position daneben muss auffallen. Beim anteiligen Abzug füllen die „keineVSt“-Zeilen genau die
  // Lücke zur vollen Steuer, eine 0-%-Position nicht
  describe("Position zu 0 % neben einer mit Vorsteuer (#1230)", () => {
    const mitVorsteuer = (zeilen: ReturnType<typeof documentPosting>, satz: 1900 | 700, betrag: number) =>
      zeilen.map((z) => (z.account === ACCOUNTS[kr].vorsteuer[satz] ? { ...z, debit: betrag } : z));

    it("volle Vorsteuer, aber zu wenig: fällt auf", () => {
      const beleg = totalsFromTaxes([
        { rate: 0, base: 100_00, tax: 0 },
        { rate: 1900, base: 1_000_00, tax: 190_00 },
      ]);
      const zeilen = documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank");
      expect(verprobeBuchung(kr, "soll", zeilen)).toEqual([]);
      expect(verprobeBuchung(kr, "soll", mitVorsteuer(zeilen, 1900, 150_00))).toEqual([
        { satz: 1900, art: "vorsteuer", bemessung: 1_000_00, steuer: 150_00, erwartet: 190_00 },
      ]);
    });

    it("anteiliger Abzug neben einer Position zu 0 %: kein Fehlalarm, weniger als der Anteil fällt auf", () => {
      const beleg = totalsFromTaxes([
        { rate: 0, base: 100_00, tax: 0 },
        { rate: 1900, base: 1_000_00, tax: 190_00, vorsteuerAnteil: 6000 },
      ]);
      const zeilen = documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank");
      expect(verprobeBuchung(kr, "soll", zeilen)).toEqual([]);
      // 60 % Abzug sind 114 €, nicht abziehbar 76 €; mit 100 € Vorsteuer fehlen 14 €, die keine Zeile erklärt
      expect(verprobeBuchung(kr, "soll", mitVorsteuer(zeilen, 1900, 100_00))).toEqual([
        { satz: 1900, art: "vorsteuer", bemessung: 1_000_00, steuer: 100_00, erwartet: 190_00 },
      ]);
    });

    it("mehr als 4.096 Teilsummen der „keineVSt“-Zeilen: Die Lücke gilt als gefüllt, statt lange zu rechnen", () => {
      const beleg = totalsFromTaxes([{ rate: 1900, base: 1_000_00, tax: 190_00 }]);
      // 150,05 € statt 190,00 € Vorsteuer: Lücke 39,95 €, die keine Auswahl aus 10 €, 20 €, 40 € … trifft
      const zeilen = mitVorsteuer(documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank"), 1900, 150_05);
      const aufwand = zeilen.find((z) => z.taxCode === "VSt19" && z.account !== ACCOUNTS[kr].vorsteuer[1900])!;
      const nullProzent = (anzahl: number) => Array.from({ length: anzahl }, (_, k) => ({ ...aufwand, taxCode: "keineVSt" as const, debit: 10_00 * 2 ** k }));
      // Zwölf Zeilen ergeben genau 4.096 Teilsummen: noch gerechnet, keine füllt die Lücke, die Vorsteuer fällt auf
      expect(verprobeBuchung(kr, "soll", [...zeilen, ...nullProzent(12)])).toEqual([
        { satz: 1900, art: "vorsteuer", bemessung: 1_000_00, steuer: 150_05, erwartet: 190_00 },
      ]);
      // Dreizehn ergeben 8.192: Die Buchung gilt als anteilig, geprüft wird nur die Obergrenze; weitere ändern daran nichts
      expect(verprobeBuchung(kr, "soll", [...zeilen, ...nullProzent(13)])).toEqual([]);
      expect(verprobeBuchung(kr, "soll", [...zeilen, ...nullProzent(14)])).toEqual([]);
    });

    it("Gutschrift mit Position zu 0 % und zu wenig Vorsteuer: fällt auf", () => {
      const gutschrift = totalsFromTaxes([
        { rate: 0, base: -100_00, tax: 0 },
        { rate: 700, base: -200_00, tax: -14_00 },
      ]);
      const zeilen = documentPosting(gutschrift, "buero", kr, "einzelunternehmen", "bank");
      expect(verprobeBuchung(kr, "soll", zeilen)).toEqual([]);
      const zuWenig = zeilen.map((z) => (z.account === ACCOUNTS[kr].vorsteuer[700] ? { ...z, credit: 10_00 } : z));
      expect(verprobeBuchung(kr, "soll", zuWenig)).toEqual([{ satz: 700, art: "vorsteuer", bemessung: -200_00, steuer: -10_00, erwartet: -14_00 }]);
    });
  });

  it("Teilzahlungen auf eine Rechnung mit zwei Sätzen: der Rundungsrest beider Sätze beim größten, kein Fehlalarm", () => {
    // Die dritte Zahlung bucht 435,68 € Steuer auf 2.292,97 € Bemessungsgrundlage (19 % wären 435,66 €): Der Anteil je Satz
    // wird gerundet, der Rest beider Sätze landet beim größten (paidTaxShares). Über die ganze Rechnung stimmt es auf den Cent.
    const zwei = totalsFromTaxes([
      { rate: 1900, base: 4_696_04, tax: 892_25 },
      { rate: 700, base: 453_48, tax: 31_74 },
    ]);
    let bezahlt = 0;
    const erfasst: TaxShare[] = [];
    for (const zahlung of [43_52, 2_915_99, 2_965_57, 148_43]) {
      const anteile = settlementTaxShares(zwei, bezahlt, erfasst, zahlung);
      expect(verprobeBuchung(kr, "ist", invoicePaymentPosting(zwei, zahlung, kr, "ist", anteile)), String(zahlung)).toEqual([]);
      bezahlt += zahlung;
      erfasst.push(...anteile);
    }
  });

  it("Beleg mit Vorsteuer und mit Privatanteil stimmt", () => {
    const beleg = totalsFromTaxes([{ rate: 1900, base: 1_000_00, tax: 190_00 }]);
    expect(verprobeBuchung(kr, "soll", documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank"))).toEqual([]);
    expect(verprobeBuchung(kr, "ist", documentPosting(beleg, "telefon", kr, "einzelunternehmen", "bank", true, undefined, 33))).toEqual([]);
  });

  it("findet eine Steuer, die nicht zur Bemessungsgrundlage passt", () => {
    const zeilen = invoicePosting(rechnung, kr, "soll").map((z) =>
      z.account === ACCOUNTS[kr].ust[1900] ? { ...z, credit: z.credit + 5 } : z.account === ACCOUNTS[kr].forderungen ? { ...z, debit: z.debit + 5 } : z,
    );
    expect(verprobeBuchung(kr, "soll", zeilen)).toEqual([{ satz: 1900, art: "umsatzsteuer", bemessung: 100_00, steuer: 19_05, erwartet: 19_00 }]);
    const beleg = documentPosting(totalsFromTaxes([{ rate: 700, base: 10_00, tax: 70 }]), "buero", kr, "einzelunternehmen", "bank").map((z) =>
      z.account === ACCOUNTS[kr].vorsteuer[700] ? { ...z, debit: 1_70 } : z,
    );
    expect(verprobeBuchung(kr, "soll", beleg)).toEqual([{ satz: 700, art: "vorsteuer", bemessung: 10_00, steuer: 1_70, erwartet: 70 }]);
  });

  it("ein Cent Rundung je Satz der Buchung ist erlaubt, mehr nicht", () => {
    const um = (totals: typeof rechnung, konto: string, cent: number) =>
      invoicePosting(totals, kr, "soll").map((z) =>
        z.account === konto ? { ...z, credit: z.credit + cent } : z.account === ACCOUNTS[kr].forderungen ? { ...z, debit: z.debit + cent } : z,
      );
    const einSatz = totalsFromTaxes([{ rate: 1900, base: 100_00, tax: 19_00 }]);
    expect(verprobeBuchung(kr, "soll", um(einSatz, ACCOUNTS[kr].ust[1900], 1))).toEqual([]);
    expect(verprobeBuchung(kr, "soll", um(einSatz, ACCOUNTS[kr].ust[1900], 2))).toHaveLength(1);
    // Zwei Sätze: bis zwei Cent, wie der Rundungsrest einer Teilzahlung
    expect(verprobeBuchung(kr, "soll", um(rechnung, ACCOUNTS[kr].ust[700], 2))).toEqual([]);
    expect(verprobeBuchung(kr, "soll", um(rechnung, ACCOUNTS[kr].ust[700], 3))).toHaveLength(1);
  });
});

// Eigener Satz (#696) mit anteiligem Abzug neben 19 %: Die nicht abziehbare Steuer steht je Konto zusammengefasst, über
// beide Sätze. Die Verprobung darf die richtig gebuchte Vorsteuer zu 19 % dann nicht als Abweichung melden.
describe.each(["SKR03", "SKR04"] as const)("Verprobung mit eigenem Satz und Teilabzug %s", (kr: Kontenrahmen) => {
  it("19 % und 7,8 %, je zur Hälfte auf Telefon und Wareneinkauf, 50 % Abzug: keine Abweichung", () => {
    const amounts = [
      { taxRate: 1900, net: 100_00, tax: 19_00, vorsteuerAnteil: 5000 },
      { taxRate: 780, net: 100_00, tax: 7_80, vorsteuerAnteil: 5000 },
    ];
    const lines = allocateSplitTax(
      [
        { category: "telefon", taxRate: 1900, net: 50_00 },
        { category: "wareneinkauf", taxRate: 1900, net: 50_00 },
        { category: "telefon", taxRate: 780, net: 50_00 },
        { category: "wareneinkauf", taxRate: 780, net: 50_00 },
      ],
      amounts,
    );
    const totals = totalsFromTaxes(amounts.map((a) => ({ rate: a.taxRate, base: a.net, tax: a.tax, vorsteuerAnteil: a.vorsteuerAnteil })));
    expect(verprobeBuchung(kr, "soll", documentSplitPosting(totals, lines, kr, "einzelunternehmen", "bank"))).toEqual([]);
  });
});

// 16 % und 5 % (2020): Die Steuer steht bis Buchungsjahr 2023 auf 1575/1568 bzw. 1405/1403, danach auf „Abziehbare
// Vorsteuer“ neben dem eigenen Satz (DATEV Dok.-Nr. 1029365). Die Verprobung findet sie über den Schlüssel
describe.each(["SKR03", "SKR04"] as const)("Verprobung 16 % und 5 % nach dem Buchungsjahr %s", (kr: Kontenrahmen) => {
  const beleg = totalsFromTaxes([
    { rate: 1600, base: 100_00, tax: 16_00 },
    { rate: 780, base: 100_00, tax: 7_80 },
  ]);
  it.each([2020, 2024])("Buchungsjahr %i: keine Abweichung", (jahr) => {
    const zeilen = zeilenFuersJournal(kr, { jahr, herkunft: "document", zeilen: documentPosting(beleg, "buero", kr, "einzelunternehmen", "bank") });
    expect(verprobeBuchung(kr, "soll", zeilen)).toEqual([]);
  });
});
