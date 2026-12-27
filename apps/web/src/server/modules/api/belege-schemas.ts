import { ASSET_KIND_KEYS, ASSET_METHOD_KEYS, EXCHANGE_RATE_SOURCE_KEYS, inBasisPoints, inCents, SELF_ASSESSED_TAX_KEYS } from "@haben/core";
import { z } from "zod";
import { documentReferenceSchema, RECHNUNGSREFERENZ_LAENGE, RECHNUNGSREFERENZ_ZEICHEN } from "../belege/index.ts";
import { kennungAngabe } from "../kostenstellen/index.ts";
import { MAX_DOCUMENT_MB } from "./http.ts";
import { documentTaxShape } from "./document-tax-schema.ts";
import { CENTS, isoDate, page, pageQuery, requestSchemas, responseSchemas, timestamp } from "./schemas.ts";

/* Schemas der REST-API für Belege: Upload, Liste und Detail. Gemeinsame Bausteine kommen aus schemas.ts. */

/** Formate wie beim Upload unter Belege; Haben erkennt sie am Inhalt, nicht am Namen oder am angegebenen Typ */
export const DOCUMENT_MEDIA_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "application/xml", "text/xml"] as const;

/** Rund 40 dicht beschriebene Seiten; ein Beleg hat selten mehr als eine, und der Text bleibt weit unter der Grenze des Suchindex */
const MAX_OCR_TEXT_CHARS = 100_000;

const kostenstelle = (dimension: "KOST1" | "KOST2") =>
  kennungAngabe(
    `Kennung einer Kostenstelle in ${dimension}, z. B. KFZ_A, Groß- und Kleinschreibung zählt; belegt alle betrieblichen Positionen vor. Unbekannt oder archiviert: 422; leer: keine`,
  );

/**
 * Neuer Beleg als multipart/form-data. Lieferant, Nummer, Datum und Beträge nimmt die API bewusst nicht an: Sie kommen
 * wie beim Upload in Haben aus der E-Rechnung oder der KI-Auslesung, die sie sonst überschriebe, und geprüft wird in Haben.
 */
export const documentUploadSchema = z
  .object({
    datei: z
      .file()
      .optional()
      .describe(
        `Der Beleg: PDF, JPEG, PNG, WebP, HEIC oder E-Rechnungs-XML (XRechnung, ZUGFeRD), höchstens ${MAX_DOCUMENT_MB} MB; statt dessen auch im Feld file`,
      ),
    // Paperless-ngx hängt die Datei in seiner Webhook-Aktion fest unter „file“ an (#104); eine Datei je Anfrage
    file: z.file().optional().describe("Wie datei, für Werkzeuge mit festem Feldnamen wie die Webhook-Aktion von Paperless-ngx; nur eines von beiden"),
    dateiname: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe(
        "Anzeigename des Belegs, wenn die Quelle ihn kennt und die Datei unter einem festen Namen schickt, etwa die Webhook-Aktion von Paperless-ngx mit „document.pdf“ (#1904); ohne Endung ergänzt Haben die des erkannten Dateityps, leer gilt der Name aus dem Upload",
      ),
    note: z.string().max(2000).optional().describe("Notiz am Beleg, z. B. woher er kommt"),
    ocrText: z
      .string()
      .max(MAX_OCR_TEXT_CHARS)
      .optional()
      .describe(
        "Text aus der Texterkennung des Archivs, für Scans ohne Textebene und Fotos: Er geht in die KI-Auslesung (nicht mit Anthropic, das die Datei selbst liest) und in die Suche. Text und E-Rechnungsdaten der Datei gehen vor; an einem vorhandenen Beleg ändert er nichts",
      ),
    kost1: kostenstelle("KOST1"),
    kost2: kostenstelle("KOST2"),
    externalSource: documentReferenceSchema.shape.externalSource
      .optional()
      .describe("Quelle des Belegs, z. B. archiv, scanner oder mail; nur zusammen mit externalId"),
    externalId: documentReferenceSchema.shape.externalId.optional().describe("Kennung des Dokuments in der Quelle; mit externalSource eindeutig"),
  })
  .strict()
  .refine((d) => d.datei !== undefined || d.file !== undefined, { message: "Die Datei fehlt: bitte im Feld datei (oder file) mitschicken.", path: ["datei"] })
  .refine((d) => d.datei === undefined || d.file === undefined, {
    message: "Eine Datei je Anfrage: bitte im Feld datei oder file, nicht beide.",
    path: ["file"],
  })
  .refine((d) => (d.externalSource === undefined) === (d.externalId === undefined), {
    message: "externalSource und externalId nur zusammen angeben",
    path: ["externalId"],
  })
  .register(requestSchemas, { id: "DocumentUpload" });

