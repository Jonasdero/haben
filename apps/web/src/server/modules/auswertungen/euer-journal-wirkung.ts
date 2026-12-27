import {
  ACCOUNTS,
  euerAusZeilen,
  isExternalSettlementPayment,
  istAusbuchung,
  istUstAufrechnung,
  istUstVerrechnung,
  kontenAnteilig,
  kumulierteWirkungen,
  leereEuerAusJournal,
  zahlungsAnteil,
  type EuerAusJournal,
  type EuerHerkunft,
  type EuerKontoBetrag,
  type Kontenrahmen,
} from "@haben/core";
import type { Db, Tx } from "../../db/index.ts";
import type { KorrigierteRechnung, Verrechnung as RechnungsVerrechnung } from "./euer-journal-ausgleiche.ts";
import { type Buchung, imKontenrahmen, offenerPosten, ohneVorgetrageneUst, type Zeile, zwischenkontoAlsVorsteuer } from "./euer-journal-buchungen.ts";
import { belegTeilzahlung, nachbauHinweis, uebernommeneZeilen, type BelegNebenbuch } from "./euer-journal-nebenbuch.ts";
import { mitNeuenSaetzen, rechnungsAnteile, type Rechnungskosten, unbezahlterTeil } from "./euer-journal-anteile.ts";
import { offenerSaldo as offen, zeilenDerKorrektur } from "./euer-journal-stand.ts";
import type { ImportAnteil } from "./euer-import.ts";
import { belegKostenwirkungen } from "./euer-beleg-kosten.ts";
import type { BelegZahlungsEreignis } from "./euer-belegzahlungen.ts";
import { jedesSteuerkontoZaehlt } from "./euer-import-steuer.ts";

/*
 * Was eine Buchung bzw. eine Verrechnung in der EÜR aus dem Journal bewirkt (euerAusJournal in euer-journal.ts), mit den
 * Daten, die euerAusJournal für das Jahr einmal lädt (EuerLauf).
 */

export interface Ziel {
  invoiceId: string | null;
  documentId: string | null;
  loanId?: string | null;
  kategorie?: string | null;
}

/**
 * Herkunft einer Buchung in der EÜR: Pauschale, Anlage (auch ein Beleg der Kategorie Anlage ohne offenen Posten, etwa privat
 * bezahlt; sein GWG-Konto ist Anlagevermögen, #1397), Zahlung auf ein Darlehen für Anlagevermögen oder sonst
 */
const herkunftVon = (b: Buchung, ziel: Ziel | undefined, anlageDarlehen: ReadonlySet<string>, anlagen: ReadonlySet<string>): EuerHerkunft => {
  if (b.sourceType === "import" && jedesSteuerkontoZaehlt(b)) return "importZahlung";
  if (b.sourceType === "allocation" && (ziel?.kategorie === "kartenCashback" || ziel?.kategorie === "sonstigeErtraege")) return ziel.kategorie;
  if (b.sourceType === "pauschaleArbeitszimmer" || b.sourceType === "pauschale") return b.sourceType;
  if (b.sourceType === "asset" || b.sourceType === "fahrzeug") return "asset";
  if (b.sourceType === "document" && anlagen.has(b.sourceId)) return "anlage";
  return ziel?.loanId && anlageDarlehen.has(ziel.loanId) ? "darlehenAnlagevermoegen" : "sonst";
};

/**
 * Verrechnung eines Belegs mit einem anderen (#274) oder mit einer Aufladung (#1908), ohne dass Geld fließt. In der EÜR wirkt
 * sie am Tag der Aufrechnung wie eine Zahlung auf jeden Beleg. Der Betrag kommt aus `document_settlements`: Die Buchung zweier
 * Belege (Verbindlichkeiten an Verbindlichkeiten) hebt sich im Journal auf.
 */
export interface Verrechnung {
  id: string;
  dokumentId: string;
  date: string;
  /** Betrag wie gespeichert: negativ beim Beleg, positiv bei der Gutschrift; ausgeglichen ist `-betrag` */
  betrag: number;
}

