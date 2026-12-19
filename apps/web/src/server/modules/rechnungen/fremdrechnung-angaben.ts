import { TAX_TREATMENT_KEYS, TAX_TREATMENTS } from "@haben/core";
import { z } from "zod";
import type { ForeignInvoiceProposal } from "./fremdrechnung.ts";
import { fremdNummerSchema } from "./fremdsystem.ts";
import { fremdReferenzAngaben, referenzenMitAngaben } from "./fremdrechnung-referenzen.ts";

/*
 * Angaben, die ein Fremdsystem mit einer Ausgangsrechnung über die REST-API mitschickt (#297). Sie füllen das Formular zum
 * Übernehmen vor; gebucht wird erst, wenn der Nutzer es bestätigt, mit denselben Prüfungen wie beim Upload. Steckt in der Datei
 * eine E-Rechnung, gilt sie, und jede Abweichung der Angaben steht als Hinweis da (#104). Ein Storno kommt nur aus der
 * E-Rechnung, ohne Angaben.
 */

const cents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Anschrift des Kunden, wie sie der Beleg oder die REST-API nennt; für den Dialog „Neuen Kunden anlegen“ (#2584) */
export const fremderKundeSchema = z.strictObject({
  name: z.string().optional(),
  ustId: z.string().optional(),
  strasse: z.string().optional(),
  plz: z.string().optional(),
  ort: z.string().optional(),
  land: z.string().optional(),
  email: z.string().optional(),
});

export type FremderKunde = z.output<typeof fremderKundeSchema>;

/** Dieselben Felder wie im Formular zum Übernehmen, alle optional; Befreiungsvorschrift und Leistungsort wählt der Nutzer */
export const foreignInvoiceAngabenSchema = z.strictObject({
  number: fremdNummerSchema.optional().describe("Rechnungsnummer im Fremdsystem; sie bleibt unverändert"),
  issueDate: z.iso.date().optional().describe("Rechnungsdatum"),
  dueDate: z.iso.date().optional().describe("Fällig am"),
  art: z
    .enum(["rechnung", "gutschrift"])
    .optional()
    .describe("Belegart: Gutschrift, wenn der Kunde sie ausgestellt hat (Gutschriftverfahren, EN 16931 Typ 389)"),
  serviceFrom: z.iso.date().nullable().optional().describe("Leistung von, wenn die Leistung in einem anderen Monat liegt als das Rechnungsdatum"),
  serviceTo: z.iso.date().nullable().optional().describe("Leistung bis"),
  contactId: z
    .uuid()
    .optional()
    .describe(
      "Kunde in Haben (GET /kontakte). Ein Sammelkontakt (isSammelkontakt) gilt bei „Alle eindeutigen übernehmen“ als Kunde, wenn der Käufer auf der E-Rechnung keine USt-IdNr. nennt; sonst muss der Kontakt zum Käufer passen",
    ),
  buyerContact: fremderKundeSchema
    .optional()
    .describe("Anschrift des Kunden für „Neuen Kunden anlegen“, bei einer Gutschrift die des Ausstellers; unbekannte Felder ergänzt der Nutzer"),
  taxTreatment: z.enum(TAX_TREATMENT_KEYS).optional().describe("Umsatzsteuer-Behandlung wie bei Rechnungsentwürfen"),
  taxes: z
    .array(
      z.strictObject({
        rate: z.union([z.literal(0), z.literal(700), z.literal(1900)]).describe("Steuersatz in Basispunkten"),
        net: cents.describe("Netto in Cent"),
        tax: cents.describe("Umsatzsteuer in Cent"),
      }),
    )
    .min(1)
    .max(3)
    .refine((taxes) => new Set(taxes.map((t) => t.rate)).size === taxes.length, "Jeden Steuersatz bitte nur einmal nennen.")
    .optional()
    .describe("Netto und Steuer je Steuersatz, wie auf der Rechnung ausgewiesen, jeden Satz einmal"),
  assetDisposal: z.boolean().optional().describe("Verkauf aus dem Anlagevermögen: Der Erlös zählt in der EÜR in Zeile 19"),
  ...fremdReferenzAngaben,
});

export type ForeignInvoiceAngaben = z.output<typeof foreignInvoiceAngabenSchema>;

/** Ohne lesbare E-Rechnung bittet der Vorschlag um Handeingabe; mit Angaben stehen die schon da */
const VON_HAND = "; die Angaben bitte von Hand eintragen.";
const ANGABEN_VORBELEGT = "; die Angaben sind vorbelegt, bitte prüfen.";

const datum = (iso: string) => iso.split("-").reverse().join(".");
const gilt = (feld: string, api: string, xml: string) =>
  `Die REST-API nennt ${feld} ${api}, die E-Rechnung ${xml}; vorgeschlagen ist der Wert aus der E-Rechnung.`;

type Taxes = ForeignInvoiceProposal["taxes"];
const sortiert = (t: Taxes) => [...t].sort((x, y) => x.rate - y.rate || x.net - y.net || x.tax - y.tax);
/** Dieselben Zeilen je Satz, unabhängig von der Reihenfolge; ein doppelter Satz gleicht keinen anderen aus */
const gleicheSteuer = (a: Taxes, b: Taxes) => {
  const [x, y] = [sortiert(a), sortiert(b)];
  return x.length === y.length && x.every((t, i) => t.rate === y[i]!.rate && t.net === y[i]!.net && t.tax === y[i]!.tax);
};

const zeitraum = (von: string | null | undefined, bis: string | null | undefined) => `${von ? datum(von) : "–"} bis ${bis ? datum(bis) : "–"}`;

/** Was an den Angaben von der E-Rechnung abweicht, als Hinweise; die E-Rechnung bleibt der Vorschlag */
function abweichungen(xml: ForeignInvoiceProposal, angaben: ForeignInvoiceAngaben, ohneFaelligkeit: boolean): string[] {
  const hinweise: string[] = [];
  if (angaben.number !== undefined && angaben.number !== xml.number) hinweise.push(gilt("Nummer", angaben.number, xml.number));
  if (angaben.issueDate !== undefined && angaben.issueDate !== xml.issueDate)
    hinweise.push(gilt("Rechnungsdatum", datum(angaben.issueDate), datum(xml.issueDate)));
  if (!ohneFaelligkeit && angaben.dueDate !== undefined && angaben.dueDate !== xml.dueDate)
    hinweise.push(gilt("Fälligkeit", datum(angaben.dueDate), datum(xml.dueDate)));
  const mitZeitraum = xml.serviceFrom !== null || xml.serviceTo !== null;
  const zeitraumAngaben = angaben.serviceFrom !== undefined || angaben.serviceTo !== undefined;
  if (mitZeitraum && zeitraumAngaben && (angaben.serviceFrom !== xml.serviceFrom || angaben.serviceTo !== xml.serviceTo))
    hinweise.push(gilt("Leistungszeitraum", zeitraum(angaben.serviceFrom, angaben.serviceTo), zeitraum(xml.serviceFrom, xml.serviceTo)));
  if (angaben.taxTreatment !== undefined && angaben.taxTreatment !== xml.taxTreatment)
    hinweise.push(gilt("Steuerbehandlung", `„${TAX_TREATMENTS[angaben.taxTreatment].kurz}“`, `„${TAX_TREATMENTS[xml.taxTreatment].kurz}“`));
  if (angaben.taxes !== undefined && !gleicheSteuer(angaben.taxes, xml.taxes))
    hinweise.push("Die REST-API nennt andere Beträge je Steuersatz als die E-Rechnung; vorgeschlagen sind die Werte aus der E-Rechnung.");
  if (angaben.contactId !== undefined && xml.contactId !== null && angaben.contactId !== xml.contactId)
    hinweise.push("Die REST-API nennt einen anderen Kunden als den, der zur E-Rechnung passt; vorgeschlagen ist der zur E-Rechnung.");
  return hinweise;
}

/**
 * Der Vorschlag zum Übernehmen mit den Angaben aus der API: ohne E-Rechnung vorgefüllt, mit E-Rechnung gilt die Datei, und
 * Abweichungen stehen als Hinweise da. Was die E-Rechnung nicht nennt, füllen die Angaben: Bestell-, Auftragsnummer und
 * Verwendungszweck (#2554), die Fälligkeit (BT-9 ist nach EN 16931 optional; `ohneFaelligkeit`: Haben hat sie nur
 * errechnet), den Leistungszeitraum (BT-72, BG-14), bei Soll entscheidend für den Monat der Steuer (§ 13 Abs. 1 Nr. 1 a
 * UStG), den Kunden, wenn keiner zur Datei passt, und den Verkauf aus dem Anlagevermögen (#2873).
 */
export function mitAngaben(
  proposal: ForeignInvoiceProposal,
  angaben: ForeignInvoiceAngaben | null,
  { ohneFaelligkeit = false }: { ohneFaelligkeit?: boolean } = {},
): ForeignInvoiceProposal {
  if (!angaben || proposal.cancels) return proposal;
  if (proposal.from !== null) {
    const ohneZeitraum = proposal.serviceFrom === null && proposal.serviceTo === null;
    const { referenzen, hinweise } = referenzenMitAngaben(proposal, angaben);
    return {
      ...proposal,
      ...referenzen,
      dueDate: ohneFaelligkeit ? (angaben.dueDate ?? proposal.dueDate) : proposal.dueDate,
      serviceFrom: ohneZeitraum ? (angaben.serviceFrom ?? null) : proposal.serviceFrom,
      serviceTo: ohneZeitraum ? (angaben.serviceTo ?? null) : proposal.serviceTo,
      contactId: proposal.contactId ?? angaben.contactId ?? null,
      assetDisposal: angaben.assetDisposal ?? proposal.assetDisposal,
      // Eine E-Rechnung nennt keine Anschrift (BT-44/BT-48); die Angaben ergänzen sie für den Dialog
      buyerContact: proposal.buyerContact || angaben.buyerContact ? { ...proposal.buyerContact, ...angaben.buyerContact } : null,
      warnings: [...proposal.warnings, ...abweichungen(proposal, angaben, ohneFaelligkeit), ...hinweise],
    };
  }
  return {
    ...proposal,
    ...Object.fromEntries(Object.entries(angaben).filter(([, value]) => value !== undefined)),
    // Der Name am Kundenfeld kommt aus der Anschrift der Angaben; ein eigenes Feld dafür gibt es nicht
    buyerName: angaben.buyerContact?.name ?? proposal.buyerName,
    warnings: proposal.warnings.map((w) => (w.endsWith(VON_HAND) ? w.slice(0, -VON_HAND.length) + ANGABEN_VORBELEGT : w)),
  };
}
