import type { BasisPoints } from "./money.ts";
import { isEinzelunternehmen, type Rechtsform } from "./rechtsform.ts";
import { PRIVATENTNAHME } from "./kontenplan.ts";
import { abziehbarerAnteil, saetzeOhneVorsteuerabzug } from "./vorsteuerabzug.ts";

/*
 * Mehrere Betriebe eines Einzelunternehmers (#484): Ein Betrieb ist eine Eigenschaft der KOST1-Kostenstelle, deren Kennung
 * die Buchungszeile trägt. Mehrere gewerbliche Betriebe kann nur eine natürliche Person unterhalten, im Gegensatz zu Personen-
 * und Kapitalgesellschaften (BFH, Urteil vom 28.01.2026, X R 8/23, III.2.a, Rz. 19); Haben bietet sie deshalb nur
 * Einzelunternehmen und e.K. an. Einer der Betriebe ist der Fallback für Zeilen ohne KOST1. Die Zuordnung von Umsatzsteuer und
 * Vorsteuer zu den Betrieben (für die Anlage EÜR) und die Anlage EÜR je Betrieb folgen in späteren Stufen; Voranmeldung und
 * Erklärung bleiben gemeinsam (§ 2 Abs. 1 Satz 2 UStG).
 */

export const EINKUNFTSARTEN = { gewerbe: "Gewerbebetrieb", selbstaendig: "Selbständige Arbeit" } as const;
export type Einkunftsart = keyof typeof EINKUNFTSARTEN;
export const EINKUNFTSART_KEYS = Object.keys(EINKUNFTSARTEN) as [Einkunftsart, ...Einkunftsart[]];

/** Name des ersten Betriebs, wenn die Firmendaten keine Tätigkeit nennen */
export const HAUPTBETRIEB_NAME = "Hauptbetrieb";

/**
 * Hinweis beim Anlegen eines weiteren Betriebs. Ob zwei gewerbliche Tätigkeiten zwei Betriebe sind, hängt von ihrer
 * Gleichartigkeit und ihrem wirtschaftlichen, organisatorischen und finanziellen Zusammenhang ab; gemeinsame Kassen,
 * Aufzeichnungen oder Bankkonten sprechen nur für den finanziellen (BFH, Urteil vom 28.01.2026, X R 8/23, III.2.a, Rz. 18 bis 23).
 * Haben entscheidet das nicht.
 */
export const BETRIEBE_HINWEIS =
  "Ob zwei gewerbliche Tätigkeiten zwei Betriebe sind, hängt davon ab, wie gleichartig sie sind und wie eng sie wirtschaftlich, organisatorisch und finanziell zusammenhängen. Das klärst du mit der Steuerberatung.";

/** Betriebe gibt es nur im Einzelunternehmen und e.K., die sie in den Einstellungen einschalten */
export function betriebeAktiv(firma: { rechtsform: Rechtsform; mehrereBetriebe: boolean }): boolean {
  return firma.mehrereBetriebe && isEinzelunternehmen(firma.rechtsform);
}

/** Name des ersten Betriebs aus der Tätigkeit der Firmendaten, höchstens 80 Zeichen wie die Prüfung betriebe_name */
export function ersterBetriebName(taetigkeit: string): string {
  return [...taetigkeit.trim()].slice(0, 80).join("").trim() || HAUPTBETRIEB_NAME;
}

/** Gruppe im Bericht: ein Betrieb (seine id), KOST1 ohne Betrieb (Altbestand) oder Zeilen ohne KOST1 */
export type BetriebeGruppe = string;
export const GRUPPE_OHNE_BETRIEB = "ohneBetrieb";
export const GRUPPE_OHNE_KOST1 = "ohneKost1";

/** Gruppe einer KOST1-Kennung: Betrieb der Kostenstelle, Kennung ohne Betrieb oder keine Kennung */
export function betriebeGruppe(code: string | null, betriebJeKennung: ReadonlyMap<string, string>): BetriebeGruppe {
  if (code === null) return GRUPPE_OHNE_KOST1;
  return betriebJeKennung.get(code) ?? GRUPPE_OHNE_BETRIEB;
}

