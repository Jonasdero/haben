import { einzigeKontierung, formatEuro, gemischteVorzeichen, privatZulaessig, type BasisPoints, type Cents, type Rechtsform } from "@haben/core";
import { ABRECHNUNG_VERSCHIEDENE_ANTEILE, abrechnungPrivatteil } from "./abrechnung-privatanteil.ts";
import { abrechnungNichtTeilbar, steuerPasstZumNetto } from "./beleg-eingabe.ts";
import { nettosumme } from "./belegbetraege.ts";
import { totalsOf } from "./belegbuchung.ts";
import type { Document, DocumentAmount } from "./documents.ts";
import { abrechnungBetraege, ohneTeilung, type AbrechnungMerker, type Betragszeile } from "./extraction-abrechnung.ts";
import { ganzPrivat, istEntnahme, type Belegposition } from "./positionen.ts";

/*
 * Was vor dem Buchen einer Abrechnung über einen Zeitraum fehlt (#3005, aus buchungsreife.ts): Kontierung, Privatanteil,
 * Aufteilung der Differenz und die Probe des Betrags gegen den Saldo.
 */

/**
 * Bei einer Abrechnung über einen Zeitraum bucht die Differenz auf eine Kontierung (Kategorie, eigenes Konto und
 * Kostenstellen); die Positionen sind die Aufstellung der Kosten und werden nicht gebucht (#3005). Ein Privatanteil an
 * einer Kostenposition ist entschieden: Er gilt für die Differenz dieser Position, gebucht wird weiter die Differenz,
 * und die Vorsteuer trägt nur der betriebliche Teil (belegbuchung.ts). Mehrere Kontierungen und verschiedene
 * Privatanteile in einem Beleg sind es nicht: Der Beleg hält dann an, statt still etwas anderes zu buchen, als die
 * Aufstellung zeigt.
 */
export function abrechnungKontierung(
  amounts: readonly { taxRate: BasisPoints; net: Cents; tax: Cents }[],
  positionen: readonly Belegposition[],
  rechtsform?: Rechtsform,
  weitereAnlagen: Document["furtherAssets"] = null,
): string[] {
  // Ein Privatanteil ist im Einzelunternehmen eine Entnahme; in GmbH und UG wäre er Arbeitslohn oder verdeckte
  // Gewinnausschüttung (privatZulaessig, wie in der Buchung)
  if (rechtsform && !privatZulaessig(rechtsform) && positionen.some(istEntnahme)) return ["Einen Privatanteil gibt es nur im Einzelunternehmen"];
  const eine = einzigeKontierung(positionen, (p) => JSON.stringify([p.category, p.ownAccountId, p.kost1Id ?? null, p.kost2Id ?? null]));
  // Eine rein private Abrechnung hat keine betriebliche Kontierung; sie bucht wie ganzPrivat einen Beleg und nicht wie eine Aufteilung
  if (!eine && !ganzPrivat(positionen))
    return [
      "Bei einer Abrechnung bucht die Differenz auf eine Kontierung (Kategorie, eigenes Konto, Kostenstelle); die Positionen tragen mehrere. Lege für jede Kontierung einen Beleg an",
    ];
  if (weitereAnlagen?.length) return ["Bei einer Abrechnung bucht die Differenz auf ein Konto, deshalb geht nur ein Anlagegut. Entferne die übrigen"];
  // Mit der Steuer einer älteren Auslesung sagt der Anteil nichts; der Hinweis dazu kommt aus abrechnungBetragIssues
  if (entnahmeMitSteuerDerDifferenz(positionen)) return [];
  if (abrechnungPrivatteil(amounts, positionen).verschieden) return [ABRECHNUNG_VERSCHIEDENE_ANTEILE];
  // Die Positionen tragen die Kosten, die Beträge die Differenz: satzIssues vergliche beides und meldete jeden Beleg als Fehler
  return [];
}

