import {
  arbeitszimmerAufstellung,
  kalenderjahrZeitraum,
  EXPENSE_CATEGORIES,
  formatEuro,
  type ArbeitszimmerAufstellung,
  type AufstellungKostenzeile,
  type AufstellungPauschale,
  pauschaleMonateAusDetails,
} from "@haben/core";
import { buildArbeitszimmerAufstellungPdf } from "@haben/dokumente";
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { euerYear } from "./annual.ts";
import { type Beleg, type Betraege, belege } from "./arbeitszimmer-belege.ts";

/*
 * Jahresaufstellung des häuslichen Arbeitszimmers (#2934, Plan Fassung 2): der Abruf an der Anlage EÜR.
 *
 * Die Beträge kommen je Buchungszeile aus dem Journal (`journal_lines`), dort stimmt das Vorzeichen auch bei einem Storno;
 * das Journal führt je Konto, Steuerschlüssel und Kostenstelle eine eigene Aufwandszeile (sammleAufwandszeilen,
 * document-split.ts), deshalb hängen Netto, Steuer und der private Anteil an dieser Zeile — nicht am Steuersatz und nicht
 * am ganzen Beleg. Eine Pauschalenbuchung auf demselben Konto (4288/6348) zählt nicht als Aufwand, sondern ist der andere
 * Weg. Fläche und Bezeichnung stehen in `document_splits`: Die Entnahme einer Position trägt `allocation` und verweist
 * über `parent_id` auf ihre Ausgangsposition (docs/adr/positionen-allocation.md). Bei einem Abrechnungsbeleg trägt die
 * Aufwandszeile den Saldo je Steuersatz und seinen privaten Anteil (arbeitszimmer-belege.ts, #3369). Die Abschnitte des
 * Blattes kommen aus den Belegen, nicht aus den Monaten der Pauschale (#3000): je Fläche ein Abschnitt von der ersten bis
 * zur letzten Buchung, ohne Fläche einer „Jahr“. Nachgerechnet wird nichts: Die Zeilen sind die gebuchten Beträge, die
 * Pauschale ist die gebuchte, und der Abgleich gegen `figures.arbeitszimmer` steht als Hinweis auf dem Blatt, wenn er
 * nicht aufgeht.
 */

/** Die Konten des häuslichen Arbeitszimmers, SKR03 und SKR04 (kontenplan.ts); ein Jahr ist in einem Kontenrahmen gebucht */
const KONTEN = [EXPENSE_CATEGORIES.arbeitszimmer.SKR03, EXPENSE_CATEGORIES.arbeitszimmer.SKR04];

/** Das Konto, auf dem die Aufwendungen des Arbeitszimmers stehen, in der Anlage EÜR (euer-felder.ts) */
const KENNZAHL = "E6003101";

/** Eine Zeile des Journals, soweit sie den Betrag ihres Belegs bestimmt */
interface Journalzeile {
  taxCode: string | null;
  kost1: string | null;
  kost2: string | null;
  /** Betrag der Zeile auf dem Konto (Soll minus Haben), mit dem Vorzeichen der Buchung */
  betrieblich: number;
}

/**
 * Der Steuersatz einer Aufwandszeile, wie er in ihrem Steuerschlüssel steht (`inputTaxCode`, posting.ts). Ohne Eintrag
 * bleibt der Satz offen: `keineVSt` trägt den Aufwand ohne Vorsteuerabzug, `VStAndere` einen eigenen Satz.
 */
const STEUERSCHLUESSEL: Readonly<Record<string, number>> = { VSt19: 1900, VSt7: 700, VSt16: 1600, VSt5: 500 };
const satzAusSchluessel = (schluessel: string | null): number | null => (schluessel === null ? null : (STEUERSCHLUESSEL[schluessel] ?? null));

