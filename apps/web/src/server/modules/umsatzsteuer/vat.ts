import { UserError } from "../../errors.ts";
import {
  computeUstva,
  kz83WieGebucht,
  toElsterSteuernummer,
  toWholeEuros,
  type Cents,
  type VatPeriod,
  vatReturnCorrectionProblem,
  vatReturnSendProblem,
} from "@haben/core";
import { buildUstvaXml, type ElsterClient, type ElsterResult } from "@haben/elster";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { companyIssueSentences, loadCompany } from "../stammdaten/index.ts";
import { PRODUKT_VERSION, uebermitteln, type ElsterVorgang } from "../elster/index.ts";
import { computeVatFigures } from "./vat-figures.ts";
import { loadFrequencies, periodProblem } from "./zeitraum.ts";
import { kz39For } from "./dauerfrist.ts";
import { uebernommenBegruendung, uebernommeneJahre } from "./uebernommen.ts";
import { wartendeBelegeText } from "./wartende-belege.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";

export type VatReturn = typeof schema.vatReturns.$inferSelect;

export class VatError extends UserError {}

/** Alle Anmeldungen eines Zeitraums (Monat oder Quartal), neueste zuerst. */
export async function returnsForPeriod({ year, month }: VatPeriod, q: Db | Tx = db): Promise<VatReturn[]> {
  return q
    .select()
    .from(schema.vatReturns)
    .where(and(eq(schema.vatReturns.year, year), eq(schema.vatReturns.month, month)))
    .orderBy(desc(schema.vatReturns.createdAt));
}

export async function submissionsFor(returnIds: string[]) {
  if (returnIds.length === 0) return [];
  return db
    .select({
      id: schema.vatReturnSubmissions.id,
      vatReturnId: schema.vatReturnSubmissions.vatReturnId,
      kind: schema.vatReturnSubmissions.kind,
      ok: schema.vatReturnSubmissions.ok,
      code: schema.vatReturnSubmissions.code,
      message: schema.vatReturnSubmissions.message,
      transferTicket: schema.vatReturnSubmissions.transferTicket,
      hasPdf: schema.vatReturnSubmissions.protocolPdf,
      createdAt: schema.vatReturnSubmissions.createdAt,
    })
    .from(schema.vatReturnSubmissions)
    .where(inArray(schema.vatReturnSubmissions.vatReturnId, returnIds))
    .orderBy(desc(schema.vatReturnSubmissions.createdAt))
    .then((rows) => rows.map(({ hasPdf, ...row }) => ({ ...row, hasPdf: hasPdf !== null })));
}

export interface FiguresInput {
  kz81: Cents;
  kz86: Cents;
  /** Umsätze zu 0 % nach § 12 Abs. 3 UStG (#3407) */
  kz87?: Cents;
  kz21?: Cents;
  kz45?: Cents;
  kz60?: Cents;
  kz48?: Cents;
  kz66: Cents;
  kz46?: Cents;
  kz47?: Cents;
  kz84?: Cents;
  kz85?: Cents;
  kz67?: Cents;
  kz41?: Cents;
  kz43?: Cents;
  kz89?: Cents;
  kz93?: Cents;
  kz61?: Cents;
  kz62?: Cents;
  /** Minderung der Bemessungsgrundlage bei Uneinbringlichkeit */
  kz50?: Cents;
  /** Abzug der Sondervorauszahlung in der letzten Voranmeldung des Jahres */
  kz39?: Cents;
  /** Berichtigung nach § 15a UStG, nur von Hand; Haben rechnet sie nicht (#3144) */
  kz64?: Cents;
}

/** Die gespeicherten Kennzahlen einer Anmeldung */
function stored(ustva: ReturnType<typeof computeUstva>) {
  return {
    kz81: ustva.kz81,
    kz86: ustva.kz86,
    kz87: ustva.kz87,
    kz21: ustva.kz21,
    kz45: ustva.kz45,
    kz60: ustva.kz60,
    kz48: ustva.kz48,
    kz66: ustva.kz66,
    kz46: ustva.kz46,
    kz47: ustva.kz47,
    kz84: ustva.kz84,
    kz85: ustva.kz85,
    kz67: ustva.kz67,
    kz41: ustva.kz41,
    kz43: ustva.kz43,
    kz89: ustva.kz89,
    kz93: ustva.kz93,
    kz61: ustva.kz61,
    kz62: ustva.kz62,
    kz50: ustva.kz50,
    kz39: ustva.kz39,
    kz64: ustva.kz64,
    kz83: ustva.kz83,
  };
}

