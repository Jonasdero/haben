import { computeInvoiceTotals } from "@haben/core";
import type { InvoiceDocument } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfWithXml } from "../../test-pdf.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Bestellnummer (BT-13) und Lieferscheinnummer (BT-16) eingehender E-Rechnungen (#3498): hochgeladen über die REST-API als
 * ZUGFeRD-PDF und als XRechnung (CII und UBL), ausgegeben in der Einzelansicht, gefiltert in der Liste. Alle Rechnungen
 * sind erfunden. Die Dateien kommen von Dritten: auch Steuerzeichen, Übergrößen und Musterzeichen sind geprüft.
 */

// Die KI wird nicht aufgerufen; ihre feste Antwort nennt dieselben Schlüssel, damit der Filter sie verwechseln könnte
vi.mock("../belege/extraction.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../belege/extraction.ts")>();
  return {
    ...original,
    extractionAvailable: () => true,
    extractDocument: vi.fn(async () => ({
      extraction: { buyerOrderReference: "4500012345", despatchAdviceReference: "LS-0815" },
      fields: {
        supplierName: "Papierhaus Beispiel GmbH",
        supplierUstId: "",
        invoiceNumber: "KI-1",
        documentDate: "2026-09-29",
        dueDate: null,
        currency: "EUR",
        category: "buero" as const,
        amounts: [{ taxRate: 1900 as const, net: 3857, tax: 733 }],
        warnings: [],
      },
    })),
  };
});

const FORMATE = ["zugferd", "xrechnung-cii", "xrechnung-ubl"] as const;
type Format = (typeof FORMATE)[number];
type Referenzen = NonNullable<InvoiceDocument["references"]>;
type Feld = "buyerOrderReference" | "despatchAdviceReference";

const lines = [{ description: "Druckerpapier", quantity: 1000, unit: "Stk.", unitPrice: 3240, taxRate: 1900 as const }];

const rechnung = (format: Format, number: string, references?: Referenzen): InvoiceDocument => ({
  kind: "rechnung",
  format,
  number,
  issueDate: "2026-09-30",
  dueDate: "2026-10-14",
  paymentTermDays: 14,
  serviceFrom: "2026-09-28",
  serviceTo: "2026-09-28",
  currency: "EUR",
  seller: {
    name: "Papierhaus Beispiel GmbH",
    strasse: "Musterweg 7",
    plz: "20095",
    ort: "Hamburg",
    land: "DE",
    email: "rechnung@papierhaus.example",
    telefon: "+49 40 1234567",
    ustId: "DE123456788",
    iban: "DE02120300000000202051",
  },
  buyer: {
    name: "Testfirma",
    strasse: "Musterstraße 1",
    plz: "93047",
    ort: "Regensburg",
    land: "DE",
    email: "eingang@testfirma.example",
    leitwegId: "04011000-12345-34",
  },
  lines: lines.map((l, i) => ({ ...l, position: i + 1, net: l.unitPrice })),
  totals: computeInvoiceTotals(lines),
  ...(references ? { references } : {}),
});

/*
 * Von Hand geschrieben, nicht mit dem Schreiber von Haben: Pfade nach der Syntaxbindung von EN 16931. Daneben stehen die
 * Kennungen, die leicht zu verwechseln sind (BT-10, BT-12, BT-14, BT-15), und Lieferscheine je Position, die Haben nicht liest.
 */