interface Ursprung {
  /** Kontenrahmen der ausgeglichenen Buchung; er kann zum Jahreswechsel gewechselt haben */
  kontenrahmen: Kontenrahmen;
  zeilen: Zeile[];
  gesamt: number;
  herkunft: EuerHerkunft;
  /** Rechnung: Was jede Buchung zu ihr bewirkt, als Anteil an den Zeilen; eine Verrechnung unter ihrer `sourceId` (rechnungsAnteile) */
  anteile?: Map<string, number[]>;
  kosten?: Rechnungskosten;
  beleg?: BelegNebenbuch;
  /** Beleg: Wirkung jeder Zahlung seiner Historie, auch früherer Jahre (zahlungsWirkungen) */
  zahlungen?: ReadonlyMap<string, EuerAusJournal>;
  /** Übernommen und nicht nachzubauen: steht statt der fehlenden Wirkung in der EÜR (nachbauHinweis) */
  hinweis?: string;
}

/** Was euerAusJournal für ein Jahr geladen hat, und was die Wirkungen dabei zählen */
export interface EuerLauf {
  year: number;
  q: Db | Tx;
  kuMonate: boolean[];
  importiert: ReadonlyMap<string, ImportAnteil>;
  zielVon: Map<string, Ziel>;
  anlageDarlehen: Set<string>;
  /** Umbuchungen, mit denen Steuer aus dem Saldenvortrag erst zählt (umgebuchteVortragssteuer) */
  vortragssteuer: ReadonlyMap<string, readonly Zeile[]>;
  gebuchtVon: { invoice: Map<string, Buchung[]>; document: Map<string, Buchung[]> };
  ausgleicheVon: Map<string, Buchung[]>;
  verrechnungenVon: Map<string, RechnungsVerrechnung[]>;
  /** Je Gegenrechnung die Rechnungen, mit denen sie verrechnet ist oder war */
  verrechnetMit: Map<string, string[]>;
  korrekturVon: Map<string, KorrigierteRechnung>;
  /** Je Storno, dessen Rechnung verrechnet war oder eine Korrektur und eine Ausbuchung hatte, diese Rechnung (stornosWieGezahlt) */
  stornierteVon: Map<string, string>;
  /** Mit Kostenstellen: Korrekturen und deren Stornos (zeilenDerKorrektur) */
  rechnungskorrekturen: Set<string>;
  nebenbuchVon: Map<string, BelegNebenbuch>;
  anlagen: Set<string>;
  /** Rechnungen mit „Verkauf aus dem Anlagevermögen“ (#2022) */
  anlagenverkaeufe: Set<string>;
  /** Rechnungen über eine Leistung aus einem Jahr vor dem Wechsel zum Kleinunternehmer (#2938): keine Einnahmen als Kleinunternehmer */
  regelVorWechsel: Set<string>;
  zaehler: { ungeklaerteImporte: number };
  /** GmbH und UG: Importe auf Erfolgskonten ohne Zeile zählen nach dem GuV-Posten des Kontos (#2650, sonstigeNachKontoart) */
  nachKontoart: boolean;
  ursprung: Map<string, Ursprung>;
  /** Für die BWA (#1635): die Wirkungen mit ihren Konten (EuerAusJournal.konten) */
  mitKonten?: boolean;
  mitKostenstellen?: boolean;
  /** Ausgleiche der Belege in ihrer Reihenfolge, auch aus anderen Jahren */
  belegHistorie: ReadonlyMap<string, readonly BelegZahlungsEreignis[]>;
}

const alsZeilen = (zeilen: Zeile[], anteil: number[], kosten?: ReturnType<Rechnungskosten["get"]>): Zeile[] =>
  zeilen.map((z, i) => ({
    ...z,
    debit: Math.max(anteil[i]!, 0),
    credit: Math.max(-anteil[i]!, 0),
    kostenanteile: kosten?.[i] ?? z.kostenanteile,
  }));

const umgekehrt = (zeilen: Zeile[]) =>
  zeilen.map((z) => ({
    ...z,
    debit: z.credit,
    credit: z.debit,
    kostenanteile: z.kostenanteile?.map((teil) => ({ ...teil, betrag: -teil.betrag })),
  }));

