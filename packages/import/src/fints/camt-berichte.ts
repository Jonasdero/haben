import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { Balance, Statement, Transaction } from "lib-fints";
import { parseDate } from "../text.ts";
import { fintsCents } from "./map.ts";

/*
 * Die Umsätze aus CAMT.052 liest lib-fints. Was es dabei nicht weitergibt oder still ergänzt, liest Haben hier selbst aus
 * derselben Nachricht und berichtigt damit die Auszüge (lib-fints 1.7.0, src/camtParser.ts):
 *
 * - Saldo: lib-fints nimmt als Endsaldo auch den verfügbaren (CLAV) und, wenn sonst keiner da ist, den Anfangssaldo (OPBD).
 * - Status: Es unterscheidet nicht, ob ein Umsatz gebucht oder nur vorgemerkt ist.
 * - Buchungstag: Fehlt er, setzt es den heutigen Tag. Der Umsatz bekäme bei jedem Abruf einen neuen Tag und einen neuen Hash.
 *
 * Ein eigener Leser wie camt.ts gäbe Zweck und Sammelbuchungen anders wieder als lib-fints: Schon gespeicherte Umsätze bekämen
 * andere Hashes und stünden doppelt da. Quelle für das Format: DFÜ-Abkommen der DK, Anlage 3 V26.11, Kap. 7.
 */

const ATTRIBUT = "@";
const parser = new XMLParser({
  // Von den Attributen braucht Haben nur die Währung am Betrag, den Pfad der Knoten als Text (jPath) nie
  ignoreAttributes: (name) => name !== "Ccy",
  jPath: false,
  attributeNamePrefix: ATTRIBUT,
  removeNSPrefix: true,
  parseTagValue: false,
  // Die XML kommt von der Bank: Entities bleiben unaufgelöst
  processEntities: false,
  htmlEntities: false,
});

type Knoten = Record<string, unknown>;

const istKnoten = (wert: unknown): wert is Knoten => typeof wert === "object" && wert !== null && !Array.isArray(wert);

/** Inhalt am Ende des Pfads, auch neben Attributen (Amt mit Ccy); ein doppeltes Element bleibt eine Liste und ist damit kein Text */
function inhalt(knoten: unknown, ...pfad: string[]): unknown {
  const wert = pfad.reduce<unknown>((k, name) => (istKnoten(k) ? k[name] : undefined), knoten);
  return istKnoten(wert) ? wert["#text"] : wert;
}

/** Umsatz aus lib-fints; ohne die Tage, die die Bank nicht nennt */
export type Umsatz = Omit<Transaction, "entryDate" | "valueDate"> &
  Partial<Pick<Transaction, "entryDate" | "valueDate">> & {
    /** Die Bank nennt einen Status, den Haben nicht kennt; map.ts überspringt den Umsatz mit einem Hinweis */
    statusUnbekannt?: true;
  };

/** Auszug aus lib-fints; ohne Salden, die die Bank nicht nennt */
export type Auszug = Omit<Statement, "openingBalance" | "closingBalance" | "transactions"> &
  Partial<Pick<Statement, "openingBalance" | "closingBalance">> & {
    transactions: Umsatz[];
    /** Umsätze, die die Bank vorgemerkt, aber noch nicht gebucht hat (#1394) */
    vorgemerkt?: Umsatz[];
    /** Im Feld für nicht gebuchte Umsätze stand etwas, das Haben nicht lesen kann (lesefehler.ts) */
    vorgemerktUnlesbar?: true;
  };

interface CamtUmsatz {
  /** false: vorgemerkt oder bloße Information; undefined: ein Status, den Haben nicht kennt */
  gebucht: boolean | undefined;
  /** Vorgemerkt (PDNG) in Euro, mit lesbarem Betrag und Richtung */
  vorgemerkt?: true;
  /** Ob die Bank den Tag nennt; sonst hat lib-fints ihn ergänzt */
  nenntBuchungstag: boolean;
  nenntWertstellung: boolean;
  /** Erste Angabe, die fehlt oder nicht lesbar ist; nur ohne gebuchten Saldo ein Fehler (camt-ohne-saldo.ts) */
  mangel?: string;
}

export interface CamtBericht {
  /** Ob die Bank einen Saldo nennt, gleich welchen; ohne liest lib-fints den Bericht nicht (camt-ohne-saldo.ts) */
  saldo: boolean;
  /** Ob die Bank einen gebuchten Anfangssaldo nennt; sonst hat lib-fints ihn ergänzt */
  nenntAnfangssaldo: boolean;
  /** Gebuchter Saldo, der Kontostand */
  endsaldo?: Balance;
  umsaetze: CamtUmsatz[];
}

/** Sts als Text (camt.052.001.02) oder mit Cd oder Prtry (.001.08), gelesen wie aus einer Datei (camt.ts); fehlt er, gilt BOOK */
function status(ntry: Knoten): string | undefined {
  if (!("Sts" in ntry)) return "BOOK";
  const sts = inhalt(ntry, "Sts", "Cd") ?? inhalt(ntry, "Sts", "Prtry") ?? inhalt(ntry, "Sts");
  return typeof sts === "string" ? sts.toUpperCase() : undefined;
}

