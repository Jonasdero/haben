// PayPal-Gebühren ohne Klick auf die Nebenkosten des Geldverkehrs buchen (#3607), je Konto einschaltbar. Ohne
// Umsatzsteuer: Umsätze im Zahlungsverkehr sind steuerfrei (§ 4 Nr. 8 Buchst. d UStG)

import { and, asc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { withActor } from "../../db/actor.ts";
import { bankDuplicateConfirmedSql, bankDuplicatePendingSql, bankNeutralizedSql } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { allocateIn } from "./allocation.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "./auto-zuordnung-kennzeichen.ts";
import type { AutoLauf, Meldung } from "./auto-meldungen.ts";
import { ohneOffenenKonflikt } from "./auto-umsaetze.ts";
import { zugeordnet } from "./auto-umsaetze.ts";
import { lockTransactions } from "./payment-booking.ts";

/**
 * PayPal-Konten, auf denen die Automatik bucht: eingeschaltet, weder stillgelegt noch ausgeschlossen (#2864), wie bei den
 * Rechnungen (auto-zuordnung.ts). Ein Privatkonto hat die Einstellung nie (Check an bank_accounts).
 */
const mitAutomatik = and(
  eq(schema.bankAccounts.autoFeeBookingEnabled, true),
  eq(schema.bankAccounts.provider, "paypal"),
  isNull(schema.bankAccounts.closedOn),
  isNull(schema.bankAccounts.excludedAt),
);

/**
 * Offene, nie zugeordnete Gebühren der PayPal-Konten mit eingeschalteter Automatik. Nur das Gebührenfeld einer
 * Transaktion aus dem Abruf (Komponente `fee` des Importvertrags): PayPal nennt es selbst als Gebühr. Eigenständige
 * Gebührenzeilen (Komponente `main`, etwa eine Monats- oder Konfliktgebühr) bleiben offen, ebenso Umsätze, die nur aus
 * einer Datei stammen, und solche, zu denen eine geänderte Lieferung noch zu klären ist. Wer eine Zuordnung aufhebt, hat
 * entschieden: Die Gebühr wird nicht wieder gebucht.
 */
async function offeneGebuehren() {
  const t = schema.bankTransactions;
  const a = schema.bankAccounts;
  const m = schema.importMovements;
  const q = schema.importSources;
  return db
    .select({ id: t.id, bookingDate: t.bookingDate, counterpartyName: t.counterpartyName })
    .from(t)
    .innerJoin(a, eq(a.id, t.bankAccountId))
    .innerJoin(m, and(eq(m.transactionId, t.id), eq(m.component, "fee")))
    .innerJoin(q, and(eq(q.id, m.sourceId), eq(q.provider, "paypal")))
    .where(
      and(
        mitAutomatik,
        sql`not ${bankNeutralizedSql} and not ${bankDuplicateConfirmedSql} and not (${bankDuplicatePendingSql})`,
        notExists(db.select({ id: schema.allocations.id }).from(schema.allocations).where(eq(schema.allocations.transactionId, t.id))),
        ohneOffenenKonflikt(t.id),
      ),
    )
    .orderBy(asc(t.bookingDate), asc(t.id));
}

/**
 * Bucht den ganzen Umsatz wie „Gebühren“ im Abgleich; false, wenn er inzwischen zugeordnet wurde oder das Konto die Automatik
 * nicht mehr hat. Von Hand geht eine Gebühr auch auf dem privaten Konto (aufKontoBuchbar), die Buchung selbst hielte also
 * nichts auf. Die Sperre am Konto, vor der am Umsatz wie beim Import, hält es bis zur Buchung so.
 */
function gebuehrBuchen(transactionId: string): Promise<boolean> {
  return withActor(AUTO_ZUORDNUNG_ACTOR, async (tx) => {
    const kontoDesUmsatzes = tx
      .select({ id: schema.bankTransactions.bankAccountId })
      .from(schema.bankTransactions)
      .where(eq(schema.bankTransactions.id, transactionId));
    const [konto] = await tx
      .select({ id: schema.bankAccounts.id })
      .from(schema.bankAccounts)
      .where(and(inArray(schema.bankAccounts.id, kontoDesUmsatzes), mitAutomatik))
      .for("share");
    if (!konto) return false;
    await lockTransactions(tx, [transactionId]);
    if (await zugeordnet([transactionId], tx)) return false;
    const [umsatz] = await tx
      .select({ amount: schema.bankTransactions.amount })
      .from(schema.bankTransactions)
      .where(eq(schema.bankTransactions.id, transactionId));
    if (!umsatz) return false;
    await allocateIn(tx, { kind: "gebuehren", transactionId, amount: umsatz.amount });
    return true;
  });
}

/**
 * Bucht jede offene Gebühr in einer eigenen Transaktion. In einen gemeldeten Zeitraum bucht die Automatik wie bei den
 * Rechnungen nicht; der Umsatz bleibt offen und wird gemeldet.
 */
export async function gebuehrenBuchen(): Promise<AutoLauf> {
  const meldungen: Meldung[] = [];
  const gebucht: boolean[] = [];
  for (const { id, bookingDate, counterpartyName } of await offeneGebuehren()) {
    const umsatz = `${counterpartyName || "ohne Gegenpartei"} vom ${formatDate(bookingDate)}`;
    if (await periodReported(db, bookingDate)) {
      meldungen.push({
        umsatzId: id,
        text: `Automatische Zuordnung: Die Gebühr ${umsatz} bleibt offen, ihr Zeitraum ist schon gemeldet (Voranmeldung, Jahreserklärung oder abgeschlossenes Jahr). Buche sie von Hand, wenn sie dorthin gehört.`,
      });
      continue;
    }
    try {
      gebucht.push(await gebuehrBuchen(id));
    } catch (error) {
      meldungen.push({ umsatzId: id, text: `Automatische Zuordnung (Gebühr ${umsatz}): ${error instanceof Error ? error.message : "Unbekannter Fehler"}` });
    }
  }
  return { gebucht: gebucht.filter(Boolean).length, meldungen };
}