/** Summiert die Wirkung `von` in `nach`, bei einer aufgehobenen Zuordnung mit umgekehrtem Vorzeichen */
export function dazu(nach: EuerAusJournal, von: EuerAusJournal, vorzeichen: 1 | -1 = 1) {
  if (von.importHinweise) {
    nach.importHinweise ??= new Map();
    for (const [text, key] of von.importHinweise) nach.importHinweise.set(text, key);
  }
  for (const [key, betrag] of Object.entries(von.zeilen) as [keyof EuerAusJournal["zeilen"], number][])
    nach.zeilen[key] = (nach.zeilen[key] ?? 0) + vorzeichen * betrag;
  if (von.anlagenverkauf) nach.anlagenverkauf = (nach.anlagenverkauf ?? 0) + vorzeichen * von.anlagenverkauf;
  for (const key of ["importOhneGegenprobe", "importVomVortragstag"] as const) if (von[key]) nach[key] = (nach[key] ?? 0) + vorzeichen * von[key];
  if (von.importEuUst) nach.importEuUst = (nach.importEuUst ?? 0) + vorzeichen * von.importEuUst;
  if (von.importKuAbzuege) nach.importKuAbzuege = (nach.importKuAbzuege ?? 0) + vorzeichen * von.importKuAbzuege;
  nach.bewirtungNichtAbziehbar += vorzeichen * von.bewirtungNichtAbziehbar;
  nach.geschenkeNichtAbziehbar += vorzeichen * von.geschenkeNichtAbziehbar;
  nach.gewerbesteuerNichtAbziehbar += vorzeichen * von.gewerbesteuerNichtAbziehbar;
  if (nach.konten && von.konten)
    for (const k of von.konten) {
      nach.konten.push({
        ...k,
        betrag: vorzeichen * k.betrag,
        ...(k.kostenanteile && vorzeichen === -1 ? { kostenanteile: k.kostenanteile.map((teil) => ({ ...teil, betrag: -teil.betrag })) } : {}),
      });
    }
}

/** Der unbezahlte Teil der stornierten `rechnung`, wie er an einer Position im Audit-Log war; ohne ihre Zahlungen nichts */
function unbezahltBei(l: EuerLauf, id: string, rechnung: Ursprung, kontenrahmen: Kontenrahmen): ((position: number) => RechnungsVerrechnung) | undefined {
  if (!rechnung.anteile?.size) return undefined;
  const { kontenrahmen: kr, zeilen, gesamt } = rechnung;
  const verrechnungen = (l.verrechnungenVon.get(id) ?? []).map((v) => imKontenrahmen(kr, v));
  // Was erst nach der Erstattung gebucht ist, ändert sie nicht mehr
  return (position) => {
    const davor = <T extends { position?: number }>(liste: readonly T[]) => liste.filter((e) => (e.position ?? 0) < position);
    const kosten: Rechnungskosten | undefined = rechnung.kosten && new Map();
    const umstaende = { verrechnungen: davor(verrechnungen), kosten, korrektur: l.korrekturVon.get(id) };
    const anteile = rechnungsAnteile(kr, zeilen, gesamt, davor(l.ausgleicheVon.get(id) ?? []), umstaende);
    return imKontenrahmen(kontenrahmen, unbezahlterTeil({ ...rechnung, kosten }, anteile));
  };
}

/**
 * Rechnung bzw. Beleg, den eine Zahlung ausgleicht, einmal je Lauf aufbereitet. `ohneStorno`: nur die Buchung selbst, ohne
 * ihre Gegenbuchung; so wirkt die getrennte Zahlung eines bar oder privat bezahlten Belegs (#2147) wie dessen frühere eine
 * Buchung im Jahr der Zahlung, und ihr Storno im Jahr des Stornos, auch wenn das ein späteres ist.
 */
