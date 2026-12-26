import { andererMix, kalenderjahr, recordedTaxShares, type InvoiceTotals } from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { korrekturStaende, restNachKorrekturen, type StandDerKorrektur } from "../bank/index.ts";
import { invoiceTaxReader, invoiceTotalsById, refundOnly } from "../rechnungen/index.ts";
import {
  ausgleicheZu,
  fehlerJe,
  imJahr,
  rechnungenMitStaenden,
  spaeterAusgeglichen,
  standDer,
  zahlungenMitErstattungen,
  type Ausgleich,
  type Damals,
  type Geprueft,
  type MitStaenden,
} from "./abgleich-neuer-satz.ts";
import { nachgebuchtHinweis, type VerrechnungsZeile } from "./abgleich-steuerumbuchung.ts";

/*
 * Vorgang gegen Buchung: Skonto und Forderungsausfall nach einer Rechnungskorrektur, von vor #3862, #3906 und #4136. Sie mindern
 * nur ihren Anteil an den Entgelten nach der Korrektur, ob sie noch offen, verrechnet oder erstattet ist (§ 17 Abs. 1 und Abs. 2
 * Nr. 1 UStG). Früher trugen sie zusätzlich den Unterschied der Zahlungen davor zu diesem Rest, oder die erstattete Korrektur
 * zählte nicht. Haben ändert diese Buchungen nicht von selbst, der Abgleich nennt sie.
 *
 * Nachgerechnet wird jede Ausbuchung einer solchen Rechnung aus dem Stand, der beim Buchen galt (`fehlerJe`), gegen die
 * früheren, wie sie gebucht sind. So gleicht nur eine richtig gebuchte den Fehler einer früheren aus.
 *
 * Bei Ist meldet nicht die Ausbuchung, sondern die Zahlung danach, und zwar um denselben Betrag in die andere Richtung falsch.
 * Genannt werden deshalb die Zahlungen des Jahres; solange keine folgt, die Ausbuchung, denn noch lässt sie sich ohne Folgen
 * berichtigen.
 *
 * Bei Soll mit Leistungsdatum bucht der Anzahlungsplan die Steuer. Nahm die Korrektur einen Satz ganz zurück, fehlte dem Anteil
 * die Zeile dazu, und der Plan verteilt ihn bis zur Verrechnung über die volle Rechnung (recordedTaxShares). Hier zählt deshalb,
 * was der Plan liest. Die Verrechnung berichtigt das im Monat der Ausbuchung, nach dem Abschluss des Jahres aber erst an ihrem
 * eigenen Tag (nochZuBuchen in advance-vat.ts); dann bleibt das Jahr der Ausbuchung falsch.
 *
 * Die alte Aufteilung rundete manchmal um einen Cent anders. Das ist kein Fehler, bis zu einem Cent je Ausbuchung bleibt
 * ungenannt.
 *
 * Nicht geprüft sind Ausbuchungen ohne gespeicherten Anteil und Kursdifferenzen. Neben einer offenen Korrektur mit einem neuen
 * Satz weist Haben eine Ausbuchung seit #2136 ab; eine ältere ist so nachgerechnet, als gäbe es nur die verrechneten Korrekturen.
 * Hat eine Version vor #2136 mehr ausgebucht, als nach der offenen Korrektur übrig war, nennt der Abgleich die Rechnung, rechnet
 * das erwartete Entgelt aber mit dem zu hohen Betrag.
 *
 * Weitere Grenzen:
 * - Ist: Sind zwei Ausbuchungen entgegengesetzt falsch und die Zahlungen danach in zwei Jahren, kann das eine Jahr als Ausgleich
 *   des anderen gelten; genannt ist die Rechnung dann nur in einem.
 * - Ist: Räumte eine Ausbuchung neben einer offenen Korrektur mit einem neuen Satz genau den Rest nach dieser Korrektur, gilt sie
 *   als Teil und ist zu Unrecht genannt. Die Umsatzsteuer stimmt, neu gebucht verschwindet der Eintrag.
 * - Soll mit Leistungsdatum: Hat eine Zahlung den Fehler mitgetragen und sind Ausbuchung und Rechnung zurückgenommen, bleibt das
 *   Jahr der Zahlung ungenannt.
 * - Abweichendes Wirtschaftsjahr: Endet es mitten im Kalenderjahr und ist nur dieser Teil abgeschlossen, zählen auch die
 *   Ausbuchungen danach mit dem Stand am Jahresende; das gebuchte Entgelt kann dann vom gemeldeten abweichen.
 */

