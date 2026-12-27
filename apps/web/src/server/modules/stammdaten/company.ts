import {
  BUNDESLAENDER,
  BELEGKATEGORIEN,
  glaeubigerIdProblem,
  normalizeGlaeubigerId,
  RECHTSFORM_KEYS,
  privatZulaessig,
  legalInfoGaps,
  MAX_ZAHLUNGSLINK_TEXT,
  skontoProblem,
  skontoStufenSchema,
  toElsterSteuernummer,
  SteuernummerError,
  type Versteuerung,
  isKapitalgesellschaft,
  type Cents,
  wirtschaftsjahr,
  wirtschaftsjahrZu,
  type Wirtschaftsjahr,
  type WirtschaftsjahrEinstellung,
  kalenderjahrZeitraum,
  zahlungslinkSchema,
} from "@haben/core";
import { land } from "../../../lib/land.ts";
import { and, desc, eq, gte, lt, lte, min, sql } from "drizzle-orm";
import { z } from "zod";
import { mahnwesenEingabe } from "../../db/jsonb.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { joinWithAnd, COMPANY_FIELD_LABEL, type CompanyField } from "../../../lib/company-fields.ts";
import { belegtexteSchema, satzSchema } from "./belegtexte.ts";

/**
 * Anteil in Prozent mit höchstens zwei Nachkommastellen (#2623): Haben nimmt zwei Stellen an und rundet nicht selbst — die
 * Zusage aus docs/einrichtung.md gilt auch für die API. 81,639 wird abgelehnt, nicht zu 81,64.
 */
const prozentZweiStellen = z
  .number()
  .min(0)
  .max(100)
  .refine((wert) => Math.abs(wert * 100 - Math.round(wert * 100)) < 1e-9, {
    message: "Höchstens zwei Nachkommastellen; Haben rundet eine Vorgabe nicht selbst.",
  });

const firmenPlzSchema = z.string().trim().regex(land.firmenPlz.muster, land.firmenPlz.meldung);