async function ursprungVon(l: EuerLauf, typ: "invoice" | "document", id: string, kr: Kontenrahmen, ohneStorno = false): Promise<Ursprung> {
  const key = `${typ}|${id}${ohneStorno ? "|ohneStorno" : ""}`;
  const vorhanden = l.ursprung.get(key);
  if (vorhanden) return vorhanden;
  const gebucht = (l.gebuchtVon[typ].get(id) ?? []).filter((b) => !ohneStorno || b.reversesId === null);
  const kontenrahmen = gebucht[0]?.kontenrahmen ?? kr;
  const alle = gebucht.flatMap((b) => imKontenrahmen(kontenrahmen, b).zeilen);
  const istUebernommen = gebucht.length === 0 || alle.some((z) => z.account === ACCOUNTS[kontenrahmen].saldenvortrag);
  // Aus Lexoffice übernommen: verteilt wird auf die Zeilen, die Haben gebucht hätte
  const ersatz = istUebernommen ? await uebernommeneZeilen(l.q, typ, id, kontenrahmen) : null;
  const verrechnungen = ((typ === "invoice" && l.verrechnungenVon.get(id)) || []).map((v) => imKontenrahmen(kontenrahmen, v));
  const stornierte = typ === "invoice" ? l.stornierteVon.get(id) : undefined;
  const rechnung = stornierte ? await ursprungVon(l, typ, stornierte, kontenrahmen) : undefined;
  const unbezahlt = rechnung && stornierte ? unbezahltBei(l, stornierte, rechnung, kontenrahmen) : undefined;
  const eigene = ersatz?.zeilen ?? zwischenkontoAlsVorsteuer(kontenrahmen, alle);
  const zeilen = mitNeuenSaetzen(
    kontenrahmen,
    typ === "invoice" && l.rechnungskorrekturen.has(id) ? zeilenDerKorrektur(eigene) : eigene,
    unbezahlt ? [unbezahlt(Infinity)] : verrechnungen,
  );
  const gesamt = ersatz ? ersatz.gesamt : alle.filter((z) => offenerPosten(kontenrahmen, z)).reduce((s, z) => s + z.debit - z.credit, 0);
  const herkunft: EuerHerkunft =
    typ === "document" && l.anlagen.has(id) ? "anlage" : typ === "invoice" && l.anlagenverkaeufe.has(id) ? "anlagenverkauf" : "sonst";
  const kosten: Rechnungskosten | undefined = l.mitKostenstellen ? new Map() : undefined;
  const wieGezahlt = stornierte !== undefined && l.korrekturVon.get(stornierte)?.zahlungenMelden === false;
  const umstaende = { verrechnungen, kosten, unbezahlt, wieGezahlt, korrektur: l.korrekturVon.get(id) };
  const u: Ursprung = {
    kontenrahmen,
    zeilen,
    gesamt,
    herkunft,
    ...(typ === "invoice" && gesamt !== 0 ? { anteile: rechnungsAnteile(kontenrahmen, zeilen, gesamt, l.ausgleicheVon.get(id) ?? [], umstaende), kosten } : {}),
    ...(typ === "document" ? { beleg: l.nebenbuchVon.get(id) } : {}),
    ...(istUebernommen && !ersatz ? { hinweis: await nachbauHinweis(l.q, typ, id) } : {}),
  };
  if (typ === "document" && gesamt !== 0) u.zahlungen = zahlungsWirkungen(l, u, l.belegHistorie.get(id) ?? []);
  l.ursprung.set(key, u);
  return u;
}

/** Hinweis eines nicht nachzubauenden Postens wie der an Importkonten (importHinweise) */
function mitHinweis(summe: EuerAusJournal, u: Ursprung, key: "sonstigeEinnahmen" | "sonstigeAusgaben"): EuerAusJournal {
  if (u.hinweis) summe.importHinweise = new Map(summe.importHinweise).set(u.hinweis, key);
  return summe;
}

/**
 * Was eine Verrechnung am Beleg bewirkt: wie eine Zahlung von `-betrag` auf ihn, ohne eigene Buchung. Auch an einem
 * inzwischen stornierten Beleg: Die andere Seite, eine Gutschrift oder die Kategorie der Aufladung (#1908), wirkt im Jahr
 * der Verrechnung und im Jahr ihrer Aufhebung ebenso. Fiele nur der Beleg weg, wechselte der Aufwand das Jahr.
 */
export async function wirkungVerrechnung(l: EuerLauf, v: Verrechnung, belegKontenrahmen: Kontenrahmen): Promise<EuerAusJournal> {
  const jetzt = await ursprungVon(l, "document", v.dokumentId, belegKontenrahmen);
  const u = jetzt.gesamt === 0 ? await ursprungVon(l, "document", v.dokumentId, belegKontenrahmen, true) : jetzt;
  if (u.hinweis || u.gesamt === 0) return mitHinweis(leereEuerAusJournal(l.mitKonten), u, "sonstigeAusgaben");
  // betrag trägt das Vorzeichen des offenen Postens wie eine Buchung, ausgeglichen ist das Umgekehrte
  return belegzahlung(l, u, v.id, -v.betrag);
}

/**
 * Zahlung auf einen Beleg, gerundet über das Nebenbuch (belegTeilzahlung). Für die BWA (#1635) mit den Konten seiner
 * Buchungszeilen anteilig, sonst fehlten Vorsteuer und Kosten im Kontennachweis ihr Konto.
 */
