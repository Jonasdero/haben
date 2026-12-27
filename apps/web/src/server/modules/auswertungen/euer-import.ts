import {
  ACCOUNTS,
  anteilOhneNachbuchung,
  erkannterPosten,
  istForderungskonto,
  kalenderjahr,
  nachbuchungGegenVortrag,
  VORTRAG_NACHGEBUCHT,
  verrechneNachbuchungen,
  vorgetrageneRechnung,
  vortragOhneRechnung,
  type Cents,
  type Kontenrahmen,
  type Nachbuchung,
  type VortragsHinweis,
  type Vortragsposten,
} from "@haben/core";
import { inArray } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { gegenSaldenvortrag } from "./euer-import-steuer.ts";
import { externalSettlementLinks } from "./import-zahlungsbezuege.ts";
import { rechnungsAnteile, type Rechnungskosten } from "./euer-journal-anteile.ts";
import { offenerSaldo } from "./euer-journal-stand.ts";
import { bloecke, buchungen, istImportVortrag, offenerPosten, type Buchung, type Zeile } from "./euer-journal-buchungen.ts";

export interface ImportAnteil {
  kontenrahmen: Kontenrahmen;
  zeilen: Zeile[];
  anteil: number[];
  kosten?: ReturnType<Rechnungskosten["get"]>;
  /** Die Rechnung ist nur vorgetragen: Ihre Zahlung zählt nicht oder womöglich doppelt. Auch an der Nachbuchung selbst */
  hinweis?: VortragsHinweis;
  /** Was die Gegenprobe weglässt: durchlaufende Posten einer vorgetragenen Rechnung und nachgebuchte Erlöse aus Vorträgen */
  ohneGegenprobe?: Cents;
  /** Erlöse vom Tag des Vortrags, die eine vorgetragene Rechnung doppelt zählen können */
  vomVortragstag?: Cents;
}

/** Zahlung des Jahres auf eine vorgetragene Forderung; `erkannt`: Der Vortrag nennt die Rechnung, ihre Zahlung zählt */
interface Vortragszahlung {
  id: string;
  betrag: Cents;
  erkannt: boolean;
}

const nachgebucht = (b: Buchung): Nachbuchung => nachbuchungGegenVortrag(b.kontenrahmen, b.zeilen);
const mitErloes = (b: Buchung): boolean => Object.values(nachgebucht(b)).some((betrag) => betrag !== 0);
const erloese = (buchungen: readonly Buchung[]): Cents => buchungen.flatMap((b) => Object.values(nachgebucht(b))).reduce((s, betrag) => s + betrag, 0);
const forderungen = (b: Buchung): Zeile[] => b.zeilen.filter((z) => istForderungskonto(b.kontenrahmen, z.account));
/** Vorgetragene Rechnung oder Gutschrift an einen Kunden */
const istForderungsvortrag = (b: Buchung): boolean => istImportVortrag(b) && forderungen(b).length > 0;

/** Vorgetragene Rechnung; ergibt sie sich nicht aus dem Vortrag, ist nur ihr Betrag bekannt */
function vortragsposten(b: Buchung): Vortragsposten {
  const zeilen = vorgetrageneRechnung(b.kontenrahmen, b.zeilen);
  return zeilen ? erkannterPosten(b.kontenrahmen, zeilen) : { erloes: 0, steuer: 0, unbekannt: forderungen(b).reduce((s, z) => s + z.debit - z.credit, 0) };
}

/**
 * Nachbuchungen eines Jahres, die zu vorgetragenen Rechnungen gehören können, ob bezahlt oder nicht: Die Gegenprobe folgt dem Geld und
 * lässt sie weg. Vorträge und Nachbuchungen früherer Jahre zählen mit, damit keine Rechnung zweimal angerechnet wird.
 */
function nachgebuchteVortraege(gegenVortrag: readonly Buchung[], jahr: number): Cents {
  // let: noch nicht nachgebuchte Vorträge, Jahr für Jahr
  let offen: Vortragsposten[] = [];
  // let: was im letzten Jahr davon nachgebucht ist
  let verrechnet: Cents = 0;
  for (const j of [...new Set([...gegenVortrag.map((b) => kalenderjahr(b.date)), jahr])].filter((x) => x <= jahr).sort((a, b) => a - b)) {
    const imJahr = gegenVortrag.filter((b) => kalenderjahr(b.date) === j);
    const vortraege = imJahr.filter(istForderungsvortrag).map(vortragsposten);
    const ergebnis = verrechneNachbuchungen(imJahr.filter(mitErloes).map(nachgebucht), [...offen, ...vortraege]);
    offen = ergebnis.rest;
    verrechnet = ergebnis.verrechnet;
  }
  return verrechnet;
}

/**
 * Zieht von den Zahlungen eines Jahres auf vorgetragene Rechnungen ab, was das Journal im selben Jahr nachgebucht hat, die älteste
 * Zahlung zuerst: So zählt jede Rechnung einmal, ob die Kanzlei sie nachbucht oder nicht. Erlöse bis zum Tag des Vortrags gehören als
 * Erfolgssummen zur Eröffnung, von ihnen geht nichts ab. Am Tag selbst können es auch Nachbuchungen sein: `vomVortragstag` hält fest, wie viel.
 *
 * Der Hinweis nennt, was nicht aufgeht: Nachbuchungen für Rechnungen, die in diesem Jahr nicht bezahlt sind, und Erlöse, die neben einer
 * gezählten Zahlung übrig bleiben.
 */
