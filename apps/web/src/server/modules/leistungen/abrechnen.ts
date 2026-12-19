import { type BillingPreview, billingPreview, kontaktSteuerFelder, mitFestemSatz, type OffeneLeistung, SERVICE_UNIT } from "@haben/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { einzigerAnsprechpartner, lieferVorgabe } from "../../../lib/invoice.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { assertCustomer, defaultSkonto, type DraftInput, insertDraft, newDraftDefaults } from "../rechnungen/index.ts";
import { UserError } from "../../errors.ts";
import { onActiveInvoice, ServiceEntryError } from "./service-entries.ts";

/*
 * Leistungen abrechnen (#417, #1933): Die gewählten offenen, abrechenbaren Einträge eines Kunden werden ein Rechnungsentwurf.
 * Je Stundensatz entsteht eine Position „Leistungen“ („Services“) in Std. (billingPreview in packages/core), Leistungszeitraum ist der
 * erste bis letzte Arbeitstag. Jeder Eintrag trägt danach die Nummer des Entwurfs (service_entries.invoice_id) und ist
 * nicht noch einmal abrechenbar. Löscht man den Entwurf, löst die Datenbank die Verknüpfung (on delete set null); nach
 * dem Storno gilt der Eintrag wieder als offen, die Auswertung steht in onActiveInvoice. Eine Buchung entsteht hier
 * nicht, die macht das Festschreiben der Rechnung.
 */

export const billingSchema = z.object({
  contactId: z.uuid("Kunde fehlt"),
  entryIds: z
    .array(z.uuid("Eintrag ungültig"))
    .min(1, "Wähle mindestens einen Eintrag")
    .transform((ids) => [...new Set(ids)]),
});

export type BillingInput = z.input<typeof billingSchema>;

type OpenEntry = OffeneLeistung & { id: string };

export type { BillingLine, BillingPreview } from "@haben/core";

async function openEntries(q: typeof db | Tx, input: z.infer<typeof billingSchema>, lock: boolean): Promise<OpenEntry[]> {
  const query = q
    .select({
      id: schema.serviceEntries.id,
      workedOn: schema.serviceEntries.workedOn,
      minutes: schema.serviceEntries.minutes,
      billableMinutes: schema.serviceEntries.billableMinutes,
      nonBillable: schema.serviceEntries.nonBillable,
      hourlyRateCents: schema.serviceEntries.hourlyRateCents,
      project: schema.serviceEntries.project,
    })
    .from(schema.serviceEntries)
    .where(
      and(
        inArray(schema.serviceEntries.id, input.entryIds),
        eq(schema.serviceEntries.contactId, input.contactId),
        eq(schema.serviceEntries.nonBillable, false),
        sql`not ${onActiveInvoice}`,
      ),
    )
    .orderBy(asc(schema.serviceEntries.workedOn), asc(schema.serviceEntries.createdAt));
  // Gesperrt, damit zwei gleichzeitige Abrechnungen dieselben Einträge nicht beide nehmen: die zweite sieht sie danach als abgerechnet
  const entries = await (lock ? query.for("update") : query);
  // Nichts abrechnen, wenn ein gewählter Eintrag fehlt: anderer Kunde, schon abgerechnet, nicht abrechenbar oder gelöscht
  if (entries.length !== input.entryIds.length) {
    throw new ServiceEntryError(
      "Mindestens ein gewählter Eintrag ist nicht mehr offen und abrechenbar oder gehört zu einem anderen Kunden. Lade die Liste neu.",
    );
  }
  return entries;
}

/** Was „Abrechnen“ für diese Einträge anlegen würde, ohne etwas zu ändern */
export async function previewBilling(input: BillingInput): Promise<BillingPreview> {
  return billingPreview(await openEntries(db, billingSchema.parse(input), false));
}