export const companySchema = z
  .object({
    name: z.string().trim().max(200),
    /** Namenszusatz auf den Belegen (#1361), etwa „Inh. Max Mustermann“; fehlt = unverändert */
    namenszusatz: z.string().trim().max(100).optional(),
    strasse: z.string().trim().max(200),
    plz: firmenPlzSchema,
    ort: z.string().trim().max(100),
    /**
     * Abweichende Postanschrift (#923), etwa c/o bei einem Dienstleister oder ein Postfach (UStAE 14.5 Abs. 2): steht auf den
     * Belegen statt der Anschrift oben; ELSTER, Lohn und Bescheinigungen nehmen immer die. Fehlt = unverändert.
     */
    postanschriftAdresszusatz: z.string().trim().max(100).optional(),
    postanschriftStrasse: z.string().trim().max(200).optional(),
    postanschriftPlz: firmenPlzSchema.optional(),
    postanschriftOrt: z.string().trim().max(100).optional(),
    email: z.union([z.literal(""), z.string().trim().pipe(z.email("Keine gültige E-Mail-Adresse").max(320))]),
    steuernummer: z.string().trim().max(20),
    ustId: z.union([z.literal(""), z.string().trim().regex(land.eigeneUstId.muster, land.eigeneUstId.meldung)]),
    /** WEEE-Reg.-Nr. (§ 6 ElektroG); leer = keine, fehlt = unverändert */
    weeeNummer: z.string().trim().max(40).optional(),
    finanzamt: z.string().trim().max(200),
    bundesland: z.enum(Object.keys(BUNDESLAENDER) as [keyof typeof BUNDESLAENDER, ...(keyof typeof BUNDESLAENDER)[]]).nullable(),
    versteuerung: z.enum(["ist", "soll"]),
    telefon: z.string().trim().max(40),
    bank: z.string().trim().max(100),
    iban: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/, "IBAN ohne Leerzeichen"),
    ]),
    bic: z.union([
      z.literal(""),
      z
        .string()
        .trim()
        .regex(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/, "BIC hat 8 oder 11 Zeichen"),
    ]),
    /** GiroCode erlaubt 70 Zeichen für den Namen (EPC069-12) */
    kontoinhaber: z.string().trim().max(70).default(""),
    /** Gläubiger-ID für SEPA-Lastschriften (#445); leer = keine, fehlt = leer wie vor #445 */
    glaeubigerId: z
      .string()
      .default("")
      .transform(normalizeGlaeubigerId)
      .superRefine((id, ctx) => {
        const problem = id === "" ? null : glaeubigerIdProblem(id);
        if (problem) ctx.addIssue({ code: "custom", message: problem });
      }),
    kontenrahmen: z.enum(["SKR03", "SKR04"]),
    /** Ohne Vorgabe: Ein fehlendes Feld darf eine GmbH nicht still zum Einzelunternehmen machen */
    rechtsform: z.enum(RECHTSFORM_KEYS),
    /** GmbH und UG: Angaben zum Handelsregister für den Jahresabschluss (§ 264 Abs. 1a HGB) */
    sitz: z.string().trim().max(100).default(""),
    registergericht: z.string().trim().max(100).default(""),
    registernummer: z.string().trim().max(40).default(""),
    /** GmbH und UG: Pflichtangaben auf Geschäftsbriefen (§ 35a Abs. 1 GmbHG); Geschäftsführer einer je Zeile */
    geschaeftsfuehrer: z.string().trim().max(1000).default(""),
    aufsichtsratVorsitz: z.string().trim().max(200).default(""),
    paymentTermDays: z.number().int().min(0).max(120),
    /** Vorgabe für das Skonto neuer Rechnungen; fehlt = unverändert */
    skonto: z.optional(skontoStufenSchema),
    /** Eigener Satz unter der Summe (#1211) mit Belegplatzhaltern; die Vorgabe selbst wird leer gespeichert, die Länge zählt danach. Fehlt = unverändert */
    zahlungssatz: satzSchema("rechnung"),
    schlusssatzAngebot: satzSchema("angebot"),
    belegtexte: belegtexteSchema.optional(),
    /** Zahlungslink (#1912) für QR-Code und Mail mit seiner Beschriftung; leer = keiner, fehlt = unverändert */
    zahlungslink: zahlungslinkSchema.optional(),
    zahlungslinkText: z.string().trim().max(MAX_ZAHLUNGSLINK_TEXT).optional(),
    defaultFormat: z.enum(["zugferd", "xrechnung-cii", "xrechnung-ubl"]),
    kleinunternehmer: z.boolean(),
    /** Regelbesteuerung ab (#2772), nur ohne Kleinunternehmer; fehlt = unverändert, null = ab dem Tag der Umstellung */
    regelbesteuerungAb: z.iso
      .date()
      .refine((date) => date >= "0001-01-01", "Das Datum ist ungültig.")
      .nullable()
      .optional(),
    foundedOn: z.iso
      .date()
      .refine((date) => date >= "0001-01-01", "Das Gründungsdatum ist ungültig.")
      .nullable()
      .optional(),
    /**
     * Erster Monat des Wirtschaftsjahres (#2881), nur GmbH und UG (§ 4a Abs. 1 Satz 2 Nr. 2 EStG, § 7 Abs. 4 KStG); fehlt =
     * unverändert. Nach der ersten Buchung fest (settings-guard.ts, drizzle/0491).
     */
    wirtschaftsjahrBeginn: z.number().int().min(1).max(12).optional(),
    /** Ab wann die Fristen aus Haben zählen (#3662); null = ab der ersten Buchung, fehlt = unverändert */
    ersteVoranmeldung: z.stringFormat("monat", /^20\d{2}-(0[1-9]|1[0-2])$/).nullish(),
    ersteJahreserklaerung: z.number().int().min(2000).max(2099).nullish(),
    /** Nur steuerfreie Umsätze ohne Vorsteuerabzug (§ 15 Abs. 2 UStG), etwa nach § 4 Nr. 14 oder 21 UStG: Vorgabe für Belege */
    ohneVorsteuerabzug: z.boolean().default(false),
    /** Anlage EÜR: Gewerbebetrieb oder selbständige (freiberufliche) Arbeit und Art des Betriebs */
    einkunftsart: z.enum(["gewerbe", "selbstaendig"]).nullable().default(null),
    taetigkeit: z.string().trim().max(100).default(""),
    /** Tageskurs statt der monatlichen USt-Umrechnungskurse, wenn das Finanzamt es gestattet hat; fehlt = unverändert (die Firmendaten schicken ihn nicht, er steht unter Fremdwährung, setTageskurs) */
    tageskurs: z.boolean().optional(),
    /** Vorgabe für den Privatanteil je Belegkategorie in Prozent */
    privateShares: z.partialRecord(z.enum(BELEGKATEGORIEN), prozentZweiStellen).default({}),
    dunning: mahnwesenEingabe.default({ baseRate: null, fees: { "1": 0, "2": 0, "3": 0 }, deadlineDays: 10 }),
  })
  // Eine Kapitalgesellschaft hat kein Privat: privat Genutztes ist dort Arbeitslohn oder verdeckte Gewinnausschüttung
  .refine((c) => privatZulaessig(c.rechtsform) || Object.values(c.privateShares).every((share) => !share), {
    message: "Privatanteile gibt es nur im Einzelunternehmen",
    path: ["privateShares"],
  })
  .refine((c) => (c.wirtschaftsjahrBeginn ?? 1) === 1 || isKapitalgesellschaft(c.rechtsform), {
    message: "Ein abweichendes Wirtschaftsjahr gibt es in Haben nur für GmbH und UG",
    path: ["wirtschaftsjahrBeginn"],
  })
  // Eine halbe Postanschrift stünde auf jeder Rechnung falsch: ganz oder gar nicht (CHECK company_postanschrift_ganz)
  .refine((c) => new Set([c.postanschriftStrasse, c.postanschriftPlz, c.postanschriftOrt].map(Boolean)).size === 1, {
    message: "Abweichende Postanschrift: Straße, PLZ und Ort angeben oder alle drei leer lassen",
    path: ["postanschriftStrasse"],
  })
  .superRefine((c, ctx) => {
    const problem = c.skonto ? skontoProblem(c.skonto, c.paymentTermDays) : null;
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["skonto"] });
  });

