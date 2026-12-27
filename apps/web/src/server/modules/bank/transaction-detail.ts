// Ein Umsatz mit Zuordnungen und Vorschlägen für den offenen Teil

import { aufKontoAngeboten, suggestLohnsteuer, suggestSozialversicherung } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { bankOpenAmountSql as openAmountSql } from "../../db/bank-open.ts";
import { lstaZahlbetraege } from "../lohn/index.ts";
import { offeneSvBeitraege } from "./sv-offen.ts";
import { dauerbelegPreise } from "./dauerbeleg-preis.ts";
import { dauerbelegSuggestions } from "./dauerbeleg-vorschlaege.ts";
import { ustvaOpenItems } from "../umsatzsteuer/index.ts";
import { directDebitMatch } from "./lastschrift-abgleich.ts";
import { postenJeAufruf } from "./posten-je-aufruf.ts";
import { sammelrechnungVorschlag } from "./sammelrechnung.ts";
import { privatStand } from "./privat-kennzeichnung.ts";
import { learnedDirectSuggestions } from "./learned-suggestions.ts";
import { geldtransitVorschlag } from "./geldtransit-vorschlag.ts";
import { vorschlaegeImDetail } from "./vorschlaege-verteilen.ts";
import { freieGegenbuchungen } from "./transfers.ts";
import { duplicateReviewsForTransaction } from "./duplicate-review.ts";
import { transactionAllocations } from "./transaction-allocations.ts";
import { reassignmentSources } from "./allocation-reassignment.ts";

export async function transactionDetail(id: string, jeAufruf = postenJeAufruf()) {
  const [tx] = await db
    .select({
      id: schema.bankTransactions.id,
      bankAccountId: schema.bankTransactions.bankAccountId,
      bookingDate: schema.bankTransactions.bookingDate,
      valueDate: schema.bankTransactions.valueDate,
      amount: schema.bankTransactions.amount,
      currency: schema.bankTransactions.currency,
      counterpartyName: schema.bankTransactions.counterpartyName,
      counterpartyIban: schema.bankTransactions.counterpartyIban,
      purpose: schema.bankTransactions.purpose,
      type: schema.bankTransactions.type,
      bankReference: schema.bankTransactions.bankReference,
      endToEndId: schema.bankTransactions.endToEndId,
      open: openAmountSql.mapWith(Number),
    })
    .from(schema.bankTransactions)
    .where(eq(schema.bankTransactions.id, id));
  if (!tx) return null;
  const allocations = await transactionAllocations(id);
  const reassignment = tx.open === 0 || !allocations.some((allocation) => allocation.reversed) ? [] : await reassignmentSources(db, id);

  const duplicateReviews = await duplicateReviewsForTransaction(tx.id);
  const automatic = duplicateReviews.every((review) => review.decision === "distinct");
  // Offene Rechnungen und Belege, dazu Zahllast und Erstattung abgegebener Voranmeldungen
  const [posten, voranmeldungen] = tx.open === 0 ? [[], []] : [await jeAufruf.posten(), await ustvaOpenItems()];
  const items = [...posten, ...voranmeldungen];
  // Ohne Rechnung: Vorschlag aus dem Zweck der Konten, bei Geldtransit mit der Gegenbuchung auf dem anderen Konto
  const accounts = await jeAufruf.konten();
  const account = accounts.find((a) => a.id === tx.bankAccountId);
  // Für den noch offenen Teil; was die Liste einem anderen Umsatz vorschlägt, fehlt, außer der Umsatz nennt seinen Posten (#3739)
  const suggestions = !automatic || tx.open === 0 ? [] : await vorschlaegeImDetail(tx, voranmeldungen, await jeAufruf.verteilung());
  const candidates = items.filter((i) => Math.sign(i.open) === Math.sign(tx.amount));
  // Sammelrechnung des Monats an einer Gebührenzeile eines Zahlungsdienstleisters (#680)
  const { sammelrechnung, sammelbeleg } = automatic ? await sammelrechnungVorschlag(tx, account?.purpose, items) : { sammelrechnung: null, sammelbeleg: null };
  const transit = automatic && account && tx.open === tx.amount ? await geldtransitVorschlag(tx, account, accounts) : null;
  const counterpart = transit?.counterpart ?? null;
  let direct = transit?.direct ?? null;
  // Ohne Vorschlag wählt die Person die Gegenbuchung auf einem anderen eigenen Konto selbst, etwa bei „Anderer Zahlungsdienstleister“ (#2094)
  const freieGegenbuchung = automatic && !counterpart && tx.open === tx.amount ? await freieGegenbuchungen(tx.id) : [];
  // Lohnsteuer: Lastschrift des Finanzamts über den Gesamtbetrag einer übermittelten Lohnsteuer-Anmeldung
  if (automatic && !direct && tx.open === tx.amount) direct = suggestLohnsteuer(tx, await lstaZahlbetraege());
  if (automatic && !direct && tx.open === tx.amount) direct = suggestSozialversicherung(tx, await offeneSvBeitraege());
  // Sonst aus früheren Buchungen derselben Gegenpartei (Gebühren, Privat …), schwächer als die Regeln der Kontozwecke
  if (automatic && !direct && account && tx.open === tx.amount) direct = (await learnedDirectSuggestions([tx])).get(tx.id) ?? null;
  // Was auf diesem Konto nicht buchbar ist, wird auch nicht vorgeschlagen, etwa gelernte Gebühren auf dem Privatkonto (#873)
  if (direct && !aufKontoAngeboten(direct.kind, account?.purpose ?? null)) direct = null;
  // Für die Aufteilung auch Posten in Gegenrichtung, etwa der Gebührenbeleg in einer Auszahlung
  // Belege aus Dauerbelegen, die noch zu prüfen sind: auf Klick buchen und zuordnen (bookAndAllocateDauerbeleg)
  const dauerbelege = !automatic || tx.open === 0 ? [] : await dauerbelegSuggestions({ ...tx, amount: tx.open });
  // Lastschriften aus Haben (#445): Sammelgutschrift aufteilen oder Rücklastschrift zuordnen
  const lastschrift = automatic ? await directDebitMatch(tx) : null;
  // Der Sammelbeleg des Monats steht ganz oben, damit er in der Oberfläche als Treffer erscheint
  const vorschlaege = sammelbeleg ? [sammelbeleg, ...suggestions.filter((s) => s.item.id !== sammelbeleg.item.id)] : suggestions;
  // Für die Kennzeichnung „privat, kein Betriebsvorgang" (#1088): Zweck des Kontos und bestehende Markierung
  const stand = await privatStand(tx.id, tx.bankAccountId);
  // Dieselbe Referenz im Konto des Dienstleisters (#1949): Ein Beleg gehört zur Zahlung dort; von Hand bleibt er wählbar
  const ohneBelege = counterpart?.ueberReferenz === true;
  return {
    ...stand,
    lastschrift: ohneBelege ? null : lastschrift,
    duplicateReviews,
    transaction: tx,
    allocations,
    reassignment,
    suggestions: ohneBelege ? [] : vorschlaege,
    sammelrechnung,
    candidates,
    splitCandidates: items,
    dauerbelege: ohneBelege ? [] : dauerbelege,
    dauerbelegPreise: await dauerbelegPreise(tx.id),
    direct: direct ? { ...direct, counterpart } : null,
    freieGegenbuchungen: freieGegenbuchung,
  };
}