function nebenbuchZahlung(l: EuerLauf, u: Ursprung, beleg: BelegNebenbuch, paid: number, eventId?: string): EuerAusJournal {
  const teil = belegTeilzahlung(l.year, beleg, paid, leereEuerAusJournal(), eventId);
  if (!l.mitKonten) return teil;
  const { bewirtungNichtAbziehbar, geschenkeNichtAbziehbar, gewerbesteuerNichtAbziehbar } = teil;
  teil.konten = kontenAnteilig(u.kontenrahmen, u.zeilen, u.herkunft, {
    ...teil.zeilen,
    bewirtungNichtAbziehbar,
    geschenkeNichtAbziehbar,
    gewerbesteuerNichtAbziehbar,
  });
  return teil;
}

/**
 * Was der Beleg bewirkt hat, wenn `paid` bezahlt ist: voll bezahlt genau seine gebuchten Zeilen, sonst ein Anteil. Ob das
 * Unternehmen Kleinunternehmer ist, ändert keine Zeile eines Belegs, nur Erlöse (euerZuordnung).
 */
function belegStand(l: EuerLauf, u: Ursprung, paid: number): EuerAusJournal {
  if (u.beleg && -paid !== u.gesamt) return nebenbuchZahlung(l, u, u.beleg, paid);
  return euerAusZeilen(u.kontenrahmen, zahlungsAnteil(u.kontenrahmen, u.zeilen, u.gesamt, -paid), u.herkunft, leereEuerAusJournal(l.mitKonten));
}

/** Je Zeile und Konto ein Betrag, ohne die mit 0; die Kostenstellen verteilt belegKostenwirkungen danach neu */
function kontenZusammen(konten: readonly EuerKontoBetrag[]): EuerKontoBetrag[] {
  const result = new Map<string, EuerKontoBetrag>();
  for (const { zeile, kontenrahmen, konto, betrag } of konten) {
    const key = JSON.stringify([zeile, kontenrahmen, konto]);
    result.set(key, { zeile, kontenrahmen, konto, betrag: (result.get(key)?.betrag ?? 0) + betrag });
  }
  return [...result.values()].filter((k) => k.betrag !== 0);
}

function addiert(a: EuerAusJournal, b: EuerAusJournal, vorzeichen: 1 | -1): EuerAusJournal {
  const summe = leereEuerAusJournal(a.konten !== undefined);
  dazu(summe, a);
  dazu(summe, b, vorzeichen);
  summe.zeilen = Object.fromEntries(Object.entries(summe.zeilen).filter(([, betrag]) => betrag !== 0));
  if (summe.konten) summe.konten = kontenZusammen(summe.konten);
  return summe;
}

/**
 * Wirkung jeder Zahlung eines Belegs, kumuliert über alle bisherigen, auch über den Jahreswechsel, wie bei einer Rechnung
 * (rechnungsAnteile): Raten ergeben zusammen genau die gebuchten Beträge, eine aufgehobene nimmt genau ihre zurück. Ein
 * Jahr hängt nur von den Zahlungen bis dahin ab, spätere ändern es nicht.
 */
function zahlungsWirkungen(l: EuerLauf, u: Ursprung, historie: readonly BelegZahlungsEreignis[]): Map<string, EuerAusJournal> {
  const { beleg } = u;
  // Teilabzug und Entnahmezeile sind im Nebenbuch schon über die Historie gerechnet (belegZahlungsWirkungen)
  const ausNebenbuch = beleg && historie.some((z) => beleg.effects?.has(z.id));
  const wirkungen = ausNebenbuch
    ? new Map(historie.map((z) => [z.id, nebenbuchZahlung(l, u, beleg, z.paid, z.id)]))
    : kumulierteWirkungen(historie, (paid) => belegStand(l, u, paid), leereEuerAusJournal(l.mitKonten), addiert);
  if (!l.mitKonten || !u.zeilen.some((z) => z.kostenanteile)) return wirkungen;
  const grundlage = euerAusZeilen(u.kontenrahmen, u.zeilen, u.herkunft, leereEuerAusJournal(true)).konten ?? [];
  const kosten = belegKostenwirkungen(
    grundlage,
    historie.map((z) => ({ id: z.id, reversesId: z.reversesId, konten: wirkungen.get(z.id)?.konten ?? [] })),
  );
  return new Map([...wirkungen].map(([id, wirkung]) => [id, { ...wirkung, konten: kosten.get(id) }]));
}