/**
 * Vorsteuerabzug einer Position nach ihrem Betrieb (§ 15 Abs. 2 und 4 UStG, #484): Kleinunternehmer nie, sonst die Angabe
 * des Betriebs, ohne sie die der Firmendaten. Ohne Betrieb (null) gilt die Firma.
 */
export function vorsteuerVorgabe(
  firma: { kleinunternehmer: boolean; ohneVorsteuerabzug: boolean },
  betrieb: { ohneVorsteuerabzug: boolean | null } | null,
): BasisPoints {
  return abziehbarerAnteil({ ...firma, ohneVorsteuerabzug: betrieb?.ohneVorsteuerabzug ?? firma.ohneVorsteuerabzug }, null);
}

/** Der Betrieb einer Position, so viel der Vorsteuerabzug braucht */
export interface PositionBetrieb {
  id: string;
  ohneVorsteuerabzug: boolean | null;
}

type PositionArt = { category: string | null; taxRate: BasisPoints };

/**
 * Die Betriebe der betrieblichen Positionen nach ihrer KOST1: der Betrieb der Kostenstelle, ohne KOST1 oder mit KOST1 ohne
 * Betrieb der Rückfall-Betrieb. Dieselbe Zuordnung beim Buchen (Server) und in der Vorschau des Entwurfs (Formular).
 */
export function ordneBetriebeZu<P extends { kost1Id?: string | null }>(
  positionen: readonly P[],
  betriebJeKost1: ReadonlyMap<string, string | null>,
  betriebe: readonly (PositionBetrieb & { isFallback: boolean })[],
): Map<P, PositionBetrieb> {
  const fallback = betriebe.find((b) => b.isFallback);
  return new Map(
    positionen.flatMap((p) => {
      const gefunden = betriebe.find((b) => b.id === (p.kost1Id ? betriebJeKost1.get(p.kost1Id) : null)) ?? fallback;
      return gefunden ? [[p, { id: gefunden.id, ohneVorsteuerabzug: gefunden.ohneVorsteuerabzug }] as const] : [];
    }),
  );
}

/** Die Firma mit dem Abzug des einen Betriebs, zu dem alle Positionen gehören (sofern er einen angibt), sonst unverändert */
export function firmaDesBetriebs<F extends { ohneVorsteuerabzug: boolean }>(firma: F, betriebe: ReadonlyMap<unknown, PositionBetrieb>): F {
  const ids = new Set([...betriebe.values()].map((b) => b.id));
  const abzug = ids.size === 1 ? [...betriebe.values()][0]!.ohneVorsteuerabzug : null;
  return abzug === null ? firma : { ...firma, ohneVorsteuerabzug: abzug };
}

/** Mehr als ein Betrieb unter den Positionen: dann gibt es keinen einheitlichen manuellen Anteil am Beleg (#484) */
export function hatMehrereBetriebe(betriebe: ReadonlyMap<unknown, PositionBetrieb>): boolean {
  return new Set([...betriebe.values()].map((b) => b.id)).size >= 2;
}

/** Der Abzug jeder betrieblichen Position nach ihrem Betrieb; null, wenn alle zu höchstens einem Betrieb gehören */
export function vorgabenJePosition<P extends PositionArt>(
  firma: { kleinunternehmer: boolean; ohneVorsteuerabzug: boolean },
  betriebe: ReadonlyMap<P, PositionBetrieb>,
): ReadonlyMap<P, BasisPoints> | null {
  if (!hatMehrereBetriebe(betriebe)) return null;
  return new Map([...betriebe].map(([p, b]) => [p, vorsteuerVorgabe(firma, b)]));
}

/** Wie `vorgaben`, aber 0 in Sätzen ohne Abzug (Geschenke, unter 10 % Nutzung; saetzeOhneVorsteuerabzug): so gilt es beim Buchen */
export function wirksameAnteile<P extends PositionArt>(
  vorgaben: ReadonlyMap<P, BasisPoints>,
  ohneAbzug: ReadonlySet<BasisPoints>,
): ReadonlyMap<P, BasisPoints> {
  return new Map([...vorgaben].map(([p, anteil]) => [p, ohneAbzug.has(p.taxRate) ? 0 : anteil]));
}

