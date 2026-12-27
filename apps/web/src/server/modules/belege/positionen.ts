import {
  allocateSplitTax,
  belegAnteile,
  bruttoAnteileGruppe,
  belegPrivat,
  distribute,
  einzigeKontierung,
  positionenAusSaetzen,
  PRIVATENTNAHME,
  taxOf,
  type BasisPoints,
  type Cents,
  type ExpenseCategory,
  type Privatteil,
  type Prozent,
  verweisIssues,
  flaecheIssues,
} from "@haben/core";
import { asc, eq, inArray } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";

/*
 * Positionen eines Belegs (#1975, docs/adr/belege-positionen.md). Jeder neue oder offene Beleg trägt seine Kontierung nur
 * in document_splits: Kategorie, eigenes Konto, Satz, Netto und Steuer je Position, ein Privatanteil als Position
 * `privatentnahme`. `documents.category`, `own_account_id` und `private_share` bleiben für diese Belege leer bzw. 0.
 *
 * Festgeschriebene Belege aus der Zeit davor haben keine Zeilen und sind gesperrt und versiegelt; ihnen lässt sich nichts
 * hinzufügen. Diese Datei liest sie als eine Position je Satz mit Kategorie und eigenem Konto des Belegs. Ihr Privatanteil
 * bleibt der Prozentsatz am Beleg (`privatteil`): Teilzahlungen runden ihn anders als eine Entnahmezeile, und ein
 * gebuchter Beleg rechnet weiter wie gebucht. Alle Leser nehmen die Positionen von hier, keiner liest die Kategorie am
 * Beleg selbst.
 */

export type DocumentSplit = typeof schema.documentSplits.$inferSelect;

/**
 * Eine Position, wie die Leser sie brauchen; beim Altbestand ohne gespeicherte Zeile. Ein Privatanteil nennt in
 * `parentId` den Platz (ab 1) seiner Ausgangsposition in der Liste des Belegs (#1975), so wie schreibePositionen ihn
 * erwartet; gespeichert ist der Verweis als Kennung der Zeile, die beim Neuschreiben wechselt.
 */
export type Belegposition = Pick<DocumentSplit, "position" | "category" | "ownAccountId" | "taxRate" | "net" | "tax" | "description" | "originalNet"> & {
  kost1Id?: string | null;
  kost2Id?: string | null;
  /** Beim Buchen festgehaltener abziehbarer Anteil der betrieblichen Position (#484); vorher und beim Altbestand leer */
  vorsteuerAnteil?: BasisPoints | null;
  parentId?: number | null;
  /** Nur an einem Privatanteil (#2721): wie sein Betrag entstand, heute die Fläche */
  allocation?: DocumentSplit["allocation"];
  /** Nur an einer Position „anlage“ (#1469): Nummer der Anlage des Belegs (ab 1); null = die erste */
  assetNumber?: number | null;
};

type Altbeleg = Pick<typeof schema.documents.$inferSelect, "category" | "ownAccountId"> & Pick<Belegposition, "kost1Id" | "kost2Id">;
type Satzbetrag = { taxRate: BasisPoints; net: Cents; tax: Cents; originalNet?: Cents | null; originalTax?: Cents | null };

/**
 * 100 % privat ist eine Privatentnahme: Positionen mit dieser Kategorie statt einer betrieblichen zu 0,00 € mit allem als
 * Anteil darunter. Ohne eigenes Konto und Kostenstelle, die gibt es an einer Entnahme nicht.
 */
function ganzPrivatWieEntnahme<B extends Altbeleg & { privateShare: Prozent }>(beleg: B): B {
  if (beleg.privateShare !== 100) return beleg;
  return { ...beleg, category: PRIVATENTNAHME, ownAccountId: null, kost1Id: null, kost2Id: null, privateShare: 0 };
}

const absteigend = <T extends { taxRate: number }>(amounts: readonly T[]) => [...amounts].sort((a, b) => b.taxRate - a.taxRate);

/**
 * Positionen aus der früheren Form: Kategorie und eigenes Konto am Beleg, ein Privatanteil wird eine Entnahme je Satz.
 * Bei Fremdwährung (`fremd`) teilt sie auch das Netto laut Beleg (originalNet der Beträge).
 */
