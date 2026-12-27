import { DEFAULT_OPTIONS, dunningAmounts, type LetterheadOptions, orderRateAmounts, planSchedule } from "@haben/core";
import { dunningDraftPdfData, dunningPdfData, type DunningDocument } from "./dunning.ts";
import { TEXTS } from "./i18n.ts";
import { confirmationPdfData, deliveryNotePdfData } from "./order.ts";
import { asDraft, pdfData, templateInputs } from "./pdf.ts";
import { quotePdfData } from "./quote.ts";
import { gmbhSeller, publicBuyer, sampleBuyer, sampleDocument, sampleSeller } from "./samples.ts";
import type { InvoiceDocument, Letterhead } from "./types.ts";

/*
 * Beispieldaten für Belegvorlagen: decken jedes Feld des Feldvertrags ab (layout-schema.test.ts), dienen beim Hochladen
 * eines eigenen Layouts als Probe und lassen sich herunterladen. Nur Testdaten, keine echten Firmen.
 */

export interface LayoutBeispiel {
  name: string;
  art: "beleg" | "mahnung";
  data: object;
  /** Nur Rechnungen: Steuernummer und USt-IdNr. des Ausstellers, eine davon muss auf dem Blatt stehen (§ 14 Abs. 4 Nr. 2 UStG) */
  steuer?: string[];
  /** Die Pflichtangaben der GmbH stehen über Platzhalter in der Fußzeile (legal ist null): footer muss aufs Blatt (#1651) */
  legalImFuss?: boolean;
}

/** Ein weißes Pixel als PNG: steht für Logo und Briefpapier, wenn die Beispiele gesetzt werden */
export const BEISPIEL_PNG = new Uint8Array(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64"),
);

const optionen = (mehr: Partial<LetterheadOptions> = {}): LetterheadOptions => ({ ...DEFAULT_OPTIONS, ...mehr });

/** Mit Logo und Briefpapier, damit beide Dateinamen in den Daten stehen; die Bytes liefert erst der Aufrufer */
const briefkopf = (mehr: Partial<LetterheadOptions> = {}): Letterhead => ({
  logo: { data: BEISPIEL_PNG, format: "png" },
  background: { data: BEISPIEL_PNG, format: "png" },
  accent: "#1F6F5C",
  options: optionen(mehr),
});

const viele = Array.from({ length: 40 }, (_, i) => ({
  description: `Leistung ${i + 1}`,
  quantity: 1000,
  unit: "Std." as const,
  unitPrice: 9500,
  taxRate: (i % 4 === 0 ? 700 : 1900) as 700 | 1900,
}));

/**
 * Referenzen nach EN 16931, die Haben noch nicht erfasst (#688): als weitere Referenzen im Infoblock, so wie sie dann kommen.
 * Ein Layout muss jede Länge des Infoblocks vertragen; das Beispiel mit allen Referenzen hat damit 15 Zeilen.
 */
const WEITERE_REFERENZEN = [
  { group: "referenz" as const, label: "Vertrag", value: "RV-2026-17" },
  { group: "referenz" as const, label: "Projekt", value: "P-0815 Rathaus-Netz" },
  { group: "referenz" as const, label: "Ausschreibung / Los", value: "VG-2026-04 / Los 2" },
  { group: "referenz" as const, label: "Wareneingang", value: "WE-77812" },
  { group: "referenz" as const, label: "Abrechnungsobjekt", value: "Zähler 1ESY1160" },
  { group: "referenz" as const, label: "Buchungsreferenz", value: "KST 4711" },
];

const mitWeiterenReferenzen = <T extends { meta: object[] }>(daten: T): T => ({ ...daten, meta: [...daten.meta, ...WEITERE_REFERENZEN] });

/** Überschriften, ein Paket ohne Einzelpreise mit einer Textzeile (#1210) und seiner Zwischensumme (#2084) */
function paketMitGliederung() {
  const doc = sampleDocument({});
  return {
    ...doc,
    lines: doc.lines.map((line, i) =>
      i === 0
        ? { ...line, heading: "Paket", hidePrice: true, textAfter: "Abrechnung nach *Aufwand*:\n- Nachweis je Monat", subtotalAfter: true }
        : { ...line, heading: "Zusätzlich" },
    ),
  };
}

/**
 * Die Beispielrechnung als Muster für die Layoutauswahl (#2057): Briefkopf und Verkäufer liefert der Aufrufer
 * (Gestaltung und Firma des Nutzers), Käufer und Positionen bleiben Beispieldaten.
 */
