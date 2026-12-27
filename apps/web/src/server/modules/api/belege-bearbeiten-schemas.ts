import {
  ASSET_KIND_KEYS,
  ASSET_METHOD_KEYS,
  CURRENCY_CODE,
  CUSTOM_RATE_MAX,
  EXPENSE_CATEGORY_KEYS,
  MAX_BELEG_POSITIONEN,
  SELF_ASSESSED_TAX_KEYS,
  VOLLER_ABZUG,
  inBasisPoints,
  inCents,
} from "@haben/core";
import { z } from "zod";
import { documentSchema } from "./belege-schemas.ts";
import { CENTS, isoDate, requestSchemas, responseSchemas } from "./schemas.ts";

/*
 * Schemas für Ändern, Vorschau und Buchen eines Belegs (#439). Die Grenzen sind die der Eingabe in Haben
 * (documentInputSchema); die prüft das Speichern noch einmal.
 */

const satz = inBasisPoints(z.number().int().min(0).max(CUSTOM_RATE_MAX)).describe("Steuersatz in Basispunkten, 1900 = 19 %");
const betrag = inCents(z.number().int().min(-100_000_000_00).max(100_000_000_00));
const anteil = inBasisPoints(z.number().int().min(0).max(VOLLER_ABZUG));

const VERSION_BESCHREIBUNG =
  "version aus GET /belege/{id}: Hat sich der Beleg seither geändert, in Haben oder über die API, lehnt Haben mit 409 ab und schreibt nichts";

/** Eine Position wie im Formular: Kategorie, Beschreibung, Satz und Netto */
const zeile = z
  .object({
    category: z.enum(EXPENSE_CATEGORY_KEYS).nullable().describe("Kategorie, z. B. software; null, solange nicht zugeordnet (dann nicht buchbar)"),
    description: z.string().trim().max(200).default("").describe("Freie Beschreibung der Position"),
    taxRate: satz,
    net: betrag.describe(`Netto in der Währung des Belegs, bei Fremdwährung also nicht in Euro (dann mit currency); ${CENTS}`),
    assetNumber: z
      .number()
      .int()
      .min(1)
      .max(MAX_BELEG_POSITIONEN)
      .nullable()
      .optional()
      .describe("Nur bei der Kategorie anlage: Anlage, zu der die Position gehört, 1 = asset, ab 2 furtherAssets; ohne Angabe die erste"),
  })
  .strict();

/** Angaben zu einer Anlage, die beim Buchen entsteht */
const anlage = z
  .object({
    name: z.string().trim().min(1, "Bezeichnung der Anlage fehlt").max(200),
    kind: z.enum(ASSET_KIND_KEYS),
    method: z.enum(ASSET_METHOD_KEYS),
    usefulLifeMonths: z.number().int().min(1).max(600).nullable(),
  })
  .strict();

/** Je Satz die Steuer laut Rechnung und der abziehbare Anteil */
const satzangabe = z
  .object({
    taxRate: satz,
    tax: betrag
      .optional()
      .describe(
        `Steuer laut Rechnung für den Satz in der Währung des Belegs (bei Fremdwährung mit currency); ohne Angabe rechnet Haben sie mit lines aus dem Netto der Positionen, ohne lines bleibt die gespeicherte. Mit reverseCharge rechnet Haben sie immer selbst und lehnt eine andere ab; ${CENTS}`,
      ),
    vorsteuerAnteil: anteil.nullable().optional().describe("Abziehbarer Anteil des Satzes; null erbt den Anteil des Belegs"),
  })
  .strict();

