import type { ClientResponse, FinTSClient, Message, Segment } from "lib-fints";
import { type Auszug, type CamtBericht, camtAuszuege, camtBerichte } from "./camt-berichte.ts";
import { camtMangel, camtMitPlatzhalter } from "./camt-ohne-saldo.ts";
import { camtTageOhneZone } from "./camt-tage.ts";

/*
 * lib-fints wählt CAMT oder MT940 selbst (getAccountStatements, preferCamt) und sagt nicht, in welchem Format die Bank
 * geantwortet hat. map.ts braucht es für das Jahr des Buchungstags aus MT940, und die Meldung eines Lesefehlers nennt es.
 * Kann lib-fints MT940 oder CAMT nicht lesen, meldet es ab 1.6.0 eine Antwort mit success: false und dem Fehler als
 * error.cause und beendet den Dialog bei der Bank (dist/interactions/customerInteraction.js, handleClientResponse;
 * dist/dialog.js, sendAndProcess).
 *
 * Was lib-fints an CAMT falsch liest, berichtigt Haben hier vor und nach dem Lesen (camt-tage.ts, camt-ohne-saldo.ts, camt-berichte.ts).
 */

/** MT940 (HKKAZ) oder CAMT (HKCAZ) */
export type UmsatzFormat = "MT940" | "CAMT";

/** Antwort von lib-fints → Format der Umsätze darin */
const formate = new WeakMap<object, UmsatzFormat>();

/** Fehler, an dem lib-fints beim Lesen von Umsätzen gescheitert ist → Format der Umsätze */
const lesefehlerFormate = new WeakMap<object, UmsatzFormat>();

/** Ein Auftrag in lib-fints (CustomerOrderInteraction), soweit Haben ihn hier braucht */
interface Auftrag {
  segId: string;
  handleResponse(message: Message, response: ClientResponse): void;
}

const istObjekt = (wert: unknown): wert is object => typeof wert === "object" && wert !== null;

/** Die HICAZ-Segmente der Antwort mit ihren CAMT-Nachrichten (XML), wie lib-fints sie liest: eine je Buchungstag */
const camtSegmente = (message: Message) => message.findAllSegments<Segment & { bookedTransactions?: string[]; notedTransactions?: string[] }>("HICAZ");

const camtNachrichten = (message: Message): string[] => camtSegmente(message).flatMap((segment) => segment.bookedTransactions ?? []);

/**
 * lib-fints sucht die XML-Deklaration in der ganzen Nachricht mit einem Ausdruck, dessen Laufzeit mit der Länge bis zum nächsten >
 * stark wächst (1.7.0, dist/interactions/statementInteractionCAMT.js, isUtf8Encoded), und so lange antwortet der Server niemandem.
 * Eine überlange lehnt Haben deshalb vorher ab. Echte haben bis zu rund 60 Zeichen; unter 200 wächst die Laufzeit nur noch mit der
 * Größe der Nachricht. Sucht lib-fints nur am Anfang der Nachricht, kann die Prüfung weg.
 */
const UEBERLANGE_DEKLARATION = /<\?xml[^>]{200}/i;

function deklarationPruefen(message: Message): void {
  if (camtNachrichten(message).some((xml) => UEBERLANGE_DEKLARATION.test(xml))) throw new Error("Die XML-Deklaration ist zu lang");
}

/** Kürzt Tage mit Uhrzeit oder Offset, bevor lib-fints sie liest (camt-tage.ts); rawDocuments der Antwort nutzt Haben nicht */
function camtTageKuerzen(message: Message): void {
  for (const segment of camtSegmente(message)) segment.bookedTransactions = segment.bookedTransactions?.map(camtTageOhneZone);
}

/** Gibt Berichten ohne Saldo den Platzhalter, ohne den lib-fints sie ablehnt */
function platzhalterSetzen(message: Message, berichte: CamtBericht[]): void {
  if (berichte.every((bericht) => bericht.saldo)) return;
  for (const segment of camtSegmente(message)) segment.bookedTransactions = segment.bookedTransactions?.map(camtMitPlatzhalter);
}

type CamtAntwort = ClientResponse & { statements: Auszug[] };

