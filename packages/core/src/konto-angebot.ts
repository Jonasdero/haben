import { AUFLADUNG, direktKategorienFuer } from "./direkt-kategorie.ts";
import { sphaerenEinnahmeFehler } from "./sphaeren-einnahmen.ts";
import type { AccountPurpose } from "./matching.ts";
import { directBookingsFor, type DirectBooking } from "./posting.ts";
import { isKapitalgesellschaft, type Rechtsform } from "./rechtsform.ts";

/*
 * Angebot im Bankabgleich je Kontozweck (#873): Ein Konto mit dem Zweck „privat“ nimmt seine Umsätze weiter auf, und sie
 * bleiben zuordenbar. Diese Angebote fallen dort weg, weil sie auf einem privaten Konto keinen Geschäftsvorfall ergeben:
 *
 * - Kontoführung und Bankgebühren: Die Gebühren eines privaten Kontos sind privat, kein Betriebsaufwand (§ 12 Nr. 1 EStG).
 *   Beim Zahlungsdienstleister lassen sie sich von Hand buchen (GEBUEHREN_BEIM_DIENSTLEISTER).
 * - Zinserträge: Guthabenzinsen eines privaten Kontos sind Einkünfte aus Kapitalvermögen (§ 20 EStG), keine
 *   Betriebseinnahme.
 * - Privat: Eine Entnahme von einem privaten Konto wäre privat gegen privat.
 * - Geldtransit: Eine Umbuchung zwischen eigenen Konten mit einem privaten Konto auf beiden Seiten ist Entnahme gegen
 *   Entnahme.
 * - Überzahlung eines Kunden (#2333): Landet sie auf einem privaten Konto, ist sie Entnahme, keine Schuld des Betriebs
 *   auf Durchlaufende Posten; der Kunde zahlt dort nicht an den Betrieb.
 *
 * Mehr fällt nicht weg: Was bleibt, bucht auf einem privaten Konto gegen die Richtung des Zahlungskontos, also gegen
 * Privatentnahme, Privateinlage oder das Gesellschafter-Verrechnungskonto statt gegen die Bank (posting.ts,
 * privatKontoPosting; angewandt in server/modules/bank/allocation.ts). Das gilt für Steuern, Kategorie, Aufladung, Rechnung,
 * Beleg, Darlehen und die Lohnzahlungen gleichermaßen. Auch die Auszahlung eines Zahlungsdienstleisters auf ein privates
 * Konto bucht Haben so, als Privatentnahme gegen den Geldtransit (server/modules/bank/transfers.ts, #2461).
 */

/**
 * Die Angebote, die auf einem privaten Konto entfallen. „gebuehren“ (Buchungsart) und „geldverkehr“ (Kategorie) sind
 * dieselbe Möglichkeit in zwei Listen.
 */
const PRIVAT_NICHT_ANGEBOTEN = ["gebuehren", "zinsertrag", "privat", "geldtransit", "geldverkehr", "spende", "ueberzahlung"] as const;

const gesperrt = (wert: string) => (PRIVAT_NICHT_ANGEBOTEN as readonly string[]).includes(wert);

/**
 * Ein privates Konto bei einem Zahlungsdienstleister (#2864) trägt auch Gebühren je Zahlung: Was PayPal von der Zahlung eines
 * Kunden einbehält, ist durch den Betrieb veranlasst (§ 4 Abs. 4 EStG), anders als die Kontoführung eines privaten Bankkontos.
 * Haben schlägt sie dort nicht vor und bucht sie nie ohne Klick, denn welche Zahlung betrieblich war, weiß nur die Person.
 */
const GEBUEHREN_BEIM_DIENSTLEISTER = "gebuehren";

/** Auf den Konten der App Stores laufen nur Erlöse des Betriebs, und sie haben keinen Import: kein Privatkonto (#2864) */
const NUR_BETRIEBLICH = ["googleplay", "appstore"] as const;

/** Ob ein Konto bei diesem Zahlungsdienstleister auch ein Privatkonto sein kann */
export function alsPrivatkontoMoeglich(provider: string): boolean {
  return !(NUR_BETRIEBLICH as readonly string[]).includes(provider);
}

