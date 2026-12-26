import {
  ACCOUNTS,
  documentEuerEffects,
  gemischterAbzug,
  journalDocumentEuerEffects,
  type DocumentEuerEffect,
  type EuerHerkunft,
  type EuerPayment,
} from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { abrechnungPrivatteil, auswertungsKontierung, positionenJeBeleg } from "../belege/index.ts";
import { loadOwnAccountNumbers } from "../eigene-konten/index.ts";
import { abzugZeilen, documentsMitEntnahme } from "../umsatzsteuer/index.ts";
import { documentTotalsById } from "./euer-belege.ts";
import { bloecke, buchungenJe, offenerPosten, zwischenkontoAlsVorsteuer, type Buchung } from "./euer-journal-buchungen.ts";

export interface BelegZahlungsEreignis {
  id: string;
  date: string;
  paid: number;
  reversesId: string | null;
  sourceType: "allocation" | "verrechnung" | "ausbuchung";
}

/** Ausgleiche je Beleg in der Reihenfolge der EÜR, einschließlich Zahlungen früherer Jahre. */
export async function belegZahlungsHistorie(q: Db | Tx, ids: string[]): Promise<Map<string, BelegZahlungsEreignis[]>> {
  const result = new Map<string, BelegZahlungsEreignis[]>();
  for (const block of bloecke([...new Set(ids)])) {
    const rows = await q.execute<{
      id: string;
      document_id: string;
      datum: string;
      paid: number | string;
      reverses_id: string | null;
      quelle: BelegZahlungsEreignis["sourceType"];
    }>(sql`
      select id, document_id, datum::text as datum, paid, reverses_id, quelle from (
        select a.id, a.document_id, -a.amount as paid, a.reverses_id,
          coalesce(a.date, b.booking_date) as datum, a.created_at, 'allocation' as quelle
          from allocations a join bank_transactions b on b.id = a.transaction_id
         where ${inArray(sql`a.document_id`, block)} and a.kind = 'document'
        union all
        select id, document_id, -amount, reverses_id, date, created_at, 'verrechnung' from document_settlements
         where ${inArray(schema.documentSettlements.documentId, block)}
        union all
        select id, document_id, -amount, reverses_id, date, created_at, 'ausbuchung' from write_offs
         where ${inArray(schema.writeOffs.documentId, block)} and kind = 'kursdifferenz'
      ) zahlungen order by zahlungen.datum, created_at, id`);
    for (const row of rows) {
      const events = result.get(row.document_id) ?? [];
      events.push({ id: row.id, date: row.datum, paid: Number(row.paid), reversesId: row.reverses_id, sourceType: row.quelle });
      result.set(row.document_id, events);
    }
  }
  return result;
}

/**
 * Zahlungswirkungen eines Belegs mit Entnahmezeile aus seinen gebuchten Zeilen ohne offenen Posten, die Zwischenkonten wie
 * die entstandene Steuer (dieselbe Stelle wie euer-journal-wirkung). Am stornierten Beleg ist nichts mehr offen, seine
 * Zahlungen wirken nicht; eine Verrechnung wirkt weiter wie vor dem Storno (wirkungVerrechnung).
 */
function wirkungenAusBuchung(
  gebucht: readonly Buchung[],
  herkunft: EuerHerkunft,
  events: readonly BelegZahlungsEreignis[],
  nebenbuch: ReadonlyMap<string, DocumentEuerEffect>,
): Map<string, DocumentEuerEffect> {
  const kontenrahmen = gebucht[0]?.kontenrahmen ?? "SKR03";
  const offen = (buchungen: readonly Buchung[]) =>
    buchungen
      .flatMap((b) => b.zeilen)
      .filter((z) => offenerPosten(kontenrahmen, z))
      .reduce((sum, z) => sum + z.debit - z.credit, 0);
  // Geparkte Vorsteuer zählt nur, soweit ein Ausgleich sie vom Zwischenkonto umbucht (vorsteuerAnteile / paidTaxShares)
  const geparkt = gebucht.some((b) => b.zeilen.some((z) => z.account === ACCOUNTS[kontenrahmen].vorsteuerNochNichtAbziehbar))
    ? new Map([...nebenbuch].map(([id, effect]) => [id, effect.vorsteuer]))
    : undefined;
  const verteilt = (buchungen: readonly Buchung[]) => {
    const zeilen = zwischenkontoAlsVorsteuer(
      kontenrahmen,
      buchungen.flatMap((b) => b.zeilen),
    );
    return journalDocumentEuerEffects(kontenrahmen, zeilen, offen(buchungen), herkunft, events, geparkt);
  };
  const wirkungen = verteilt(gebucht);
  if (offen(gebucht) !== 0) return wirkungen;
  const vorStorno = verteilt(gebucht.filter((b) => b.reversesId === null));
  for (const { id, sourceType } of events) if (sourceType === "verrechnung") wirkungen.set(id, vorStorno.get(id)!);
  return wirkungen;
}