/** Je Skonto und Forderungsausfall nach einer Korrektur der Stand der Korrekturen beim Buchen */
type BeimAusbuchen = Map<string, StandDerKorrektur[]>;

function korrekturenBeimAusbuchen(q: Db | Tx): Promise<BeimAusbuchen> {
  const w = schema.writeOffs;
  const gewaehlt = sql`${w.kind} in ('skonto', 'forderungsausfall') and ${w.reversesId} is null and ${w.taxShares} is not null and ${w.invoiceId} is not null`;
  return korrekturStaende(sql`select ${w.id}, ${w.invoiceId}, ${w.createdAt} from ${w} where ${gewaehlt}`, q);
}

/** Was beim Buchen eines Ausgleichs galt, mit dem Stand der Korrekturen damals; `imPlan`: die Stände, über die der Plan Ausbuchungen liest */
function standBeimBuchen(
  { totals, mixe }: MitStaenden,
  beimAusbuchen: BeimAusbuchen,
  korrekturen: ReadonlyMap<string, InvoiceTotals>,
  imPlan: InvoiceTotals[] | null,
) {
  return (a: Ausgleich, davor: readonly Ausgleich[]): Damals => {
    const staende = mixe(a.verrechnungenDavor);
    const nachKorrekturen = restNachKorrekturen(totals, beimAusbuchen.get(a.id) ?? [], korrekturen, {
      ausgebucht: davor.filter((d) => !d.zahlung).reduce((summe, d) => summe + d.betrag, a.betrag),
      nachVerrechnungen: (mix) => mixe(a.verrechnungenDavor, mix)[0]!,
    });
    const { zuErledigen: rest, entgelt: eigenerRest } = nachKorrekturen ?? { zuErledigen: staende[0]!, entgelt: staende[0]! };
    return {
      rest,
      eigenerRest,
      geaendert: [rest, eigenerRest, ...staende].some((mix) => andererMix(totals, mix)),
      nachrechnen: !a.zahlung && !a.kursdifferenz && a.anteile !== null,
      gebucht:
        imPlan && !a.zahlung ? recordedTaxShares(totals, a.betrag, a.anteile, imPlan) : (a.anteile ?? recordedTaxShares(totals, a.betrag, null, staende)),
    };
  };
}

/**
 * In der Reihenfolge, in der gerechnet wird: Mindert eine erstattete Korrektur den Rest, geht die Ausbuchung der Zahlung desselben
 * Schritts voraus (ausfallNachErstattung). Bis #4136 war es umgekehrt, und bei Ist trägt die Zahlung den Fehler.
 */
function inRechenfolge(ausgleiche: readonly Ausgleich[], damals: ReturnType<typeof standBeimBuchen>): Ausgleich[] {
  const nachErstattung = (a: Ausgleich, i: number) => {
    const { rest, eigenerRest } = damals(a, ausgleiche.slice(0, i));
    return !a.zahlung && eigenerRest !== rest;
  };
  const zuerst = new Set(ausgleiche.filter(nachErstattung).map((a) => a.id));
  return [...new Set(ausgleiche.map((a) => a.schritt))].flatMap((schritt) => {
    const eigene = ausgleiche.filter((a) => a.schritt === schritt);
    return [...eigene.filter((a) => zuerst.has(a.id)), ...eigene.filter((a) => !zuerst.has(a.id))];
  });
}