export function positionenAusBeleg(belegAlt: Altbeleg & { privateShare: Prozent; fremd: boolean }, amounts: readonly Satzbetrag[]): Belegposition[] {
  const beleg = ganzPrivatWieEntnahme(belegAlt);
  const saetze = absteigend(amounts).map((a) => ({ ...a, originalNet: beleg.fremd ? (a.originalNet ?? 0) : null }));
  return positionenAusSaetzen(beleg.category as ExpenseCategory | null, beleg.privateShare, saetze).map((zeile, i) => ({
    ...zeile,
    originalNet: beleg.fremd ? (zeile.originalNet ?? 0) : null,
    position: i + 1,
    ownAccountId: zeile.category === PRIVATENTNAHME ? null : beleg.ownAccountId,
    ...(zeile.category !== PRIVATENTNAHME && beleg.kost1Id != null ? { kost1Id: beleg.kost1Id } : {}),
    ...(zeile.category !== PRIVATENTNAHME && beleg.kost2Id != null ? { kost2Id: beleg.kost2Id } : {}),
    description: "",
  }));
}

/** Ein festgeschriebener Beleg ohne Zeilen: eine Position je Satz in Euro, der Privatanteil bleibt am Beleg (`privatteil`) */
function altbestand(beleg: Altbeleg, amounts: readonly Satzbetrag[]): Belegposition[] {
  return positionenAusBeleg({ ...beleg, privateShare: 0, fremd: false }, amounts);
}

/** Die Zeile ohne Kennungen; der Verweis auf die Ausgangsposition wird deren Platz im Beleg */
const zeileOhneKennung = (
  { id: _id, documentId: _documentId, parentId, ...position }: DocumentSplit,
  platzDer: ReadonlyMap<string, number>,
): Belegposition => ({ ...position, parentId: parentId === null ? null : (platzDer.get(parentId) ?? null) });