/**
 * Teilabzüge und Belege mit Entnahmezeile über alle bisherigen Zahlungen fortschreiben, auch über den Jahreswechsel. Gelesen werden ausschließlich
 * vorhandene Zuordnungen, Verrechnungen und Kursdifferenzen; Skonto ist keine EÜR-Zahlung. Es wird nichts gespeichert.
 *
 * Belege mit Entnahmezeile lesen ihren Zahlungsanteil direkt aus den gebuchten Journalzeilen (#2041), Belege ohne sie
 * rechnen unverändert über `documentEuerEffects` (Akzeptanzkriterium 3).
 */
export async function belegZahlungsWirkungen(
  q: Db | Tx,
  ids: string[],
  historie: ReadonlyMap<string, readonly BelegZahlungsEreignis[]>,
): Promise<Map<string, DocumentEuerEffect>> {
  const result = new Map<string, DocumentEuerEffect>();
  if (ids.length === 0) return result;
  const { totals, selbstGeschuldet } = await documentTotalsById(ids, q);
  // Kumuliert fortgeschrieben werden Teilabzüge und Belege mit Entnahmezeile (#1975): Je Zahlung gerundet ergäben ihre
  // Zeilen über mehrere Raten einen Cent mehr oder weniger Aufwand als die Vollzahlung.
  const mitEntnahme = await documentsMitEntnahme(ids, q);
  const anteilszeilen = await abzugZeilen(ids, q);
  const partial = ids.filter(
    (id) =>
      mitEntnahme.has(id) ||
      totals
        .get(id)
        ?.taxes.some(
          (t) => ((t.vorsteuerAnteil ?? 0) > 0 && (t.vorsteuerAnteil ?? 10_000) < 10_000) || gemischterAbzug(anteilszeilen.get(id) ?? [], t.rate) !== null,
        ),
  );
  if (partial.length === 0) return result;
  const d = schema.documents;
  const docs = await q.select({ id: d.id, privateShare: d.privateShare, abrechnung: d.abrechnung }).from(d).where(inArray(d.id, partial));
  const amountRows = await q
    .select({
      documentId: schema.documentAmounts.documentId,
      taxRate: schema.documentAmounts.taxRate,
      net: schema.documentAmounts.net,
      tax: schema.documentAmounts.tax,
    })
    .from(schema.documentAmounts)
    .where(inArray(schema.documentAmounts.documentId, partial));
  const amountsJe = new Map<string, typeof amountRows>();
  for (const a of amountRows) amountsJe.set(a.documentId, [...(amountsJe.get(a.documentId) ?? []), a]);
  // Mit Kontonummer der eigenen Sachkonten: Die EÜR rundet Bewirtung je Journalzeile wie die Buchung (#1975)
  const eigene = await loadOwnAccountNumbers(q);
  const positionen = await positionenJeBeleg(partial, q);
  const gebucht = await buchungenJe(
    q,
    "document",
    partial.filter((id) => mitEntnahme.has(id)),
  );
  for (const doc of docs) {
    // § 13b: die Zeilen behalten ihre Steuer; die EÜR rechnet mit selbstGeschuldet nur netto (euer-beleg.ts, #1975)
    const positionenDesBelegs = positionen.get(doc.id) ?? [];
    const { category, splits: lines } = auswertungsKontierung(positionenDesBelegs, eigene);
    // Abrechnung mit Privatanteil (#3005): Die Entnahme gilt für die Differenz, wie im Nebenbuch (euer-journal-nebenbuch)
    const privat = doc.abrechnung === null ? null : abrechnungPrivatteil(amountsJe.get(doc.id) ?? [], positionenDesBelegs);
    const payment: Extract<EuerPayment, { kind: "document" }> = {
      kind: "document",
      date: "",
      paid: 0,
      totals: totals.get(doc.id)!,
      privateShare: doc.privateShare,
      category,
      // Die Beträge einer Abrechnung sind die Differenz; die Kostenpositionen sind nur die Aufstellung (#3005)
      ...(doc.abrechnung === null && lines ? { splits: lines } : {}),
      ...(privat && !privat.verschieden && privat.privatteil.length > 0 ? { entnahme: privat.privatteil } : {}),
      ...(selbstGeschuldet.has(doc.id) ? { selbstGeschuldet: selbstGeschuldet.get(doc.id)! } : {}),
    };
    const events = historie.get(doc.id) ?? [];
    const nebenbuch = documentEuerEffects(payment, events);
    if (!mitEntnahme.has(doc.id)) {
      for (const [id, effect] of nebenbuch) result.set(id, effect);
      continue;
    }
    for (const [id, effect] of wirkungenAusBuchung(gebucht.get(doc.id) ?? [], category === "anlage" ? "anlage" : "sonst", events, nebenbuch))
      result.set(id, effect);
  }
  return result;
}