/** Die verschiedenen Anteile der Positionen eines Satzes; mehr als einer heißt: gemischter Abzug. Zu 0 % gibt es keine Vorsteuer, also keinen. */
export function anteileDesSatzes<P extends PositionArt>(anteile: ReadonlyMap<P, BasisPoints>, taxRate: BasisPoints): BasisPoints[] {
  if (taxRate === 0) return [];
  return [...new Set([...anteile].flatMap(([p, anteil]) => (p.taxRate === taxRate ? [anteil] : [])))];
}

/**
 * Abziehbarer Anteil der Vorsteuer: Kleinunternehmer nie, sonst die Angabe am Beleg bzw. je Satz vor der Firmenvorgabe (#852);
 * ausgenommen Sätze ohne Abzug nach § 15 Abs. 1 Satz 2 oder Abs. 1a UStG. Gehören alle Positionen zu einem Betrieb (#484), gilt
 * dessen Abzug statt der Firmendaten; bei mehreren Betrieben ein Anteil je Position (`anteile`), je Satz und am Beleg nur, wo er
 * einheitlich ist, sonst null (gemischter Satz, document_splits.vorsteuer_anteil ist dann die Quelle). Beim Buchen und in der
 * Vorschau des Entwurfs dieselbe Rechnung.
 */
export function wirksameVorsteuer<
  A extends { taxRate: BasisPoints; vorsteuerAnteil?: BasisPoints | null },
  P extends Parameters<typeof saetzeOhneVorsteuerabzug>[0][number],
>(
  firma: { kleinunternehmer: boolean; ohneVorsteuerabzug: boolean },
  doc: { vorsteuerAnteil: BasisPoints | null },
  amounts: readonly A[],
  positionen: readonly P[],
  betriebe: ReadonlyMap<P, PositionBetrieb> = new Map(),
) {
  const ohneAbzug = saetzeOhneVorsteuerabzug(positionen);
  const vorgaben = vorgabenJePosition(firma, betriebe);
  const jePosition = vorgaben && wirksameAnteile(vorgaben, ohneAbzug);
  const wie = firmaDesBetriebs(firma, betriebe);
  const einheitlich = (werte: readonly BasisPoints[]) => (werte.length === 1 ? werte[0]! : null);
  const vorsteuerAnteil = jePosition ? einheitlich([...new Set(jePosition.values())]) : abziehbarerAnteil(wie, doc.vorsteuerAnteil);
  const satzAnteil = (a: A): BasisPoints | null => {
    if (!jePosition) return ohneAbzug.has(a.taxRate) ? 0 : abziehbarerAnteil(wie, a.vorsteuerAnteil ?? vorsteuerAnteil);
    const werte = anteileDesSatzes(jePosition, a.taxRate);
    // Ein Satz ohne betriebliche Position (nur Entnahme) trägt die Vorgabe der Firma; mehrere Werte sind ein gemischter Satz
    return werte.length === 0 ? abziehbarerAnteil(firma, null) : einheitlich(werte);
  };
  const wirksameBetraege = amounts.map((a) => ({ ...a, vorsteuerAnteil: satzAnteil(a) }));
  // Beim Buchen je betriebliche Position festgehalten (document_splits.vorsteuer_anteil)
  const anteile = new Map(
    positionen.flatMap((p) => {
      const anteil = jePosition
        ? jePosition.get(p)
        : p.category === PRIVATENTNAHME
          ? null
          : wirksameBetraege.find((a) => a.taxRate === p.taxRate)?.vorsteuerAnteil;
      return anteil == null ? [] : [[p, anteil] as const];
    }),
  );
  // Schalter am Beleg: ob irgendein Satz etwas abzieht (ein gemischter Satz zieht ab)
  return { vorsteuerAnteil, wirksameBetraege, anteile, vorsteuerAbzug: wirksameBetraege.some((a) => a.vorsteuerAnteil === null || a.vorsteuerAnteil > 0) };
}
