import { DEFAULT_OPTIONS, dunningAmounts } from "@haben/core";
import { describe, expect, it } from "vitest";
import { buildEInvoice } from "./index.ts";
import { buildDunningPdf, dunningDraftPdfData, dunningPdfData, type DunningDocument } from "./dunning.ts";
import { TEXTS } from "./i18n.ts";
import { asDraft, pdfData, renderInvoicePdf } from "./pdf.ts";
import { quotePdfData } from "./quote.ts";
import { qrSvgNeben } from "./qr.ts";
import { sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import { dunningSheetText, type DunningSheetData, type SheetData, sheetText } from "./sheet-text.ts";
import type { InvoiceDocument } from "./types.ts";

const paymentLink = { vorlage: "https://paypal.me/musterfoto/{betrag}{waehrung}?n={nummer}", text: "Bezahlen per PayPal" };
const rechnung = (mehr: Partial<InvoiceDocument> = {}): InvoiceDocument => ({ ...sampleDocument({}), number: "2026-034", paymentLink, ...mehr });
const betrag = (cents: number) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

describe("Zahlungslink auf der Rechnung (#1912)", () => {
  it("steht mit Betrag, Währung und Nummer neben dem GiroCode, als Adresse und als QR-Code derselben Adresse", () => {
    const doc = rechnung();
    const data = pdfData(doc);
    const adresse = `https://paypal.me/musterfoto/${betrag(doc.totals.gross)}EUR?n=2026-034`;
    expect(data).toMatchObject({
      paymentLink: adresse,
      paymentLinkQr: qrSvgNeben(adresse, data.qr),
      paymentLinkLabel: "Bezahlen per PayPal",
      totalAmount: doc.totals.gross,
    });
    expect(data.qr).not.toBeNull();
  });

  it("hat als QR-Code dasselbe Raster wie der GiroCode, damit beide gleich fein gedruckt werden", () => {
    const raster = (svg: string | null) => svg?.match(/viewBox="0 0 (\d+) /)?.[1];
    const data = pdfData(rechnung());
    expect(raster(data.paymentLinkQr)).toBe(raster(data.qr));
  });

  it("fehlt ohne Eintrag und mit ausgeschaltetem Schalter; der GiroCode bleibt", () => {
    const leer = { paymentLink: null, paymentLinkQr: null, paymentLinkLabel: null };
    const { paymentLink: _ohne, ...doc } = rechnung();
    expect(pdfData(doc)).toMatchObject(leer);
    const aus = pdfData(rechnung({ options: { ...DEFAULT_OPTIONS, paymentLink: false } }));
    expect(aus).toMatchObject(leer);
    expect(aus.qr).not.toBeNull();
  });

  it("bleibt bei gespeicherter Gestaltung von vor dem Schalter an und hängt nicht am GiroCode", () => {
    const { paymentLink: _schalter, ...alt } = DEFAULT_OPTIONS;
    expect(pdfData(rechnung({ options: alt as typeof DEFAULT_OPTIONS })).paymentLink).not.toBeNull();
    const ohneGiro = pdfData(rechnung({ options: { ...DEFAULT_OPTIONS, giroCode: false } }));
    expect(ohneGiro.qr).toBeNull();
    expect(ohneGiro.paymentLinkQr).not.toBeNull();
  });

  it.each<[string, Partial<InvoiceDocument>]>([
    ["Storno", { kind: "storno" }],
    ["Korrektur", { kind: "korrektur" }],
    ["Bereits bezahlt", { paidPayment: { paidVia: "PayPal", paidOn: "2026-10-01" } }],
    [
      "Lastschrift",
      { directDebit: { mandateReference: "M-1", creditorId: "DE98ZZZ09999999999", debtorIban: "DE02120300000000202051", collectionDate: "2026-10-16" } },
    ],
    ["Abtretung", { factoring: { name: "Factor GmbH", iban: "DE02120300000000202051", notice: "Abgetreten." } }],
  ])("fehlt bei %s", (_fall, mehr) => {
    expect(pdfData(rechnung(mehr))).toMatchObject({ paymentLink: null, paymentLinkQr: null });
  });

  it("nennt in Fremdwährung deren Betrag und Währung, auch wo es keinen GiroCode gibt", () => {
    const data = pdfData(rechnung({ currency: "USD" }));
    expect(data.qr).toBeNull();
    expect(data.paymentLink).toContain("USD?n=");
  });

  it("ohne eigene Beschriftung und auf Englisch gilt die von Haben", () => {
    expect(pdfData(rechnung({ paymentLink: { ...paymentLink, text: "" } })).paymentLinkLabel).toBe("Online bezahlen");
    expect(pdfData(rechnung({ language: "en" })).paymentLinkLabel).toBe("Pay online");
  });

  it("im Entwurf stehen weder Adresse noch Code, nur ein Platzhalter", () => {
    const data = asDraft(pdfData(rechnung()), TEXTS.de);
    expect(data).toMatchObject({ paymentLink: null, paymentLinkQr: null, paymentLinkPlaceholder: "erscheint im endgültigen PDF" });
    expect(asDraft({}, TEXTS.de).paymentLinkPlaceholder).toBeNull();
  });

  it("nennt die Beschriftung im Text des Blatts für Screenreader, auch im Entwurf", () => {
    const hinweise = (data: object) => sheetText(data as SheetData).find((teil) => teil.part === "hinweise")?.lines;
    expect(hinweise(pdfData(rechnung()))).toContain("Bezahlen per PayPal");
    expect(hinweise(asDraft(pdfData(rechnung()), TEXTS.de))).toContain("Bezahlen per PayPal");
  });

  it("steht nicht in der E-Rechnung", async () => {
    const mit = (await buildEInvoice(rechnung())).xml;
    expect(mit).toBe((await buildEInvoice(rechnung({ paymentLink: { vorlage: "", text: "" } }))).xml);
    expect(mit).not.toContain("paypal.me");
  });

  it.each<[string, Partial<InvoiceDocument>]>([
    ["Klassisch (rechnung.typ)", {}],
    ["Klar (layout-basis.typ)", { layout: { id: "klar", optionen: { fassung: "standard" } } }],
  ])("ist im PDF anklickbar: %s", (_name, kopf) => {
    expect(Buffer.from(renderInvoicePdf(rechnung(kopf))).toString("latin1")).toContain(
      `(https://paypal.me/musterfoto/${betrag(rechnung().totals.gross)}EUR?n=2026-034)`,
    );
  });
});

describe("Gesamtbetrag als Zahl (#1912)", () => {
  it("steht auch auf dem Angebot in Cent", () => {
    const { seller, buyer, lines, totals } = sampleDocument({});
    const data = quotePdfData({ number: "AN-1", issueDate: "2026-10-01", validUntil: "2026-10-31", seller, buyer, lines, totals });
    expect(data.totals.gross.value).toBe("17.409,58\u00a0€");
    expect(data.totalAmount).toBe(1_740_958);
  });
});

describe("Zahlungslink auf der Mahnung (#1912)", () => {
  const mahnung: DunningDocument = {
    level: 2,
    date: "2026-10-16",
    dueDate: "2026-10-26",
    seller: sampleSeller,
    buyer: sampleBuyer,
    invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16", gross: 30000 },
    amounts: dunningAmounts({ open: 20000, dueDate: "2026-09-16", date: "2026-10-16", fee: 500, flatFee: false, interestRate: null }),
    paymentLink,
    intro: "Bitte zahlen.",
    closing: "Vielen Dank.",
  };

  it.each<[string, Partial<DunningDocument>]>([
    ["Klassisch (mahnung.typ)", {}],
    ["Klar (layout-basis.typ)", { layout: { id: "klar", optionen: { fassung: "standard" } } }],
  ])("ist im PDF anklickbar: %s", (_name, kopf) => {
    expect(Buffer.from(buildDunningPdf({ ...mahnung, ...kopf })).toString("latin1")).toContain("(https://paypal.me/musterfoto/205.00EUR?n=2026-034)");
  });

  it("hat auf der Mahnung als QR-Code dasselbe Raster wie der GiroCode", () => {
    const data = dunningPdfData(mahnung);
    const raster = (svg: string | null) => svg?.match(/viewBox="0 0 (\d+) /)?.[1];
    expect(data.qr).not.toBeNull();
    expect(raster(data.paymentLinkQr)).toBe(raster(data.qr));
  });

  it("fehlt mit ausgeschaltetem Schalter", () => {
    expect(dunningPdfData({ ...mahnung, options: { ...DEFAULT_OPTIONS, paymentLink: false } })).toMatchObject({ paymentLink: null, paymentLinkQr: null });
  });

  it("fordert den offenen Betrag samt Gebühr, im Entwurf nur ein Platzhalter", () => {
    expect(dunningPdfData(mahnung)).toMatchObject({ paymentLink: "https://paypal.me/musterfoto/205.00EUR?n=2026-034", totalAmount: 20500 });
    expect(dunningDraftPdfData(mahnung)).toMatchObject({ paymentLink: null, paymentLinkQr: null });
    expect(dunningDraftPdfData(mahnung).paymentLinkPlaceholder).not.toBeNull();
    expect(dunningSheetText(dunningPdfData(mahnung) as unknown as DunningSheetData).flatMap((teil) => teil.lines)).toContain("Bezahlen per PayPal");
  });
});