/** Zweck des Kontos und ob es bei einem Zahlungsdienstleister liegt (`bank_accounts.provider`) */
export type KontoArt = { purpose: AccountPurpose; provider?: string | null };

/** Ob sich eine Buchungsart oder Kategorie auf diesem Konto von Hand buchen lässt; der Server prüft damit jede Zuordnung */
export function aufKontoBuchbar(wert: string, konto: KontoArt | null): boolean {
  if (aufKontoAngeboten(wert, konto?.purpose ?? null)) return true;
  return !!konto?.provider && wert === GEBUEHREN_BEIM_DIENSTLEISTER;
}

/** Ob eine Buchungsart oder Kategorie auf einem Konto mit diesem Zweck vorgeschlagen wird */
export function aufKontoAngeboten(wert: string, zweck: AccountPurpose | null): boolean {
  return zweck !== "privat" || !gesperrt(wert);
}

/**
 * Die Aufladung eines Guthabens (#1356) gibt es nur im Einzelunternehmen: Dort ist die Zahlung im Monat der Zahlung
 * Betriebsausgabe (§ 11 Abs. 2 EStG). Eine Gesellschaft mit Bilanz weist den Betrag bis zur Rechnung als Anzahlung bzw.
 * sonstige Forderung aus (§ 246 Abs. 1 HGB); als Aufwand gebucht wäre sie dort falsch. Deshalb bietet Haben die
 * Zuordnungsart in GmbH und UG nicht an und bucht sie nicht; die Aktivierung bleibt #1281.
 */
const NUR_EINZELUNTERNEHMEN = [AUFLADUNG.kind] as const;

/** Ob eine Buchungsart in dieser Rechtsform gebucht werden darf; der Server prüft damit jede Zuordnung */
export function aufRechtsformAngeboten(wert: string, rechtsform: Rechtsform): boolean {
  return !isKapitalgesellschaft(rechtsform) || !(NUR_EINZELUNTERNEHMEN as readonly string[]).includes(wert);
}

/** Buchungen ohne Beleg für ein Konto; auf einem privaten Konto ohne die, die dort keinen Sinn ergeben (#873) */
export function direktBuchungenFuerKonto(rechtsform: Rechtsform, konto: KontoArt | null): DirectBooking[] {
  const arten = directBookingsFor(rechtsform);
  return arten.filter((art) => aufKontoBuchbar(art, konto));
}

/** Kategorien unter „Direkt buchen“ für ein Konto; auf einem privaten Konto ohne Bankgebühren (#873), ohne Sphären ohne Spende und Zuschuss (#3769) */
export function direktKategorienFuerKonto(konto: KontoArt | null, mitSphaeren: boolean): ReturnType<typeof direktKategorienFuer> {
  return direktKategorienFuer().filter(({ value }) => aufKontoBuchbar(value, konto) && !sphaerenEinnahmeFehler(value, mitSphaeren));
}

/**
 * Buchungsarten, die nicht aus dem Angebot des Kontos stammen, sondern immer zur Wahl stehen: Kategorie, Aufladung,
 * Steuer und Darlehen. Sie hängen nicht am Kontozweck; auf einem privaten Konto buchen sie wie jede andere Art gegen
 * Entnahme, Einlage oder das Gesellschafter-Verrechnungskonto (privatKontoPosting, #873).
 */
export const FREIE_BUCHUNGSARTEN = ["kategorie", "aufladung", "steuer", "darlehen"] as const;

/**
 * Startwert für „Buchen als“: der Vorschlag, wenn das Konto ihn anbietet, sonst der erste erlaubte Eintrag. Der
 * Vorschlag aus einer früheren Direktbuchung ist eine Kategorie (#295); sie steht nicht im Angebot der Buchungsarten
 * und fiel deshalb auf „Privat“ zurück — auch dort, wo „Privat“ gar nicht zur Wahl steht (#873).
 */
export function startwertFuerBuchungsart(vorschlag: string | undefined, angeboteneArten: readonly string[]): string {
  const frei = vorschlag !== undefined && (FREIE_BUCHUNGSARTEN as readonly string[]).includes(vorschlag);
  if (vorschlag !== undefined && (frei || angeboteneArten.includes(vorschlag))) return vorschlag;
  return angeboteneArten[0] ?? "kategorie";
}