/** Eine Zahlung auf einen Beleg; außerhalb der Historie (Kasse, Zahltag eines privat bezahlten Belegs, #2147) steht sie für sich */
const belegzahlung = (l: EuerLauf, u: Ursprung, id: string, paid: number): EuerAusJournal => u.zahlungen?.get(id) ?? belegStand(l, u, paid);

/** Zahlung auf einen offenen Posten aus dem Import: anteilig dessen Zeilen, dazu der Hinweis, wenn der Posten keine erkennen lässt */
function importZahlung(l: EuerLauf, summe: EuerAusJournal, a: ImportAnteil, herkunft: EuerHerkunft, kleinunternehmer: boolean | undefined): EuerAusJournal {
  if (a.hinweis) summe.importHinweise = new Map(summe.importHinweise).set(a.hinweis.text, a.hinweis.zeile);
  if (a.ohneGegenprobe) summe.importOhneGegenprobe = (summe.importOhneGegenprobe ?? 0) + a.ohneGegenprobe;
  if (a.vomVortragstag) summe.importVomVortragstag = (summe.importVomVortragstag ?? 0) + a.vomVortragstag;
  const zeilen = alsZeilen(a.zeilen, a.anteil, a.kosten);
  return euerAusZeilen(a.kontenrahmen, zeilen, herkunft, summe, kleinunternehmer, l.nachKontoart, a.kosten !== undefined);
}

/** Was eine Zahlung, Ausbuchung oder Verrechnung zu einer Rechnung bewirkt, oder die Erstattung ihrer Korrektur: ihr Anteil an deren Zeilen */
async function wirkungAufRechnung(l: EuerLauf, b: Buchung, rechnungId: string, summe: EuerAusJournal): Promise<EuerAusJournal> {
  const ohneZufluss = l.zielVon.get(b.sourceId)?.invoiceId !== rechnungId || b.sourceType === "verrechnung" || istAusbuchung(b.kontenrahmen, b.zeilen);
  const u = await ursprungVon(l, "invoice", rechnungId, b.kontenrahmen);
  if (u.hinweis) return ohneZufluss ? summe : mitHinweis(summe, u, "sonstigeEinnahmen");
  // Storniert: nichts mehr offen, Zahlung und Gegenbuchung heben sich auf
  if (u.gesamt === 0) return summe;
  const id = b.sourceType === "verrechnung" ? b.sourceId : b.id;
  const anteil = u.anteile?.get(id);
  const kosten = u.kosten?.get(id);
  if (ohneZufluss && ![...(anteil ?? []), ...(kosten ?? []).flatMap((teile) => teile?.map((teil) => teil.betrag) ?? [])].some(Boolean)) return summe;
  const zeilen = anteil ? alsZeilen(u.zeilen, anteil, kosten) : zahlungsAnteil(u.kontenrahmen, u.zeilen, u.gesamt, -offen(b));
  const kleinunternehmer = l.kuMonate[Number(b.date.slice(5, 7)) - 1] && !l.regelVorWechsel.has(rechnungId);
  return euerAusZeilen(u.kontenrahmen, zeilen, u.herkunft, summe, kleinunternehmer, false, kosten !== undefined);
}

/** Was eine Buchung in der EÜR bewirkt, die Erstattung einer Korrektur auch bei der Rechnung, mit der jene verrechnet ist oder war */
export async function wirkung(l: EuerLauf, b: Buchung): Promise<EuerAusJournal> {
  const summe = await wirkungDerBuchung(l, b);
  for (const rechnungId of l.verrechnetMit.get(l.zielVon.get(b.sourceId)?.invoiceId ?? "") ?? []) await wirkungAufRechnung(l, b, rechnungId, summe);
  return summe;
}

