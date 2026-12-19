import {
  anteileDesSatzes,
  betriebeAktiv,
  ordneBetriebeZu,
  saetzeOhneVorsteuerabzug,
  wirksameVorsteuer,
  type BasisPoints,
  type PositionBetrieb,
} from "@haben/core";
import { inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { listBetriebe } from "../kostenstellen/index.ts";
import type { Company } from "../stammdaten/index.ts";
import { istEntnahme, type Belegposition } from "./positionen.ts";
import type { DocumentInput } from "./beleg-schema.ts";

/*
 * Vorsteuerabzug nach Betrieb (#484, § 15 Abs. 4 UStG): Jede betriebliche Position gehört über ihre KOST1 zu einem Betrieb, ohne
 * KOST1 oder mit KOST1 ohne Betrieb zum Rückfall-Betrieb. Der Betrieb sagt, ob seine Positionen Vorsteuer abziehen (vorsteuerVorgabe).
 * Gehören alle Positionen zu einem Betrieb, gilt dessen Abzug für den ganzen Beleg wie bisher die Firmendaten; bei mehreren
 * Betrieben hält Haben den Abzug je Position fest (document_splits.vorsteuer_anteil).
 */

type PositionArt = Pick<Belegposition, "category" | "taxRate">;
export type BetriebeJePosition<P = Belegposition> = ReadonlyMap<P, PositionBetrieb>;

/** Die Betriebe der betrieblichen Positionen; leer, wenn mehrere Betriebe nicht eingeschaltet sind */
export async function betriebeDerPositionen(
  q: Db | Tx,
  positionen: readonly Belegposition[],
  firma: Pick<Company, "rechtsform" | "mehrereBetriebe">,
): Promise<BetriebeJePosition> {
  const betrieb = positionen.filter((p) => !istEntnahme(p));
  if (betrieb.length === 0 || !betriebeAktiv(firma)) return new Map();
  const betriebe = await listBetriebe(q);
  const kennungen = [...new Set(betrieb.flatMap((p) => (p.kost1Id ? [p.kost1Id] : [])))];
  const cc = schema.costCenters;
  const zuordnung = new Map(
    kennungen.length === 0
      ? []
      : (await q.select({ id: cc.id, betriebId: cc.betriebId }).from(cc).where(inArray(cc.id, kennungen))).map((k) => [k.id, k.betriebId]),
  );
  return ordneBetriebeZu(betrieb, zuordnung, betriebe);
}

/**
 * Anteile je Satz, die ein neuer Entwurf (Neu erfassen, Duplizieren) bei Positionen in mehreren Betrieben von einem Beleg
 * übernimmt: nur bei einem gebuchten Altbeleg (keine Position trägt einen Anteil) und nur die, die vom Abzug der Betriebe abweichen
 * (wirksameVorsteuer). Ein Beleg, der vor der Je-Position-Speicherung gebucht wurde, trägt an jedem Satz den gebuchten Anteil;
 * der am Beleg wirkte dort nie und wird nie übernommen. Verworfen änderten die Sätze still das Steuerergebnis. Sie sperren dann
 * das Buchen (betriebeVorsteuerHinweise), und die Nutzerin teilt auf oder leert das Feld.
 */
export function anteileGegenBetriebe(
  firma: { kleinunternehmer: boolean; ohneVorsteuerabzug: boolean },
  betriebe: BetriebeJePosition,
  positionen: readonly Belegposition[],
  doc: { lockedAt: Date | null },
  amounts: readonly { taxRate: BasisPoints; vorsteuerAnteil: BasisPoints | null }[],
): (BasisPoints | null)[] {
  // Altbeleg: gebucht ohne Anteil je Position. Er trägt je Satz den gebuchten Anteil, der am Beleg wirkte nie; als Kleinunternehmerin wirkt keiner
  const altbeleg = doc.lockedAt !== null && !firma.kleinunternehmer && !positionen.some((p) => p.vorsteuerAnteil != null);
  const { wirksameBetraege } = wirksameVorsteuer(firma, { vorsteuerAnteil: null }, amounts, positionen, betriebe);
  const ohneAbzug = saetzeOhneVorsteuerabzug(positionen);
  return amounts.map((a, i) =>
    altbeleg && a.taxRate !== 0 && !ohneAbzug.has(a.taxRate) && a.vorsteuerAnteil !== wirksameBetraege[i]!.vorsteuerAnteil ? a.vorsteuerAnteil : null,
  );
}

/**
 * Was bei Positionen in mehreren Betrieben gegen das Buchen spricht (nur mit `anteile`, wirksameAnteile): ein abweichender Anteil am Beleg
 * oder Satz gilt für alle Positionen und damit für alle Betriebe nicht; und ein Satz mit Positionen mit und ohne Abzug
 * trägt jede Zeile einzeln, was § 13b, geparkte Vorsteuer, erstattetes Bezahltes und die Abrechnung nicht können (docs/belege.md).
 */
export function betriebeVorsteuerHinweise(
  doc: { vorsteuerAnteil: number | null; reverseCharge: string | null; erstattetBezahltes: boolean; abrechnung: unknown },
  amounts: readonly { vorsteuerAnteil: number | null }[],
  anteile: ReadonlyMap<PositionArt, BasisPoints> | null,
  /** Die Leistung ist beim Buchen noch nicht ausgeführt (leistungNochNichtAusgefuehrt) */
  spaeter: boolean,
): { text: string; feld?: keyof DocumentInput }[] {
  if (!anteile) return [];
  const hinweise: { text: string; feld?: keyof DocumentInput }[] = [];
  if (doc.vorsteuerAnteil !== null || amounts.some((a) => a.vorsteuerAnteil !== null))
    hinweise.push({ text: "Einen abweichenden Vorsteueranteil gibt es nur, wenn alle Positionen zum selben Betrieb gehören", feld: "vorsteuerAnteil" });
  const gemischt = [...anteile.keys()].some((p) => anteileDesSatzes(anteile, p.taxRate).length > 1);
  if (gemischt && (doc.reverseCharge || doc.erstattetBezahltes || spaeter || doc.abrechnung))
    hinweise.push({
      text: "Positionen mit und ohne Vorsteuerabzug im selben Steuersatz gibt es nicht mit § 13b, innergemeinschaftlichem Erwerb, erstattetem Bezahltem, noch nicht ausgeführter Leistung oder Abrechnung; teile den Beleg auf",
    });
  return hinweise;
}