/** Ob lib-fints aus dem Text dieselbe Zahl macht; aus „10,00“ würde 10, aus einem leeren Betrag 0 */
const istZahl = (wert: unknown): wert is string => typeof wert === "string" && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(wert);

const istRichtung = (wert: unknown) => wert === "CRDT" || wert === "DBIT";

/** Tag, wie camt-tage.ts ihn hinterlässt */
const istTag = (wert: unknown): wert is string => typeof wert === "string" && parseDate(wert) === wert;

/** Ob lib-fints in BookgDt oder ValDt etwas findet; nur wenn nicht, ergänzt es den Tag (parseTransaction) */
const nenntTag = (ntry: Knoten, feld: "BookgDt" | "ValDt") => Boolean(inhalt(ntry, feld, "DtTm") || inhalt(ntry, feld, "Dt") || inhalt(ntry, feld));

/**
 * Nicht gebucht: PDNG und INFO erlaubt die DK in camt.052 neben BOOK, FUTR nutzt sie nicht (Kap. 7.2.6). Auf PDNG folgt der
 * gebuchte Umsatz mit BOOK, INFO ist nur eine Information und nie eine Buchung.
 */
const VORGEMERKT = "PDNG";
const NICHT_GEBUCHT = [VORGEMERKT, "INFO", "FUTR"];
const GEBUCHT = ["BOOK", "BOOKED"];

function umsatz(ntry: unknown): CamtUmsatz {
  if (!istKnoten(ntry)) return { gebucht: false, nenntBuchungstag: false, nenntWertstellung: false, mangel: "Ntry" };
  const tage = { nenntBuchungstag: nenntTag(ntry, "BookgDt"), nenntWertstellung: nenntTag(ntry, "ValDt") };
  const tagLesbar = (feld: "BookgDt" | "ValDt") => istTag(inhalt(ntry, feld, "DtTm") ?? inhalt(ntry, feld, "Dt"));
  const sts = status(ntry);
  // Einen Betrag mit Rundungsrest überspringt map.ts mit einem Hinweis
  const betragLesbar = istZahl(inhalt(ntry, "Amt"));
  const richtungLesbar = istRichtung(inhalt(ntry, "CdtDbtInd"));
  if (sts !== undefined && NICHT_GEBUCHT.includes(sts)) {
    // Aus dem 30.02. würde in lib-fints der 02.03.; ohne lesbaren Tag nennt die Bank keinen
    const lesbar = { nenntBuchungstag: tagLesbar("BookgDt"), nenntWertstellung: tagLesbar("ValDt") };
    const inEuro = (inhalt(ntry, "Amt", `${ATTRIBUT}Ccy`) ?? "EUR") === "EUR";
    return { gebucht: false, ...lesbar, ...(sts === VORGEMERKT && inEuro && betragLesbar && richtungLesbar ? { vorgemerkt: true } : {}) };
  }
  const gebucht = (sts !== undefined && GEBUCHT.includes(sts)) || undefined;
  // Der Tag, der als Buchungstag gilt (fintsBookingDay in map.ts)
  const tag = tage.nenntBuchungstag ? "BookgDt" : "ValDt";
  const angaben: [feld: string, lesbar: boolean][] = [
    ["Sts", gebucht === true],
    ["Amt", betragLesbar],
    ["CdtDbtInd", richtungLesbar],
    [tag, !nenntTag(ntry, tag) || tagLesbar(tag)],
  ];
  return { gebucht, ...tage, mangel: angaben.find(([, lesbar]) => !lesbar)?.[0] };
}

/**
 * Gebuchte Salden, der bessere zuerst, in der Reihenfolge von Enable Banking (enablebanking/map.ts): Schlusssaldo (CLBD), sonst
 * der gebuchte Zwischenstand (ITBD, nur in ISO 20022, nicht in der DK; deshalb ohne die Wahl nach dem Stichtag dort). CLAV, FWAV und ITAV nennen den verfügbaren Betrag, je nach Bank mit
 * Kreditlinie (DK: „Valutensaldo“, Kap. 7.1.5), OPBD und PRCD gelten vor den Umsätzen.
 */
const GEBUCHTE_SALDEN = ["CLBD", "ITBD"];

const saldoart = (bal: unknown) => inhalt(bal, "Tp", "CdOrPrtry", "Cd");

/** Gebuchter Saldo in Euro, in der Form von lib-fints; undefined, wenn die Bank keinen nennt oder eine Angabe nicht lesbar ist */
function endsaldo(salden: unknown[]): Balance | undefined {
  const saldo = GEBUCHTE_SALDEN.map((art) => salden.filter((bal) => saldoart(bal) === art).at(-1)).find((bal) => bal !== undefined);
  const betrag = inhalt(saldo, "Amt");
  const tag = inhalt(saldo, "Dt", "Dt");
  const richtung = inhalt(saldo, "CdtDbtInd");
  const currency = inhalt(saldo, "Amt", `${ATTRIBUT}Ccy`) ?? "EUR";
  if (!istZahl(betrag) || fintsCents(Number(betrag)) === null || !istTag(tag) || !istRichtung(richtung) || currency !== "EUR") return undefined;
  return {
    date: new Date(`${tag}T12:00:00`),
    currency,
    value: richtung === "DBIT" ? -Number(betrag) : Number(betrag),
  };
}