async function wirkungDerBuchung(l: EuerLauf, b: Buchung): Promise<EuerAusJournal> {
  const summe = leereEuerAusJournal(l.mitKonten);
  // Freigabe zum Leistungsdatum (#693): nur eine Umbuchung vom Zwischenkonto auf die Vorsteuer, kein Abfluss
  if (b.sourceType === "freigabe") return summe;
  const kr = b.kontenrahmen;
  const kleinunternehmer = l.kuMonate[Number(b.date.slice(5, 7)) - 1];
  const ziel = l.zielVon.get(b.sourceId);
  const ausgeglichen = offen(b);
  const hatOffenenPosten = b.zeilen.some((z) => offenerPosten(kr, z));
  const importAnteil = l.importiert.get(b.id);
  if (b.sourceType === "import" && !importAnteil && isExternalSettlementPayment(kr, b.zeilen)) l.zaehler.ungeklaerteImporte++;
  // Rechnung bzw. Beleg auf Ziel: wirkt erst mit der Zahlung
  if (
    hatOffenenPosten &&
    (b.sourceType === "invoice" || b.sourceType === "document" || b.sourceType === "asset" || (b.sourceType === "import" && !importAnteil))
  )
    return summe;
  // Skonto und Forderungsausfall wirken nicht, eine Verrechnung ist kein Zufluss. Nach einer Korrektur berichtigen sie aber die
  // Einnahmen der Rechnung auf Entgelt und Umsatzsteuer (KorrigierteRechnung). Auch bei Ist verschiebt eine Verrechnung
  // Einnahmen zwischen Kostenstellen, wenn die Korrektur Umsatz umhängt (rechnungsAnteile, #3907)
  const verrechnet = b.sourceType === "verrechnung" && Boolean(ziel?.invoiceId);
  if (istAusbuchung(kr, b.zeilen) || verrechnet) {
    const berichtigt = ziel?.invoiceId && (l.korrekturVon.has(ziel.invoiceId) || (verrechnet && l.mitKostenstellen));
    return berichtigt ? wirkungAufRechnung(l, b, ziel.invoiceId!, summe) : summe;
  }
  // Umbuchung der Steuersalden auf die Verrechnungskonten, etwa im Abschluss der Kanzlei (#2647): Es fließt kein Geld
  // (§ 11 EStG). Hier und nicht in euerAusZeilen: Der Anteil einer Zahlung an einer Verbindlichkeit auf 1780 sähe genauso aus.
  if (istUstVerrechnung(kr, b.zeilen) && !istUstAufrechnung(kr, b.zeilen)) return summe;
  // Der bestätigte Zahlungsbezug gilt auch über Geldtransit oder ein Privatkonto für beide Seiten der Steuerumbuchung.
  const herkunft = importAnteil ? "importZahlung" : herkunftVon(b, ziel, l.anlageDarlehen, l.anlagen);
  // Eigene Zeilen der Buchung (Kursdifferenz, Umbuchung der Umsatzsteuer, die sich aufhebt) nach ihren Konten
  const eigene = zwischenkontoAlsVorsteuer(kr, [...ohneVorgetrageneUst(b), ...(l.vortragssteuer.get(b.id) ?? [])]);
  const umkehr = b.sourceType === "allocation" && b.reversesId !== null;
  // Rücknahme in derselben EÜR-Zeile: Eine aufgehobene Zahlung ist keine echte Finanzamtserstattung und umgekehrt.
  // Amtliche Anleitung EÜR 2025, Zeilen 18 und 58: https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2025
  dazu(
    summe,
    euerAusZeilen(
      kr,
      umkehr ? umgekehrt(eigene) : eigene,
      herkunft,
      leereEuerAusJournal(l.mitKonten),
      kleinunternehmer,
      l.nachKontoart && b.sourceType === "import",
      l.mitKostenstellen && !hatOffenenPosten && !ziel?.documentId && !ziel?.invoiceId && !importAnteil,
    ),
    umkehr ? -1 : 1,
  );
  if (importAnteil) return importZahlung(l, summe, importAnteil, herkunft, kleinunternehmer);
  if (!hatOffenenPosten || ausgeglichen === 0) return summe;
  const typ = ziel?.invoiceId ? "invoice" : ziel?.documentId ? "document" : null;
  const zielId = ziel?.invoiceId ?? ziel?.documentId;
  if (!typ || !zielId) return summe;
  if (typ === "invoice") return wirkungAufRechnung(l, b, zielId, summe);
  const u = await ursprungVon(l, typ, zielId, kr, b.sourceType === "belegzahlung");
  if (u.hinweis) return mitHinweis(summe, u, "sonstigeAusgaben");
  // Storniert: nichts mehr offen, Zahlung und Gegenbuchung heben sich auf
  if (u.gesamt === 0) return summe;
  dazu(summe, belegzahlung(l, u, b.sourceId, ausgeglichen));
  return summe;
}