export const documentPatchSchema = z
  .object({
    version: z.string().min(1).max(40).describe(VERSION_BESCHREIBUNG),
    supplierName: z.string().trim().max(200).optional(),
    supplierUstId: z.string().trim().max(20).optional(),
    supplierContactId: z.uuid().nullable().optional().describe("Lieferant aus den Kontakten; null löst die Verknüpfung"),
    invoiceNumber: z.string().trim().max(100).optional(),
    documentDate: isoDate.nullable().optional().describe("Belegdatum"),
    dueDate: isoDate.nullable().optional(),
    serviceFrom: isoDate.nullable().optional().describe("Beginn des Leistungszeitraums"),
    serviceTo: isoDate.nullable().optional().describe("Ende des Leistungszeitraums"),
    payment: z.enum(["bank", "privat", "kasse"]).optional().describe("Bezahlt über die Bank, privat oder bar aus der Kasse"),
    paidAt: isoDate
      .nullable()
      .optional()
      .describe(
        "„Bezahlt am“, nur bei payment privat: nicht vor dem Belegdatum und nicht in der Zukunft; null = Belegdatum. Fällt mit einem anderen Zahlweg weg",
      ),
    reverseCharge: z
      .enum(SELF_ASSESSED_TAX_KEYS)
      .nullable()
      .optional()
      .describe(
        "Steuer schuldest du selbst (§ 13b UStG: eu, drittland, bau; ig_erwerb); null ohne. Der Wechsel zwischen mit und ohne ändert den Zahlbetrag und geht nur zusammen mit lines",
      ),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(CURRENCY_CODE, "Währung als dreistelliger Code, z. B. USD")
      .optional()
      .describe(
        "Währung des Belegs. An einem Beleg in Fremdwährung Pflicht neben lines oder einer Steuer in amounts, denn diese Beträge gelten darin. Ein Wechsel geht nur zusammen mit lines, außer der Beleg hat noch keine Beträge. Den Kurs ermittelt Haben: USt-Umrechnungskurs des Monats; ein in Haben eingetragener eigener bleibt, außer beim Wechsel",
      ),
    vorsteuerAnteil: anteil.nullable().optional().describe("Abziehbarer Anteil am ganzen Beleg in Basispunkten; null = Vorgabe aus den Firmendaten"),
    erstattetBezahltes: z
      .boolean()
      .optional()
      .describe(
        "Nur an einer Gutschrift über die Bank: Sie erstattet bereits Bezahltes (§ 17 UStG). Ohne Angabe bleibt der Wert, solange er gilt, sonst fällt er weg wie im Formular",
      ),
    teilleistungen13b: z
      .boolean()
      .optional()
      .describe(
        "Nur in Euro und bei reverseCharge eu mit Leistungszeitraum über mehrere Monate: Teilleistungen je Monat. Ohne Angabe bleibt der Wert, solange er gilt, sonst fällt er weg wie im Formular",
      ),
    note: z.string().max(2000).optional(),
    statedGross: betrag
      .nullable()
      .optional()
      .describe(`Gesamt laut Beleg in der Währung des Belegs, nur zum Abgleich mit den Positionen vor dem Buchen; null ohne; ${CENTS}`),
    asset: anlage.nullable().optional().describe("Nur bei der Kategorie anlage: Bezeichnung, Art, Abschreibung und Nutzungsdauer"),
    furtherAssets: z
      .array(anlage)
      .max(MAX_BELEG_POSITIONEN - 1)
      .optional()
      .describe(
        "Weitere Anlagen desselben Belegs, Nummer 2 aufwärts; assetNumber in lines ordnet ihnen Positionen zu, zum Buchen braucht jede mindestens eine",
      ),
    lines: z
      .array(zeile)
      .min(1)
      .max(MAX_BELEG_POSITIONEN)
      .optional()
      .describe(
        "Ersetzt alle Positionen. Nicht, solange eine Position eine Kostenstelle, ein eigenes Konto oder einen Privatanteil mit Bezug hat; das bleibt in Haben",
      ),
    amounts: z
      .array(satzangabe)
      .max(4)
      .refine((rows) => new Set(rows.map((r) => r.taxRate)).size === rows.length, "Jeder Steuersatz nur einmal")
      .optional()
      .describe("Je Satz der Positionen die Steuer laut Rechnung und der abziehbare Anteil"),
    verworfeneSaetze: z
      .array(satz)
      .max(8)
      .optional()
      .describe("Von der Auslesung gelesene Sätze ohne Position, die nicht gelten („Satz falsch ausgelesen“); sonst hält das Buchen an"),
  })
  .strict()
  .refine((d) => !d.serviceFrom || !d.serviceTo || d.serviceFrom <= d.serviceTo, { message: "Leistungszeitraum endet vor seinem Beginn", path: ["serviceTo"] })
  .register(requestSchemas, { id: "DocumentPatch" });

