import {
  arbeitskostenFelder,
  type BillingPreview,
  billingPreview,
  convertArbeitsanteil,
  kontaktSteuerFelder,
  mitFestemSatz,
  type OffeneLeistung,
  SERVICE_LINE_TITLE,
  SERVICE_UNIT,
  zahlungsVorgabe,
} from "@haben/core";
import { and, asc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { articleTexts } from "../../../lib/editor-lines.ts";
import { lieferVorgabe, vorgewaehlterAnsprechpartner } from "../../../lib/invoice.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { assertCustomer, type DraftInput, insertDraft, newDraftDefaults } from "../rechnungen/index.ts";
import { UserError } from "../../errors.ts";
import { kontaktMarkenprofil, loadCompany } from "../stammdaten/index.ts";
import { type ArticlePriceMode, articleHourPrice, articlePreisart, assertStillHourly, contactPriceMode, hourDiscount, priceModeFor } from "./artikel.ts";
import { onActiveInvoice, ServiceEntryError } from "./service-entries.ts";

/*
 * Leistungen abrechnen (#417, #1933): Die gewählten offenen, abrechenbaren Einträge eines Kunden werden ein Rechnungsentwurf.
 * Je Artikel entsteht eine Position mit seinen Texten (#2920), ohne Artikel je Stundensatz eine Position „Leistungen“
 * („Services“), jeweils in Std. (billingPreview in packages/core). Leistungszeitraum ist der erste bis letzte Arbeitstag. Jeder Eintrag trägt danach die Nummer des Entwurfs (service_entries.invoice_id) und ist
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

type Article = typeof schema.articles.$inferSelect;
type OpenEntry = OffeneLeistung & { id: string; article: Article | null };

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
      article: getTableColumns(schema.articles),
      discountPercent: schema.articleDiscounts.discountPercent,
      discountAmount: schema.articleDiscounts.discountAmount,
      taxTreatment: schema.contacts.taxTreatment,
      taxExemption: schema.contacts.taxExemption,
    })
    .from(schema.serviceEntries)
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.serviceEntries.contactId))
    .leftJoin(schema.articles, eq(schema.articles.id, schema.serviceEntries.articleId))
    .leftJoin(
      schema.articleDiscounts,
      and(eq(schema.articleDiscounts.articleId, schema.serviceEntries.articleId), eq(schema.articleDiscounts.contactId, schema.serviceEntries.contactId)),
    )
    .where(
      and(
        inArray(schema.serviceEntries.id, input.entryIds),
        eq(schema.serviceEntries.contactId, input.contactId),
        eq(schema.serviceEntries.nonBillable, false),
        sql`not ${onActiveInvoice}`,
      ),
    )
    .orderBy(asc(schema.serviceEntries.workedOn), asc(schema.serviceEntries.startMinute), asc(schema.serviceEntries.createdAt));
  // Gesperrt, damit zwei gleichzeitige Abrechnungen dieselben Einträge nicht beide nehmen: die zweite sieht sie danach als abgerechnet
  const entries = await (lock ? query.for("update", { of: schema.serviceEntries }) : query);
  // Nichts abrechnen, wenn ein gewählter Eintrag fehlt: anderer Kunde, schon abgerechnet, nicht abrechenbar oder gelöscht
  if (entries.length !== input.entryIds.length) {
    throw new ServiceEntryError(
      "Mindestens ein gewählter Eintrag ist nicht mehr offen und abrechenbar oder gehört zu einem anderen Kunden. Lade die Liste neu.",
    );
  }
  await assertStillHourly(
    q,
    entries.flatMap((e) => e.article ?? []),
  );
  const { kleinunternehmer } = await loadCompany();
  return entries.map(({ taxTreatment, taxExemption, ...entry }) => withArticlePrice(entry, contactPriceMode({ taxTreatment, taxExemption }, kleinunternehmer)));
}

/** Mit Artikel gelten sein Preis in der Preisart des Belegs und der Rabatt des Kunden */
function withArticlePrice<T extends { article: Article | null; discountPercent: number | null; discountAmount: number | null; hourlyRateCents: number | null }>(
  { discountPercent, discountAmount, ...entry }: T,
  mode: ArticlePriceMode,
) {
  const { article } = entry;
  if (!article) return entry;
  return {
    ...entry,
    articleId: article.id,
    hourlyRateCents: articleHourPrice(article, mode),
    discount: hourDiscount(article, discountPercent, discountAmount, mode),
  };
}

/** Was „Abrechnen“ für diese Einträge anlegen würde, ohne etwas zu ändern */
export async function previewBilling(input: BillingInput): Promise<BillingPreview> {
  return billingPreview(await openEntries(db, billingSchema.parse(input), false));
}

/** Vorgaben des Kunden für den Entwurf und sein vorgewählter Ansprechpartner */
async function customerDefaults(tx: Tx, contactId: string) {
  // Vorgaben des Kunden wie im Rechnungseditor (chooseContact), bei Angebot und API: Format (mit Leitweg-ID XRechnung), Sprache, Zahlungsziel (#2585) und Skonto,
  // die Lieferanschrift aus der Vorgabe (#913), die Umsatzsteuer (#2512)
  const [contact] = await tx
    .select({
      defaultFormat: schema.contacts.defaultFormat,
      leitwegId: schema.contacts.leitwegId,
      language: schema.contacts.language,
      paymentTermDays: schema.contacts.paymentTermDays,
      skonto: schema.contacts.skonto,
      lieferanschriften: schema.contacts.lieferanschriften,
      taxTreatment: schema.contacts.taxTreatment,
      taxExemption: schema.contacts.taxExemption,
    })
    .from(schema.contacts)
    .where(eq(schema.contacts.id, contactId));
  // Der Standard-Ansprechpartner oder der einzige aktive ist gleich gewählt, nach derselben Regel wie im Editor (#1335, #3880)
  const personen = await tx
    .select({
      id: schema.contactPersons.id,
      contactId: schema.contactPersons.contactId,
      isDefault: schema.contactPersons.isDefault,
      deactivated: sql<boolean>`${schema.contactPersons.deactivatedAt} is not null`,
    })
    .from(schema.contactPersons)
    .where(eq(schema.contactPersons.contactId, contactId));
  return { contact, contactPersonId: vorgewaehlterAnsprechpartner(personen, contactId) || null };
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
  de: { description: SERVICE_LINE_TITLE.de, project: "Projekt", timesheet: "Einzelaufstellung im Stundennachweis zu dieser Rechnung (Anlage)" },
  en: { description: SERVICE_LINE_TITLE.en, project: "Project", timesheet: "Itemised in the timesheet attached to this invoice" },
} as const;

type TaxRate = DraftInput["lines"][number]["taxRate"];

/**
 * Je Artikel eine Position mit seinen Texten, Steuersatz und Rabatt, ohne Artikel je Stundensatz „Leistungen“; darunter
 * die Projekte und der Verweis auf den Stundennachweis
 */
function billingLines(preview: BillingPreview, articles: Map<string, Article>, language: keyof typeof LINE_TEXT, taxRate: TaxRate, mode: ArticlePriceMode) {
  const text = LINE_TEXT[language];
  return preview.lines.map((line) => {
    const article = line.articleId ? articles.get(line.articleId)! : null;
    const texts = article ? articleTexts(article, language) : { description: text.description, detail: "" };
    const below = [...(line.projects.length > 0 ? [`${text.project}: ${line.projects.join(", ")}`] : []), text.timesheet];
    return {
      description: texts.description,
      detail: [...(texts.detail ? [texts.detail] : []), ...below].join("\n"),
      itemNumber: article?.number ?? "",
      ...(article ? articleArbeitskosten(article, mode) : { arbeitskosten: false }),
      quantity: line.quantity,
      unit: SERVICE_UNIT,
      unitPrice: line.rateCents,
      taxRate: article ? (article.taxRate as TaxRate) : taxRate,
      discount: line.discount ?? null,
    };
  });
}

/** Kennzeichen und Arbeitsanteil des Artikels, ein fester Betrag in der Preisart des Belegs */
function articleArbeitskosten(article: Article, mode: ArticlePriceMode) {
  const { arbeitskosten, arbeitsanteil } = arbeitskostenFelder(article);
  const from = articlePreisart(article);
  return { arbeitskosten, arbeitsanteil: convertArbeitsanteil(arbeitsanteil, article.taxRate, from, mode ?? from) };
}

/** Merkt am Eintrag, zu welchem Preis und Positionstext er abgerechnet ist: Daran prüft das Festschreiben den Stundennachweis */
async function linkEntries(tx: Tx, invoiceId: string, entries: OpenEntry[], language: keyof typeof LINE_TEXT): Promise<void> {
  for (const article of new Set(entries.map((e) => e.article?.id ?? null))) {
    const group = entries.filter((e) => (e.article?.id ?? null) === article);
    const { article: data } = group[0]!;
    await tx
      .update(schema.serviceEntries)
      .set({
        invoiceId,
        billedRateCents: article ? group[0]!.hourlyRateCents : null,
        billedDescription: data ? articleTexts(data, language).description : null,
        updatedAt: sql`now()`,
      })
      .where(
        inArray(
          schema.serviceEntries.id,
          group.map((e) => e.id),
        ),
      );
  }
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
    const defaults = await newDraftDefaults(today, await kontaktMarkenprofil(tx, data.contactId));
    const { contact, contactPersonId } = await customerDefaults(tx, data.contactId);
    const language = contact?.language ?? defaults.language;
    const steuer = kontaktSteuerFelder(contact, defaults.taxTreatment === "kleinunternehmer");
    const treatment = steuer?.taxTreatment ?? defaults.taxTreatment;
    const articles = new Map(entries.flatMap((e) => (e.article ? [[e.article.id, e.article] as const] : [])));
    const draft: DraftInput = {
      ...defaults,
      contactId: data.contactId,
      format: contact?.defaultFormat ?? (contact?.leitwegId ? "xrechnung-cii" : defaults.format),
      language,
      ...zahlungsVorgabe(defaults, contact),
      contactPersonId,
      deliveryAddress: lieferVorgabe(contact?.lieferanschriften),
      issueDate: today,
      serviceFrom: preview.from,
      serviceTo: preview.to,
      ...steuer,
      lines: mitFestemSatz(billingLines(preview, articles, language, defaults.lines[0]!.taxRate, priceModeFor(treatment)), treatment),
    };
    const invoice = await insertDraft(tx, draft);
    await linkEntries(tx, invoice.id, entries, language);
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

/** Die Einträge, die eine Rechnung enthält (Nachweis für den Kunden und für dich), nach Arbeitstag und Beginn */
export async function serviceEntriesOfInvoice(invoiceId: string) {
  return db
    .select({
      id: schema.serviceEntries.id,
      workedOn: schema.serviceEntries.workedOn,
      minutes: schema.serviceEntries.minutes,
      startMinute: schema.serviceEntries.startMinute,
      endMinute: schema.serviceEntries.endMinute,
      billableMinutes: schema.serviceEntries.billableMinutes,
      nonBillable: schema.serviceEntries.nonBillable,
      description: schema.serviceEntries.description,
      project: schema.serviceEntries.project,
      hourlyRateCents: sql<number | null>`coalesce(${schema.serviceEntries.billedRateCents}, ${schema.serviceEntries.hourlyRateCents})`.mapWith(Number),
    })
    .from(schema.serviceEntries)
    .where(eq(schema.serviceEntries.invoiceId, invoiceId))
    .orderBy(asc(schema.serviceEntries.workedOn), asc(schema.serviceEntries.startMinute), asc(schema.serviceEntries.createdAt));
}