async function nachbuchungenAbziehen(q: Db | Tx, result: Map<string, ImportAnteil>, importe: readonly Buchung[], zahlungen: readonly Vortragszahlung[]) {
  const nachbuchungen = importe.filter(mitErloes);
  const letzte = nachbuchungen.at(-1);
  if (!letzte) return;
  const gegenVortrag = await gegenSaldenvortrag(q);
  const eroeffnung = gegenVortrag.find(istForderungsvortrag)?.date;
  if (eroeffnung === undefined) return;
  const erkannt = zahlungen.filter((z) => z.erkannt);
  const posten = [
    ...erkannt.map(({ id }) => {
      const a = result.get(id)!;
      return erkannterPosten(
        a.kontenrahmen,
        a.zeilen.map((z, i) => ({ account: z.account, debit: a.anteil[i]!, credit: 0 })),
      );
    }),
    ...zahlungen.filter((z) => !z.erkannt).map((z) => ({ erloes: 0, steuer: 0, unbekannt: z.betrag })),
  ];
  const spaeter = nachbuchungen.filter((b) => b.date > eroeffnung);
  const { rest, verrechnet, offen } = verrechneNachbuchungen(spaeter.map(nachgebucht), posten);
  for (const [i, { id }] of erkannt.entries()) {
    const a = result.get(id)!;
    result.set(id, { ...a, anteil: anteilOhneNachbuchung(a.kontenrahmen, a.zeilen, a.anteil, rest[i]!) });
  }
  const jahr = kalenderjahr(letzte.date);
  const abVortragstag = gegenVortrag.filter((b) => b.date >= eroeffnung);
  const ausVortraegen = nachgebuchteVortraege(
    abVortragstag.filter((b) => b.date > eroeffnung || istForderungsvortrag(b)),
    jahr,
  );
  const vomVortragstag = jahr === kalenderjahr(eroeffnung) ? nachgebuchteVortraege(abVortragstag, jahr) - ausVortraegen : 0;
  const unklar = offen.brutto + offen.netto !== 0 || erloese(nachbuchungen) !== erloese(spaeter);
  const hinweis = ausVortraegen !== verrechnet || vomVortragstag !== 0 || (unklar && erkannt.length > 0) ? VORTRAG_NACHGEBUCHT : undefined;
  result.set(letzte.id, { kontenrahmen: letzte.kontenrahmen, zeilen: [], anteil: [], hinweis, ohneGegenprobe: ausVortraegen, vomVortragstag });
}

/** Zeilen, nach denen die Zahlung auf eine nur vorgetragene Rechnung zählt */
function vortragsAnteil(b: Buchung): Pick<ImportAnteil, "zeilen" | "hinweis"> {
  const zeilen = vorgetrageneRechnung(b.kontenrahmen, b.zeilen);
  return zeilen ? { zeilen } : { zeilen: [], hinweis: vortragOhneRechnung(b.kontenrahmen, b.date, b.zeilen) };
}

/** Explizite Zahlungsbezüge derselben Quelle; weder Belegnummer noch Importdatum begründen einen Zufluss (§ 11 EStG). */
export async function importAnteile(q: Db | Tx, jahr: Buchung[], mitKostenstellen = false): Promise<Map<string, ImportAnteil>> {
  const result = new Map<string, ImportAnteil>();
  const importe = jahr.filter((b) => b.sourceType === "import");
  const links = await externalSettlementLinks(
    q,
    importe.map((b) => b.sourceId),
  );
  const externalIds = new Map(links.map((r) => [r.paymentId, r.externalId]));
  const payments = new Map<string, string[]>();
  for (const r of links) payments.set(r.originalId, [...(payments.get(r.originalId) ?? []), r.paymentId]);
  const entries = new Map<string, Buchung>();
  for (const block of bloecke([...new Set([...payments.keys(), ...[...payments.values()].flat()])]))
    for (const b of await buchungen(q, inArray(schema.journalEntries.id, block), mitKostenstellen)) entries.set(b.id, b);
  const vortragszahlungen = new Map<string, Vortragszahlung>();
  for (const [id, ids] of payments) {
    const original = entries.get(id)!;
    const kr = original.kontenrahmen;
    const vortrag = istImportVortrag(original);
    const { zeilen, hinweis } = vortrag ? vortragsAnteil(original) : { zeilen: original.zeilen.filter((z) => !offenerPosten(kr, z)) };
    const ausgleiche = ids
      .map((id) => entries.get(id)!)
      .sort((a, b) => a.date.localeCompare(b.date) || externalIds.get(a.id)!.localeCompare(externalIds.get(b.id)!));
    const kosten: Rechnungskosten | undefined = mitKostenstellen ? new Map() : undefined;
    const anteile = rechnungsAnteile(kr, zeilen, offenerSaldo(original), ausgleiche, { kosten });
    for (const [paymentId, anteil] of anteile) {
      const durchlaufend = vortrag ? -anteil.reduce((s, betrag, i) => s + (zeilen[i]!.account === ACCOUNTS[kr].verrechnung ? betrag : 0), 0) : 0;
      result.set(paymentId, { kontenrahmen: kr, zeilen, anteil, kosten: kosten?.get(paymentId), hinweis, ohneGegenprobe: durchlaufend });
      if (istForderungsvortrag(original))
        vortragszahlungen.set(paymentId, { id: paymentId, betrag: -offenerSaldo(entries.get(paymentId)!), erkannt: hinweis === undefined });
    }
  }
  await nachbuchungenAbziehen(
    q,
    result,
    importe,
    importe.flatMap((b) => vortragszahlungen.get(b.id) ?? []),
  );
  return result;
}
