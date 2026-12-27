import { randomUUID } from "node:crypto";
import { aufRechtsformAngeboten, AUFLADUNG, type DirektKategorie, formatEuro, gewinnermittlungAmTag, guthabenVerrechnungPosting, inCents } from "@haben/core";
import { eq, inArray, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { today } from "../../today.ts";
import { openBooks, post } from "../buchhaltung/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { belegTotals, freigabeNachziehen } from "../umsatzsteuer/index.ts";
import { BankError } from "./bank-error.ts";
import { lieferant, openAmount } from "./verrechnung-abfragen.ts";
import { abgeschlossenesJahr, gesperrterBeleg, pruefeJahrOffen, SettlementError } from "./verrechnung.ts";
import { vorsteuerAusgleich } from "./vorsteuer-ausgleich.ts";

/*
 * Verrechnung eines Belegs mit einer Aufladung (#1908): Die Rechnung des Anbieters verbraucht das Guthaben, das mit der
 * Aufladung (#1356) schon als Aufwand gebucht ist. Gebucht wird Verbindlichkeiten an das Aufwandskonto der Aufladung, brutto
 * und ohne Steuer (guthabenVerrechnungPosting). Der Beleg ist damit bezahlt, sein Aufwand und seine Vorsteuer zählen wie bei
 * jeder Verrechnung, und die Aufladung gibt denselben Betrag wieder her. So zählt der Aufwand einmal, im Jahr der Zahlung.
 *
 * Sie steht mit einer Zeile in `document_settlements`, der des Belegs, mit `counter_allocation_id` statt eines Gegenbelegs. Alles,
 * was den Ausgleich eines Belegs liest (offener Posten, EÜR, Vorsteuer, Personenkonto), sieht sie dort. Aufgehoben wird sie wie
 * jede Verrechnung mit reverseSettlement.
 *
 * Belege über Anlagegüter bleiben außen vor: Ihre Kosten zählen über die AfA oder, geringwertig, im Jahr der Anschaffung, nicht
 * mit der Zahlung (§ 4 Abs. 3 Satz 3, § 6 Abs. 2 Satz 1 EStG). Ebenso jeder Tag, an dem die Firma bilanziert, auch im
 * Einzelunternehmen: § 11 EStG gilt dort nicht (Abs. 2 Satz 6).
 */

export const topUpSettlementSchema = z.object({
  documentId: z.uuid(),
  /** Zuordnung der Aufladung im Bankabgleich */
  allocationId: z.uuid(),
  /** Betrag ohne Vorzeichen, höchstens der offene Rest des Belegs und der Rest der Aufladung */
  amount: inCents(z.number().int().positive()),
  /** Tag der Verrechnung, frühestens der spätere von Beleg und Aufladung */
  date: z.iso.date(),
  note: z.string().trim().max(500).default(""),
});

export interface TopUp {
  id: string;
  /** Umsatz auf dem Konto, mit dem das Guthaben aufgeladen wurde */
  transactionId: string;
  date: string;
  /** Letzter Tag, an dem eine Verrechnung mit ihr aufgehoben wurde */
  reversed: string | null;
  counterparty: string;
  purpose: string;
  category: DirektKategorie;
  /** Aufgeladener Betrag und was davon noch keine Rechnung verbraucht hat */
  amount: number;
  rest: number;
}

/** Letzter Tag, an dem eine Verrechnung des Belegs oder der Aufladung aufgehoben wurde */
const letzteAufhebung = (seite: SQL) => sql`(select max(s.date) from document_settlements s where ${seite} and s.reverses_id is not null)`;

/** Aufladungen, die nicht aufgehoben sind, mit dem Betrag, den noch keine Rechnung verbraucht hat; älteste zuerst */
export async function loadTopUps(q: Db | Tx, id?: string): Promise<TopUp[]> {
  const rows = await q.execute<Omit<TopUp, "amount" | "rest"> & { amount: string; rest: string }>(sql`
    select a.id, a.transaction_id as "transactionId", greatest(a.date, t.booking_date)::text as date, t.counterparty_name as counterparty, t.purpose, a.category,
           ${letzteAufhebung(sql`s.counter_allocation_id = a.id`)}::text as reversed, -a.amount as amount,
           -a.amount + coalesce((select sum(s.amount) from document_settlements s where s.counter_allocation_id = a.id), 0) as rest
      from allocations a join bank_transactions t on t.id = a.transaction_id
     where a.kind = ${AUFLADUNG.kind} and a.amount < 0 and a.reverses_id is null
       and not exists (select 1 from allocations r where r.reverses_id = a.id)
       ${id ? sql`and a.id = ${id}` : sql``}
     order by greatest(a.date, t.booking_date), a.created_at`);
  return [...rows].map((r) => ({ ...r, amount: Number(r.amount), rest: Number(r.rest) }));
}

/** Ob der Beleg Anlagegüter kauft, auch geringwertige; die Kategorie steht an seinen Positionen, beim Altbestand am Beleg */
async function mitAnlagegut(q: Db | Tx, documentId: string): Promise<boolean> {
  const [row] = await q.execute<{ anlagegut: boolean }>(sql`
    select exists (select 1 from document_splits s where s.document_id = ${documentId} and s.category in ('anlage', 'hardware'))
        or exists (select 1 from documents d where d.id = ${documentId} and d.category in ('anlage', 'hardware')) as anlagegut`);
  return row!.anlagegut;
}

/**
 * Aufladungen mit Rest, die der Beleg verbrauchen kann, die beim selben Anbieter zuerst. Auch die übrigen stehen in der Liste: Die
 * Bank nennt den Anbieter oft anders als seine Rechnung. Leer, wo der Server die Verrechnung ablehnt. Den Tag schlägt
 * `suggested` vor: den frühesten, heute, wenn dessen Jahr abgeschlossen ist.
 */
export async function topUpCandidates(
  documentId: string,
  q: Db | Tx = db,
): Promise<(TopUp & { earliest: string; suggested: string; sameSupplier: boolean })[]> {
  const company = await loadCompany(q);
  if (!aufRechtsformAngeboten(AUFLADUNG.kind, company.rechtsform)) return [];
  const offen = (await loadTopUps(q)).filter((a) => a.rest > 0);
  if (offen.length === 0) return [];
  const [doc] = await q
    .select({
      id: schema.documents.id,
      status: schema.documents.status,
      payment: schema.documents.payment,
      supplier: schema.documents.supplierName,
      documentDate: schema.documents.documentDate,
    })
    .from(schema.documents)
    .where(eq(schema.documents.id, documentId));
  if (doc?.status !== "gebucht" || doc.payment !== "bank" || (await openAmount(documentId, q)) <= 0) return [];
  if ((await istStorniert(q, documentId)) || (await mitAnlagegut(q, documentId))) return [];
  const name = lieferant(doc.supplier);
  const wahl: Awaited<ReturnType<typeof topUpCandidates>> = [];
  for (const a of offen) {
    const earliest = await fruehesterTag(q, doc, a);
    const suggested = (await abgeschlossenesJahr(q, earliest)) === null ? earliest : today();
    if (earliest > today() || gewinnermittlungAmTag(company, suggested) === "bilanz") continue;
    wahl.push({ ...a, earliest, suggested, sameSupplier: name !== "" && lieferant(a.counterparty) === name });
  }
  return [...wahl.filter((a) => a.sameSupplier), ...wahl.filter((a) => !a.sameSupplier)];
}

/**
 * Verbraucht ist das Guthaben erst, wenn Rechnung und Aufladung da sind: der spätere der beiden Tage. War eine der beiden
 * Seiten schon verrechnet, ist sie erst ab dem Tag der Aufhebung wieder frei.
 */
async function fruehesterTag(q: Db | Tx, beleg: { id: string; documentDate: string | null }, topUp: TopUp): Promise<string> {
  const [frei] = await q.execute<{ tag: string | null }>(sql`select ${letzteAufhebung(sql`s.document_id = ${beleg.id}`)}::text as tag`);
  const tage = [topUp.date, topUp.reversed, beleg.documentDate, frei?.tag].filter((tag) => typeof tag === "string");
  return tage.sort().at(-1)!;
}

async function istStorniert(q: Db | Tx, documentId: string): Promise<boolean> {
  const c = schema.documentCancellations;
  return (await q.select({ id: c.documentId }).from(c).where(eq(c.documentId, documentId)).limit(1)).length > 0;
}

type Beleg = Awaited<ReturnType<typeof gesperrterBeleg>>;

/** Prüft den gesperrten Beleg gegen die gesperrte Aufladung */
async function pruefe(tx: Tx, doc: Beleg, topUp: TopUp, { amount, date }: z.output<typeof topUpSettlementSchema>) {
  if (doc.status !== "gebucht") throw new SettlementError(`Beleg ${doc.invoiceNumber || doc.filename} ist nicht gebucht.`);
  if (doc.payment !== "bank") throw new SettlementError("Der Beleg läuft nicht über die Bank und hat keinen offenen Posten.");
  if (await istStorniert(tx, doc.id)) throw new SettlementError("Der Beleg ist storniert und lässt sich nicht verrechnen.");
  if ((doc.gross ?? 0) <= 0) throw new SettlementError("Eine Gutschrift verbraucht kein Guthaben; verrechne sie mit einer Rechnung desselben Lieferanten.");
  if (await mitAnlagegut(tx, doc.id)) {
    throw new SettlementError(
      "Der Beleg enthält ein Anlagegut, dazu zählt auch Hardware (GWG). Seine Kosten zählen nicht mit der Zahlung; mit einer Aufladung lässt er sich nicht verrechnen.",
    );
  }
  const offen = await openAmount(doc.id, tx);
  if (offen <= 0) throw new SettlementError("Der Beleg ist bereits ausgeglichen.");
  if (topUp.rest <= 0) throw new SettlementError("Das Guthaben dieser Aufladung ist aufgebraucht.");
  const moeglich = Math.min(offen, topUp.rest);
  if (amount > moeglich) throw new SettlementError(`Mehr als ${formatEuro(moeglich)} lassen sich nicht verrechnen.`);
  const frueheste = await fruehesterTag(tx, doc, topUp);
  if (date < frueheste) {
    throw new SettlementError(`Das Datum liegt vor dem ${formatDate(frueheste)}. Vorher waren Rechnung oder Guthaben noch nicht frei.`);
  }
  if (date > today()) throw new SettlementError("Das Datum der Verrechnung liegt in der Zukunft.");
  await pruefeJahrOffen(tx, date);
}

/** Gleicht einen Beleg ganz oder teilweise mit einer Aufladung aus; mehrere Aufladungen nacheinander */
export async function settleWithTopUp(actor: string, input: z.input<typeof topUpSettlementSchema>) {
  const parsed = topUpSettlementSchema.parse(input);
  return withActor(actor, async (tx) => {
    // Erst der Beleg, dann die Aufladung: Zwei Verrechnungen zugleich verbrauchten sonst denselben Rest zweimal, und die
    // Aufladung ließe sich aufheben, während ein Beleg sie verbraucht (reverseAllocationIn sperrt dieselbe Zeile)
    const doc = await gesperrterBeleg(tx, parsed.documentId);
    await tx.select({ id: schema.allocations.id }).from(schema.allocations).where(eq(schema.allocations.id, parsed.allocationId)).for("update");
    const company = await openBooks(tx);
    if (!aufRechtsformAngeboten(AUFLADUNG.kind, company.rechtsform)) {
      throw new SettlementError(
        "In GmbH und UG ist eine Aufladung kein Aufwand, sondern eine Forderung an den Anbieter; diese Verrechnung gibt es dort nicht.",
      );
    }
    if (gewinnermittlungAmTag(company, parsed.date) === "bilanz") {
      throw new SettlementError("An diesem Tag bilanzierst du. Eine Aufladung mit der Rechnung verrechnen geht nur, solange die EÜR gilt.");
    }
    const [topUp] = await loadTopUps(tx, parsed.allocationId);
    if (!topUp) throw new SettlementError("Das ist keine Aufladung oder sie ist aufgehoben.");
    await pruefe(tx, doc, topUp, parsed);
    const amount = -parsed.amount;
    // Wie in settleDocuments vor dem Einfügen: geparkte Vorsteuer zieht die Verrechnung wie eine Zahlung (§ 15 Abs. 1 Satz 1
    // Nr. 1 Satz 3 UStG)
    const steuer = await vorsteuerAusgleich(tx, doc, await belegTotals(tx, doc), amount, company.kontenrahmen, parsed.date);
    const [zeile] = await tx
      .insert(schema.documentSettlements)
      .values({
        documentId: doc.id,
        counterAllocationId: topUp.id,
        settlementId: randomUUID(),
        date: parsed.date,
        amount,
        note: parsed.note,
        createdBy: actor,
      })
      .returning({ id: schema.documentSettlements.id });
    await post(tx, company, {
      date: parsed.date,
      description: `Verrechnung Guthaben · Beleg ${doc.invoiceNumber || doc.filename} · ${doc.supplier}`,
      sourceType: "verrechnung",
      sourceId: zeile!.id,
      lines: [...guthabenVerrechnungPosting(amount, topUp.category, company.kontenrahmen), ...steuer],
    });
    await freigabeNachziehen(tx, doc.id, company, parsed.date);
    return { id: zeile!.id, amount: parsed.amount, date: parsed.date };
  });
}

/** Vor dem Aufheben einer Aufladung: Solange ein Beleg sie verbraucht, bleibt sie, sonst stünde die Verrechnung ohne Guthaben */
export async function checkTopUpReversal(tx: Tx, parts: { id: string; kind: string }[]) {
  const ids = parts.filter((p) => p.kind === AUFLADUNG.kind).map((p) => p.id);
  if (ids.length === 0) return;
  const s = schema.documentSettlements;
  const [verrechnet] = await tx
    .select({ beleg: sql<string>`coalesce(nullif(${schema.documents.invoiceNumber}, ''), ${schema.documents.filename})` })
    .from(s)
    .innerJoin(schema.documents, eq(schema.documents.id, s.documentId))
    .where(inArray(s.counterAllocationId, ids))
    .groupBy(schema.documents.id)
    .having(sql`sum(${s.amount}) <> 0`)
    .limit(1);
  if (verrechnet) throw new BankError(`Mit dieser Aufladung ist der Beleg ${verrechnet.beleg} verrechnet; hebe zuerst die Verrechnung auf.`);
}
