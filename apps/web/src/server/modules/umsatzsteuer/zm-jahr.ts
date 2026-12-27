import { formatEuro, periodRange, ZM_JAHR, ZM_JAHR_EU_BIS, ZM_JAHR_UMSATZ_BIS, zmEuro, type Cents } from "@haben/core";
import { and, desc, eq } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { computeVatFigures, type VatFigures } from "./vat-figures.ts";
import { istZmUmsatz, quartaleVon } from "./zm-quellen.ts";

/*
 * Zusammenfassende Meldung für das Kalenderjahr (§ 18a Abs. 9 UStG): Wer von den Voranmeldungen befreit ist, meldet einmal im
 * Jahr. Statt mit Kz 21 und 41 der Voranmeldungen gleicht Haben sie mit der Umsatzsteuererklärung ab, und statt der Grenze für
 * Monatsmeldungen prüft es die beiden Grenzen für die jährliche Abgabe. Ob neue Fahrzeuge an Abnehmer mit USt-IdNr. geliefert
 * wurden (Nr. 3), weiß Haben nicht; das steht als Voraussetzung bei der Einstellung.
 */

/**
 * Sonstige Leistungen und Lieferungen ins EU-Ausland in der geltenden Umsatzsteuererklärung (die letzte Berichtigung zählt);
 * null, solange keine gesendet ist. Ein Vermerk zählt nicht: Seine Zeilenwerte sind freiwillig und können fehlen.
 */
export async function kennzahlenDerErklaerung(year: number, q: Db | Tx): Promise<{ kz21: Cents; kz41: Cents } | null> {
  const a = schema.annualSubmissions;
  const [row] = await q
    .select({ figures: a.figures })
    .from(a)
    .where(and(eq(a.form, "ust"), eq(a.year, year), eq(a.kind, "send"), eq(a.ok, true)))
    .orderBy(desc(a.createdAt))
    .limit(1);
  if (!row) return null;
  return { kz21: Number(row.figures.kz21 ?? 0), kz41: Number(row.figures.kz41 ?? 0) };
}

/**
 * Warnungen, wenn Vorjahr oder Jahr laut Buchungen über einer der Grenzen liegen (§ 18a Abs. 9 Satz 1 Nr. 1 und 2 UStG). Nur
 * Warnungen: Im laufenden Jahr zählt, was zu erwarten war, und Umsätze von vor Haben fehlen in den Buchungen.
 */
export async function zmJahrGrenzen(year: number, q: Db | Tx): Promise<string[]> {
  const texte: string[] = [];
  for (const jahr of [year - 1, year]) {
    const quartale: VatFigures[] = [];
    for (const quartal of quartaleVon({ year: jahr, month: ZM_JAHR })) quartale.push(await computeVatFigures(quartal, q));
    const folge =
      jahr < year
        ? `Dann ist für ${year} je Quartal zu melden (§ 18a Abs. 9 UStG).`
        : "Jährlich melden darfst du nur, wenn das nicht zu erwarten war (§ 18a Abs. 9 UStG); klär mit dem Bundeszentralamt für Steuern, ob du je Quartal melden musst.";
    const eu = quartale.flatMap((f) => f.revenue.filter(istZmUmsatz)).reduce((s, r) => s + r.base, 0);
    if (eu > ZM_JAHR_EU_BIS) {
      texte.push(
        `Leistungen und Lieferungen an Unternehmer im EU-Ausland ${jahr} laut Buchungen ${formatEuro(eu)}, mehr als ${zmEuro(ZM_JAHR_EU_BIS).toLocaleString("de-DE")} €. ${folge}`,
      );
    }
    const gesamt = quartale.reduce((s, f) => s + f.kz81 + f.kz86 + f.kz87 + f.kz21 + f.kz45 + f.kz60 + f.kz48 + f.kz41 + f.kz43 + f.steuerfrei, 0);
    if (gesamt > ZM_JAHR_UMSATZ_BIS)
      texte.push(`Umsätze ${jahr} laut Buchungen ${formatEuro(gesamt)}, mehr als ${zmEuro(ZM_JAHR_UMSATZ_BIS).toLocaleString("de-DE")} €. ${folge}`);
  }
  return texte;
}

/** Vor Jahresende gesendet, fehlten spätere Umsätze in der Meldung; null, wenn das Jahr vorbei ist */
export const jahrLaeuftNoch = (year: number, heute: string): string | null =>
  heute < periodRange({ year, month: ZM_JAHR }).end
    ? `Das Kalenderjahr ${year} läuft noch. Sende die Meldung erst danach, sonst fehlen spätere Umsätze und du musst sie berichtigen.`
    : null;