/** Aus den Buchungen berechnen oder von Hand überschreiben (mit Begründung) */
export type DraftInput = { mode: "berechnet" } | ({ mode: "manuell"; reason?: string } & FiguresInput);

/** Berechnete Kennzahlen in der Form der Voranmeldung (Bemessungsgrundlagen auf volle Euro) */
export async function computedValues(period: VatPeriod, q: Db | Tx = db) {
  return (await berechnet(period, q)).werte;
}

/**
 * Wie computedValues, dazu Kz 48 ohne die Umsätze als Kleinunternehmer, wie Haben sie vor #1268 gemeldet hat: Damit
 * erkennt der Abgleich gesendeter Voranmeldungen eine ältere Anmeldung (ohne `smallBusinessRule`) als unverändert.
 * Und Kz 83 aus der gebuchten Steuer, die der Abgabevermerk neben Kz 83 von Haben annimmt (#2646).
 */
export async function berechnet(period: VatPeriod, q: Db | Tx = db) {
  const [figures, kz39] = await Promise.all([computeVatFigures(period, q), kz39For(period, q)]);
  return {
    werte: stored(computeUstva({ ...figures, kz39 })),
    kz48OhneKleinunternehmer: toWholeEuros(figures.kz48 - figures.kz48Kleinunternehmer),
    kz83WieGebucht: kz83WieGebucht({ ...figures, kz39 }),
  };
}

/** Legt den Entwurf des Zeitraums an oder aktualisiert ihn. */
export async function saveDraft(actor: string, period: VatPeriod, input: DraftInput | FiguresInput): Promise<VatReturn> {
  const draftInput: DraftInput = "mode" in input ? input : { mode: "manuell", ...input };
  const computed = await computedValues(period);
  const manual = draftInput.mode === "manuell" ? computeUstva(draftInput) : null;
  const values = {
    ...(manual ? stored(manual) : computed),
    source: draftInput.mode,
    overrideReason: draftInput.mode === "manuell" ? draftInput.reason?.trim() || null : null,
    computed,
    // Nach welcher Zuordnung die berechneten Werte entstanden sind (#1811)
    smallBusinessRule: "leistung" as const,
  };
  return withActor(actor, async (tx) => {
    const [draft] = await tx
      .select()
      .from(schema.vatReturns)
      .where(and(eq(schema.vatReturns.year, period.year), eq(schema.vatReturns.month, period.month), eq(schema.vatReturns.status, "draft")))
      .for("update");
    if (draft) {
      const [updated] = await tx
        .update(schema.vatReturns)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(schema.vatReturns.id, draft.id))
        .returning();
      return updated!;
    }
    const [sent] = await tx
      .select({ id: schema.vatReturns.id })
      .from(schema.vatReturns)
      .where(and(eq(schema.vatReturns.year, period.year), eq(schema.vatReturns.month, period.month), eq(schema.vatReturns.status, "sent")))
      .limit(1);
    if (sent) {
      throw new VatError("Für diesen Zeitraum ist schon eine Anmeldung gesendet. Lege eine berichtigte Anmeldung an.");
    }
    // Neue Anmeldungen nur für Zeiträume, die zum eingestellten Voranmeldungszeitraum passen
    const problem = periodProblem(await loadFrequencies(tx), period);
    if (problem) throw new VatError(problem);
    const [created] = await tx
      .insert(schema.vatReturns)
      .values({ year: period.year, month: period.month, ...values })
      .returning();
    return created!;
  });
}

/**
 * Berichtigte Anmeldung (Kz 10) als neuer Entwurf mit den Werten der letzten gesendeten. In einem beim Update auf das
 * Journal übernommenen Jahr (#1200) im Modus „manuell“ mit vorbelegter Begründung: Aus den Buchungen gerechnet würde die
 * Berichtigung die übernommene Abweichung still mitberichtigen. `computed` hält daneben die Rechnung aus dem Journal fest.
 */