const documentSummaryShape = {
  id: z.uuid(),
  filename: z.string().describe("Anzeigename des Belegs, aus dem Upload oder dem Feld dateiname"),
  mimeType: z.string().describe("Erkannter Dateityp"),
  sha256: z
    .string()
    .describe(
      "SHA-256 der Datei (hex); erkennt eine schon geladene Datei. Keine Kennung: Eine Neuerfassung und Belege aus einem Dauerbeleg können dieselbe Datei haben",
    ),
  status: z
    .enum(["neu", "gebucht", "wartend"])
    .describe(
      "neu = ungebucht („Zu prüfen“, oder eine Vorlagegrundlage laut abgelegtAm/inVorlage); gebucht = geprüft, gebucht und unveränderlich; wartend = zum Buchen freigegeben, der USt-Umrechnungskurs des Monats fehlt: Haben versucht die Buchung bei Kursübernahme; wird sie abgelehnt, ist der Beleg erneut zu prüfen",
    ),
  abgelegtAm: timestamp
    .nullable()
    .describe(
      "Abgelegt am (#3298), als kein Buchungsbeleg oder weil die Datei als Ausgangsrechnung übernommen ist; status bleibt neu; null, solange nicht abgelegt",
    ),
  abgelegtGrund: z
    .string()
    .nullable()
    .describe(
      "Grund der Ablage: kein_buchungsbeleg mit optionalem Freitext; gutschrift oder ausgangsrechnung, wenn dieselbe Datei als Gutschrift oder eigene Rechnung übernommen ist; null ohne Ablage",
    ),
  inVorlage: z
    .boolean()
    .describe(
      "In eine Vorlage übernommen (#3298): angekündigter Abschlag oder „Kein Beleg?“ (Vertrag) an einem Dauerbeleg mit derselben Datei; dann nicht buchbar",
    ),
  booked: z.boolean().describe("Ob der Beleg gebucht ist"),
  extractionStatus: z
    .enum(["keine", "wartet", "laeuft", "fertig", "fehler"])
    .describe(
      "Auslesung der Felder: keine, wartet (in der Warteschlange der KI-Auslesung), läuft (KI im Hintergrund), fertig oder fehler (dann in Haben von Hand)",
    ),
  supplierName: z.string().describe("Lieferant, leer bis ausgelesen oder eingetragen"),
  invoiceNumber: z.string(),
  documentDate: isoDate.nullable().describe("Belegdatum"),
  category: z.string().nullable().describe("Kategorie der Ausgabe, z. B. software; null bei mehreren Kategorien (siehe lines in der Einzelansicht)"),
  currency: z.string().describe("Währung des Belegs als dreistelliger Code"),
  gross: inCents(z.number().int()).describe(`Brutto in Euro, bei Fremdwährung 0, solange der Kurs fehlt; ${CENTS}`),
  externalSource: z.string().nullable(),
  externalId: z.string().nullable(),
  uploadedAt: timestamp,
  bookedAt: timestamp.nullable().describe("Zeitpunkt des Buchens"),
  cancelledOn: isoDate
    .nullable()
    .describe(
      "Storniert: Datum der Gegenbuchung, die die Buchung aufhebt (im noch nicht gemeldeten Zeitraum der Belegbuchung deren Datum, sonst der Tag des Stornos); der Beleg bleibt gebucht und unveränderlich",
    ),
  url: z.url().describe("Seite des Belegs in Haben"),
};

export const documentSummarySchema = z.object(documentSummaryShape).register(responseSchemas, { id: "DocumentSummary" });
export const documentListSchema = page(documentSummarySchema).register(responseSchemas, { id: "DocumentList" });

const NUR_E_RECHNUNG = `nur lesend, höchstens die ersten ${RECHNUNGSREFERENZ_LAENGE} Zeichen; leer = nicht bekannt`;

const documentAsset = z.object({
  name: z.string(),
  kind: z.enum(ASSET_KIND_KEYS),
  method: z.enum(ASSET_METHOD_KEYS),
  usefulLifeMonths: z.number().int().nullable(),
});