function bericht(rpt: Knoten): CamtBericht {
  const saldo = "Bal" in rpt;
  const salden = [rpt.Bal].flat();
  const nenntAnfangssaldo = salden.some((bal) => ["OPBD", "PRCD"].includes(String(saldoart(bal))));
  // Ein einzelnes leeres Ntry lässt lib-fints weg
  const eintraege = saldo && rpt.Ntry === "" ? [] : [rpt.Ntry ?? []].flat();
  return { saldo, nenntAnfangssaldo, endsaldo: endsaldo(salden), umsaetze: eintraege.map(umsatz) };
}

/**
 * Der Text, den lib-fints liest: Die Bytes der Bank kommen als Latin-1 an, nennt der XML-Kopf UTF-8, dekodiert lib-fints sie neu
 * (1.7.0, src/interactions/statementInteractionCAMT.ts). Sonst prüfte Haben etwas anderes: Das Byte A0 hinter DBIT ist in Latin-1
 * ein Leerzeichen, in UTF-8 ungültig, und lib-fints machte aus der Ausgabe einen Eingang.
 */
const wieLibFints = (xml: string) => (/<\?xml[^>]*encoding="UTF-8"[^>]*\?>/i.test(xml) ? Buffer.from(xml, "latin1").toString("utf8") : xml);

/** Wie lib-fints (camtParser.ts, getReports): Document/BkToCstmrAcctRpt/Rpt, mit einem oder mehreren Rpt */
function berichte(nachricht: string): CamtBericht[] | undefined {
  try {
    const xml = wieLibFints(nachricht);
    if (XMLValidator.validate(xml) !== true) return undefined;
    const wurzel = Object.entries(parser.parse(xml) as Knoten).find(([name]) => !name.startsWith("?"))?.[1];
    const konto = istKnoten(wurzel) ? wurzel.BkToCstmrAcctRpt : undefined;
    if (!istKnoten(konto)) return undefined;
    const alle = [konto.Rpt || []].flat();
    return alle.every(istKnoten) ? alle.map(bericht) : undefined;
  } catch {
    // Der Parser lehnt Namen wie __proto__ und zu tiefe Verschachtelung ab
    return undefined;
  }
}

/** Die Berichte aller CAMT-Nachrichten einer Antwort; undefined, wenn eine davon kein lesbarer Kontobericht (camt.052) ist */
export function camtBerichte(nachrichten: string[]): CamtBericht[] | undefined {
  const alle = nachrichten.map(berichte);
  return alle.every((b) => b !== undefined) ? alle.flat() : undefined;
}

/**
 * Die Auszüge von lib-fints mit dem, was die Bank wirklich nennt: nur gebuchte Umsätze und Salden, daneben die vorgemerkten,
 * keine ergänzten Tage. Ein Bericht ohne gebuchten Saldo und ohne Umsatz fällt weg (#2629).
 */
export function camtAuszuege(auszuege: Auszug[], alle: CamtBericht[]): Auszug[] {
  const passt = auszuege.length === alle.length && alle.every((b, i) => b.umsaetze.length === auszuege[i]!.transactions.length);
  if (!passt) throw new Error("lib-fints hat nicht jeden Umsatz aus CAMT gelesen");
  return auszuege.flatMap((auszug, i): Auszug[] => {
    const { nenntAnfangssaldo, endsaldo: closingBalance, umsaetze } = alle[i]!;
    const { openingBalance, closingBalance: _ende, ...rest } = auszug;
    const vorgemerkt: Umsatz[] = [];
    const transactions = auszug.transactions.flatMap((t, u): Umsatz[] => {
      const { gebucht, vorgemerkt: istVorgemerkt, nenntBuchungstag, nenntWertstellung } = umsaetze[u]!;
      // Fehlt nur die Wertstellung, nimmt lib-fints den Buchungstag; das bleibt
      const tage = {
        entryDate: nenntBuchungstag ? t.entryDate : undefined,
        valueDate: nenntBuchungstag || nenntWertstellung ? t.valueDate : undefined,
      };
      if (istVorgemerkt) vorgemerkt.push({ ...t, ...tage });
      return gebucht === false ? [] : [{ ...t, ...tage, ...(gebucht ? {} : { statusUnbekannt: true }) }];
    });
    if (!closingBalance && transactions.length === 0 && vorgemerkt.length === 0) return [];
    return [
      {
        ...rest,
        ...(nenntAnfangssaldo ? { openingBalance } : {}),
        ...(closingBalance ? { closingBalance } : {}),
        transactions,
        ...(vorgemerkt.length > 0 ? { vorgemerkt } : {}),
      },
    ];
  });
}