/** Vorgaben des Kunden für den Entwurf und sein einziger aktiver Ansprechpartner */
async function customerDefaults(tx: Tx, contactId: string) {
  // Vorgaben des Kunden wie im Rechnungseditor (chooseContact), bei Angebot und API: Format (mit Leitweg-ID XRechnung), Sprache, Skonto,
  // die Lieferanschrift aus der Vorgabe (#913), die Umsatzsteuer (#2512)
  const [contact] = await tx
    .select({
      defaultFormat: schema.contacts.defaultFormat,
      leitwegId: schema.contacts.leitwegId,
      language: schema.contacts.language,
      skonto: schema.contacts.skonto,
      lieferanschriften: schema.contacts.lieferanschriften,
      taxTreatment: schema.contacts.taxTreatment,
      taxExemption: schema.contacts.taxExemption,
    })
    .from(schema.contacts)
    .where(eq(schema.contacts.id, contactId));
  // Der einzige aktive Ansprechpartner ist gleich gewählt, nach derselben Regel wie im Editor (#1335)
  const personen = await tx
    .select({
      id: schema.contactPersons.id,
      contactId: schema.contactPersons.contactId,
      deactivated: sql<boolean>`${schema.contactPersons.deactivatedAt} is not null`,
    })
    .from(schema.contactPersons)
    .where(eq(schema.contactPersons.contactId, contactId));
  return { contact, contactPersonId: einzigerAnsprechpartner(personen, contactId) || null };
}

/*
 * Texte der Position in der Sprache des Entwurfs. Der Stundennachweis hängt erst beim Festschreiben an; die Position nennt
 * ihn schon im Entwurf (#2398), damit die Rechnung auf das Dokument mit der Einzelaufstellung verweist. Zu den
 * Pflichtangaben gehören Umfang und Art der sonstigen Leistung (§ 14 Abs. 4 Satz 1 Nr. 5 UStG,
 * https://www.gesetze-im-internet.de/ustg_1980/__14.html). Eine sonstige Rechnung kann aus mehreren Dokumenten bestehen,
 * die anderen sind dann zu bezeichnen (§ 31 Abs. 1 UStDV, https://www.gesetze-im-internet.de/ustdv_1980/__31.html). Bei
 * einer E-Rechnung zählt dagegen nur der strukturierte Teil, ergänzende Angaben wie ein Stundennachweis gehören in einen
 * eingebetteten Anhang (Abschnitt 14.5 Abs. 1 Satz 15 und Abs. 15 Satz 2 bis 4 UStAE, BG-24 bleibt #1279); dort ist der
 * Verweis ein Hinweis für den Kunden, keine Pflichtangabe. Den Dateinamen mit der Rechnungsnummer kennt der Entwurf noch
 * nicht, „zu dieser Rechnung“ bezeichnet ihn eindeutig (der Nachweis trägt die Nummer im Kopf). Der Text steht in der
 * Beschreibung der Position, im PDF und im XML (BT-154); ändert man ihn im Entwurf, gilt der geänderte.
 */
const LINE_TEXT = {
  de: { description: "Leistungen", project: "Projekt", timesheet: "Einzelaufstellung im Stundennachweis zu dieser Rechnung (Anlage)" },
  en: { description: "Services", project: "Project", timesheet: "Itemised in the timesheet attached to this invoice" },
} as const;

/** Eine Position je Stundensatz, darunter die Projekte und der Verweis auf den Stundennachweis */
function billingLines(preview: BillingPreview, language: keyof typeof LINE_TEXT, taxRate: DraftInput["lines"][number]["taxRate"]) {
  const text = LINE_TEXT[language];
  return preview.lines.map((line) => ({
    description: text.description,
    detail: [...(line.projects.length > 0 ? [`${text.project}: ${line.projects.join(", ")}`] : []), text.timesheet].join("\n"),
    quantity: line.quantity,
    unit: SERVICE_UNIT,
    unitPrice: line.rateCents,
    taxRate,
    discount: null,
  }));
}