export function musterRechnung(lh: Letterhead, seller: InvoiceDocument["seller"]): InvoiceDocument {
  return {
    ...sampleDocument({ intro: "Vielen *Dank* für Ihren Auftrag.", note: "Bitte _pünktlich_ zahlen.\n- Verwendungszweck: Rechnungsnummer" }),
    seller,
    skonto: [{ days: 7, percent: 200 }],
    lines: sampleDocument({}).lines.map((line, i) =>
      i === 0
        ? { ...line, itemNumber: "ET-1042", detail: "Konzeption und *Umsetzung*:\n- Entwurf\n- Abnahme" }
        : { ...line, discount: { kind: "prozent" as const, value: 1000 } },
    ),
    ...lh,
  };
}

/** Die Beispielmahnung als Muster für die Layoutauswahl (#2057): Briefkopf und Verkäufer liefert der Aufrufer. */
export function musterMahnung(lh: Letterhead, seller: DunningDocument["seller"]): DunningDocument {
  return {
    level: 2 as const,
    date: "2026-10-16",
    dueDate: "2026-10-26",
    seller,
    buyer: sampleBuyer,
    invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16", gross: 1_800_958 },
    payments: [
      { date: "2026-09-10", amount: 50_000, via: "bank" as const, text: "Teilzahlung", reversed: false },
      { date: "2026-09-11", amount: 10_000, via: "bar" as const, text: "Bareinnahme", reversed: false },
      { date: "2026-09-12", amount: 20_000, via: "bank" as const, text: "Aufgehobene Zuordnung", reversed: true },
    ],
    amounts: dunningAmounts({ open: 1_740_958, dueDate: "2026-09-16", date: "2026-10-16", fee: 5_000, flatFee: true, interestRate: 1_027 }),
    intro: "Sehr geehrte Damen und Herren,\nleider haben wir *keinen* Zahlungseingang erhalten für:\n1. Wartung\n2. Material",
    closing: "Sollten Sie bereits gezahlt haben, ist dieses Schreiben gegenstandslos.\n- Fragen beantworten wir gern.",
    ...lh,
  };
}