/** Was vor dem Buchen an den Beträgen einer Abrechnung nicht stimmt: gegen den Saldo, die Kosten und ihre Aufteilung */
export function abrechnungBetragIssues(
  doc: Pick<Document, "abrechnung" | "reverseCharge" | "currency">,
  amounts: DocumentAmount[],
  positionen: readonly Belegposition[],
): AbrechnungIssue[] {
  const { abrechnung: merker, reverseCharge, currency } = doc;
  if (!merker) return [];
  // In Fremdwährung steht der Merker in der Währung des Belegs, die Beträge stehen in Euro
  const veraltet = reverseCharge && currency === "EUR" ? nettoIssue(merker, amounts, positionen) : null;
  if (veraltet) return [veraltet];
  const saldo = saldoIssue(merker, totalsOf(amounts, reverseCharge).gross);
  const aufteilung = aufteilungIssue(merker, amounts, positionen, Boolean(reverseCharge));
  return [saldo, aufteilung, entnahmeIssue(positionen)].filter((issue) => issue !== null);
}

type AbrechnungIssue = { text: string; feld?: "abrechnung" | "amounts" };

const NEU_SPEICHERN = "speichere den Beleg neu";

/**
 * Bis v0.19.1 gab die Auslesung den Kostenpositionen die Steuer der Differenz. Das Speichern stellte sie an der Position
 * richtig, nicht an ihrer Entnahme: 800,00 € mit 152,00 € neben 200,00 € mit 3,80 €. Der Anteil käme zu klein heraus. Tragen
 * beide noch die Steuer der Differenz, stimmt das Verhältnis, und der Beleg bucht richtig.
 */
export const entnahmeMitSteuerDerDifferenz = (positionen: readonly Belegposition[]): boolean =>
  positionen.some((p) => {
    const kosten = istEntnahme(p) && p.parentId ? positionen[p.parentId - 1] : undefined;
    return kosten !== undefined && steuerPasstZumNetto(kosten) && !steuerPasstZumNetto(p);
  });

const entnahmeIssue = (positionen: readonly Belegposition[]): AbrechnungIssue | null =>
  entnahmeMitSteuerDerDifferenz(positionen) ? { text: `Die Steuer der Privatentnahme passt nicht zu ihrem Netto; ${NEU_SPEICHERN}`, feld: "amounts" } : null;

/**
 * Bei § 13b und Erwerb ist der Betrag der Abrechnung netto. Bis v0.19.1 rechnete das Speichern die Steuer heraus: Aus
 * 115,44 € wurden 97,01 € und 18,43 €, und ohne Saldo auf dem Beleg fiel das beim Buchen nicht auf. Speichern rechnet neu.
 * Ergeben erst Netto und Steuer der Positionen die Kosten des Zeitraums (ohne Aufstellung die Differenz), weist entweder die
 * Abrechnung Umsatzsteuer aus, dann stünde Steuer auf einem Betrag, der sie schon enthält. Oder Haben hat sie bei der
 * Auslesung herausgerechnet, bevor jemand § 13b oder Erwerb wählte. Welches von beiden, steht nur auf dem Beleg.
 */
function nettoIssue(merker: AbrechnungMerker, amounts: readonly Betragszeile[], positionen: readonly Belegposition[]): AbrechnungIssue | null {
  const kosten = Math.abs(nettosumme(positionen));
  // Hier ist nur gefragt, ob Steuer darin steckt: Es gilt immer der weite Spielraum für Rundung (ohne Zahlungen, ohneTeilung)
  const mitSteuer = (betrag: Cents) => betrag !== kosten && ohneTeilung(positionen, { betrag, zahlungen: [] }) !== null;
  if (kosten !== merker.kostensumme && [merker.kostensumme, Math.abs(merker.betrag)].some(mitSteuer))
    return {
      text: `Die Positionen ergeben netto ${formatEuro(kosten)}, die Kosten des Zeitraums sind ${formatEuro(merker.kostensumme)}. Weist der Beleg keine Umsatzsteuer aus, trag die Kosten ohne Abzug ein; weist er sie aus, prüfe die Auswahl unter „Umsatzsteuer“`,
    };
  if (amounts.length === 0 || nettosumme(amounts) === merker.betrag) return null;
  return {
    text: `Der Betrag ist netto ${formatEuro(nettosumme(amounts))}, die Differenz der Abrechnung ${formatEuro(merker.betrag)}; ${NEU_SPEICHERN}`,
    feld: "amounts",
  };
}