export const documentBookSchema = z
  .object({
    version: z.string().min(1).max(40).describe(VERSION_BESCHREIBUNG),
    gbrPartnerNumber: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Nur in der GbR, wenn die Buchung ein Privatkonto berührt: die Nummer des Gesellschafters wie in Haben; fehlt sie dann, kommt 422"),
    duplicateConfirmed: z
      .boolean()
      .optional()
      .describe("Gibt es vom selben Lieferanten einen Beleg mit derselben Rechnungsnummer (duplicates in der Vorschau), bucht Haben nur mit true; sonst 409"),
  })
  .strict()
  .register(requestSchemas, { id: "DocumentBook" });

export const documentBookedSchema = documentSchema
  .extend({
    bookedNow: z
      .boolean()
      .describe("true: mit diesem Aufruf gebucht oder zum Buchen freigegeben (status wartend); false: war mit diesem Stand schon gebucht oder freigegeben"),
  })
  .register(responseSchemas, { id: "DocumentBooked" });

export const documentBookingPreviewSchema = z
  .object({
    version: z.string().describe("Version des Belegs, zu der die Vorschau gehört; damit bucht POST /belege/{id}/buchen den Beleg in diesem Stand"),
    problem: z
      .string()
      .nullable()
      .describe(
        "Warum es keine Vorschau gibt; dann ist entries leer: Der Beleg lässt sich so nicht buchen, der Kurs einer Fremdwährung fehlt noch, oder er hat einen Durchschnittssatz § 24 und die Vorschau steht nur in Haben",
      ),
    chartOfAccounts: z.enum(["SKR03", "SKR04"]).nullable().describe("Kontenrahmen der Konten in entries"),
    entries: z.array(
      z.object({
        date: isoDate.describe("Buchungstag"),
        type: z.enum(["document", "payment"]).describe("document: der Beleg; payment: die getrennte Zahlung eines bar oder privat bezahlten Belegs"),
        lines: z.array(
          z.object({
            account: z.string().describe("Konto im Kontenrahmen des Buchungsjahrs"),
            name: z.string(),
            debit: inCents(z.number().int()).describe(`Soll; ${CENTS}`),
            credit: inCents(z.number().int()).describe(`Haben; ${CENTS}`),
          }),
        ),
      }),
    ),
    hospitalityNotice: z
      .string()
      .nullable()
      .describe("Was zu einer Bewirtung von Geschäftspartnern noch fehlt oder nicht bestätigt ist (Anlass, Teilnehmer, Ort, Tag); hält das Buchen nicht auf"),
    hint: z.string().nullable().describe("Was nach dem Buchen noch folgt, etwa die Freigabe der Vorsteuer im Monat der Ausführung"),
    duplicates: z
      .array(
        z.object({
          id: z.uuid(),
          invoiceNumber: z.string(),
          supplierName: z.string(),
          documentDate: isoDate.nullable(),
          gross: inCents(z.number().int()).describe(`Brutto in Euro; ${CENTS}`),
          booked: z.boolean(),
        }),
      )
      .describe(
        "Mögliche Dubletten wie im Buchungsdialog: andere Belege desselben Lieferanten mit derselben Rechnungsnummer; dann bucht Haben nur mit duplicateConfirmed",
      ),
  })
  .register(responseSchemas, { id: "DocumentBookingPreview" });