/**
 * Das zweite Feld in HICAZ, „nicht gebuchte camt-Umsätze“ (FinTS 3.0 Messages, Kontoumsätze/Zeitraum camt), liest lib-fints
 * nicht (1.7.0, dist/interactions/statementInteractionCAMT.js). Die Nachricht darin geht deshalb denselben Weg wie die
 * gebuchten, als eigene Antwort (vorgesehen ist eine, mehrere stören nicht). Übernommen wird nur, was als vorgemerkt dasteht
 * (PDNG), kein Saldo und kein anderer Status. Ist sie nicht zu lesen, fehlen nur ihre Vormerkungen und der Abruf sagt es; die
 * gebuchten Umsätze hängen nicht daran.
 */
function camtNichtGebucht(lesen: Auftrag["handleResponse"], message: Message): Auszug[] {
  // Dieselbe Nachricht in mehreren Teilen der Antwort zählt einmal, ein leeres Feld heißt: nichts vorgemerkt
  const nachrichten = new Set(camtSegmente(message).flatMap((segment) => (segment.notedTransactions ?? []).filter((nachricht) => nachricht.trim() !== "")));
  return [...nachrichten].flatMap((nachricht): Auszug[] => {
    const antwort = { statements: [] } as unknown as CamtAntwort;
    // Ein Segment für alle Schritte: camtLesen ändert die Nachricht darin
    const segmente = [{ bookedTransactions: [nachricht] }];
    try {
      camtLesen(lesen)({ findAllSegments: () => segmente } as unknown as Message, antwort);
    } catch {
      return [{ transactions: [], vorgemerktUnlesbar: true }];
    }
    return antwort.statements.flatMap(({ openingBalance: _anfang, closingBalance: _ende, vorgemerkt, ...rest }) =>
      vorgemerkt ? [{ ...rest, transactions: [], vorgemerkt }] : [],
    );
  });
}

/** Was Haben beim Lesen von CAMT um lib-fints herum tut */
const camtLesen =
  (lesen: Auftrag["handleResponse"]): Auftrag["handleResponse"] =>
  (message, response) => {
    deklarationPruefen(message);
    camtTageKuerzen(message);
    const berichte = camtBerichte(camtNachrichten(message));
    if (!berichte) {
      // Den Grund nennt lib-fints; liest es die Antwort trotzdem, wären Saldo und Status ungeprüft
      lesen(message, response);
      throw new Error("CAMT ist kein lesbarer Kontobericht");
    }
    const mangel = camtMangel(berichte);
    if (mangel) throw new Error(mangel);
    platzhalterSetzen(message, berichte);
    lesen(message, response);
    const antwort = response as CamtAntwort;
    antwort.statements = [...camtAuszuege(antwort.statements, berichte), ...camtNichtGebucht(lesen, message)];
  };

/**
 * Hängt sich an jeden Auftrag des Clients, bevor sein Dialog läuft: startCustomerOrderInteraction ist in lib-fints
 * privat, bekommt den Auftrag aber als einzige Stelle vorher, und derselbe Auftrag liest auch die Antwort nach einer TAN.
 * Den Fehler beim Lesen gibt lib-fints unverändert als error.cause der Antwort zurück.
 */
export function formatMerken(client: FinTSClient): void {
  const intern = client as unknown as { startCustomerOrderInteraction(auftrag: Auftrag): Promise<ClientResponse> };
  const starten = intern.startCustomerOrderInteraction.bind(client);
  intern.startCustomerOrderInteraction = (auftrag) => {
    const format: UmsatzFormat | undefined = auftrag.segId === "HKCAZ" ? "CAMT" : auftrag.segId === "HKKAZ" ? "MT940" : undefined;
    if (!format) return starten(auftrag);
    const original = auftrag.handleResponse.bind(auftrag);
    const lesen = format === "CAMT" ? camtLesen(original) : original;
    auftrag.handleResponse = (message, response) => {
      formate.set(response, format);
      try {
        lesen(message, response);
      } catch (error) {
        if (istObjekt(error)) lesefehlerFormate.set(error, format);
        throw error;
      }
    };
    return starten(auftrag);
  };
}

/** Format der Umsätze in dieser Antwort; undefined, wenn sie keine Umsätze enthielt */
export function umsatzFormat(response: object): UmsatzFormat | undefined {
  return formate.get(response);
}

/** Format der Umsätze, an denen lib-fints mit diesem Fehler gescheitert ist; undefined bei jedem anderen Fehler */
export function lesefehlerFormat(error: unknown): UmsatzFormat | undefined {
  return istObjekt(error) ? lesefehlerFormate.get(error) : undefined;
}
