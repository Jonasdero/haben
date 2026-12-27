import { describe, expect, it } from "vitest";
import { dunningPdfData } from "./dunning.ts";
import { confirmationPdfData, deliveryNotePdfData } from "./order.ts";
import { recipientLines } from "./anschrift.ts";
import { TEXTS } from "./i18n.ts";
import { pdfData } from "./pdf.ts";
import { quotePdfData } from "./quote.ts";
import { mixedRateLines, sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import type { Buyer } from "./types.ts";

/*
 * Ansprechpartner (#424): Sein Name steht im Empfängerblock hinter dem Firmennamen, vor der Anschrift, in allen Belegarten,
 * deutsch ohne „z. Hd.“ (#3958), englisch mit „FAO“. Die Zeile kommt im Feld `recipient` an, das jede eingebaute und jede
 * eigene Vorlage setzt; der Feldvertrag der Vorlagen ändert sich nicht. Ohne Ansprechpartner bleibt der Block wie bisher.
 * Die Abteilung (#3958) steht zwischen Firma und Name. Funktion, E-Mail und Telefon der Person stehen nicht im PDF. Alle Namen sind erfunden.
 */

const mit: Buyer = {
  ...sampleBuyer,
  ansprechpartner: { name: "Mara Beispiel", email: "mara@nordwerk.example", telefon: "+49 40 7654321", funktion: "Einkauf" },
};

describe("Ansprechpartner im Empfängerblock", () => {
  it("steht hinter dem Firmennamen und vor der Anschrift, deutsch und englisch", () => {
    expect(recipientLines(mit, "DE")).toEqual([mit.name, "Mara Beispiel", mit.strasse, `${mit.plz} ${mit.ort}`]);
  });

  it("nennt die Abteilung zwischen Firma und Name, der Adresszusatz bleibt vor der Straße (#3958)", () => {
    const buyer: Buyer = { ...mit, adresszusatz: "Hinterhaus", ansprechpartner: { name: "Mara Beispiel", funktion: "Leitung", abteilung: "Einkauf" } };
    const anschrift = ["Hinterhaus", mit.strasse, `${mit.plz} ${mit.ort}`];
    expect(recipientLines(buyer, "DE")).toEqual([mit.name, "Einkauf", "Mara Beispiel", ...anschrift]);
    expect(recipientLines(buyer, "DE", TEXTS.en)).toEqual([mit.name, "Einkauf", "FAO Mara Beispiel", ...anschrift]);
  });

  it("hat höchstens sechs Zeilen: Bei sieben steht der Adresszusatz hinter der Straße, ein c/o behält seine Zeile (#3958)", () => {
    const wien: Buyer = { ...mit, plz: "1010", ort: "Wien", land: "AT", ansprechpartner: { name: "Mara Beispiel", abteilung: "Einkauf" } };
    const kopf = [mit.name, "Einkauf", "Mara Beispiel"];
    expect(recipientLines({ ...wien, adresszusatz: "Hinterhaus" }, "DE")).toEqual([...kopf, `${mit.strasse} // Hinterhaus`, "1010 Wien", "ÖSTERREICH"]);
    expect(recipientLines({ ...wien, adresszusatz: "c/o Musterhaus" }, "DE")).toEqual([...kopf, "c/o Musterhaus", mit.strasse, "1010 Wien", "ÖSTERREICH"]);
    expect(recipientLines({ ...wien, adresszusatz: "3. OG, c/o Musterhaus" }, "DE")).toHaveLength(7);
    // Im Inland sind es mit Zusatz genau sechs
    expect(recipientLines({ ...wien, land: "DE", adresszusatz: "Hinterhaus" }, "DE")).toEqual([...kopf, "Hinterhaus", mit.strasse, "1010 Wien"]);
  });

  it("ohne Ansprechpartner wie bisher", () => {
    expect(recipientLines(sampleBuyer, "DE")).toEqual([sampleBuyer.name, sampleBuyer.strasse, `${sampleBuyer.plz} ${sampleBuyer.ort}`]);
  });

  it("zeigt Funktion, E-Mail und Telefon nicht", () => {
    expect(recipientLines(mit, "DE").join("\n")).not.toMatch(/Einkauf|mara@|7654321/);
  });
});

describe("Ansprechpartner in allen Belegarten", () => {
  const sample = sampleDocument({ lines: mixedRateLines, buyer: mit });
  const quote = {
    number: "AN-2026-004",
    issueDate: "2026-09-20",
    validUntil: "2026-10-20",
    seller: sample.seller,
    buyer: mit,
    lines: sample.lines,
    totals: sample.totals,
  };
  const zeile = (data: { recipient: string[] }) => data.recipient.slice(0, 2);

  it("Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung", () => {
    const erwartet = [mit.name, "Mara Beispiel"];
    expect(zeile(pdfData(sample))).toEqual(erwartet);
    expect(zeile(quotePdfData(quote))).toEqual(erwartet);
    expect(zeile(confirmationPdfData(quote, "2026-09-25"))).toEqual(erwartet);
    const lieferschein = {
      reference: { kind: "rechnung" as const, number: "2026-034", issueDate: "2026-10-02" },
      deliveryDate: "2026-09-30",
      date: "2026-10-02",
      seller: sample.seller,
      buyer: mit,
      lines: sample.lines,
    };
    expect(zeile(deliveryNotePdfData(lieferschein))).toEqual(erwartet);
    const mahnung = {
      level: 1 as const,
      date: "2026-10-16",
      dueDate: "2026-10-26",
      seller: sampleSeller,
      buyer: mit,
      invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16" },
      amounts: { open: 10_000, fee: 0, interest: 0, total: 10_000 } as never,
      intro: "leider fehlt Ihre Zahlung.",
      closing: "Danke.",
    };
    expect(zeile(dunningPdfData(mahnung))).toEqual(erwartet);
  });

  it("englische Belege nennen die Zeile englisch", () => {
    const en = pdfData({ ...sampleDocument({ buyer: mit }), language: "en" });
    expect(en.recipient[1]).toBe("FAO Mara Beispiel");
    const ohne = pdfData({ ...sampleDocument({ buyer: sampleBuyer }), language: "en" });
    expect(ohne.recipient).toEqual([sampleBuyer.name, sampleBuyer.strasse, `${sampleBuyer.plz} ${sampleBuyer.ort}`]);
  });
});