export type CompanyInput = z.infer<typeof companySchema>;
export type Company = typeof schema.company.$inferSelect;

/** Firmendaten; mit `q` in einer laufenden Transaktion gelesen. Fehlt die Zeile, wird sie mit den Vorgaben angelegt. */
export async function loadCompany(q: Db | Tx = db): Promise<Company> {
  const [row] = await q.select().from(schema.company).where(eq(schema.company.id, 1));
  if (row) return row;
  const insert = (w: Db | Tx) => w.insert(schema.company).values({ id: 1 }).onConflictDoNothing().returning();
  const [created] = q === db ? await withActor("system:setup", insert) : await insert(q);
  return created ?? (await loadCompany(q));
}

/**
 * Wirtschaftsjahr der Firma (#2880) für die Funktionen in @haben/core: Beginnmonat aus den Firmendaten, wie
 * haben_wirtschaftsjahr in der Datenbank (drizzle/0491). Ohne Gründungstag; das Rumpfwirtschaftsjahr ab der Gründung nutzen
 * nur Stellen, die es ausdrücklich brauchen (Körperschaftsteuer).
 */
export function wirtschaftsjahrEinstellung(company: Pick<Company, "wirtschaftsjahrBeginn">): WirtschaftsjahrEinstellung {
  return { beginnMonat: company.wirtschaftsjahrBeginn };
}

/** Das Wirtschaftsjahr `year` (Kalenderjahr seines Endes) der Firma; sein letzter Tag ist der Abschlussstichtag */
export function wirtschaftsjahrDerFirma(company: Pick<Company, "wirtschaftsjahrBeginn">, year: number): Wirtschaftsjahr {
  // Ohne Gründungstag endet in jedem Kalenderjahr genau eines
  return wirtschaftsjahr(year, wirtschaftsjahrEinstellung(company))!;
}

