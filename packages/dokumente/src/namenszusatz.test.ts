import { DEFAULT_OPTIONS, LOGO_SIZES } from "@haben/core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { senderLine } from "./anschrift.ts";
import { buildDunningPdf, dunningPdfData } from "./dunning.ts";
import { BEISPIEL_PNG } from "./layout-beispiele.ts";
import { confirmationPdfData, deliveryNotePdfData } from "./order.ts";
import { footerColumns, pdfData, renderInvoicePdf } from "./pdf.ts";
import { quotePdfData } from "./quote.ts";
import { sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import type { Letterhead, Seller } from "./types.ts";
import { buildEInvoice } from "./xml.ts";

/*
 * Namenszusatz der Firma (#1361), etwa „Inh. Max Mustermann“ unter einem Fantasienamen: im PDF eine eigene Zeile in der
 * Fußzeile und klein unter dem Namen, wo ein Layout ihn groß in den Briefkopf setzt. Die Absenderzeile über dem
 * Anschriftfeld bleibt kurz. In der E-Rechnung gehört er zum Namen des Verkäufers, BT-27 „Seller name“ (EN 16931-1).
 * Namen erfunden.
 */
const ZUSATZ = "Inh. Max Mustermann#1";
const verkaeufer: Seller = { ...sampleSeller, name: "Lindenwerk Design", namenszusatz: ZUSATZ };
const ohne: Seller = { ...sampleSeller, name: "Lindenwerk Design" };
const rechnung = (seller: Seller) => ({ ...sampleDocument(), seller });
const mahnung = (seller: Seller) => ({
  level: 1 as const,
  date: "2026-10-16",
  dueDate: "2026-10-26",
  seller,
  buyer: sampleBuyer,
  invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16" },
  amounts: { open: 10_000, fee: 0, flatFee: 0, interest: 0, interestRate: 0, interestDays: 0, total: 10_000 },
  intro: "leider fehlt Ihre Zahlung.",
  closing: "Danke.",
});

function belege(seller: Seller) {
  const { buyer, lines, totals } = rechnung(seller);
  const angebot = { number: "AN-2026-004", issueDate: "2026-09-20", validUntil: "2026-10-20", seller, buyer, lines, totals };
  return {
    rechnung: pdfData(rechnung(seller)),
    angebot: quotePdfData(angebot),
    auftragsbestaetigung: confirmationPdfData(angebot, "2026-09-25"),
    lieferschein: deliveryNotePdfData({
      reference: { kind: "rechnung", number: "2026-034", issueDate: "2026-10-02" },
      deliveryDate: "2026-09-30",
      date: "2026-10-02",
      seller,
      buyer,
      lines,
    }),
    mahnung: dunningPdfData(mahnung(seller)),
  };
}

describe("Namenszusatz der Firma auf den Belegen (#1361)", () => {
  it("steht in der Fußzeile unter dem Namen und vor dem Adresszusatz", () => {
    expect(footerColumns({ ...verkaeufer, adresszusatz: "c/o Musterbüro" })[0]!.slice(0, 4)).toEqual([
      "Lindenwerk Design",
      ZUSATZ,
      "c/o Musterbüro",
      verkaeufer.strasse,
    ]);
  });

  it("lässt die Absenderzeile über dem Anschriftfeld kurz", () => {
    expect(senderLine(verkaeufer)).toBe(senderLine(ohne));
  });

  it("kommt bei jeder Belegart in Fußzeile und Briefkopf an, der Verfasser bleibt der Name", () => {
    for (const [art, daten] of Object.entries(belege(verkaeufer))) {
      expect({ art, author: daten.author, authorAddition: daten.authorAddition, fuss: daten.footer[0]!.slice(0, 2) }).toEqual({
        art,
        author: "Lindenwerk Design",
        authorAddition: ZUSATZ,
        fuss: ["Lindenwerk Design", ZUSATZ],
      });
    }
  });

  it("ohne Zusatz fehlt das Feld, die Daten der Vorlagen bleiben wie bisher", () => {
    for (const daten of Object.values(belege(ohne))) {
      expect(daten).not.toHaveProperty("authorAddition");
      expect(daten.footer[0]!.slice(0, 2)).toEqual(["Lindenwerk Design", ohne.strasse]);
    }
  });
});

const partei = (xml: string, tag: string) => xml.slice(xml.indexOf(`<${tag}>`), xml.indexOf(`</${tag}>`));

describe("Namenszusatz in der E-Rechnung (#1361)", () => {
  it("steht in CII und UBL mit dem Namen in BT-27, der Ansprechpartner (BT-41) bleibt der Name", async () => {
    const cii = partei((await buildEInvoice({ ...sampleDocument({ format: "xrechnung-cii" }), seller: verkaeufer })).xml, "ram:SellerTradeParty");
    expect(cii).toContain(`<ram:Name>Lindenwerk Design, ${ZUSATZ}</ram:Name>`);
    expect(cii).toContain("<ram:PersonName>Lindenwerk Design</ram:PersonName>");
    const ubl = partei((await buildEInvoice({ ...sampleDocument({ format: "xrechnung-ubl" }), seller: verkaeufer })).xml, "cac:AccountingSupplierParty");
    expect(ubl).toContain(`<cbc:RegistrationName>Lindenwerk Design, ${ZUSATZ}</cbc:RegistrationName>`);
    expect(ubl).toContain("<cbc:Name>Lindenwerk Design</cbc:Name>");
  });

  it("ohne Zusatz steht nur der Name", async () => {
    const cii = partei((await buildEInvoice({ ...sampleDocument({ format: "xrechnung-cii" }), seller: ohne })).xml, "ram:SellerTradeParty");
    expect(cii).toContain("<ram:Name>Lindenwerk Design</ram:Name>");
  });
});

/** Layouts, die den Firmennamen groß in den Briefkopf setzen; mit Logo links steht der Name bei Atelier daneben */
const MIT_NAMEN: [string, Letterhead][] = [
  ["Klar mit Karte", { layout: { id: "klar", optionen: { kerndaten: "karte" } } }],
  ["Klar mit Kacheln", { layout: { id: "klar", optionen: { kerndaten: "kacheln" } } }],
  ["Atelier, Fuß unten", { layout: { id: "atelier", optionen: { fuss: "unten" } } }],
  ["Atelier, Fuß in der Randspalte", { layout: { id: "atelier", optionen: { fuss: "rechts" } } }],
  [
    "Atelier mit Logo links",
    {
      logo: { data: BEISPIEL_PNG, format: "png" },
      options: { ...DEFAULT_OPTIONS, logoPosition: "links" },
      layout: { id: "atelier", optionen: { fuss: "unten" } },
    },
  ],
  [
    "Atelier mit Logo links, Fuß in der Randspalte",
    {
      logo: { data: BEISPIEL_PNG, format: "png" },
      options: { ...DEFAULT_OPTIONS, logoPosition: "links" },
      layout: { id: "atelier", optionen: { fuss: "rechts" } },
    },
  ],
];

function blattText(pdf: Uint8Array, art = "-layout"): string | null {
  const dir = mkdtempSync(join(tmpdir(), "haben-namenszusatz-"));
  try {
    writeFileSync(join(dir, "beleg.pdf"), pdf);
    return execFileSync("pdftotext", [art, join(dir, "beleg.pdf"), "-"], { encoding: "utf8" });
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PT_JE_MM = 72 / 25.4;
const hasPdftotext = blattText(renderInvoicePdf(sampleDocument())) !== null;
const anzahl = (pdf: Uint8Array, gesucht: string) => blattText(pdf)!.split(gesucht).length - 1;

describe.skipIf(!hasPdftotext)("Namenszusatz im Briefkopf (#1361)", () => {
  it.each(MIT_NAMEN)("%s: steht im Kopf unter dem Namen und im Fuß, auf Rechnung und Mahnung", (_name, briefkopf) => {
    for (const pdf of [renderInvoicePdf({ ...rechnung(verkaeufer), ...briefkopf }), buildDunningPdf({ ...mahnung(verkaeufer), ...briefkopf })]) {
      expect(anzahl(pdf, ZUSATZ)).toBe(2);
      // „Lindenwerk Design ·“ ist die Absenderzeile
      const kopf = blattText(pdf)!.match(/Lindenwerk Design(?! ·)|Inh\. Max Mustermann#1/g)!;
      expect(kopf.slice(0, 2)).toEqual(["Lindenwerk Design", ZUSATZ]);
    }
  });

  it("Klassisch ohne Namen im Kopf: nur im Fuß", () => {
    expect(anzahl(renderInvoicePdf(rechnung(verkaeufer)), ZUSATZ)).toBe(1);
  });

  // Das größte Logo ist 80 mm breit und beginnt am linken Rand bei 25 mm
  it.each(["unten", "rechts"])("Atelier mit breitem Logo links, Fuß %s: ein langer Zusatz bleibt rechts vom Logo", (fuss) => {
    const seller = { ...verkaeufer, namenszusatz: "Kopfzusatz ".repeat(10).trim() };
    const briefkopf: Letterhead = {
      logo: { data: BEISPIEL_PNG, format: "png" },
      options: { ...DEFAULT_OPTIONS, logoPosition: "links", logoSize: "l" },
      layout: { id: "atelier", optionen: { fuss } },
    };
    for (const pdf of [renderInvoicePdf({ ...rechnung(seller), ...briefkopf }), buildDunningPdf({ ...mahnung(seller), ...briefkopf })]) {
      const kopf = [...blattText(pdf, "-bbox")!.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>Kopfzusatz</g)]
        .map((m) => ({ links: Number(m[1]) / PT_JE_MM, oben: Number(m[2]) / PT_JE_MM }))
        .filter(({ oben }) => oben < 45);
      expect(kopf).toHaveLength(10);
      expect(Math.min(...kopf.map(({ links }) => links))).toBeGreaterThan(25 + LOGO_SIZES.l.width);
    }
  });
});