/**
 * Passt die gespeicherte Aufteilung der Differenz zu den Kostenpositionen? Bis v0.19.1 zählte eine Minus-Position beim
 * Verteilen wie eine Plus-Position, und wo es nichts zu teilen gab, verschob ein Rundungscent den ganzen Betrag. „Buchen“
 * speichert nur einen geänderten Beleg, und eine Neuerfassung übernimmt die Beträge des Originals: Ohne diese Probe buchten
 * solche Entwürfe weiter die falsche Vorsteuer, während die Vorschau schon die richtige zeigt. Speichern rechnet neu; dafür
 * steht `amounts` am Hinweis, daran erkennt das Formular den Beleg als geändert (-beleg-felder.ts).
 *
 * Geteilte Beträge ohne Minus neben Plus bleiben, wie die Auslesung sie las. Ergeben die Positionen schon die Differenz,
 * darf der Beleg die Steuer anders runden als Haben, bis zu einem Cent je Position. Bei § 13b und Erwerb (`netto`) steht
 * keine Steuer auf dem Beleg, da gibt es nichts anders zu runden.
 */
function aufteilungIssue(
  merker: AbrechnungMerker,
  amounts: readonly Betragszeile[],
  positionen: readonly Belegposition[],
  netto: boolean,
): AbrechnungIssue | null {
  const gemischt = gemischteVorzeichen(positionen.map((p) => p.net));
  const ungeteilt = netto ? Math.abs(nettosumme(positionen)) === Math.abs(merker.betrag) : ohneTeilung(positionen, merker) !== null;
  if (!gemischt && !ungeteilt) return null;
  const soll = abrechnungBetraege(positionen, merker, netto);
  if (soll === null) return gemischt ? { text: abrechnungNichtTeilbar(positionen).replace(/\.$/, "") } : null;
  const spielraum = ungeteilt && !netto ? positionen.length : 0;
  const gleich = (a: Cents, b: Cents) => Math.abs(a - b) <= spielraum;
  // Eine kostenlose Zeile oder ein aufgehobener Satz bucht nichts und fehlt deshalb oft auf einer der beiden Seiten
  const mitBetrag = (zeilen: readonly Betragszeile[]) => zeilen.filter((a) => a.net !== 0 || a.tax !== 0);
  const [ist, erwartet] = [mitBetrag(amounts), mitBetrag(soll)];
  const passt =
    erwartet.length === ist.length && erwartet.every((s) => ist.some((a) => a.taxRate === s.taxRate && gleich(a.net, s.net) && gleich(a.tax, s.tax)));
  return passt ? null : { text: `Die Aufteilung der Differenz passt nicht zu den Kostenpositionen; ${NEU_SPEICHERN}`, feld: "amounts" };
}

/**
 * Die Betragsprobe #3212 auf dem Server: Der Betrag des Belegs ist der Saldo laut Abrechnung, mit demselben Vorzeichen.
 * Der Saldo im Merker trägt das Vorzeichen des Rechenwegs (Guthaben negativ) und übersteht das Speichern; die Maske
 * nennt denselben Fehler, und hier hält die Probe das Buchen an, auch wenn ein Entwurf das falsche Vorzeichen trägt.
 */
function saldoIssue({ saldo }: AbrechnungMerker, gross: Cents): AbrechnungIssue | null {
  if (saldo === null || gross === saldo) return null;
  return {
    text: `Der Betrag ist ${formatEuro(gross)}, der Saldo laut Abrechnung ${formatEuro(saldo)}. Trag den Betrag ein, den der Beleg als Saldo nennt.`,
    feld: "abrechnung",
  };
}