/** Das Jahr der Bücher, in das ein Tag fällt: das Wirtschaftsjahr der Firma, benannt nach dem Kalenderjahr seines Endes */
export async function jahrDesTages(datum: string, q: Db | Tx = db): Promise<number> {
  return wirtschaftsjahrZu(datum, wirtschaftsjahrEinstellung(await loadCompany(q))).jahr;
}

/**
 * Versteuerung (Ist oder Soll), nach der ein Jahr gebucht ist. Umstellen geht nur zum Jahreswechsel, bevor im neuen
 * Jahr gebucht wird (auswertungen/settings-guard.ts); es gilt also, was beim Anlegen der ersten Buchung des Jahres eingestellt war.
 * Das steht im Audit-Log der Firmendaten. Ohne Buchung im Jahr gilt die aktuelle Einstellung.
 *
 * Wichtig für alles, was frühere Zeiträume rechnet: Voranmeldungen des Vorjahres und vor allem die
 * Umsatzsteuererklärung, die erst im Folgejahr abgegeben wird, nach einem Wechsel also schon unter der neuen Einstellung.
 */
export async function versteuerungForYear(year: number, q: Db | Tx = db): Promise<Versteuerung> {
  const [first] = await q
    .select({ at: min(schema.journalEntries.createdAt) })
    .from(schema.journalEntries)
    .where(and(gte(schema.journalEntries.date, kalenderjahrZeitraum(year).von), lt(schema.journalEntries.date, kalenderjahrZeitraum(year + 1).von)));
  if (first?.at) {
    const [setting] = await q
      .select({ newValue: schema.auditLog.newValue })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.tableName, "company"), lte(schema.auditLog.at, first.at)))
      .orderBy(desc(schema.auditLog.seq))
      .limit(1);
    const value = (setting?.newValue as { versteuerung?: unknown } | null)?.versteuerung;
    if (value === "ist" || value === "soll") return value;
  }
  return (await loadCompany(q)).versteuerung;
}

