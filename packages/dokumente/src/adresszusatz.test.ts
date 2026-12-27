import { describe, expect, it } from "vitest";
import { recipientLines, senderLine } from "./anschrift.ts";
import { dunningPdfData } from "./dunning.ts";
import { confirmationPdfData, deliveryNotePdfData } from "./order.ts";
import { footerColumns, pdfData } from "./pdf.ts";
import { quotePdfData } from "./quote.ts";
import { sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import type { Buyer, Seller } from "./types.ts";
import { buildEInvoice } from "./xml.ts";

/*
 * Adresszusatz des Käufers (#914): Abteilung, c/o, Gebäude oder Stockwerk. Im PDF eine eigene Zeile im Empfängerblock
 * vor der Straße, in der E-Rechnung BT-51 „Buyer address line 2“ (EN 16931-1): CII `LineTwo`, UBL
 * `AdditionalStreetName`, jeweils direkt hinter Zeile 1. Ohne Zusatz bleibt alles wie bisher. Namen erfunden.
 */
const mit: Buyer = { ...sampleBuyer, adresszusatz: "Abteilung Einkauf" };

describe("Adresszusatz", () => {
  it("steht im Empfängerblock vor der Straße, ohne Zusatz wie bisher", () => {
    expect(recipientLines(mit, "DE")).toEqual([mit.name, "Abteilung Einkauf", mit.strasse, `${mit.plz} ${mit.ort}`]);
    expect(recipientLines({ ...mit, ansprechpartner: { name: "Mara Beispiel", email: "", telefon: "", funktion: "" } }, "DE")).toEqual([
      mit.name,
      "Mara Beispiel",
      "Abteilung Einkauf",
      mit.strasse,
      `${mit.plz} ${mit.ort}`,
    ]);
    expect(recipientLines(sampleBuyer, "DE")).toEqual([sampleBuyer.name, sampleBuyer.strasse, `${sampleBuyer.plz} ${sampleBuyer.ort}`]);
  });

  it("ist in CII und UBL BT-51, direkt hinter Zeile 1", async () => {
    const cii = (await buildEInvoice(sampleDocument({ buyer: mit, format: "xrechnung-cii" }))).xml;
    expect(cii).toMatch(/<ram:BuyerTradeParty>[\s\S]*<ram:LineOne>Hafenweg 3<\/ram:LineOne>\s*<ram:LineTwo>Abteilung Einkauf<\/ram:LineTwo>/);
    const ubl = (await buildEInvoice(sampleDocument({ buyer: mit, format: "xrechnung-ubl" }))).xml;
    expect(ubl).toMatch(
      /<cac:AccountingCustomerParty>[\s\S]*<cbc:StreetName>Hafenweg 3<\/cbc:StreetName>\s*<cbc:AdditionalStreetName>Abteilung Einkauf<\/cbc:AdditionalStreetName>/,
    );
    const ohne = (await buildEInvoice(sampleDocument({ format: "xrechnung-ubl" }))).xml;
    expect(ohne).not.toContain("AdditionalStreetName");
  });
});

/*
 * Adresszusatz der eigenen Firma (#923), etwa eine Geschäftsanschrift „c/o …“ bei einem Dienstleister: im PDF zwischen
 * Name und Straße in der Absenderzeile und in der Fußzeile, in der E-Rechnung BT-36 „Seller address line 2“
 * (EN 16931-1): CII `LineTwo`, UBL `AdditionalStreetName`. Das „#“ gehört zum Zusatz und muss unverändert ankommen.
 */
const verkaeufer: Seller = { ...sampleSeller, adresszusatz: "c/o Musterbüro#12" };

describe("Adresszusatz der Firma", () => {
  it("steht in Absenderzeile und Fußzeile zwischen Name und Straße, ohne Zusatz wie bisher", () => {
    expect(senderLine(verkaeufer)).toBe(`${verkaeufer.name} · c/o Musterbüro#12 · ${verkaeufer.strasse} · ${verkaeufer.plz} ${verkaeufer.ort}`);
    expect(senderLine(sampleSeller)).toBe(`${sampleSeller.name} · ${sampleSeller.strasse} · ${sampleSeller.plz} ${sampleSeller.ort}`);
    expect(footerColumns(verkaeufer)[0]!.slice(0, 4)).toEqual([
      verkaeufer.name,
      "c/o Musterbüro#12",
      verkaeufer.strasse,
      `${verkaeufer.plz} ${verkaeufer.ort}`,
    ]);
  });

  it("steht in Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung in Absenderzeile und Fußzeile", () => {
    const rechnung = { ...sampleDocument(), seller: verkaeufer };
    const angebot = {
      number: "AN-2026-004",
      issueDate: "2026-09-20",
      validUntil: "2026-10-20",
      seller: verkaeufer,
      buyer: rechnung.buyer,
      lines: rechnung.lines,
      totals: rechnung.totals,
    };
    const lieferschein = {
      reference: { kind: "rechnung" as const, number: "2026-034", issueDate: "2026-10-02" },
      deliveryDate: "2026-09-30",
      date: "2026-10-02",
      seller: verkaeufer,
      buyer: rechnung.buyer,
      lines: rechnung.lines,
    };
    const mahnung = {
      level: 1 as const,
      date: "2026-10-16",
      dueDate: "2026-10-26",
      seller: verkaeufer,
      buyer: rechnung.buyer,
      invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16" },
      amounts: { open: 10_000, fee: 0, interest: 0, total: 10_000 } as never,
      intro: "leider fehlt Ihre Zahlung.",
      closing: "Danke.",
    };
    const belege = {
      rechnung: pdfData(rechnung),
      angebot: quotePdfData(angebot),
      auftragsbestaetigung: confirmationPdfData(angebot, "2026-09-25"),
      lieferschein: deliveryNotePdfData(lieferschein),
      mahnung: dunningPdfData(mahnung),
    };
    const absender = senderLine(verkaeufer);
    for (const [art, daten] of Object.entries(belege)) {
      expect({ art, senderLine: daten.senderLine, fuss: daten.footer[0]!.slice(0, 3) }).toEqual({
        art,
        senderLine: absender,
        fuss: [verkaeufer.name, "c/o Musterbüro#12", verkaeufer.strasse],
      });
    }
  });

  it("ist in CII und UBL BT-36, direkt hinter Zeile 1", async () => {
    const partei = (xml: string, tag: string) => xml.slice(xml.indexOf(`<${tag}>`), xml.indexOf(`</${tag}>`));
    const cii = partei((await buildEInvoice({ ...sampleDocument({ format: "xrechnung-cii" }), seller: verkaeufer })).xml, "ram:SellerTradeParty");
    expect(cii).toMatch(/<ram:LineOne>Lindenstraße 12<\/ram:LineOne>\s*<ram:LineTwo>c\/o Musterbüro#12<\/ram:LineTwo>/);
    const ubl = partei((await buildEInvoice({ ...sampleDocument({ format: "xrechnung-ubl" }), seller: verkaeufer })).xml, "cac:AccountingSupplierParty");
    expect(ubl).toMatch(/<cbc:StreetName>Lindenstraße 12<\/cbc:StreetName>\s*<cbc:AdditionalStreetName>c\/o Musterbüro#12<\/cbc:AdditionalStreetName>/);
  });
});
