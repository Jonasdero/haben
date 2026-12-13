import {
  ASSET_KIND_KEYS,
  ASSET_METHOD_KEYS,
  CURRENCY_CODE,
  CUSTOM_RATE_MAX,
  BELEGKATEGORIEN,
  parseExchangeRate,
  SELF_ASSESSED_TAX_KEYS,
  VOLLER_ABZUG,
  inBasisPoints,
  inCents,
  inProzent,
  MAX_BELEG_POSITIONEN,
  teilleistungenProblem,
} from "@haben/core";
import { z } from "zod";
import { MAX_POSITIONEN, positionInputSchema, splitInputSchema } from "./splits.ts";

const isoDate = z.iso.date();
const cents = inCents(z.number().int().min(-100_000_000_00).max(100_000_000_00));

const documentFields = z.object({
  supplierName: z.string().trim().max(200),
  supplierUstId: z.string().trim().max(20),
  /** Aus den Kontakten gewählter Lieferant; null = frei eingetragen */
  supplierContactId: z.uuid().nullable().default(null),
  invoiceNumber: z.string().trim().max(100),
  documentDate: isoDate.nullable(),
  dueDate: isoDate.nullable(),
  /** Leistungszeitraum aus dem Beleg (#693): „ausgeführt am“ ist der letzte Tag, siehe leistungsdatum() in @haben/core */
  serviceFrom: isoDate.nullable().default(null),
  serviceTo: isoDate.nullable().default(null),
  /**
   * Kategorie des ganzen Belegs im bisherigen Formular (Übergang, #1975): Gespeichert wird sie als Position je Satz,
   * nicht am Beleg. Leer mit `splits` oder `positions`.
   */
  category: z.enum(BELEGKATEGORIEN).nullable().default(null),
  /** Eigenes Sachkonto (#270) der Kategorie; fehlt = das Konto der Kategorie. Mit Positionen stehen die Konten in den Positionen */
  ownAccountId: z.uuid().nullable().default(null),
  kost1Id: z.uuid().nullable().optional(),
  kost2Id: z.uuid().nullable().optional(),
  payment: z.enum(["bank", "privat", "kasse"]),
  note: z.string().max(2000),
  /**
   * Privatanteil in Prozent im bisherigen Formular, z. B. beim Handyvertrag: Gespeichert wird er je Satz als Position
   * „Privatentnahme“ (#1975), nicht am Beleg
   */
  privateShare: inProzent(z.number().int().min(0).max(100)).default(0),
  /** § 15 Abs. 4 UStG: wirtschaftlich zugeordneter Anteil in Basispunkten; null erbt die Firmendaten. */
  vorsteuerAnteil: inBasisPoints(z.number().int().min(0).max(VOLLER_ABZUG)).nullable().default(null),
  /**
   * Gutschrift erstattet bereits Bezahltes (#786): etwa ein Guthaben aus der Jahresabrechnung oder ein Bonus auf eine
   * schon bezahlte Rechnung. Die Vorsteuerminderung wird dann erst mit der Erstattung oder Verrechnung gezogen
   * (§ 17 Abs. 1 Satz 2 und 8 UStG) und steht bis dahin auf dem Zwischenkonto. Nur an Gutschriften.
   */
  erstattetBezahltes: z.boolean().default(false),
  /**
   * Teilleistungen je Monat bei § 13b Abs. 1 UStG (#2182): Steuer je Teilleistung zum Monatsende, gleichmäßig verteilt.
   * Nur mit EU-Leistung und einem Leistungszeitraum über mehrere Monate (teilleistungenProblem)
   */
  teilleistungen13b: z.boolean().default(false),
  /** Der eigene Satz ist der Durchschnittssatz eines Land- oder Forstwirts (§ 24 UStG, #696); erst damit Vorsteuer */
  averageTaxRateApplies: z.boolean().default(false),
  /** Der Satz, dem der Haken gilt (das Formular schickt ihn); nur Eingabe, keine Spalte (average-rate-confirmation.ts) */
  averageTaxRate: z.number().int().min(1).max(CUSTOM_RATE_MAX).nullable().optional(),
  /** § 13b oder innergemeinschaftlicher Erwerb: Steuer schuldest du selbst; die Beträge tragen die selbst berechnete Steuer */
  reverseCharge: z.enum(SELF_ASSESSED_TAX_KEYS).nullable().default(null),
  /** Nur bei Kategorie „anlage“ */
  asset: z
    .object({
      name: z.string().trim().min(1, "Bezeichnung der Anlage fehlt").max(200),
      kind: z.enum(ASSET_KIND_KEYS),
      method: z.enum(ASSET_METHOD_KEYS),
      usefulLifeMonths: z.number().int().min(1).max(600).nullable(),
    })
    .nullable()
    .default(null),
  /** Währung des Belegs; bei Fremdwährung tragen die Zeilen die Originalbeträge, Euro rechnet Haben mit dem Kurs aus */
  currency: z.string().trim().toUpperCase().regex(CURRENCY_CODE, "Währung als dreistelliger Code, z. B. USD").default("EUR"),
  /** 1 EUR = Kurs Fremdwährung, z. B. "1,0812"; leer, solange der Kurs noch fehlt */
  exchangeRate: z
    .string()
    .nullable()
    .default(null)
    .transform((value, ctx) => {
      if (value === null || value.trim() === "") return null;
      const rate = parseExchangeRate(value);
      if (!rate) ctx.addIssue({ code: "custom", message: "Umrechnungskurs ungültig, z. B. 1,0812" });
      return rate;
    }),
  /** Kursdatum bei einem Tageskurs (wenn das Finanzamt ihn gestattet hat) oder einem Kurs aus der Bankabrechnung */
  exchangeRateDate: isoDate.nullable().default(null),
  amounts: z
    .array(
      z.object({
        // 19, 7, 0 % oder ein eigener Satz bis 25 % (#696); ob er gebucht werden kann, prüft customRateProblem
        taxRate: inBasisPoints(z.number().int().min(0).max(CUSTOM_RATE_MAX)),
        net: cents,
        tax: cents,
        /** null erbt den Anteil des Belegs. */
        vorsteuerAnteil: inBasisPoints(z.number().int().min(0).max(VOLLER_ABZUG)).nullable().default(null),
        /** Nur bei Fremdwährung: Beträge laut Beleg in der Fremdwährung */
        originalNet: cents.nullable().default(null),
        originalTax: cents.nullable().default(null),
      }),
    )
    // 19, 7, 0 % und höchstens ein eigener Satz (#696)
    .max(4)
    .refine((rows) => new Set(rows.map((r) => r.taxRate)).size === rows.length, "Jeder Steuersatz nur einmal"),
  /** Aufteilung auf mehrere Kategorien im bisherigen Formular (#271); leer = die Kategorie oben gilt für den ganzen Beleg */
  splits: z.array(splitInputSchema).max(MAX_BELEG_POSITIONEN).default([]),
  /**
   * Positionen des Belegs (#1975): Kategorie, Beschreibung, Netto in Belegwährung, Satz und eigenes Konto. Die Beträge je
   * Satz folgen daraus; `amounts` nennt dann nur noch je Satz die Steuer laut Rechnung (falls abweichend), den
   * Vorsteueranteil und bei Fremdwährung die Steuer laut Beleg. Ein Privatanteil ist eine Position `privatentnahme`.
   */
  positions: z.array(positionInputSchema).max(MAX_POSITIONEN).default([]),
  /**
   * Gesamt laut Beleg in Belegwährung (#1975), nur zum Abgleich mit den Positionen; null = kein Abgleich. Fehlt das Feld,
   * bleibt der gespeicherte Wert: Das bisherige Formular kennt es nicht und soll die Vorbelegung nicht löschen.
   */
  statedGross: cents.nullable().optional(),
  /**
   * Sätze, deren Steuer laut Beleg die Auslesung gelesen hat, ohne dass eine Position sie hat, und die im Formular
   * korrigiert oder entfernt sind (#1975, „Satz falsch ausgelesen“): Sie fallen aus `documents.extraction`
   */
  lautBelegVerworfen: z
    .array(inBasisPoints(z.number().int().min(0).max(CUSTOM_RATE_MAX)))
    .max(8)
    .default([]),
});

