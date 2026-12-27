import { fuegeNachRangEin, suggestMatches, verteileVorschlaege, type MatchTransaction, type OpenItem, type OwnAccount, type Suggestion } from "@haben/core";
import { type Db, db, type Tx } from "../../db/index.ts";
import { referenzGegenbuchungen } from "./geldtransit-referenz.ts";
import { offeneMitBetrag } from "./transaction-list.ts";

type Umsatz = Omit<MatchTransaction, "kontoIban"> & { id: string; bankAccountId: string; open: number; currency: string };

/**
 * Vorschläge der Umsätze aus den offenen Posten, jeder genau getroffene Posten nur bei einem Umsatz (#3739,
 * `verteileVorschlaege`). Verglichen wird mit allen offenen Umsätzen über denselben Betrag, auch auf anderen Konten: Sonst
 * hinge der Vorschlag davon ab, welche Umsätze gerade geladen sind, und die Sammelbestätigung buchte einen anderen Posten
 * als den gezeigten.
 *
 * Ein Umsatz mit einem Gegenstück über die gemeinsame Referenz (#1949) ist Geldtransit und nimmt nicht teil. Sonst belegte die
 * Lastschrift von PayPal den Beleg, ohne ihn zu zeigen, und an der Zahlung im PayPal-Konto stünde „Beleg fehlt“.
 *
 * Für eine Anfrage: Der Filter „Mit Vorschlag“ fragt Seite für Seite, und was eine Seite berechnet hat, gilt für die nächste.
 */
export function vorschlagsverteilung(items: OpenItem[], konten: readonly OwnAccount[], q: Db | Tx = db) {
  const ibans = new Map(konten.map((konto) => [konto.id, konto.iban]));
  const mitVorschlaegen = (umsatz: Umsatz, geldtransit: boolean) => {
    // Der offene Teil des Umsatzes; das Konto zählt für Rechnungen auf diese IBAN (#1887)
    const tx = { ...umsatz, amount: umsatz.open, kontoIban: ibans.get(umsatz.bankAccountId) ?? null };
    return { tx, vorschlaege: geldtransit ? [] : suggestMatches(tx, items, items.length) };
  };
  const berechnet = new Map<string, ReturnType<typeof mitVorschlaegen>>();
  /** Beträge, deren Umsätze schon geladen sind */
  const betraege = new Set<number>();
  // let: die letzte Verteilung und wie viele Umsätze sie kannte; ohne neue gilt sie für die nächste Seite weiter
  let stand = { anzahl: 0, verteilt: new Map<string, Suggestion[]>() };
  const ergaenze = async (umsaetze: readonly Umsatz[]) => {
    const neue = umsaetze.filter((umsatz) => !berechnet.has(umsatz.id));
    const ueberReferenz = await referenzGegenbuchungen(neue, konten, q);
    for (const umsatz of neue) berechnet.set(umsatz.id, mitVorschlaegen(umsatz, ueberReferenz.has(umsatz.id)));
  };
  return async (umsaetze: readonly Umsatz[]): Promise<Map<string, Suggestion[]>> => {
    await ergaenze(umsaetze);
    const gefragte = umsaetze.flatMap(({ id }) => berechnet.get(id)!.vorschlaege.map(({ item }) => item.open));
    const fehlende = [...new Set(gefragte)].filter((betrag) => !betraege.has(betrag));
    for (const betrag of fehlende) betraege.add(betrag);
    await ergaenze(await offeneMitBetrag(fehlende, q));
    if (berechnet.size > stand.anzahl) stand = { anzahl: berechnet.size, verteilt: verteileVorschlaege([...berechnet.values()]) };
    return stand.verteilt;
  };
}

/**
 * Die besten drei Vorschläge der Detailansicht. Rechnungen und Belege verteilt sie wie die Liste, die keine Voranmeldungen
 * kennt; eine passende Voranmeldung kommt nach ihrem Rang dazu.
 */
export async function vorschlaegeImDetail(
  umsatz: Umsatz,
  voranmeldungen: OpenItem[],
  verteilung: ReturnType<typeof vorschlagsverteilung>,
): Promise<Suggestion[]> {
  const posten = (await verteilung([umsatz])).get(umsatz.id) ?? [];
  const tx = { ...umsatz, amount: umsatz.open };
  return fuegeNachRangEin(tx, posten, suggestMatches(tx, voranmeldungen)).slice(0, 3);
}