/** Die gebuchte Jahrespauschale des Jahres nach Storno: Betrag und Monate, oder null ohne Buchung */
async function pauschaleImJahr(year: number, q: Db | Tx): Promise<AufstellungPauschale | null> {
  const p = schema.pauschalen;
  const zeitraum = kalenderjahrZeitraum(year); // Kalenderjahr: Arbeitszimmer nur mit EÜR (Einzelunternehmen, GbR)
  const rows = await q
    .select({ id: p.id, amount: p.amount, details: p.details, reversesId: p.reversesId })
    .from(p)
    .where(and(eq(p.art, "arbeitszimmer"), gte(p.date, zeitraum.von), lte(p.date, zeitraum.bis)));
  const aufgehoben = new Set(rows.flatMap((r) => (r.reversesId ? [r.reversesId] : [])));
  const aktiv = rows.filter((r) => !r.reversesId && !aufgehoben.has(r.id));
  if (aktiv.length === 0) return null;
  const monate = [...new Set(aktiv.flatMap((r) => pauschaleMonateAusDetails(r.details)))].sort((a, b) => a - b);
  return { betrag: aktiv.reduce((summe, r) => summe + r.amount, 0), monate };
}

/** Kein Betrag aus einer Position: die nicht abziehbare Vorsteuer neben dem Netto, oder ein Betrag, der offen bleibt */
const OHNE: Betraege = { netto: 0, steuer: 0, privat: 0 };

/** Der Betrag einer Zeile: `offen` heißt, zwei Gruppen tragen denselben Betrag (#3000); `ohnePosition`, keine Gruppe bildet ihn mit Netto und Steuer (§ 15 Abs. 4 UStG) */
interface Zuordnung {
  betraege: Betraege;
  offen: boolean;
  ohnePosition: boolean;
}

/**
 * Die Beträge einer Buchungszeile. Das Journal bildet je Konto, Steuerschlüssel und Kostenstelle eine Aufwandszeile
 * (`sammleAufwandszeilen`, document-split.ts), der Beleg hält dieselben Gruppen aus seinen Positionen (bei einer
 * Abrechnung aus ihrem Saldo, arbeitszimmer-belege.ts): Netto, Steuer und die Entnahme dieser Gruppe gehören zu dieser
 * Zeile, nicht die Summe des Steuersatzes — sonst trüge jede Zeile zweier Kostenstellen den ganzen Privatanteil. Den Satz
 * nennt der Steuerschlüssel (VSt19, VSt7 …); ohne ihn bucht das Journal je Satz `Netto + Steuer` (`keineVSt`, etwa ohne
 * Vorsteuerabzug), und die Zeile gehört zu der Gruppe mit ihrem Betrag. Hat eine Buchung nur eine Zeile auf dem Konto,
 * trägt diese den ganzen Beleg — aber nur, wenn ihr Betrag zu ihm passt: mit Satz im Schlüssel sein Netto, unter
 * `keineVSt` Netto und Steuer zusammen. Sonst trägt sie keinen Betrag aus dem Beleg.
 *
 * Ohne Satz im Schlüssel entscheidet der Betrag, und er entscheidet nur, wenn er es belegt: genau eine Gruppe trifft ihn
 * genau, oder genau eine liegt im Cent-Spielraum. Zwei Gruppen mit demselben Betrag (etwa 19 % und 0 % nebeneinander unter
 * `keineVSt`) lassen sich aus dem Journal nicht auseinanderhalten; dann trägt die Zeile keinen dieser Beträge und das Blatt
 * sagt es, statt dass sie still die erste Gruppe übernimmt (#3000).
 */
function betraegeDerZeile(beleg: Beleg, zeile: Journalzeile, allein: boolean): Zuordnung {
  const satz = satzAusSchluessel(zeile.taxCode);
  const betrag = Math.abs(zeile.betrieblich);
  if (allein) {
    // Ein Cent Spiel wie unten, weil die Steuer je Satz gerundet wird
    const erwartet = zeile.taxCode === "keineVSt" ? beleg.ganz.netto + beleg.ganz.steuer : beleg.ganz.netto;
    const satzPasst = satz === null || beleg.gruppen.some((g) => g.satz === satz);
    if (satzPasst && Math.abs(Math.abs(erwartet) - betrag) <= 1) return { betraege: beleg.ganz, offen: false, ohnePosition: false };
    return { betraege: OHNE, offen: false, ohnePosition: true };
  }
  const eigene = beleg.gruppen.filter((g) => g.kost1 === zeile.kost1 && g.kost2 === zeile.kost2);
  if (satz !== null) {
    // Der Satz im Schlüssel benennt die Gruppe; nennt er zwei, ist auch das kein Beleg für eine davon
    const treffer = eigene.filter((g) => g.satz === satz);
    if (treffer.length === 1) return { betraege: treffer[0]!, offen: false, ohnePosition: false };
    return { betraege: OHNE, offen: treffer.length > 1, ohnePosition: treffer.length === 0 };
  }
  // Ein Cent Spiel, weil die Steuer je Satz gerundet wird
  const kandidaten = eigene.filter((g) => Math.abs(Math.abs(g.netto + g.steuer) - betrag) <= 1);
  // Gibt es einen genauen Treffer, entscheidet er: Die Zeile trägt den Betrag dieser Gruppe centgenau, eine zweite liegt
  // nur im Spielraum daneben. Bleiben zwei genaue oder zwei ungenaue Treffer, entscheidet nichts mehr.
  const genau = kandidaten.filter((g) => Math.abs(g.netto + g.steuer) === betrag);
  const eindeutig = genau.length === 1 ? genau[0] : kandidaten.length === 1 ? kandidaten[0] : undefined;
  // Ohne Treffer trägt die Zeile keinen Betrag aus einer Position: die nicht abziehbare Vorsteuer neben dem Netto
  if (eindeutig) return { betraege: eindeutig, offen: false, ohnePosition: false };
  return { betraege: OHNE, offen: kandidaten.length > 1, ohnePosition: kandidaten.length === 0 };
}