// wie bei Rechnungen (invoices.ts): sonst nähme leistungsdatum() ein Ende vor dem Beginn als „ausgeführt am“
export const documentInputSchema = documentFields
  .refine((d) => !d.serviceFrom || !d.serviceTo || d.serviceFrom <= d.serviceTo, {
    message: "Leistungszeitraum endet vor seinem Beginn",
    path: ["serviceTo"],
  })
  // Das Formular schickt das Häkchen nur, wo es gilt; ein gesetztes an einem Beleg, an dem es nichts ändern könnte, wäre ein Fehler
  .superRefine((d, ctx) => {
    const problem = d.teilleistungen13b ? teilleistungenProblem({ reverseCharge: d.reverseCharge, von: d.serviceFrom, bis: d.serviceTo }) : null;
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["teilleistungen13b"] });
  })
  // Mit Aufteilung ist ein Privatanteil eine Zeile „Privatentnahme“; am Beleg gespeichert wird er nicht mehr (#1975)
  .refine((d) => d.splits.length === 0 || d.privateShare === 0, {
    message: "Ein Privatanteil mit Aufteilung wird nicht unterstützt",
    path: ["privateShare"],
  })
  .refine((d) => (d.splits.length === 0 && d.positions.length === 0) || (!d.kost1Id && !d.kost2Id), {
    message: "Bei einer Aufteilung stehen die Kostenstellen an den Positionen.",
    path: ["kost1Id"],
  })
  // Positionen tragen die ganze Kontierung; daneben gibt es keine Kategorie, Aufteilung oder Privatanteil am Beleg
  .refine((d) => d.positions.length === 0 || (d.splits.length === 0 && d.category === null && d.ownAccountId === null && d.privateShare === 0), {
    message: "Mit Positionen stehen Kategorie, eigenes Konto und Privatanteil in den Positionen",
    path: ["positions"],
  });

export type DocumentInput = z.input<typeof documentInputSchema>;