const CII = (profil: string, bestellung: string, lieferschein: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${profil}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>FREMD-1</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">20260930</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>1</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>Ordner</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>100.00</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="H87">1</ram:BilledQuantity><ram:DespatchAdviceReferencedDocument><ram:IssuerAssignedID>LS-POSITION</ram:IssuerAssignedID></ram:DespatchAdviceReferencedDocument></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>BT-10-LEITWEG</ram:BuyerReference>
      <ram:SellerTradeParty><ram:Name>Bürobedarf Beispiel e.K.</ram:Name><ram:PostalTradeAddress><ram:PostcodeCode>04109</ram:PostcodeCode><ram:LineOne>Markt 1</ram:LineOne><ram:CityName>Leipzig</ram:CityName><ram:CountryID>DE</ram:CountryID></ram:PostalTradeAddress><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE111222333</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>Testfirma</ram:Name></ram:BuyerTradeParty>
      <ram:SellerOrderReferencedDocument><ram:IssuerAssignedID>BT-14-AUFTRAG</ram:IssuerAssignedID></ram:SellerOrderReferencedDocument>
      ${bestellung && `<ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>${bestellung}</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>`}
      <ram:ContractReferencedDocument><ram:IssuerAssignedID>BT-12-VERTRAG</ram:IssuerAssignedID></ram:ContractReferencedDocument>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>
      ${lieferschein && `<ram:DespatchAdviceReferencedDocument><ram:IssuerAssignedID>${lieferschein}</ram:IssuerAssignedID></ram:DespatchAdviceReferencedDocument>`}
      <ram:ReceivingAdviceReferencedDocument><ram:IssuerAssignedID>BT-15-EINGANG</ram:IssuerAssignedID></ram:ReceivingAdviceReferencedDocument>
    </ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:ApplicableTradeTax><ram:CalculatedAmount>19.00</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>100.00</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>19</ram:RateApplicablePercent></ram:ApplicableTradeTax>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>100.00</ram:LineTotalAmount><ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">19.00</ram:TaxTotalAmount><ram:GrandTotalAmount>119.00</ram:GrandTotalAmount><ram:DuePayableAmount>119.00</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;

const XRECHNUNG = "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0";

const UBL = (bestellung: string, lieferscheine: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${XRECHNUNG}</cbc:CustomizationID>
  <cbc:ID>FREMD-1</cbc:ID><cbc:IssueDate>2026-09-30</cbc:IssueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>BT-10-LEITWEG</cbc:BuyerReference>
  <cac:OrderReference>${bestellung && `<cbc:ID>${bestellung}</cbc:ID>`}<cbc:SalesOrderID>BT-14-AUFTRAG</cbc:SalesOrderID></cac:OrderReference>
  ${lieferscheine.map((nummer) => `<cac:DespatchDocumentReference><cbc:ID>${nummer}</cbc:ID></cac:DespatchDocumentReference>`).join("")}
  <cac:ReceiptDocumentReference><cbc:ID>BT-15-EINGANG</cbc:ID></cac:ReceiptDocumentReference>
  <cac:ContractDocumentReference><cbc:ID>BT-12-VERTRAG</cbc:ID></cac:ContractDocumentReference>
  <cac:AccountingSupplierParty><cac:Party><cac:PostalAddress><cbc:StreetName>Markt 1</cbc:StreetName><cbc:CityName>Leipzig</cbc:CityName><cbc:PostalZone>04109</cbc:PostalZone><cac:Country><cbc:IdentificationCode>DE</cbc:IdentificationCode></cac:Country></cac:PostalAddress><cac:PartyTaxScheme><cbc:CompanyID>DE111222333</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>Bürobedarf Beispiel e.K.</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Testfirma</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">100.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">19.00</cbc:TaxAmount><cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="EUR">100.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="EUR">119.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="EUR">119.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="H87">1</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="EUR">100.00</cbc:LineExtensionAmount><cac:OrderLineReference><cbc:LineID>BT-132-POSITION</cbc:LineID></cac:OrderLineReference><cac:Item><cbc:Name>Ordner</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount currencyID="EUR">100.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;

describe.skipIf(!testDatabaseUrl)("Bestell- und Lieferscheinnummer am Beleg über die REST-API (Postgres, #3498)", () => {
  let api: typeof import("./index.ts");
  let schemas: typeof import("./belege-schemas.ts");
  let apiDocuments: typeof import("./documents.ts");
  let mcp: typeof import("../mcp/index.ts");
  let mcpServer: typeof import("../mcp/server.ts");
  let belege: typeof import("../belege/index.ts");
  let dokumente: typeof import("@haben/dokumente");
  let sql: postgres.Sql;
  let token = "";
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber')`;
    api = await import("./index.ts");
    schemas = await import("./belege-schemas.ts");
    apiDocuments = await import("./documents.ts");
    mcp = await import("../mcp/index.ts");
    mcpServer = await import("../mcp/server.ts");
    belege = await import("../belege/index.ts");
    dokumente = await import("@haben/dokumente");
  }, 30_000);

  afterAll(async () => {
    await apiDocuments?.drainDocumentBackgroundForTests();
    await sql?.end();
  });

  beforeEach(async () => {
    await apiDocuments.drainDocumentBackgroundForTests();
    mcpServer.resetRateLimitForTests();
    await leeren(sql)`truncate mcp_calls, mcp_tokens, journal_lines, journal_entries, document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, kontenrahmen) values (1, 'Testfirma', 'SKR03')`;
    token = await tokenMit(["belege:anlegen"]);
  });

  async function tokenMit(scopes: import("../mcp/index.ts").TokenScope[]) {
    await mcp.setMcpEnabled(actor, true);
    return (await mcp.createMcpToken({ name: "Dokumentenarchiv", days: 30, scopes }, new Date(), actor)).token;
  }

  async function send(method: string, path: string, body?: BodyInit, mit = token) {
    const response = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1${path}`, { method, headers: { Authorization: `Bearer ${mit}` }, body }),
    );
    return { status: response.status, json: (await response.json()) as Record<string, unknown> & { error?: { message: string; issues?: unknown[] } } };
  }

  async function hochladen(bytes: Uint8Array | string, filename: string) {
    const form = new FormData();
    form.append("datei", new File([typeof bytes === "string" ? bytes : new Uint8Array(bytes)], filename));
    const antwort = await send("POST", "/belege", form);
    expect(antwort.status, JSON.stringify(antwort.json)).toBe(201);
    return schemas.documentSchema.parse(antwort.json);
  }

  /** E-Rechnung wie vom Lieferanten: ZUGFeRD als PDF mit eingebettetem XML, XRechnung als XML; `aendern` verfälscht das XML */
  async function eRechnung(format: Format, nummer: string, references?: Referenzen, aendern: (xml: string) => string = (xml) => xml) {
    const { xml, pdf } = await dokumente.buildEInvoice(rechnung(format, nummer, references));
    return format === "zugferd" ? hochladen(pdf, `${nummer}.pdf`) : hochladen(aendern(xml), `${nummer}.xml`);
  }

  const lesen = async (id: string) => schemas.documentSchema.parse((await send("GET", `/belege/${id}`)).json);

  async function filtern(filter: Partial<Record<Feld | "status" | "limit" | "externalSource" | "externalId", string>>) {
    const antwort = await send("GET", `/belege?${new URLSearchParams(filter)}`);
    expect(antwort.status, JSON.stringify(antwort.json)).toBe(200);
    const { total, data } = schemas.documentListSchema.parse(antwort.json);
    return { total, ids: data.map((d) => d.id) };
  }

  it.each(FORMATE)(
    "%s: beide Nummern werden beim Hochladen gelesen und stehen in GET /belege/{id}",
    async (format) => {
      const angelegt = await eRechnung(format, "PH-1", { buyerOrder: "4500012345", sellerOrder: "AN-2026-007", despatchAdvice: "LS-0815" });
      expect(angelegt).toMatchObject({ extractedBy: format === "zugferd" ? "zugferd" : "xrechnung", invoiceNumber: "PH-1" });
      expect(angelegt).toMatchObject({ buyerOrderReference: "4500012345", despatchAdviceReference: "LS-0815" });
      expect(await lesen(angelegt.id)).toMatchObject({ buyerOrderReference: "4500012345", despatchAdviceReference: "LS-0815" });
      expect(await filtern({ buyerOrderReference: "4500012345" })).toEqual({ total: 1, ids: [angelegt.id] });
      expect(await filtern({ despatchAdviceReference: "LS-0815" })).toEqual({ total: 1, ids: [angelegt.id] });
      // Die eigene Auftragsnummer des Lieferanten (BT-14) ist weder das eine noch das andere
      expect((await filtern({ buyerOrderReference: "AN-2026-007" })).total).toBe(0);
    },
    30_000,
  );

  it.each(FORMATE)(
    "%s: ohne die Nummern sind beide leer, mit nur einer die andere",
    async (format) => {
      const ohne = await eRechnung(format, "PH-2");
      expect(ohne).toMatchObject({ buyerOrderReference: "", despatchAdviceReference: "" });
      const nurLieferschein = await eRechnung(format, "PH-3", { despatchAdvice: "LS-1" });
      expect(nurLieferschein).toMatchObject({ buyerOrderReference: "", despatchAdviceReference: "LS-1" });
    },
    30_000,
  );

  it("filtert genau: Teil, andere Schreibweise und das jeweils andere Feld treffen nicht; Filter lassen sich verbinden", async () => {
    const a = await eRechnung("xrechnung-ubl", "PH-10", { buyerOrder: "PO-0012", despatchAdvice: "LS-1" });
    const b = await eRechnung("xrechnung-cii", "PH-11", { buyerOrder: "PO-0012", despatchAdvice: "LS-2" });
    await eRechnung("xrechnung-cii", "PH-12", { buyerOrder: "PO-00123", despatchAdvice: "PO-0012" });
    expect(await filtern({ buyerOrderReference: "PO-0012" })).toEqual({ total: 2, ids: [b.id, a.id] });
    expect(await filtern({ buyerOrderReference: "PO-0012", limit: "1" })).toEqual({ total: 2, ids: [b.id] });
    expect(await filtern({ buyerOrderReference: " PO-0012 " })).toMatchObject({ total: 2 });
    expect(await filtern({ buyerOrderReference: "PO-0012", despatchAdviceReference: "LS-1" })).toEqual({ total: 1, ids: [a.id] });
    expect(await filtern({ buyerOrderReference: "PO-0012", status: "gebucht" })).toEqual({ total: 0, ids: [] });
    for (const knapp of ["PO-001", "po-0012", "PO-0012%", "%", "_", ".*"]) expect((await filtern({ buyerOrderReference: knapp })).total, knapp).toBe(0);
  }, 30_000);

  it("nur E-Rechnungen: KI-Auslesung und von Hand erfasste Belege nennen und treffen nichts, auch mit denselben Schlüsseln", async () => {
    const foto = await hochladen(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3]), "foto.jpg");
    await apiDocuments.drainDocumentBackgroundForTests();
    expect((await sql`select extraction->>'buyerOrderReference' as nr from documents where id = ${foto.id}`)[0]!.nr).toBe("4500012345");
    for (const herkunft of ["ki", "manuell", null]) {
      await sql`update documents set extracted_by = ${herkunft} where id = ${foto.id}`;
      expect(await lesen(foto.id), String(herkunft)).toMatchObject({ extractedBy: herkunft, buyerOrderReference: "", despatchAdviceReference: "" });
      expect((await filtern({ buyerOrderReference: "4500012345" })).total, String(herkunft)).toBe(0);
      expect((await filtern({ despatchAdviceReference: "LS-0815" })).total, String(herkunft)).toBe(0);
    }
  });

  it("bleiben nach dem Speichern von Hand und am gebuchten Beleg, das Siegel bleibt unberührt", async () => {
    const { id } = await eRechnung("xrechnung-ubl", "PH-20", { buyerOrder: "4500012345", despatchAdvice: "LS-0815" });
    await belege.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Papierhaus Beispiel GmbH",
        supplierUstId: "",
        invoiceNumber: "PH-20",
        documentDate: "2026-09-30",
        dueDate: null,
        category: "buero",
        payment: "bank",
        note: "geprüft",
        amounts: [{ taxRate: 1900, net: 3240, tax: 616 }],
      }),
    );
    await belege.bookDocument(actor, id);
    expect(await lesen(id)).toMatchObject({ status: "gebucht", buyerOrderReference: "4500012345", despatchAdviceReference: "LS-0815" });
    expect(await filtern({ buyerOrderReference: "4500012345", status: "gebucht" })).toEqual({ total: 1, ids: [id] });
    expect(await sql`select befund from haben_integrity_problems() where zeile = ${id}`).toHaveLength(0);
  }, 30_000);

  it("Lesen und Filtern brauchen das Recht belege:lesen, wie die übrigen Angaben", async () => {
    const { id } = await eRechnung("xrechnung-cii", "PH-30", { buyerOrder: "4500012345" });
    const fremd = await tokenMit(["rechnungen:entwuerfe"]);
    expect((await send("GET", "/belege?buyerOrderReference=4500012345", undefined, fremd)).status).toBe(403);
    expect((await send("GET", `/belege/${id}`, undefined, fremd)).status).toBe(403);
    const lesend = await tokenMit(["belege:lesen"]);
    expect((await send("GET", "/belege?buyerOrderReference=4500012345", undefined, lesend)).json).toMatchObject({ total: 1 });
  }, 30_000);

  it.each(["buyerOrderReference", "despatchAdviceReference"] as const)("%s: leer, zu lang und mit Steuerzeichen lehnt der Filter ab", async (feld) => {
    for (const falsch of ["", "   ", "x".repeat(101), "PO\u00000012", "PO\n0012", "PO\u008512", "PO\u202e12", "PO\u200b12", "PO\u202812", "PO\u202912"]) {
      const antwort = await send("GET", `/belege?${new URLSearchParams({ [feld]: falsch })}`);
      expect(antwort.status, JSON.stringify(falsch)).toBe(400);
      expect(antwort.json.error!.message).toContain(feld);
      // Ein Grund je Wert, auch wenn zwei Prüfungen anschlagen
      expect(antwort.json.error!.issues, JSON.stringify(falsch)).toHaveLength(1);
    }
    expect((await filtern({ [feld]: "x".repeat(100) })).total).toBe(0);
  });

  it("was die Einzelansicht nennt, findet der Filter: Musterzeichen, Umbrüche, Steuerzeichen und Übergrößen aus der Datei", async () => {
    const faelle: [roh: string, erwartet: string][] = [
      ["&lt;img src=x onerror=alert(1)&gt;", "<img src=x onerror=alert(1)>"],
      ["' or 1=1 --", "' or 1=1 --"],
      ["100%_\\", "100%_\\"],
      ["PO  0012", "PO  0012"],
      ["PO&#10;&#9;0012", "PO 0012"],
      ["&#x85;PO&#x9b;31m&#x7f;12&#x85;", "PO 31m 12"],
      // Ränder, die erst durch Steuerzeichen oder Kürzen entstehen: geschütztes Leerzeichen wie ein einfaches
      ["&#x85;&#xa0;PO-8", "PO-8"],
      ["PO-9&#xa0;&#x85;", "PO-9"],
      [`${"9".repeat(99)}&#xa0;abc`, "9".repeat(99)],
      // Richtungs- und unsichtbare Zeichen fallen weg, sonst stünde die erste Nummer verkehrt herum da
      ["&#x202e;LS-1&#x202c;", "LS-1"],
      ["PO&#x200b;-&#xad;77&#x2066;", "PO-77"],
      ["PO&#xa0;0013", "PO\u00a00013"],
      [`Ü${"9".repeat(5_000)}`, `Ü${"9".repeat(99)}`],
      // Zeichen über U+FFFF zählen in Ausgabe und Filter einfach
      ["🧾".repeat(101), "🧾".repeat(100)],
    ];
    for (const [i, [roh, erwartet]] of faelle.entries()) {
      const format = i % 2 === 0 ? "xrechnung-ubl" : "xrechnung-cii";
      const { id } = await eRechnung(format, `PH-4${i}`, { buyerOrder: "PLATZ-13", despatchAdvice: "PLATZ-16" }, (xml) =>
        xml.replace("PLATZ-13", () => roh).replace("PLATZ-16", () => roh),
      );
      expect(await lesen(id), roh.slice(0, 40)).toMatchObject({ buyerOrderReference: erwartet, despatchAdviceReference: erwartet });
      expect(await filtern({ buyerOrderReference: erwartet, despatchAdviceReference: erwartet }), roh.slice(0, 40)).toEqual({ total: 1, ids: [id] });
    }
  }, 60_000);

  it("jedes Steuer-, Format- und Leerzeichen, am Rand, innen und an der Kürzung: Der Filter nimmt die Ausgabe an und findet sie", async () => {
    // Von den Zeichen über U+FFFF (Tags, Noten) je zwei; U+0000 nimmt PostgreSQL gar nicht erst an
    const zeichen = [...Array.from({ length: 0xffff }, (_, i) => i + 1).filter((code) => code < 0xd800 || code > 0xdfff), 0x1d173, 0x1d17a, 0xe0001, 0xe007f]
      .map((code) => String.fromCodePoint(code))
      .filter((z) => /[\p{Cc}\p{Cf}\p{Z}\s]/u.test(z));
    expect(zeichen.length).toBeGreaterThan(110);
    const werte = [...zeichen, "🧾", "e\u0301"].flatMap((z, i) => [
      { buyerOrderReference: `${z}R${i}${z}`, despatchAdviceReference: `\u0085${z}${z}I${i}${z}X${z}\u0085` },
      { buyerOrderReference: `${String(i).padEnd(99, "9")}${z}abc`, despatchAdviceReference: `K${i}${z.repeat(200)}` },
    ]);
    const zeilen = await sql<{ id: string }[]>`
      insert into documents (sha256, filename, mime_type, size, extracted_by, extraction_status, extraction)
      select 'z-' || n, 'r.xml', 'application/xml', 1, 'xrechnung', 'fertig', wert
      from jsonb_array_elements(${JSON.stringify(werte)}::text::jsonb) with ordinality as e(wert, n) order by n returning id`;
    for (const [i, { id }] of zeilen.entries()) {
      const ausgabe = await belege.rechnungsReferenzen(id);
      const name = JSON.stringify(werte[i]);
      expect(Object.values(ausgabe).join(""), name).not.toMatch(/[\p{Cc}\p{Zl}\p{Zp}\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/u);
      const { limit: _limit, offset: _offset, ...filter } = schemas.documentQuerySchema.parse(ausgabe);
      expect(filter, name).toEqual(ausgabe);
      // Die Lieferscheinnummer gibt es je Beleg nur einmal, ein Treffer ist also dieser
      expect(await belege.countDocuments(filter), name).toBe(1);
    }
  }, 120_000);

  it.each([
    [
      "ZUGFeRD (CII im PDF)",
      "zugferd",
      () => pdfWithXml(CII("urn:cen.eu:en16931:2017", "PO-77", "LS-1")),
      () => pdfWithXml(CII("urn:cen.eu:en16931:2017", "", "")),
    ],
    ["XRechnung als CII", "xrechnung", () => CII(XRECHNUNG, "PO-77", "LS-1"), () => CII(XRECHNUNG, "", "")],
    ["XRechnung als UBL, zwei Lieferscheine", "xrechnung", () => UBL("PO-77", ["LS-1", "LS-2"]), () => UBL("", [])],
  ] as const)("%s, nicht mit Haben geschrieben: liest BT-13 und den ersten Lieferschein im Kopf, keine andere Kennung", async (art, herkunft, mit, ohne) => {
    const endung = art.startsWith("ZUGFeRD") ? "pdf" : "xml";
    const beide = await hochladen(mit(), `mit.${endung}`);
    expect(beide).toMatchObject({ extractedBy: herkunft, invoiceNumber: "FREMD-1", buyerOrderReference: "PO-77", despatchAdviceReference: "LS-1" });
    expect(await filtern({ buyerOrderReference: "PO-77", despatchAdviceReference: "LS-1" })).toEqual({ total: 1, ids: [beide.id] });
    expect(await hochladen(ohne(), `ohne.${endung}`)).toMatchObject({ extractedBy: herkunft, buyerOrderReference: "", despatchAdviceReference: "" });
  });

  it("nennen auch die Antworten auf dieselbe Datei, auf Ändern und Buchen; die Einträge der Liste nicht", async () => {
    const nummern = { buyerOrderReference: "PO-77", despatchAdviceReference: "LS-1" };
    const { id, version } = await hochladen(UBL("PO-77", ["LS-1"]), "r.xml");
    const nochmal = new FormData();
    nochmal.append("datei", new File([UBL("PO-77", ["LS-1"])], "r.xml"));
    expect(await send("POST", "/belege", nochmal)).toMatchObject({ status: 200, json: { id, ...nummern } });

    const buchend = await tokenMit(["belege:bearbeiten", "belege:buchen"]);
    const json = async (method: string, path: string, body: object) =>
      api
        .handleApiRequest(
          new Request(`http://localhost:3000/api/v1${path}`, {
            method,
            headers: { Authorization: `Bearer ${buchend}`, "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
        )
        .then(async (r) => ({ status: r.status, json: (await r.json()) as { version: string } }));
    const lines = [{ category: "buero", taxRate: 1900, net: 10_000 }];
    const geaendert = await json("PATCH", `/belege/${id}`, { version, payment: "bank", lines });
    expect(geaendert).toMatchObject({ status: 200, json: { id, ...nummern } });
    const gebucht = await json("POST", `/belege/${id}/buchen`, { version: geaendert.json.version });
    expect(gebucht).toMatchObject({ status: 200, json: { id, status: "gebucht", bookedNow: true, ...nummern } });

    const liste = (await send("GET", "/belege?buyerOrderReference=PO-77")).json.data as object[];
    expect(liste).toHaveLength(1);
    // Streng: Das Schema der Liste ließe überzählige Felder sonst stillschweigend fallen
    expect(schemas.documentSummarySchema.strict().safeParse(liste[0]).error?.issues ?? []).toEqual([]);
  }, 30_000);

  it("verbinden sich mit Quelle, Kennung und Status: Jede Angabe muss passen", async () => {
    const mitQuelle = async (nummer: string, externalId: string) => {
      const form = new FormData();
      form.append("datei", new File([UBL(nummer, [`LS-${externalId}`])], "r.xml"));
      form.append("externalSource", "archiv");
      form.append("externalId", externalId);
      return (await send("POST", "/belege", form)).json.id as string;
    };
    const a = await mitQuelle("PO-77", "1");
    const b = await mitQuelle("PO-77", "2");
    const c = await mitQuelle("0077", "3");
    expect(await filtern({ buyerOrderReference: "PO-77", externalSource: "archiv" })).toEqual({ total: 2, ids: [b, a] });
    expect(await filtern({ buyerOrderReference: "PO-77", externalSource: "archiv", externalId: "1" })).toEqual({ total: 1, ids: [a] });
    expect(await filtern({ despatchAdviceReference: "LS-2", status: "neu" })).toEqual({ total: 1, ids: [b] });
    // Führende Nullen gehören zur Nummer
    expect(await filtern({ buyerOrderReference: "0077" })).toEqual({ total: 1, ids: [c] });
    expect(await filtern({ buyerOrderReference: "77" })).toEqual({ total: 0, ids: [] });
    for (const daneben of [{ externalSource: "scanner" }, { externalSource: "archiv", externalId: "3" }, { status: "gebucht" }])
      expect(await filtern({ buyerOrderReference: "PO-77", ...daneben }), JSON.stringify(daneben)).toEqual({ total: 0, ids: [] });
  });

  it("unsichtbare Formatzeichen fallen aus jeder Nummer, sichtbare bleiben; der Filter nimmt genau die sichtbaren an", async () => {
    // Anfang und Ende jedes Bereichs, als Zahl, damit eine Meldung das Zeichen nennt
    const unsichtbar = [
      0xad, 0x61c, 0x180e, 0x200b, 0x200f, 0x202a, 0x202e, 0x2060, 0x206f, 0xfeff, 0xfff9, 0xfffb, 0x1bca0, 0x1bca3, 0x1d173, 0x1d17a, 0xe0001, 0xe0020,
      0xe007f,
    ];
    // Arabische und syrische Zahl- und Abkürzungszeichen: auch Unicode Cf, aber gedruckt
    const sichtbar = [0x600, 0x605, 0x6dd, 0x70f, 0x8e2];
    const { id } = await hochladen(UBL("PO-77", ["LS-1"]), "r.xml");
    for (const code of [...unsichtbar, ...sichtbar]) {
      const name = `U+${code.toString(16)}`;
      const roh = `PO${String.fromCodePoint(code)}77`;
      const erwartet = unsichtbar.includes(code) ? "PO77" : roh;
      await sql`update documents set extraction = ${JSON.stringify({ buyerOrderReference: roh, despatchAdviceReference: roh })}::text::jsonb where id = ${id}`;
      expect(await belege.rechnungsReferenzen(id), name).toEqual({ buyerOrderReference: erwartet, despatchAdviceReference: erwartet });
      expect(schemas.documentQuerySchema.safeParse({ buyerOrderReference: roh }).success, name).toBe(erwartet === roh);
    }
  });

  it("stehen auch an der Neuerfassung nach dem Storno (#4121): Der Filter findet beide Belege, die aufeinander verweisen", async () => {
    const { id } = await hochladen(UBL("PO-77", ["LS-1"]), "r.xml");
    await belege.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Bürobedarf Beispiel e.K.",
        supplierUstId: "",
        invoiceNumber: "FREMD-1",
        documentDate: "2026-09-30",
        dueDate: null,
        category: "buero",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      }),
    );
    await belege.bookDocument(actor, id);
    await belege.cancelDocument(actor, id, {}, "2026-10-06");
    const neu = await belege.reenterDocument(actor, id);
    expect(await lesen(neu)).toMatchObject({ extractedBy: "xrechnung", replacesId: id, buyerOrderReference: "PO-77", despatchAdviceReference: "LS-1" });
    expect(await lesen(id)).toMatchObject({ replacedById: neu, buyerOrderReference: "PO-77", despatchAdviceReference: "LS-1" });
    const treffer = await filtern({ buyerOrderReference: "PO-77" });
    expect({ ...treffer, ids: treffer.ids.sort() }).toEqual({ total: 2, ids: [id, neu].sort() });
  }, 30_000);

  it("Grenze: Nach „Mit KI neu auslesen“ fehlen sie, auch wenn die KI dieselben Schlüssel nennt", async () => {
    const { id } = await hochladen(pdfWithXml(CII("urn:cen.eu:en16931:2017", "4500012345", "LS-0815")), "r.pdf");
    expect(await filtern({ buyerOrderReference: "4500012345" })).toEqual({ total: 1, ids: [id] });
    await (await belege.reextractQueued(actor, id)).work;
    expect(await lesen(id)).toMatchObject({ extractedBy: "ki", invoiceNumber: "KI-1", buyerOrderReference: "", despatchAdviceReference: "" });
    expect((await filtern({ buyerOrderReference: "4500012345" })).total).toBe(0);
  });

  it("eine Auslesung in unerwarteter Form bricht weder Einzelansicht noch Filter", async () => {
    const { id } = await hochladen(UBL("PO-77", ["LS-1"]), "r.xml");
    for (const form of [
      "null",
      "[]",
      '["buyerOrderReference"]',
      '"PO-77"',
      "77",
      "{}",
      '{"buyerOrderReference":null}',
      '{"BuyerOrderReference":"PO-77"}',
      null,
    ]) {
      await sql`update documents set extraction = ${form}::text::jsonb where id = ${id}`;
      expect(await send("GET", `/belege/${id}`), String(form)).toMatchObject({
        status: 200,
        json: { extractedBy: "xrechnung", buyerOrderReference: "", despatchAdviceReference: "" },
      });
      expect((await filtern({ buyerOrderReference: "PO-77" })).total, String(form)).toBe(0);
    }
  });
});