/** Eine Zeile je Buchungszeile des Arbeitszimmer-Kontos; Pauschalenbuchungen zählen nicht als Aufwand */
async function kostenzeilen(
  year: number,
  q: Db | Tx,
): Promise<{ kosten: AufstellungKostenzeile[]; offen: AufstellungKostenzeile[]; ohnePosition: AufstellungKostenzeile[] }> {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const zeitraum = kalenderjahrZeitraum(year); // Kalenderjahr: Arbeitszimmer nur mit EÜR (Einzelunternehmen, GbR)
  const rows = await q
    .select({
      entryId: e.id,
      date: e.date,
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      account: l.account,
      debit: l.debit,
      credit: l.credit,
      taxCode: l.taxCode,
      kost1: l.kost1,
      kost2: l.kost2,
    })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(and(gte(e.date, zeitraum.von), lte(e.date, zeitraum.bis), inArray(l.account, KONTEN), ne(e.sourceType, "eroeffnung")))
    .orderBy(e.date);
  // Der Beleg und die Pauschale stehen auf demselben Konto; die Herkunft hält sie auseinander (#2391)
  const belegZeilen = rows.filter((r) => r.sourceType !== "pauschale" && r.sourceType !== "pauschaleArbeitszimmer");
  const belegVon = await belege(
    belegZeilen.filter((r) => r.sourceType === "document").map((r) => r.sourceId),
    q,
  );
  // Wie viele Zeilen eine Buchung auf dem Konto hat: Eine einzige trägt den ganzen Beleg, mehrere tragen je ihre Gruppe
  const zeilenJeBuchung = new Map<string, number>();
  for (const r of belegZeilen) zeilenJeBuchung.set(r.entryId, (zeilenJeBuchung.get(r.entryId) ?? 0) + 1);
  const kosten: AufstellungKostenzeile[] = [];
  // Zeilen ohne eindeutige Position (mehrdeutig oder gar kein Betrag einer Position) stehen auf dem Blatt und werden darunter benannt (#3000)
  const offen: AufstellungKostenzeile[] = [];
  const ohnePosition: AufstellungKostenzeile[] = [];
  for (const r of belegZeilen) {
    const betrieblich = r.debit - r.credit;
    const beleg = r.sourceType === "document" ? belegVon.get(r.sourceId) : undefined;
    const zuordnung = beleg
      ? betraegeDerZeile(beleg, { taxCode: r.taxCode, kost1: r.kost1, kost2: r.kost2, betrieblich }, (zeilenJeBuchung.get(r.entryId) ?? 0) === 1)
      : null;
    const betraege = zuordnung?.betraege ?? null;
    // Ein Storno ist eine eigene Buchung mit getauschten Seiten; Netto, Steuer und die Entnahme dazu tragen dasselbe Vorzeichen
    const vorzeichen = Math.sign(betrieblich);
    const zeile: AufstellungKostenzeile = {
      bezeichnung: beleg?.beschreibung || beleg?.dauerbelegName || beleg?.supplierName || "Aufwendungen für das häusliche Arbeitszimmer",
      beleg: beleg ? beleg.invoiceNumber || beleg.dateiname : null,
      datum: r.date,
      netto: betraege ? vorzeichen * Math.abs(betraege.netto) : betrieblich,
      steuer: betraege ? vorzeichen * Math.abs(betraege.steuer) : 0,
      betrieblich,
      privat: betraege ? vorzeichen * Math.abs(betraege.privat) : 0,
      konto: r.account,
      zeile: KENNZAHL,
      flaeche: beleg?.flaeche ?? null,
    };
    kosten.push(zeile);
    if (zuordnung?.offen) offen.push(zeile);
    if (zuordnung?.ohnePosition) ohnePosition.push(zeile);
  }
  return { kosten, offen, ohnePosition };
}