export async function createCorrection(actor: string, period: VatPeriod): Promise<VatReturn> {
  return withActor(actor, async (tx) => {
    const [latest] = await tx
      .select()
      .from(schema.vatReturns)
      .where(and(eq(schema.vatReturns.year, period.year), eq(schema.vatReturns.month, period.month), eq(schema.vatReturns.status, "sent")))
      .orderBy(desc(schema.vatReturns.sentAt))
      .limit(1);
    // Ohne gesendete Anmeldung meldet vatReturnCorrectionProblem immer etwas
    const correctionProblem = vatReturnCorrectionProblem(latest);
    if (correctionProblem || !latest) throw new VatError(correctionProblem!);
    // Höchstens ein Entwurf je Zeitraum (eindeutiger Index): sonst nur ein interner Datenbankfehler
    const [openDraft] = await tx
      .select({ id: schema.vatReturns.id })
      .from(schema.vatReturns)
      .where(and(eq(schema.vatReturns.year, period.year), eq(schema.vatReturns.month, period.month), eq(schema.vatReturns.status, "draft")))
      .limit(1);
    if (openDraft) throw new VatError("Für diesen Zeitraum gibt es schon eine Voranmeldung als Entwurf. Sende oder lösche sie zuerst.");
    const uebernommen = latest.source === "berechnet" && (await uebernommeneJahre(tx)).has(period.year);
    const [created] = await tx
      .insert(schema.vatReturns)
      .values({
        year: period.year,
        month: period.month,
        kz81: latest.kz81,
        kz86: latest.kz86,
        kz87: latest.kz87,
        kz21: latest.kz21,
        kz45: latest.kz45,
        kz60: latest.kz60,
        kz48: latest.kz48,
        kz66: latest.kz66,
        kz46: latest.kz46,
        kz47: latest.kz47,
        kz84: latest.kz84,
        kz85: latest.kz85,
        kz67: latest.kz67,
        kz41: latest.kz41,
        kz43: latest.kz43,
        kz89: latest.kz89,
        kz93: latest.kz93,
        kz61: latest.kz61,
        kz62: latest.kz62,
        kz50: latest.kz50,
        kz39: latest.kz39,
        kz64: latest.kz64,
        // Ohne die beim Vermerk angenommene Rundung (#2646): Ein Entwurf meldet Kz 83 aus seinen Kennzahlen, wie im XML
        kz83: computeUstva(latest).kz83,
        source: uebernommen ? "manuell" : latest.source,
        overrideReason: uebernommen ? uebernommenBegruendung(period.year) : latest.overrideReason,
        computed: uebernommen ? await computedValues(period, tx) : latest.computed,
        // Gehört zu den berechneten Werten: übernommen mit ihnen, neu mit neu berechneten (#1811)
        smallBusinessRule: uebernommen ? "leistung" : latest.smallBusinessRule,
        berichtigt: true,
        correctsId: latest.id,
      })
      .returning();
    return created!;
  });
}

export type SubmitKind = ElsterVorgang;

export interface SubmitOptions {
  kind: SubmitKind;
  /** Nur für test und send */
  pin?: string;
  herstellerId?: string;
  now?: Date;
}

/**
 * Der Entwurf, wie er gesendet wird: Berechnung und Wartendprüfung sehen denselben Stand, auch wenn ein Kurs gleichzeitig
 * übernommen wird (lesende Transaktion mit „repeatable read“); ein berechneter Entwurf bekommt danach die Werte dieses Stands.
 * Hat sich der Entwurf dazwischen geändert, lehnt Haben ab.
 */