/** Legt aus den gewählten, offenen und abrechenbaren Einträgen einen Rechnungsentwurf an und verknüpft sie damit */
export async function billServiceEntries(actor: string, input: BillingInput, today: string): Promise<{ invoiceId: string; entries: number }> {
  const data = billingSchema.parse(input);
  return withActor(actor, async (tx) => {
    await assertCustomer(tx, data.contactId);
    const entries = await openEntries(tx, data, true);
    const preview = billingPreview(entries);
    if (preview.withoutRate > 0) {
      throw new ServiceEntryError(
        `Bei ${preview.withoutRate} ${preview.withoutRate === 1 ? "Eintrag fehlt" : "Einträgen fehlt"} der Stundensatz. Trage ihn am Eintrag oder im Kontakt ein, dann lässt sich abrechnen.`,
      );
    }
    const defaults = await newDraftDefaults(today);
    const { contact, contactPersonId } = await customerDefaults(tx, data.contactId);
    const language = contact?.language ?? defaults.language;
    const steuer = kontaktSteuerFelder(contact, defaults.taxTreatment === "kleinunternehmer");
    const draft: DraftInput = {
      ...defaults,
      contactId: data.contactId,
      format: contact?.defaultFormat ?? (contact?.leitwegId ? "xrechnung-cii" : defaults.format),
      language,
      skonto: defaultSkonto({ skonto: defaults.skonto }, contact, defaults.paymentTermDays),
      contactPersonId,
      deliveryAddress: lieferVorgabe(contact?.lieferanschriften),
      issueDate: today,
      serviceFrom: preview.from,
      serviceTo: preview.to,
      ...steuer,
      lines: mitFestemSatz(billingLines(preview, language, defaults.lines[0]!.taxRate), steuer?.taxTreatment ?? defaults.taxTreatment),
    };
    const invoice = await insertDraft(tx, draft);
    await tx
      .update(schema.serviceEntries)
      .set({ invoiceId: invoice.id, updatedAt: sql`now()` })
      .where(
        sql`${schema.serviceEntries.id} in (${sql.join(
          entries.map((e) => sql`${e.id}`),
          sql`, `,
        )})`,
      );
    return { invoiceId: invoice.id, entries: entries.length };
  });
}

export const billManySchema = z.object({ kunden: z.array(billingSchema).min(1, "Wähle mindestens einen Kunden").max(500) });

export type BillManyResult = { contactId: string; invoiceId: string } | { contactId: string; error: string };

/**
 * Mehrere Kunden in einem Durchgang (#2552): je Kunde ein Entwurf wie mit billServiceEntries, jeder in eigener Transaktion.
 * Geht es bei einem Kunden nicht (Satz fehlt, inzwischen abgerechnet, kein Kunde mehr), steht er mit Grund im Ergebnis; die
 * übrigen Entwürfe entstehen trotzdem. Zwei gleichzeitige Läufe sperrt openEntries gegeneinander.
 */
export async function billManyCustomers(actor: string, input: z.input<typeof billManySchema>, today: string): Promise<BillManyResult[]> {
  const results: BillManyResult[] = [];
  for (const kunde of billManySchema.parse(input).kunden) {
    try {
      results.push({ contactId: kunde.contactId, invoiceId: (await billServiceEntries(actor, kunde, today)).invoiceId });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      results.push({ contactId: kunde.contactId, error: e.message });
    }
  }
  return results;
}

/** Die Einträge, die eine Rechnung enthält (Nachweis für den Kunden und für dich), nach Arbeitstag */
export async function serviceEntriesOfInvoice(invoiceId: string) {
  return db
    .select({
      id: schema.serviceEntries.id,
      workedOn: schema.serviceEntries.workedOn,
      minutes: schema.serviceEntries.minutes,
      billableMinutes: schema.serviceEntries.billableMinutes,
      nonBillable: schema.serviceEntries.nonBillable,
      description: schema.serviceEntries.description,
      project: schema.serviceEntries.project,
      hourlyRateCents: schema.serviceEntries.hourlyRateCents,
    })
    .from(schema.serviceEntries)
    .where(eq(schema.serviceEntries.invoiceId, invoiceId))
    .orderBy(asc(schema.serviceEntries.workedOn), asc(schema.serviceEntries.createdAt));
}