/** Eine Zeile als „Beleg vom Datum über Betrag“, wie die Hinweise unten sie nennen */
function zeilenStellen(zeilen: readonly AufstellungKostenzeile[]): string[] {
  const betrag = (cents: number) => formatEuro(Math.abs(cents));
  const datum = (tag: string) => tag.split("-").reverse().join(".");
  // Ein Beleg kann mehrere solcher Zeilen haben; genannt wird er einmal
  return [...new Set(zeilen.map((z) => `${z.beleg ?? "ohne Belegnummer"} vom ${datum(z.datum)} über ${betrag(z.betrieblich)}`))];
}

/**
 * Hinweis auf dem Blatt, wenn der Betrag einer Zeile zu keiner Position eindeutig gehört (#3000): Ohne Satz im Schlüssel
 * tragen dort zwei Positionen denselben Betrag. Netto, Steuer und Privatanteil stehen dann mit 0,00 € in der Zeile, weil
 * keine Zuordnung möglich war; der betriebliche Anteil steht unverändert in der Zeile E6003101. Die Summe privat auf dem
 * Blatt kann deshalb zu niedrig sein — sie ist es nicht, wenn die offene Gruppe keine Entnahme hatte.
 */
function offeneZeilenHinweis(offen: readonly AufstellungKostenzeile[]): string | null {
  if (offen.length === 0) return null;
  const stellen = zeilenStellen(offen);
  return (
    `Bei ${offen.length === 1 ? "einer Zeile" : `${offen.length} Zeilen`} dieses Blattes steht nicht fest, welche Position des Belegs den Betrag trägt (${stellen.join(", ")}): ` +
    "Ohne Steuersatz im Schlüssel (keineVSt) ergeben dort mehrere Positionen denselben Betrag, und die Buchungszeile allein belegt keine davon. " +
    "Netto, Steuer und Privatanteil sind in diesen Zeilen mit 0,00 € ausgewiesen, weil keine Zuordnung möglich war; der betriebliche Anteil steht unverändert in der Zeile E6003101. " +
    "Die Summe privat auf diesem Blatt kann deshalb zu niedrig sein, denn diese Zeilen tragen keinen Privatanteil."
  );
}

/**
 * Hinweis, wenn eine Buchungszeile gar keinen Betrag einer Position trägt (#3000): Unter keineVSt bucht das Journal Beträge,
 * die kein Netto einer Position sind — bei teilweisem Vorsteuerabzug die nicht abziehbare Vorsteuer (§ 15 Abs. 4 UStG),
 * ohne Vorsteuerabzug Netto und Steuer zusammen. Netto und USt stehen dort mit 0,00 €, der Betrag vollständig unter
 * betrieblich; so bleibt die Zeile keine stille Null.
 */
function ohnePositionHinweis(zeilen: readonly AufstellungKostenzeile[]): string | null {
  if (zeilen.length === 0) return null;
  return (
    `Bei ${zeilen.length === 1 ? "einer Zeile" : `${zeilen.length} Zeilen`} dieses Blattes stammt der Betrag aus keiner Position des Belegs (${zeilenStellen(zeilen).join(", ")}): ` +
    "Ohne Steuersatz im Schlüssel (keineVSt) bucht das Journal Beträge, die kein Netto einer Position sind — bei teilweisem " +
    "Vorsteuerabzug die nicht abziehbare Vorsteuer (§ 15 Abs. 4 UStG), ohne Vorsteuerabzug Netto und Steuer zusammen. " +
    "Netto und USt stehen in diesen Zeilen mit 0,00 €, der Betrag steht vollständig unter betrieblich und in der Zeile E6003101. " +
    "Die Summe privat auf diesem Blatt kann deshalb zu niedrig sein, denn diese Zeilen tragen keinen Privatanteil."
  );
}