async function sendestand(actor: string, returnId: string, kind: SubmitOptions["kind"]): Promise<VatReturn> {
  const snapshot = await db.transaction(
    async (tx) => {
      const [row] = await tx
        .select({ draft: schema.vatReturns, version: sql<string>`xmin::text` })
        .from(schema.vatReturns)
        .where(eq(schema.vatReturns.id, returnId));
      if (!row) throw new VatError("Anmeldung nicht gefunden.");
      const draftProblem = vatReturnSendProblem(row.draft);
      if (draftProblem) throw new VatError(draftProblem);
      const period = { year: row.draft.year, month: row.draft.month };
      const computed = row.draft.source === "berechnet" ? await computedValues(period, tx) : null;
      if (kind === "send") {
        const wartend = await wartendeBelegeText(period, tx);
        if (wartend) throw new VatError(wartend);
      }
      return { ...row, computed };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  return withActor(actor, async (writeTx) => {
    const [row] = await writeTx
      .select({ draft: schema.vatReturns, version: sql<string>`xmin::text` })
      .from(schema.vatReturns)
      .where(eq(schema.vatReturns.id, returnId))
      .for("update");
    if (!row || row.version !== snapshot.version) throw new VatError("Der Entwurf wurde zwischenzeitlich geändert. Bitte erneut senden.");
    const draft = row.draft;
    const computed = snapshot.computed;
    if (!computed) return draft;
    const [updated] = await writeTx
      .update(schema.vatReturns)
      .set({ ...computed, computed, source: "berechnet", overrideReason: null, smallBusinessRule: "leistung", updatedAt: new Date() })
      .where(eq(schema.vatReturns.id, draft.id))
      .returning();
    return updated!;
  });
}

/**
 * Prüft oder übermittelt den Entwurf über das ELSTER-Gateway. Jeder Versuch landet in vat_return_submissions;
 * eine erfolgreiche Echtübermittlung schreibt die Anmeldung fest.
 */
export function submitReturn(actor: string, returnId: string, client: ElsterClient, options: SubmitOptions): Promise<ElsterResult> {
  return uebermitteln(client, {
    sperre: `haben.ustva.${returnId}`,
    vorgang: options.kind,
    herstellerId: options.herstellerId,
    pin: options.pin,
    vorbereiten: async ({ test, herstellerId }) => {
      let [vatReturn] = await db.select().from(schema.vatReturns).where(eq(schema.vatReturns.id, returnId));
      if (!vatReturn) throw new VatError("Anmeldung nicht gefunden.");
      const sendProblem = vatReturnSendProblem(vatReturn);
      if (sendProblem) throw new VatError(sendProblem);
      // Eine berichtigte Anmeldung gehört zu einer gesendeten und bleibt in deren Zeitraum
      const problem = vatReturn.berichtigt ? null : periodProblem(await loadFrequencies(), vatReturn);
      if (problem) throw new VatError(problem);
      vatReturn = await sendestand(actor, returnId, options.kind);
      const company = await loadCompany();
      const issues = companyIssueSentences(company);
      if (issues.length > 0) throw new VatError(issues.join(" "));
      const xml = buildUstvaXml({
        period: { year: vatReturn.year, month: vatReturn.month },
        steuernummer13: toElsterSteuernummer(company.steuernummer, company.bundesland!),
        figures: computeUstva(vatReturn),
        datenlieferant: { name: company.name, strasse: company.strasse, plz: company.plz, ort: company.ort },
        herstellerId,
        produktVersion: PRODUKT_VERSION,
        test,
        berichtigt: vatReturn.berichtigt,
        erstellungsdatum: options.now,
      });
      return { xml, daten: vatReturn };
    },
    protokollieren: (result, xml, vatReturn) =>
      withActor(actor, async (tx) => {
        await tx.insert(schema.vatReturnSubmissions).values({
          vatReturnId: vatReturn.id,
          kind: options.kind,
          ok: result.ok,
          code: result.code,
          message: result.message,
          transferTicket: result.transferTicket ?? null,
          requestXml: xml,
          responseXml: result.responseXml,
          serverResponseXml: result.serverResponseXml,
          protocolPdf: result.pdf ? Buffer.from(result.pdf) : null,
        });
        if (result.ok && options.kind === "send") {
          const now = new Date();
          await tx
            .update(schema.vatReturns)
            .set({ status: "sent", transferTicket: result.transferTicket ?? null, sentAt: now, lockedAt: now, updatedAt: now })
            .where(eq(schema.vatReturns.id, vatReturn.id));
        }
      }),
  });
}

/** Letzte gesendete Anmeldungen, für den Verlauf. */
export async function recentSentReturns(limit = 6) {
  return db
    .select({
      id: schema.vatReturns.id,
      year: schema.vatReturns.year,
      month: schema.vatReturns.month,
      kz83: schema.vatReturns.kz83,
      berichtigt: schema.vatReturns.berichtigt,
      sentAt: schema.vatReturns.sentAt,
      transferTicket: schema.vatReturns.transferTicket,
    })
    .from(schema.vatReturns)
    .where(eq(schema.vatReturns.status, "sent"))
    .orderBy(desc(schema.vatReturns.sentAt))
    .limit(limit);
}