/** Positionen mehrerer Belege, je Beleg in Reihenfolge; ein Beleg ohne Zeilen als Altbestand (siehe oben) */
export async function positionenJeBeleg(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, Belegposition[]>> {
  const eindeutig = [...new Set(ids)];
  const result = new Map<string, Belegposition[]>();
  if (eindeutig.length === 0) return result;
  const zeilen = await q
    .select()
    .from(schema.documentSplits)
    .where(inArray(schema.documentSplits.documentId, eindeutig))
    .orderBy(asc(schema.documentSplits.documentId), asc(schema.documentSplits.position));
  // Der Verweis zeigt immer in denselben Beleg (Trigger haben_check_split_parent_id), alle Zeilen sind hier geladen.
  // Platz in der Liste statt `position`: Fehlt eine Zeile (an der App vorbei gelöscht), zeigte die Nummer sonst beim
  // Neuschreiben auf eine andere Position.
  const platzDer = new Map<string, number>();
  const jeBeleg = new Map<string, number>();
  for (const zeile of zeilen) {
    const platz = (jeBeleg.get(zeile.documentId) ?? 0) + 1;
    jeBeleg.set(zeile.documentId, platz);
    platzDer.set(zeile.id, platz);
  }
  for (const zeile of zeilen) result.set(zeile.documentId, [...(result.get(zeile.documentId) ?? []), zeileOhneKennung(zeile, platzDer)]);
  const ohne = eindeutig.filter((id) => !result.has(id));
  if (ohne.length === 0) return result;
  const d = schema.documents;
  const belege = await q.select({ id: d.id, category: d.category, ownAccountId: d.ownAccountId }).from(d).where(inArray(d.id, ohne));
  const betraege = await q.select().from(schema.documentAmounts).where(inArray(schema.documentAmounts.documentId, ohne));
  for (const beleg of belege) {
    result.set(
      beleg.id,
      altbestand(
        beleg,
        betraege.filter((a) => a.documentId === beleg.id),
      ),
    );
  }
  return result;
}

/** Positionen eines Belegs, wie positionenJeBeleg */
export async function loadPositionen(id: string, q: Db | Tx = db): Promise<Belegposition[]> {
  return (await positionenJeBeleg([id], q)).get(id) ?? [];
}

/** Ob der Beleg gespeicherte Positionen hat; ohne ist er Altbestand aus der Zeit vor den Positionen */
export async function hatGespeichertePositionen(id: string, q: Db | Tx = db): Promise<boolean> {
  const [zeile] = await q.select({ id: schema.documentSplits.id }).from(schema.documentSplits).where(eq(schema.documentSplits.documentId, id)).limit(1);
  return Boolean(zeile);
}

/**
 * Die eine betriebliche Kontierung (Kategorie und eigenes Konto) neben Entnahmen; null bei mehreren. Ein solcher Beleg
 * bucht und rechnet wie früher ein Beleg mit einer Kategorie, sonst wie eine Aufteilung.
 */
export function einzigePosition<P extends Pick<Belegposition, "category" | "ownAccountId">>(positionen: readonly P[]): P | null {
  return einzigeKontierung(positionen, (p) => `${p.category ?? ""}|${p.ownAccountId ?? ""}`);
}

/** Die Kategorie des Belegs: die seiner einen Kontierung, sonst null (mehrere Kategorien oder keine zugeordnet) */
export function belegKategorie(positionen: readonly Pick<Belegposition, "category" | "ownAccountId">[]): ExpenseCategory | null {
  return (einzigePosition(positionen)?.category as ExpenseCategory | null | undefined) ?? null;
}

/** Ob eine Position eine Entnahme ist */
export const istEntnahme = (p: Pick<Belegposition, "category">) => p.category === PRIVATENTNAHME;

/**
 * Ob der Beleg ganz privat ist: nur Entnahmen. Er bucht wie früher 100 % Privatanteil am Beleg (documentPosting), nicht
 * wie eine Aufteilung, also auch beim Erwerb und in Fremdwährung (Review #2463).
 */
export const ganzPrivat = (positionen: readonly Pick<Belegposition, "category">[]) => positionen.length > 0 && positionen.every(istEntnahme);

/**
 * Der private Teil des Belegs für Buchung und Prüfung: Netto und Steuer seiner Entnahmen je Satz, beim Altbestand der
 * Prozentsatz am Beleg. Ein Beleg mit Positionen hat dort immer 0.
 */
export function privatteil(beleg: { privateShare: Prozent }, positionen: readonly Belegposition[]): Privatteil {
  if (!positionen.some(istEntnahme)) return beleg.privateShare;
  return belegPrivat(
    0,
    positionen.map((p) => ({ category: p.category ?? "", taxRate: p.taxRate, net: p.net, tax: p.tax })),
  ).entnahme;
}

/** Bis 2^53 sind Cent in JavaScript genau (#2587) */
const MAX_SPLIT_CENTS = Number.MAX_SAFE_INTEGER;

/** Ob Netto oder Steuer einer Position nicht in die int4-Spalten von document_splits passen */
function positionenZuGross(positionen: readonly { net: number; tax: number }[]): boolean {
  return positionen.some((p) => Math.abs(p.net) > MAX_SPLIT_CENTS || Math.abs(p.tax) > MAX_SPLIT_CENTS);
}

/** Eine Position zum Speichern, mit ihrem Anteil an der Steuer des Satzes */
export type NeuePosition = Omit<Belegposition, "position">;

/**
 * Sperrt die eigenen Konten der Positionen, wie es ihr Fremdschlüssel ohnehin tut, und zwar vor dem ersten Eintrag ins
 * Audit-Log der Transaktion: Ab dem hält sie die Hash-Kette. Wer gleichzeitig ein Konto umbenennt, hält dessen Zeile und
 * wartet auf die Kette; sperrte erst danach der Fremdschlüssel, wäre das ein Deadlock (#1978).
 */
export async function sperreEigeneKonten(tx: Tx, positionen: readonly { ownAccountId?: string | null }[]): Promise<void> {
  const konten = [...new Set(positionen.flatMap((p) => (p.ownAccountId ? [p.ownAccountId] : [])))];
  if (konten.length > 0) await tx.select({ id: schema.ownAccounts.id }).from(schema.ownAccounts).where(inArray(schema.ownAccounts.id, konten)).for("key share");
}

/** Die verwendeten Kostenstellen vor dem ersten Audit-Eintrag in derselben Reihenfolge sperren wie ihre Stammdaten. */
export async function sperreKostenstellen(tx: Tx, positionen: readonly Pick<Belegposition, "kost1Id" | "kost2Id">[]): Promise<void> {
  const ids = [...new Set(positionen.flatMap(({ kost1Id, kost2Id }) => [kost1Id, kost2Id].filter((id): id is string => id != null)))];
  if (ids.length > 0) {
    const k = schema.costCenters;
    await tx.select({ id: k.id }).from(k).where(inArray(k.id, ids)).orderBy(asc(k.id)).for("share");
  }
}

/**
 * Ersetzt die Positionen eines offenen Belegs; die Steuer je Position steht schon fest. Hat die Transaktion schon ins
 * Audit-Log geschrieben, sperrt sie eigene Konten und Kostenstellen vorher. `parentId` nennt den Platz (ab 1) der
 * Ausgangsposition in `positionen`; gespeichert wird er als Kennung der neuen Zeile.
 */
export async function schreibePositionen(tx: Tx, documentId: string, positionen: readonly NeuePosition[]): Promise<void> {
  // Vor dem Löschen, das ins Audit-Log schreibt
  const [verweisProblem] = [...verweisIssues(positionen), ...flaecheIssues(positionen)];
  if (verweisProblem) throw new UserError(verweisProblem);
  // Das Löschen der alten Positionen schreibt ins Audit-Log
  await sperreEigeneKonten(tx, positionen);
  await sperreKostenstellen(tx, positionen);
  await tx.delete(schema.documentSplits).where(eq(schema.documentSplits.documentId, documentId));
  if (positionen.length === 0) return;
  // Netto und Steuer stehen in int4-Spalten; die Eingabe erlaubt wie bei den Beträgen mehr
  if (positionenZuGross(positionen)) {
    throw new UserError("Ein Betrag der Positionen ist zu groß. Stimmen die Nettobeträge?");
  }
  // Kennungen vorab, damit ein Anteil in derselben Anweisung auf seine Ausgangsposition verweisen kann;
  // vorsteuerAnteil hält erst das Buchen fest (beleg-buchen.ts), ein offener Entwurf trägt ihn nie
  const ids = positionen.map(() => crypto.randomUUID());
  await tx.insert(schema.documentSplits).values(
    positionen.map(({ parentId, vorsteuerAnteil: _vorsteuerAnteil, ...p }, i) => ({
      ...p,
      id: ids[i]!,
      documentId,
      position: i + 1,
      // Mit einer anderen Kategorie gehört die Position zu keiner Anlage mehr
      assetNumber: p.category === "anlage" ? (p.assetNumber ?? null) : null,
      parentId: parentId ? ids[parentId - 1]! : null,
    })),
  );
}

/** Schreibt die Positionen eines offenen Belegs aus der früheren Form (positionenAusBeleg): Kategorie, Konto, Privatanteil */
export async function schreibePositionenAusBeleg(
  tx: Tx,
  documentId: string,
  beleg: Altbeleg & { privateShare: Prozent; fremd: boolean },
  amounts: readonly Satzbetrag[],
): Promise<void> {
  await schreibePositionen(tx, documentId, ohnePlatz(positionenAusBeleg(beleg, amounts)));
}

/** Indizes der Zeilen je Steuersatz, in der Reihenfolge der Zeilen */
function indizesJeSatz(zeilen: readonly { taxRate: BasisPoints }[]): Map<BasisPoints, number[]> {
  const jeSatz = new Map<BasisPoints, number[]>();
  zeilen.forEach((zeile, i) => {
    jeSatz.set(zeile.taxRate, [...(jeSatz.get(zeile.taxRate) ?? []), i]);
  });
  return jeSatz;
}

/**
 * Euro-Netto je Zeile: in Euro wie gelesen. Bei Fremdwährung steht auf den Zeilen das Netto laut Beleg; das Euro-Netto
 * des Satzes (euroAmounts) wird danach auf die Zeilen verteilt, wie bei der Eingabe von Positionen (inEuro in
 * beleg-eingabe.ts). Ohne Kurs ist es 0.
 */
function euroNetto(zeilen: readonly { taxRate: BasisPoints; net: Cents }[], amounts: readonly Satzbetrag[], fremd: boolean): Cents[] {
  if (!fremd) return zeilen.map((zeile) => zeile.net);
  const result = zeilen.map(() => 0);
  for (const [satz, indizes] of indizesJeSatz(zeilen)) {
    const euro = amounts.filter((a) => a.taxRate === satz).reduce((summe, a) => summe + a.net, 0);
    const teile = distribute(
      euro,
      indizes.map((i) => zeilen[i]!.net),
    );
    indizes.forEach((i, k) => {
      result[i] = teile[k]!;
    });
  }
  return result;
}

/**
 * Der private Anteil je Zeile (#3035): Zeilen eines Steuersatzes mit demselben privaten Anteil sind eine Rundungsgruppe, meist
 * alle mit dem des Belegs, sonst je Kategorie einer früheren Position (#3636). Der Anteil wird einmal aus ihrer Summe
 * gerundet und nach dem größten Rest verteilt (bruttoAnteileGruppe). Je Zeile gerundet hinge die Summe der Entnahmen davon
 * ab, in wie viele Zeilen der Beleg geschnitten ist: 13 Zeilen à 77,00 € zu 81,25 % ergeben zusammen 813,31 € statt 813,28 € aus 13 einzeln gerundeten Entnahmen.
 */
export function anteileJeZeile(
  zeilen: readonly { taxRate: BasisPoints }[],
  netto: readonly Cents[],
  steuer: readonly Cents[],
  privateShares: readonly Prozent[],
): { net: Cents; tax: Cents }[] {
  const anteile = zeilen.map((): { net: Cents; tax: Cents } => ({ net: 0, tax: 0 }));
  for (const [, indizes] of indizesJeSatz(zeilen)) {
    const geteilt = bruttoAnteileGruppe(indizes.map((i) => ({ betrag: { net: netto[i]!, tax: steuer[i]! }, anteil: { prozent: privateShares[i]! } })));
    indizes.forEach((i, k) => {
      anteile[i] = geteilt[k]!.private;
    });
  }
  return anteile;
}

/** Kontierung am ganzen Beleg für erkannte Zeilen; `abrechnung`: Die Zeilen sind die Kosten eines Zeitraums, die Beträge die Differenz */
type Zeilenkontierung = Altbeleg & { privateShare: Prozent; fremd: boolean; abrechnung?: boolean };

/** Eine erkannte Belegzeile, auf Wunsch mit eigener Kategorie und deren Privatanteil statt der des Belegs (#3636) */
export type Belegzeile = {
  description: string;
  taxRate: BasisPoints;
  net: Cents;
  kontierung?: { category: ExpenseCategory; privateShare: Prozent } & Pick<Belegposition, "kost1Id" | "kost2Id">;
};

/**
 * Positionen aus erkannten Belegzeilen (#1975): Jede Zeile wird eine betriebliche Position mit ihrer Beschreibung. Die
 * Steuer des Satzes verteilt allocateSplitTax nach Netto auf die Zeilen, damit sie zusammen genau die Steuer des Belegs
 * ergibt. Bei einer Abrechnung über einen Zeitraum (#3005) sind die Beträge die Differenz und die Zeilen die Kosten; jede
 * trägt dann die Steuer ihres eigenen Netto wie beim Speichern (positionenDerAbrechnung). Bei Fremdwährung tragen die Zeilen das Netto laut Beleg (originalNet), das Euro-Netto des Satzes wird danach
 * verteilt. Ein Privatanteil aus den Firmendaten wird je Steuersatz vom Brutto gerechnet (bruttoAnteileGruppe, #2303,
 * #3035): privat der kaufmännisch gerundete Anteil am Brutto der Gruppe, seine Steuer der gerundete Anteil an ihrer Steuer,
 * nach dem größten Rest auf die Zeilen verteilt, betrieblich der Rest; bei Fremdwährung auch das Netto laut Beleg. Jede Zeile bekommt ihre eigene Entnahmezeile mit Verweis (`parentId`),
 * damit „je Zeile sichtbar und änderbar“ auch für den Auslesepfad gilt: Beim Öffnen rechnet das Formular den Prozentsatz
 * je Position über `privatanteilInProzent` zurück; eine Entnahme ohne Verweis bleibt eine eigenständige Position
 * Privatentnahme. Die Summe bleibt die des Belegs. Eine Zeile mit eigener `kontierung` (#3636) nimmt deren Kategorie und
 * Privatanteil statt der des Belegs.
 */
export function positionenAusZeilen(zeilen: readonly Belegzeile[], belegAlt: Zeilenkontierung, amounts: readonly Satzbetrag[]): NeuePosition[] {
  if (zeilen.length === 0) return [];
  const { fremd } = belegAlt;
  const belege = zeilen.map(({ kontierung }) => ganzPrivatWieEntnahme({ ...belegAlt, ...(kontierung ? { ...kontierung, ownAccountId: null } : {}) }));
  const netto = euroNetto(zeilen, amounts, fremd);
  const steuer = belegAlt.abrechnung
    ? zeilen.map((zeile, i) => taxOf(netto[i]!, zeile.taxRate))
    : allocateSplitTax(
        zeilen.map((zeile, i) => ({ category: (belege[i]!.category ?? "sonstiges") as ExpenseCategory, taxRate: zeile.taxRate, net: netto[i]! })),
        [...amounts],
      ).map((line) => line.tax);
  const original = zeilen.map((zeile) => zeile.net);
  const anteile = anteileJeZeile(
    zeilen,
    netto,
    steuer,
    belege.map((beleg) => beleg.privateShare),
  );
  const entnahmen: NeuePosition[] = [];
  zeilen.forEach((zeile, i) => {
    const beleg = belege[i]!;
    const privat = {
      ...anteile[i]!,
      originalNet: fremd ? belegAnteile(original[i]!, beleg.privateShare).private : null,
    };
    if (privat.net === 0 && privat.tax === 0 && (privat.originalNet ?? 0) === 0) return;
    netto[i] = netto[i]! - privat.net;
    steuer[i] = steuer[i]! - privat.tax;
    if (privat.originalNet !== null) original[i] = original[i]! - privat.originalNet;
    // Die Entnahme gehört zu ihrer Zeile; nur eine Zeile privatentnahme am ganzen Beleg trägt keinen Verweis
    const parentId = beleg.category === PRIVATENTNAHME ? {} : { parentId: i + 1 };
    entnahmen.push({ category: PRIVATENTNAHME, ownAccountId: null, taxRate: zeile.taxRate, ...privat, description: "", ...parentId });
  });
  const betrieb = belege.map((beleg, i) => ({
    category: beleg.category,
    ownAccountId: beleg.ownAccountId,
    ...(beleg.category !== PRIVATENTNAHME && beleg.kost1Id != null ? { kost1Id: beleg.kost1Id } : {}),
    ...(beleg.category !== PRIVATENTNAHME && beleg.kost2Id != null ? { kost2Id: beleg.kost2Id } : {}),
    taxRate: zeilen[i]!.taxRate,
    net: netto[i]!,
    tax: steuer[i]!,
    originalNet: fremd ? original[i]! : null,
    description: zeilen[i]!.description,
  }));
  return [...betrieb, ...entnahmen];
}

/** Schreibt die Positionen eines offenen Belegs aus erkannten Belegzeilen (#1975) */
export async function schreibePositionenAusZeilen(
  tx: Tx,
  documentId: string,
  zeilen: readonly Belegzeile[],
  beleg: Zeilenkontierung,
  amounts: readonly Satzbetrag[],
): Promise<void> {
  await schreibePositionen(tx, documentId, positionenAusZeilen(zeilen, beleg, amounts));
}

/** Positionen ohne ihre Nummer, zum neu Schreiben in derselben Reihenfolge */
export const ohnePlatz = (positionen: readonly Belegposition[]): NeuePosition[] => positionen.map(({ position: _position, ...p }) => p);