/** Letzter Tag eines Monats, JJJJ-MM-TT */
export function lastDayOfMonth(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export { COMPANY_FIELD_LABEL, type CompanyField };

/** Leere Felder, ohne die keine Voranmeldung und keine Erklärung an das Finanzamt geht */
export function missingCompanyFields(company: Company): Exclude<CompanyField, "einkunftsart" | "taetigkeit">[] {
  const felder: Exclude<CompanyField, "einkunftsart" | "taetigkeit">[] = [];
  if (!company.name) felder.push("name");
  if (!company.strasse || !company.plz || !company.ort) felder.push("anschrift");
  if (!company.bundesland) felder.push("bundesland");
  if (!company.steuernummer) felder.push("steuernummer");
  return felder;
}

/**
 * Leere Felder, die erst die Jahreserklärung braucht: Einkunftsart für die Anlage EÜR (nicht bei GmbH und UG) und Art
 * des Betriebs, bei GmbH und UG der Gegenstand des Unternehmens für die Gewerbesteuererklärung.
 */
export function missingAnnualFields(company: Company): CompanyField[] {
  return [
    ...(company.einkunftsart || isKapitalgesellschaft(company.rechtsform) ? [] : ["einkunftsart" as const]),
    ...(company.taetigkeit.trim() ? [] : ["taetigkeit" as const]),
  ];
}

/** Was an einer eingetragenen Steuernummer nicht stimmt; null, solange sie fehlt oder das Bundesland fehlt */
export function taxNumberIssue(company: Company): string | null {
  if (!company.steuernummer || !company.bundesland) return null;
  try {
    toElsterSteuernummer(company.steuernummer, company.bundesland);
    return null;
  } catch (error) {
    if (error instanceof SteuernummerError) return error.message;
    throw error;
  }
}

/**
 * Was in den Firmendaten fehlt, als ganze Sätze: einer für alle leeren Felder, einer für eine Steuernummer, die nicht
 * passt. Eine Seite zeigt so einen Hinweis mit einem Link statt einer Zeile je Feld. `weitere` sind leere Felder,
 * die nur die jeweilige Erklärung braucht, etwa Einkunftsart und Art des Betriebs für die Anlage EÜR. `ohne` lässt
 * Felder weg, die ein Vorgang nicht braucht (die Anschrift beim Ändern der Bankverbindung), `zusaetzlich` nennt leere
 * Angaben ohne eigenen Sprung ins Feld mit ihrer Beschriftung, etwa das Finanzamt für die Lohnsteuerbescheinigung.
 */
export function companyIssueSentences(
  company: Company,
  weitere: CompanyField[] = [],
  optionen: { ohne?: CompanyField[]; zusaetzlich?: string[] } = {},
): string[] {
  return companyIssuesWithField(company, weitere, optionen).map(({ text }) => text);
}

/**
 * Wie `companyIssueSentences`, dazu je Satz das Feld, in das ein Link springt: das erste leere, bei der Steuernummer
 * sie selbst. Nennt der Satz nur Angaben aus `zusaetzlich`, gibt es kein Feld.
 */
export function companyIssuesWithField(
  company: Company,
  weitere: CompanyField[] = [],
  { ohne = [], zusaetzlich = [] }: { ohne?: CompanyField[]; zusaetzlich?: string[] } = {},
): { text: string; feld?: CompanyField }[] {
  const felder = [...missingCompanyFields(company), ...weitere].filter((feld) => !ohne.includes(feld));
  const namen = [...felder.map((feld) => COMPANY_FIELD_LABEL[feld]), ...zusaetzlich];
  const fehler = taxNumberIssue(company);
  return [
    ...(namen.length > 0 ? [{ text: missingSentence(namen), ...(felder[0] && { feld: felder[0] }) }] : []),
    ...(fehler ? [{ text: `Steuernummer in den Firmendaten: ${fehler}`, feld: "steuernummer" as const }] : []),
  ];
}

/** „In den Firmendaten fehlen Firmenname, Anschrift und Steuernummer.“ */
function missingSentence(felder: string[]): string {
  return `In den Firmendaten ${felder.length === 1 ? "fehlt" : "fehlen"} ${joinWithAnd(felder)}.`;
}

/** Was auf einer Rechnung als Absender fehlt (§ 14 UStG und Zahlungsangaben); ein Angebot geht ohne Steuernummer und USt-IdNr. (#3831) */
export function sellerIssues(company: Company, requiresIban = true, requiresTaxNumber = true): string[] {
  const issues: string[] = [];
  if (!company.name) issues.push("Firmenname fehlt");
  if (!company.strasse || !company.plz || !company.ort) issues.push("Anschrift unvollständig");
  if (requiresTaxNumber && !company.steuernummer && !company.ustId) issues.push("Steuernummer oder USt-IdNr. fehlt");
  if (!company.email) issues.push("E-Mail-Adresse fehlt");
  if (requiresIban && !company.iban) issues.push("IBAN fehlt");
  return issues;
}

/**
 * Was einer GmbH oder UG an Pflichtangaben für Geschäftsbriefe fehlt (§ 35a Abs. 1 GmbHG). Nur ein Hinweis, keine
 * Sperre beim Festschreiben: Die Rechnung bleibt umsatzsteuerlich gültig (§ 14 Abs. 4 UStG verlangt die Angaben nicht),
 * das Registergericht kann fehlende Angaben mit Zwangsgeld durchsetzen (§ 79 Abs. 1 GmbHG), und eine Vor-GmbH hat vor
 * der Eintragung noch keine Registernummer, rechnet aber schon ab.
 */
export function letterIssues(company: Company): string[] {
  return legalInfoGaps(company);
}

/** Schaltet das Durchsuchen des Umzugsarchivs in der Schnellsuche ein oder aus (#617). */
export async function setArchiveSearch(actor: string, enabled: boolean): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ archiveSearch: enabled, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/** Mindestbestand der Liquiditätsvorschau (#1381) in Cent; null = keine Warnung */
export async function setMindestbestand(actor: string, mindestbestand: Cents | null): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ mindestbestand, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/**
 * Tageskurs statt der monatlichen USt-Umrechnungskurse (§ 16 Abs. 6 UStG, nur mit Gestattung des Finanzamts), Einstellungen › Fremdwährung (#2459).
 * Gesperrt wird er nie: `settings-guard.ts` kennt ihn nicht.
 */
export async function setTageskurs(actor: string, tageskurs: boolean): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ tageskurs, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/**
 * Sphären einer steuerbegünstigten Körperschaft an KOST1 erfassen (#497), vorerst nur in GmbH und UG. Ausschalten blendet
 * sie nur aus: Die Sphären der Kostenstellen bleiben fest, damit gebuchte Zeilen in ihrer Sphäre bleiben.
 */
export async function setSphaeren(actor: string, sphaeren: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const company = await loadCompany(tx);
    if (sphaeren && !isKapitalgesellschaft(company.rechtsform)) throw new UserError("Sphären gibt es vorerst nur für eine GmbH oder UG.");
    await tx.update(schema.company).set({ sphaeren, updatedAt: new Date() }).where(eq(schema.company.id, 1));
  });
}