export const documentSchema = z
  .object({
    ...documentSummaryShape,
    size: z.number().int().describe("Größe in Bytes"),
    extractedBy: z.enum(["zugferd", "xrechnung", "ki", "manuell"]).nullable().describe("Woher die Felder stammen"),
    extractionError: z.string().nullable().describe("Hinweis oder Fehler der Auslesung"),
    supplierUstId: z.string(),
    supplierContactId: z.uuid().nullable().describe("Lieferant aus den Kontakten (GET /kontakte/{id}); null = frei eingetragen"),
    buyerOrderReference: z.string().describe(`Bestellnummer aus der E-Rechnung (BT-13), ${NUR_E_RECHNUNG}`),
    despatchAdviceReference: z.string().describe(`Lieferscheinnummer aus der E-Rechnung (BT-16), ${NUR_E_RECHNUNG}`),
    dueDate: isoDate.nullable(),
    serviceFrom: isoDate.nullable().describe("Beginn des Leistungszeitraums laut Beleg"),
    serviceTo: isoDate.nullable().describe("Ende des Leistungszeitraums laut Beleg; „ausgeführt am“ ist der letzte Tag"),
    payment: z.enum(["bank", "privat", "kasse"]),
    paidAt: isoDate.nullable().describe("„Bezahlt am“ bei payment privat; null = Belegdatum"),
    reverseCharge: z
      .enum(SELF_ASSESSED_TAX_KEYS)
      .nullable()
      .describe("Steuer schuldest du selbst: eu, drittland oder bau nach § 13b UStG, ig_erwerb beim innergemeinschaftlichen Erwerb; null ohne"),
    erstattetBezahltes: z.boolean().describe("Gutschrift über die Bank, die bereits Bezahltes erstattet (§ 17 UStG)"),
    teilleistungen13b: z.boolean().describe("Bei § 13b für eine EU-Leistung: Teilleistungen je Monat des Leistungszeitraums"),
    note: z.string(),
    statedGross: inCents(z.number().int())
      .nullable()
      .describe(`Gesamt laut Beleg in Belegwährung, nur zum Abgleich mit den Positionen; null ohne Abgleich; ${CENTS}`),
    exchangeRate: z
      .string()
      .nullable()
      .describe("Bei Fremdwährung 1 EUR = Kurs, z. B. 1.0812; null in Euro und solange der Kurs fehlt, dann sind alle Beträge in Euro 0"),
    exchangeRateSource: z
      .enum(EXCHANGE_RATE_SOURCE_KEYS)
      .nullable()
      .describe(
        "Woher der Kurs stammt: ust = USt-Umrechnungskurs des BMF, ust_vorlaeufig = von Hand eingetragener Monatskurs, tageskurs = Tageskurs mit Genehmigung, manuell = eigener Kurs am Beleg",
      ),
    exchangeRateDate: isoDate.nullable().describe("Tag des Kurses; beim USt-Umrechnungskurs der erste Tag seines Monats"),
    net: inCents(z.number().int()).describe(`Netto in Euro; ${CENTS}`),
    tax: inCents(z.number().int()).describe(`Steuer in Euro; ${CENTS}`),
    ...documentTaxShape,
    lines: z
      .array(
        z.object({
          category: z
            .string()
            .nullable()
            .describe("Kategorie der Position, z. B. software; privatentnahme für einen Privatanteil; null, solange nicht zugeordnet"),
          description: z.string().describe("Freie Beschreibung der Position; leer ohne"),
          ownAccountId: z.uuid().nullable().describe("Eigenes Sachkonto der Kategorie; null = das Konto der Kategorie"),
          costCenters: z
            .object({ kost1: z.string().nullable(), kost2: z.string().nullable() })
            .describe("Kostenstellen (Kennungen) der Position; null ohne Zuordnung, immer an einem Privatanteil"),
          taxRate: inBasisPoints(z.number().int()).describe("Steuersatz in Basispunkten, 1900 = 19 %"),
          net: inCents(z.number().int()).describe(`Netto in Euro; ${CENTS}`),
          tax: inCents(z.number().int()).describe(`Anteil an der Steuer des Satzes in Euro; ${CENTS}`),
          originalNet: inCents(z.number().int()).nullable().describe("Netto laut Beleg in currency; null bei Belegen in Euro"),
          vorsteuerAnteil: inBasisPoints(z.number().int().min(0).max(10_000))
            .nullable()
            .describe(
              "Abziehbarer Anteil der Position in Basispunkten, beim Buchen festgehalten (bei Positionen in mehreren Betrieben 0 oder 10000); null im Entwurf und bei Altbelegen: dann gilt der Anteil am Satz oder Beleg; null auch an Entnahmen, sie tragen keine Vorsteuer",
            ),
          assetNumber: z
            .number()
            .int()
            .nullable()
            .describe("Nur bei der Kategorie anlage: Anlage, zu der die Position gehört, 1 = asset, ab 2 furtherAssets; null = die erste"),
        }),
      )
      .describe(
        "Positionen des Belegs (Kontierung); je Satz ergeben sie Netto und Steuer aus amounts. Ein gebuchter Beleg aus der Zeit vor den Positionen hat eine je Satz; mit kost1 oder kost2 hochgeladen steht bis zu den Beträgen eine leere mit den Kostenstellen da",
      ),
    hospitality: z
      .object({
        occasion: z.string().describe("Anlass"),
        participants: z.array(z.string()).describe("Teilnehmer, auch wer bewirtet hat"),
        place: z.string(),
        day: isoDate.nullable(),
        confirmedAt: timestamp.nullable().describe("Wann jemand diesen Stand in Haben bestätigt hat; null, solange er nicht bestätigt ist"),
      })
      .nullable()
      .describe("Angaben zur Bewirtung von Geschäftspartnern (Kategorie bewirtung), nur zum Lesen; eintragen und bestätigen in Haben; null ohne"),
    issues: z.array(z.string()).describe("Was vor dem Buchen noch fehlt; leer, wenn bereit oder gebucht"),
    replacedById: z.uuid().nullable().describe("Bei einem stornierten Beleg: der neu erfasste Beleg mit derselben Datei"),
    replacesId: z.uuid().nullable().describe("Bei einer Neuerfassung: der stornierte Beleg, den dieser ersetzt"),
    asset: documentAsset.nullable().describe("Angaben zur Anlage bei der Kategorie anlage; sonst null"),
    furtherAssets: z.array(documentAsset).describe("Weitere Anlagen desselben Belegs, Nummer 2 aufwärts; assetNumber in lines ordnet ihnen Positionen zu"),
    assetId: z.uuid().nullable().describe("Anlage, die beim Buchen aus dem Beleg entstand (GET /anlagen/{id}), bei mehreren die zu asset; sonst null"),
    assetIds: z.array(z.uuid()).describe("Alle Anlagen, die beim Buchen aus dem Beleg entstanden, in der Reihenfolge von asset und furtherAssets; leer ohne"),
    updatedAt: timestamp,
    version: z.string().describe("Stand des Belegs; Ändern und Buchen verlangen ihn und lehnen mit 409 ab, wenn sich der Beleg seither geändert hat"),
  })
  .register(responseSchemas, { id: "Document" });