/** Was von einer Rechnung im Jahr falsch gemeldet ist; bei Ist ersatzweise die Ausbuchung, deren Fehler noch keine Zahlung trägt */
function falschImJahr(ausbuchungen: readonly Geprueft[], zahlungen: readonly Geprueft[], year: number, ist: boolean) {
  const alle = [...ausbuchungen, ...zahlungen];
  const meldende = ist ? zahlungen : ausbuchungen;
  const gemeldet = standDer(imJahr(meldende, year), alle, { gegenlaeufig: ist, meldende });
  const wartet = ist && !gemeldet && standDer(alle, alle) ? standDer(ausbuchungen, alle, { meldende: ausbuchungen }) : null;
  const stand = gemeldet ?? wartet;
  // Je Ausbuchung bis zu einem Cent ist Rundung
  if (!stand || kalenderjahr(stand.letzte) !== year || stand.abweichend.every((z) => Math.abs(z.fehler) <= ausbuchungen.length)) return null;
  return {
    ...stand,
    name: ist && gemeldet ? "Zahlung nach der Ausbuchung" : "Ausbuchung nach der Korrektur",
    ausgeglichen: spaeterAusgeglichen(meldende, year, stand.abweichend),
  };
}

/**
 * Je Rechnung und Satz das Entgelt, das ihre Ausbuchungen im Jahr mindern (bei Ist: ihre Zahlungen tragen), gegen das ohne den
 * Fehler der Ausbuchungen nach einer Korrektur. Steht im Monat der letzten falschen Buchung.
 *
 * Aus dem Abgleich desselben Jahres kommen `ohneNeuenSatz` (zahlungenOhneNeuenSatz): Was dort steht, steht hier nicht noch
 * einmal. Und `umbuchungen` (verrechneteSteuerumbuchungen): Weicht das Journal des Jahres vom heutigen Plan ab, ist eine
 * spätere Verrechnung dort nicht angekommen, und es gilt, was der Plan am Jahresende las.
 */
export async function ausbuchungenNachKorrektur(
  year: number,
  q: Db | Tx,
  { ohneNeuenSatz, umbuchungen }: Record<"ohneNeuenSatz" | "umbuchungen", readonly VerrechnungsZeile[]>,
): Promise<VerrechnungsZeile[]> {
  const beimAusbuchen = await korrekturenBeimAusbuchen(q);
  if (beimAusbuchen.size === 0) return [];
  const taxes = invoiceTaxReader(q);
  const korrekturen = await invoiceTotalsById([...new Set([...beimAusbuchen.values()].flat().map((k) => k.id))], q);
  const rechnungen = await rechnungenMitStaenden(inArray(schema.invoices.id, [...new Set([...beimAusbuchen.values()].flat().map((k) => k.rechnung))]), q);
  const result: VerrechnungsZeile[] = [];
  for (const rechnung of rechnungen) {
    const { invoice, gruppe, mixe, mixeBisJahresende } = rechnung;
    const steht = (zeilen: readonly VerrechnungsZeile[]) => zeilen.some((zeile) => zeile.schluessel.startsWith(`rechnung:${invoice.id}:`));
    if (steht(ohneNeuenSatz)) continue;
    const ist = await taxes.paymentsReportVat(invoice);
    const imPlan = steht(umbuchungen) ? mixeBisJahresende(year) : mixe(Number.POSITIVE_INFINITY);
    const damals = standBeimBuchen(rechnung, beimAusbuchen, korrekturen, ist || refundOnly(invoice) ? null : imPlan);
    const geprueft = fehlerJe(inRechenfolge(await ausgleicheZu(gruppe, q), damals), damals, ist);
    const ausbuchungen = geprueft.filter((g) => !g.ausgleich.zahlung && !g.ausgleich.kursdifferenz);
    const falsch = falschImJahr(ausbuchungen, await zahlungenMitErstattungen(geprueft, rechnung, q), year, ist);
    if (!falsch) continue;
    for (const { satz, gebucht, fehler } of falsch.abweichend)
      result.push({
        zeitraum: falsch.letzte.slice(0, 7),
        posten: `Rechnung ${invoice.number ?? "ohne Nummer"} (${falsch.name}): Entgelt zu ${satz / 100} %`,
        schluessel: `rechnung:${invoice.id}:ausbuchung-korrektur:${satz}`,
        journal: gebucht,
        vorgang: gebucht - fehler,
        ...(falsch.ausgeglichen ? { hinweis: nachgebuchtHinweis(invoice.number, year) } : {}),
      });
  }
  return result;
}