/** Lohn in der Liquiditätsvorschau (#1381): null = automatisch, true bzw. false ausdrücklich */
export async function setLiquiditaetLohn(actor: string, liquiditaetLohn: boolean | null): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ liquiditaetLohn, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

/** Zahlungsverhalten in der Liquiditätsvorschau (#2759): Forderungen zu dem Tag, an dem der Kunde erfahrungsgemäß zahlt */
export async function setLiquiditaetZahlungsverhalten(actor: string, liquiditaetZahlungsverhalten: boolean): Promise<void> {
  await loadCompany();
  await withActor(actor, (tx) => tx.update(schema.company).set({ liquiditaetZahlungsverhalten, updatedAt: new Date() }).where(eq(schema.company.id, 1)));
}

export type Einrichtung = typeof schema.einrichtung.$inferSelect;

/** Fragen zur Einrichtung und Bereiche (#266); null ohne Zeile, also vor dem ersten Speichern und bei Instanzen von vor dem Update */
export async function loadEinrichtung(q: Db | Tx = db): Promise<Einrichtung | null> {
  const [row] = await q.select().from(schema.einrichtung).where(eq(schema.einrichtung.id, 1));
  return row ?? null;
}

/** Schreibt die Zeile in der Transaktion des Aufrufers und legt sie beim ersten Mal an */
export async function setEinrichtung(tx: Tx, werte: Partial<Pick<Einrichtung, "ausgeblendeteBereiche" | "fragenAt" | "offen">>): Promise<void> {
  const set = { ...werte, updatedAt: new Date() };
  await tx
    .insert(schema.einrichtung)
    .values({ id: 1, ...set })
    .onConflictDoUpdate({ target: schema.einrichtung.id, set });
}

/** Rechtsform und Kleinunternehmer sind entschieden, etwa beim Speichern der Firmendaten; ohne offene Frage kein Eintrag im Audit-Log */
export async function offeneFragenErledigt(tx: Tx): Promise<void> {
  await tx.update(schema.einrichtung).set({ offen: [], updatedAt: new Date() }).where(sql`jsonb_array_length(${schema.einrichtung.offen}) > 0`);
}

/**
 * Ausgeblendete Menüpunkte und Funktionen (#266). Nur die Navigation: Daten, Buchungen und Links bleiben, deshalb ohne
 * Sperre. Die gültigen Namen prüft der Aufrufer (lib/bereiche.ts); gespeichert wird sortiert und ohne Doppelte.
 */
export async function saveBereiche(actor: string, ausgeblendet: readonly string[]): Promise<void> {
  await withActor(actor, (tx) => setEinrichtung(tx, { ausgeblendeteBereiche: [...new Set(ausgeblendet)].sort() }));
}
