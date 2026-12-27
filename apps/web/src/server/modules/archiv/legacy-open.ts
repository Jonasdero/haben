import { legacyTakeoverCutoff, TakeoverError } from "../auswertungen/index.ts";
import { addDays, gewinnermittlungAmTag, legacyReferencedInvoiceId, type TakeoverCutoff } from "@haben/core";
import { and, getTableColumns, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { ohneJit } from "../../db/ohne-jit.ts";
import { hasAsset, openAccountKinds } from "./legacy-open-arten.ts";
import { accountKindsLookup } from "./legacy-open-ust.ts";
import { openStateAt } from "./legacy-open-stand.ts";
import { takeoverPositions } from "./legacy-open-positionen.ts";
import { nonDeductible, sevdeskAccountCategoriesFor } from "./sevdesk-kategorie.ts";
import { blockerFor, LISTED_TYPES, SALES } from "./legacy-open-gruende.ts";
import { takeOver } from "./legacy-open-uebernahme.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { db, schema } from "../../db/index.ts";
import { latestFileStates } from "./dateistand.ts";
import { effectivePayDate, effectivePayment, effectivePositions, effectiveStatus } from "../auswertungen/index.ts";
import { importedTaxTreatment } from "./legacy-import-tax.ts";
import { accountingTypeUnclear, effectiveAmount, effectiveContactName, effectiveDirection, effectiveTaxes, effectiveType } from "../auswertungen/index.ts";

type LegacyVoucher = typeof schema.lexofficeVouchers.$inferSelect;

export interface OpenLegacyItem {
  id: string;
  source: LegacyVoucher["source"];
  type: string;
  direction: "einnahme" | "ausgabe";
  /** Forderung oder Verbindlichkeit am Stichtag; eine Gutschrift dreht die Richtung ihres Belegs um */
  claim: "receivable" | "payable";
  number: string;
  date: string;
  dueDate: string | null;
  contactName: string;
  gross: number;
  /** Offen am Stichtag; bei Belegen nach dem Stichtag offen heute */
  open: number;
  /** Bei unklarer Historie ist der ausgewiesene Quellsaldo kein verlässlicher Stichtagsbetrag. */
  openKnown: boolean;
  /** Davon nach dem Stichtag bezahlt: Die Zahlung ordnest du in Haben im Bankabgleich zu */
  paidAfter: number;
  /** Übernommen als Rechnung bzw. Beleg in Haben */
  takenOver: { kind: "invoice" | "document"; id: string } | null;
  /** Warum sich der Posten nicht übernehmen lässt */
  blocker: string | null;
}

/**
 * Stichtag beim Übernehmen: der angezeigte. Legt inzwischen eine Eröffnung einen anderen fest, bricht die Übernahme ab,
 * statt an einem anderen Tag zu buchen als angezeigt.
 */
async function shownCutoff(requested?: string | null): Promise<TakeoverCutoff> {
  const cutoff = await legacyTakeoverCutoff(requested);
  if (requested && cutoff.date !== requested) throw new TakeoverError("Der Stichtag hat sich inzwischen geändert. Bitte die Seite neu laden.");
  return cutoff;
}

/**
 * Rechnungen, Eingangsbelege und Gutschriften aus Lexoffice oder sevDesk, die am Stichtag offen waren und in Haben bezahlt
 * werden, dazu heute offene nach dem Stichtag, Einnahmebelege (je mit Grund, nicht übernehmbar) und schon übernommene.
 */
export async function openLegacyItems(requestedCutoff?: string | null): Promise<OpenLegacyItem[]> {
  return itemsAt((await legacyTakeoverCutoff(requestedCutoff)).date);
}

/**
 * Für den Schritt „Offene Posten übernehmen“: Stichtag und Posten. Ein ungültiger gewählter Stichtag fällt auf den
 * Vorschlag zurück und kommt als Hinweis mit.
 */
export async function openItemsOverview(
  requestedCutoff?: string | null,
): Promise<{ cutoff: TakeoverCutoff; cutoffError: string | null; items: OpenLegacyItem[] }> {
  let cutoffError: string | null = null;
  const cutoff = await legacyTakeoverCutoff(requestedCutoff).catch(async (error: unknown) => {
    if (!(error instanceof TakeoverError)) throw error;
    cutoffError = error.message;
    return legacyTakeoverCutoff();
  });
  return { cutoff, cutoffError, items: await itemsAt(cutoff.date) };
}

/** Archivbelege, die offene Posten sein können */
async function openItemVouchers() {
  // Alle Archivbelege mit korrelierten Unterabfragen: mit JIT dauerte schon das Kompilieren Sekunden (ohne-jit.ts)
  return ohneJit((tx) =>
    tx
      .select({
        ...getTableColumns(schema.lexofficeVouchers),
        type: effectiveType("lexoffice_vouchers"),
        direction: effectiveDirection("lexoffice_vouchers"),
        contactName: effectiveContactName("lexoffice_vouchers"),
        taxes: effectiveTaxes("lexoffice_vouchers"),
        positions: effectivePositions("lexoffice_vouchers"),
        status: effectiveStatus("lexoffice_vouchers"),
        payment: effectivePayment("lexoffice_vouchers"),
        payDate: effectivePayDate("lexoffice_vouchers"),
        effectiveGross: effectiveAmount("lexoffice_vouchers", "gross"),
        accountingTypeUnclear: accountingTypeUnclear("lexoffice_vouchers"),
      })
      .from(schema.lexofficeVouchers)
      // Auch die gespeicherte Art: Früher als Ausgabebeleg übernommene D-Belege bleiben als übernommen sichtbar. Belege aus der
      // Export-ZIP von sevDesk kennen keinen Zahlungsstand; offene Posten von dort trägt man von Hand ein (#1105)
      .where(
        and(
          ne(schema.lexofficeVouchers.source, "sevdesk-export"),
          or(inArray(effectiveType("lexoffice_vouchers"), [...LISTED_TYPES]), inArray(schema.lexofficeVouchers.type, [...LISTED_TYPES])),
        ),
      )
      .orderBy(schema.lexofficeVouchers.date, schema.lexofficeVouchers.number),
  );
}

/** Ob ein Archivbeleg schon als Rechnung oder Beleg übernommen ist */
async function takenOverLookup() {
  const [invoices, documents] = await Promise.all([
    db
      .select({ id: schema.invoices.id, voucherId: schema.invoices.lexofficeVoucherId })
      .from(schema.invoices)
      .where(isNotNull(schema.invoices.lexofficeVoucherId)),
    db
      .select({ id: schema.documents.id, voucherId: schema.documents.lexofficeVoucherId })
      .from(schema.documents)
      .where(isNotNull(schema.documents.lexofficeVoucherId)),
  ]);
  const invoiceBy = new Map(invoices.map((i) => [i.voucherId, i.id]));
  const documentBy = new Map(documents.map((d) => [d.voucherId, d.id]));
  return (id: string): OpenLegacyItem["takenOver"] => {
    const invoiceId = invoiceBy.get(id);
    const documentId = documentBy.get(id);
    return invoiceId ? { kind: "invoice", id: invoiceId } : documentId ? { kind: "document", id: documentId } : null;
  };
}

async function itemsAt(cutoff: string): Promise<OpenLegacyItem[]> {
  const [vouchers, takenOverOf] = await Promise.all([openItemVouchers(), takenOverLookup()]);
  const candidates = vouchers
    .map((v) => ({ voucher: v, state: openStateAt(v, cutoff), takenOver: takenOverOf(v.id) }))
    // Ein Posten ohne offenen Betrag und ohne Problem ist kein offener Posten — auch dann nicht, wenn er
    // schon übernommen wurde. Sonst füllt eine vollständig bezahlte Altdatenbank die Tabelle mit 0,00-Zeilen.
    .filter((c) => (c.state.open > 0 || c.state.issue) && (c.takenOver || LISTED_TYPES.has(c.voucher.type)));
  if (candidates.length === 0) return [];
  const files = await db
    .selectDistinct({
      voucherId: schema.lexofficeVoucherFiles.voucherId,
      role: schema.lexofficeVoucherFiles.role,
      mimeType: schema.lexofficeVoucherFiles.mimeType,
    })
    .from(schema.lexofficeVoucherFiles)
    .where(
      and(
        inArray(
          schema.lexofficeVoucherFiles.voucherId,
          candidates.map((c) => c.voucher.id),
        ),
        inArray(schema.lexofficeVoucherFiles.role, ["pdf", "anhang", "vorlage", "datev-export"]),
      ),
    );
  const withFile = new Set(files.filter((f) => f.role !== "datev-export" || f.mimeType === "application/pdf").map((f) => f.voucherId));
  const withDatevImage = new Set(files.filter((f) => f.role === "datev-export" && f.mimeType.startsWith("image/")).map((f) => f.voucherId));
  const fileStates = await latestFileStates(candidates.map((c) => c.voucher.id));
  const accountKindsOf = await accountKindsLookup(candidates.map((c) => c.voucher));
  const accountCategories = await sevdeskAccountCategoriesFor(candidates.map((c) => c.voucher));
  const company = await loadCompany();
  const gewinnermittlung = gewinnermittlungAmTag(company, addDays(cutoff, 1));
  const journalCovered = new Set(
    (
      await db.execute<{ id: string }>(sql`select i.voucher_id as id from external_imports i
    where i.kind='invoice' and exists (select 1 from external_imports j where j.source=i.source and j.kind='journal')`)
    ).map((r) => r.id),
  );
  const items: OpenLegacyItem[] = candidates.map(({ voucher: v, state, takenOver }) => ({
    id: v.id,
    source: v.source,
    type: v.type,
    direction: v.direction,
    // Eine Gutschrift (negativ) an den Kunden ist eine Verbindlichkeit, eine vom Lieferanten eine Forderung. Honorar und
    // Provision aus sevDesk stehen zur Laufzeit als Ausgabe mit positivem Betrag (sevdesk-richtung.ts)
    claim: (v.direction === "einnahme") === v.effectiveGross >= 0 ? "receivable" : "payable",
    number: v.number,
    date: v.date,
    dueDate: v.dueDate,
    contactName: v.contactName,
    gross: v.gross,
    open: state.open,
    openKnown: state.issue === null,
    paidAfter: v.date <= cutoff ? state.paidAfter : 0,
    takenOver,
    blocker:
      blockerFor(v, {
        state,
        cutoff,
        hasPdf: withFile.has(v.id) || (v.direction === "ausgabe" && withDatevImage.has(v.id)),
        fileState: fileStates.get(v.id) ?? null,
        accountKinds: openAccountKinds(v, accountKindsOf(v), company.rechtsform),
        rechtsform: company.rechtsform,
        gewinnermittlung,
        effectiveGross: v.effectiveGross,
        accountingTypeUnclear: v.accountingTypeUnclear,
        asset: hasAsset(v, accountCategories),
        nonDeductible: nonDeductible(v, accountCategories),
        positionsProblem: v.direction === "ausgabe" ? takeoverPositions(v, accountCategories).problem : null,
      }) ??
      (!takenOver && journalCovered.has(v.id)
        ? "Quelljournal bereits übernommen: Forderungen und Verbindlichkeiten vor einer weiteren Eröffnungsbuchung abgleichen."
        : v.source === "import" && !v.dueDate
          ? "Fälligkeit fehlt im Original; vor der nativen Übernahme klären."
          : !takenOver && v.direction === "einnahme" && (SALES.has(v.type) || v.effectiveGross < 0)
            ? taxProblem(v)
            : null),
  }));
  return waitForInvoices(items, new Map(candidates.map((c) => [c.voucher.id, c.voucher])));
}

/**
 * Eine Gutschrift wird Korrektur der Rechnung, auf die sie sich bezieht, wenn diese in Haben liegt. Lässt sich die Rechnung
 * selbst noch übernehmen, kommt sie zuerst (takeOverAll übernimmt in zwei Durchgängen); ist sie gesperrt, wird die Gutschrift
 * eine Korrektur ohne Original mit Verweis auf das Archiv.
 */
function waitForInvoices(
  items: OpenLegacyItem[],
  vouchers: Map<string, Pick<LegacyVoucher, "source" | "lexofficeId" | "raw"> & { effectiveGross: number }>,
): OpenLegacyItem[] {
  const key = (source: string, lexofficeId: string) => `${source}:${lexofficeId}`;
  const takeable = new Map(
    items
      .filter((i) => !i.takenOver && !i.blocker && i.direction === "einnahme" && i.gross > 0)
      .map((i) => [key(i.source, vouchers.get(i.id)!.lexofficeId), i.number]),
  );
  return items.map((item) => {
    const v = vouchers.get(item.id)!;
    if (item.takenOver || item.blocker || item.direction !== "einnahme" || v.effectiveGross >= 0) return item;
    const ref = legacyReferencedInvoiceId(v.source, v.raw);
    const invoice = ref ? takeable.get(key(v.source, ref)) : undefined;
    return invoice ? { ...item, blocker: `Gutschrift zu Rechnung ${invoice}, die noch offen ist – erst die Rechnung übernehmen` } : item;
  });
}

const taxProblem = (v: LegacyVoucher) => {
  const tax = importedTaxTreatment(v);
  return "problem" in tax ? tax.problem : null;
};

/**
 * Übernimmt einen offenen Posten aus Lexoffice oder sevDesk, damit der Zahlungseingang bzw. die Zahlung im Bankabgleich
 * zugeordnet werden kann: Rechnungen mit Original-PDF und bisheriger Nummer, Belege gebucht und gesperrt.
 * Gebucht wird gegen den Saldenvortrag, nicht als Erlös oder Aufwand; die stehen schon in den alten Büchern. Datum ist der
 * Tag nach dem Stichtag, der erste Tag in Haben, nicht der Tag der Übernahme.
 * Steht schon eine Eröffnung aus dem DATEV-Stapel nach dem Belegdatum, enthält ihr Saldo der Forderungen bzw.
 * Verbindlichkeiten den Posten bereits; dann legt die Übernahme nur Rechnung bzw. Beleg für den Bankabgleich an und bucht
 * nicht noch einmal gegen 9000.
 */
export async function takeOverLegacyItem(
  actor: string,
  voucherId: string,
  requestedCutoff?: string | null,
): Promise<{ kind: "invoice" | "document"; id: string }> {
  const cutoff = await shownCutoff(requestedCutoff);
  const items = await itemsAt(cutoff.date);
  const item = items.find((i) => i.id === voucherId);
  if (!item) throw new TakeoverError("Dieser Beleg ist in der bisherigen Buchhaltung nicht offen.");
  if (item.takenOver) throw new TakeoverError("Schon übernommen.");
  if (item.blocker) throw new TakeoverError(`Nicht übernehmbar: ${item.blocker}.`);
  return takeOver(actor, item, cutoff);
}

/**
 * Alle übernehmbaren offenen Posten auf einmal; Fehler einzelner Posten kommen zurück. Zwei Durchgänge: Eine Gutschrift wartet
 * auf die offene Rechnung, auf die sie sich bezieht, und wird danach deren Korrektur.
 */
export async function takeOverAll(actor: string, requestedCutoff?: string | null) {
  const cutoff = await shownCutoff(requestedCutoff);
  const results: { number: string; error?: string }[] = [];
  const done = new Set<string>();
  for (let pass = 0; pass < 2; pass++) await takeOverPass(actor, cutoff, done, results);
  return results;
}

async function takeOverPass(actor: string, cutoff: TakeoverCutoff, done: Set<string>, results: { number: string; error?: string }[]) {
  const items = (await itemsAt(cutoff.date)).filter((i) => !i.takenOver && !i.blocker && !done.has(i.id));
  for (const item of items) {
    done.add(item.id);
    try {
      await takeOver(actor, item, cutoff);
      results.push({ number: item.number });
    } catch (error) {
      if (!(error instanceof TakeoverError)) throw error;
      results.push({ number: item.number, error: error.message });
    }
  }
}