/** Hinweis, wenn die gebuchten Zeilen und die Anlage EÜR auseinanderliegen (etwa ein Beleg auf Ziel, der noch offen ist) */
async function abgleichHinweis(year: number, kosten: readonly AufstellungKostenzeile[], pauschale: AufstellungPauschale | null): Promise<string | null> {
  const euer = await euerYear(year);
  const kostenSumme = kosten.reduce((summe, z) => summe + z.betrieblich, 0);
  // figures.arbeitszimmer trägt die Belege UND die Jahrespauschale (annual.ts); erst ohne die Pauschale ist es der Vergleich
  const erwartet = (euer.figures.arbeitszimmer ?? 0) - euer.jahrespauschale;
  if (kostenSumme === erwartet && (pauschale?.betrag ?? 0) === euer.jahrespauschale) return null;
  const text = (cents: number) => formatEuro(cents);
  return `Abgleich mit der Anlage EÜR: Die Zeilen dieses Blattes ergeben ${text(kostenSumme)}, die Zeile E6003101 ohne Jahrespauschale ${text(erwartet)}. Eine Differenz entsteht durch Belege, die erst mit der Zahlung zählen (§ 11 EStG), oder durch Buchungen, die keinem Beleg zugeordnet sind.`;
}

/** Das Tor beider Funktionen: Aufwendungen auf dem Konto oder eine gebuchte Jahrespauschale */
const aufwendungenVorhanden = (kosten: readonly AufstellungKostenzeile[], pauschale: AufstellungPauschale | null): boolean =>
  kosten.length > 0 || pauschale !== null;

/**
 * Die Aufstellung eines Jahres, oder null, wenn das Jahr weder Aufwendungen noch eine Jahrespauschale auf dem Arbeitszimmer
 * hat. Das Tor ist die Datenlage, nicht die Rechtsform: Belege mit Fläche gibt es auch in der GbR.
 */
export async function arbeitszimmerAufstellungJahr(year: number, q: Db | Tx = db): Promise<ArbeitszimmerAufstellung | null> {
  const [{ kosten, offen, ohnePosition }, pauschale] = await Promise.all([kostenzeilen(year, q), pauschaleImJahr(year, q)]);
  if (!aufwendungenVorhanden(kosten, pauschale)) return null;
  const aufstellung = arbeitszimmerAufstellung({ jahr: year, kosten, pauschale });
  const offenHinweis = offeneZeilenHinweis(offen);
  if (offenHinweis) aufstellung.hinweise.push(offenHinweis);
  const ohneHinweis = ohnePositionHinweis(ohnePosition);
  if (ohneHinweis) aufstellung.hinweise.push(ohneHinweis);
  const hinweis = await abgleichHinweis(year, kosten, pauschale);
  if (hinweis) aufstellung.hinweise.push(hinweis);
  return aufstellung;
}

/**
 * Ob das Jahr ein Blatt hat, ohne es zu bauen: dieselbe Entscheidung wie `arbeitszimmerAufstellungJahr`. Das Tor ist die
 * Datenlage und nicht die Zahl der Anlage EÜR: Ein Beleg auf Ziel steht im Journal und zählt hier mit, in
 * `figures.arbeitszimmer` erst mit der Zahlung (§ 11 EStG). Ohne diese Abfrage bliebe der Abruf an der Anlage EÜR aus.
 */
export async function arbeitszimmerAufstellungVorhanden(year: number, q: Db | Tx = db): Promise<boolean> {
  const [{ kosten }, pauschale] = await Promise.all([kostenzeilen(year, q), pauschaleImJahr(year, q)]);
  return aufwendungenVorhanden(kosten, pauschale);
}

export interface ArbeitszimmerAufstellungDatei {
  pdf: Uint8Array;
  filename: string;
}

/** Die Aufstellung als PDF/A-3b; `stand` ist das Datum der Fußzeile und des Zeitstempels */
export async function arbeitszimmerAufstellungDatei(year: number, stand: string, q: Db | Tx = db): Promise<ArbeitszimmerAufstellungDatei | null> {
  const aufstellung = await arbeitszimmerAufstellungJahr(year, q);
  if (!aufstellung) return null;
  const firma = await loadCompany(q);
  return { pdf: buildArbeitszimmerAufstellungPdf(aufstellung, firma.name, stand), filename: `Jahresaufstellung-Arbeitszimmer-${year}.pdf` };
}