export function layoutBeispiele(): LayoutBeispiel[] {
  const kopf = briefkopf({ footerColumns: ["*{firma}*\nStraße: | {strasse}", "Steuernummer: | {steuernummer}"], footerAlignValues: true });
  const paymentLink = { vorlage: "https://paypal.me/mustermann/{betrag}{waehrung}", text: "Bezahlen per PayPal" };
  const rechnung = { ...musterRechnung(kopf, gmbhSeller), paymentLink };
  const brutto = { ...sampleDocument({ priceMode: "brutto", discount: { kind: "prozent", value: 1000 }, lines: viele }), ...briefkopf() };
  const fremd = {
    ...sampleDocument({}),
    currency: "USD",
    euroTax: { tax: 1757, taxes: [{ rate: 1900, tax: 1757 }], rate: "1 EUR = 1,0812 USD (USt-Umrechnungskurs 09/2026)" },
  };
  // Fantasiename mit dem Inhaber als Namenszusatz (#1361)
  const mitInhaber = { ...sampleSeller, name: "Lindenwerk Design", namenszusatz: "Inh. Erika Mustermann" };
  const klein = { ...sampleDocument({ taxTreatment: "kleinunternehmer" }), seller: mitInhaber };
  // Alle Angaben im Infoblock: Leistungszeitraum, Kundennummer, die Referenzen von heute, Leitweg-ID, USt-IdNr. des Kunden
  // und eine abweichende Lieferanschrift (#913)
  const referenzen = {
    ...sampleDocument({ buyer: { ...publicBuyer, kundennummer: "K-2041", ustId: "DE987654321" } }),
    serviceFrom: "2026-09-01",
    serviceTo: "2026-09-30",
    references: { buyerOrder: "4500012345", sellerOrder: "A-2026-117", despatchAdvice: "LS-2026-089" },
    deliveryAddress: { name: "Stadtwerke Musterstadt, Bauhof", strasse: "Werkstraße 12", plz: "12345", ort: "Musterstadt", land: "DE" },
  };
  const storno = sampleDocument({ kind: "storno" });
  // Platzhalter der Pflichtangaben in der eigenen Fußzeile: legal ist null (#1651); leere Zeilen am Anfang und in der Mitte (#2046)
  const mitPflichtangaben = briefkopf({
    footerColumns: [
      "\n{firma}\n\n{strasse}",
      "Sitz {sitz}\n{registergericht} {registernummer}\nGeschäftsführung {geschaeftsfuehrung}\n{rechtsform}\n{aufsichtsratsvorsitz}",
      "{steuernummer}",
    ],
    legalPosition: "zeile",
    footerAlign: "unten",
  });
  const totals = sampleDocument({}).totals;
  const angebot = {
    ...sampleDocument({}),
    validUntil: "2026-11-30",
    lines: sampleDocument({}).lines.map((line, i) => (i === 1 ? { ...line, kind: "optional" as const } : line)),
    paymentPlan: planSchedule([{ label: "Anzahlung", share: { kind: "rest" }, due: "Bei Auftrag" }], orderRateAmounts(totals, "netto"), "netto"),
    ...kopf,
  };
  const lieferschein = {
    reference: { kind: "rechnung" as const, number: "2026-034", issueDate: "2026-10-02" },
    deliveryDate: "2026-10-01",
    date: "2026-10-01",
    seller: sampleSeller,
    buyer: sampleBuyer,
    lines: sampleDocument({}).lines,
    note: "Ware *geprüft*",
    ...briefkopf(),
  };
  const mahnung = { ...musterMahnung(briefkopf(), gmbhSeller), paymentLink };
  // Markenprofil (#245): Marke, Website und Kontaktangaben des Profils, in der eigenen Fußzeile über {marke} und {website}
  const markenKopf = briefkopf({ footerColumns: ["{marke}\n{firma}\n{strasse}\n{plz} {ort}\n{website}", "{email}\n{telefon}", "Steuernummer {steuernummer}"] });
  const markenRechnung = {
    ...sampleDocument({}),
    seller: {
      ...sampleSeller,
      marke: "Mustermann Design",
      website: "www.mustermann-design.example",
      email: "hallo@mustermann-design.example",
      profil: { id: "8d0f6a4e-2c11-4c3e-9a55-3f1c2b7d9e01", name: "Design" },
    },
    ...markenKopf,
  };
  const beleg = (name: string, data: object, lh: Letterhead = {}): LayoutBeispiel => ({ name, art: "beleg", data: templateInputs(data, lh) });
  const steuer = { steuer: [sampleSeller.steuernummer, sampleSeller.ustId].filter((x): x is string => Boolean(x)) };
  const rechnungBeleg = (name: string, data: object, lh: Letterhead = {}): LayoutBeispiel => ({ ...beleg(name, data, lh), ...steuer });
  return [
    rechnungBeleg("Rechnung", pdfData(rechnung), kopf),
    rechnungBeleg("Rechnung als Entwurf", asDraft(pdfData(rechnung), TEXTS.de), kopf),
    rechnungBeleg("Rechnung mit Bruttopreisen, Rabatt und 40 Positionen", pdfData(brutto), briefkopf()),
    rechnungBeleg("Rechnung in Fremdwährung", pdfData(fremd)),
    rechnungBeleg("Rechnung als Kleinunternehmer", pdfData(klein)),
    rechnungBeleg("Rechnung mit Aufbewahrungshinweis", pdfData({ ...rechnung, propertyRetention: true }), kopf),
    rechnungBeleg("Rechnung einer Marke", pdfData(markenRechnung), markenKopf),
    rechnungBeleg("Stornorechnung", pdfData(storno)),
    rechnungBeleg("Rechnung mit Überschriften, Zwischensumme und Paketpreis", pdfData(paketMitGliederung())),
    {
      ...rechnungBeleg("Rechnung mit den Pflichtangaben der GmbH in der Fußzeile", pdfData({ ...rechnung, ...mitPflichtangaben }), mitPflichtangaben),
      legalImFuss: true,
    },
    rechnungBeleg("Rechnung mit allen Referenzen und Logo in der Mitte", mitWeiterenReferenzen(pdfData(referenzen)), briefkopf({ logoPosition: "mitte" })),
    beleg("Angebot", quotePdfData(angebot), kopf),
    beleg("Auftragsbestätigung", confirmationPdfData(angebot, "2026-10-05"), kopf),
    beleg("Lieferschein", deliveryNotePdfData(lieferschein), briefkopf()),
    beleg("Lieferschein mit eigenen Rändern neben dem Briefpapier", deliveryNotePdfData(lieferschein), briefkopf({ backgroundMarginRight: 55 })),
    { name: "Mahnung", art: "mahnung", data: templateInputs(dunningPdfData(mahnung), briefkopf()) },
    { name: "Mahnung als Entwurf", art: "mahnung", data: templateInputs(dunningDraftPdfData({ ...mahnung, seller: mitInhaber }), briefkopf()) },
  ];
}