const NUR_SICHTBAR = "Nummer ohne Steuerzeichen und unsichtbare Formatzeichen";

/**
 * Genauer Treffer wie externalId; Länge und Zeichen wie in der Ausgabe. Das Muster steht in der OpenAPI-Beschreibung und nennt
 * deshalb nur, was auch andere Sprachen lesen; die übrigen Zeichen prüft die Regel der Ausgabe
 */
const rechnungsreferenz = z
  .string()
  .trim()
  .min(1)
  .max(RECHNUNGSREFERENZ_LAENGE)
  .regex(/^[^\p{Cc}]*$/u, { error: NUR_SICHTBAR, abort: true })
  .refine((nummer) => RECHNUNGSREFERENZ_ZEICHEN.test(nummer), NUR_SICHTBAR)
  .optional();

export const documentQuerySchema = z
  .object({
    status: z
      .enum(["neu", "gebucht", "wartend"])
      .optional()
      .describe("neu = „Zu prüfen“ ohne Vorlagegrundlagen (abgelegt/in Vorlage ausgeschlossen, #3298), gebucht, wartend = wartet auf den Umrechnungskurs"),
    externalSource: z.string().trim().min(1).max(40).optional().describe("Nur Belege aus dieser Quelle"),
    externalId: z.string().trim().min(1).max(100).optional().describe("Mit externalSource: der Beleg zu diesem Dokument"),
    buyerOrderReference: rechnungsreferenz.describe(
      "Nur E-Rechnungen mit genau dieser Bestellnummer (BT-13); ohne Steuerzeichen und unsichtbare Formatzeichen",
    ),
    despatchAdviceReference: rechnungsreferenz.describe(
      "Nur E-Rechnungen mit genau dieser Lieferscheinnummer (BT-16); ohne Steuerzeichen und unsichtbare Formatzeichen",
    ),
    ...pageQuery,
  })
  .strict();
