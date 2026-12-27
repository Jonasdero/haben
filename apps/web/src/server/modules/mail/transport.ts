import type { MailAccess } from "@speicherstadt/mail";
import type { schema } from "../../db/index.ts";
import { graphTransport } from "./transport-graph.ts";
import { smtpTransport } from "./transport-smtp.ts";

/**
 * Versandwege für E-Mails. `send()` in `mail.ts` bleibt der einzige Einstieg und protokolliert jeden Versuch; ein Weg
 * liefert nur den Transport. Die Form von `OutgoingMail` entspricht den Optionen von nodemailer, damit der SMTP-Weg
 * unverändert bleibt.
 */

/** Wirksamer Zugang. Eine reine Einstellungszeile der Instanz gilt nur mit vorgegebenem SMTP. */
export type MailSettingsRow = Omit<typeof schema.mailSettings.$inferSelect, "transport"> & { transport: "smtp" | "graph"; managed?: boolean };

export type Sender = MailSettingsRow | { system: MailAccess; transport: "smtp"; fromAddress: string; fromName: string; replyTo: "" };

/** Bild im HTML-Teil, dort über `cid:` angesprochen (RFC 2392) */
export interface MailBild {
  cid: string;
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface OutgoingMail {
  from: { name: string; address: string };
  /** eine oder mehrere Adressen, durch Komma getrennt */
  to: string;
  /** Kopie, etwa an den Ansprechpartner des Kunden (#912) */
  cc?: string;
  bcc?: string;
  /** Antwortadresse (Reply-To) aus den Einstellungen; fehlt sie, gehen Antworten an `from` (RFC 5322, 3.6.2) */
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  /** Mit `cid` ein eingebettetes Bild (MailBild), sonst ein Anhang */
  attachments?: { filename: string; content: Buffer | string; contentType: string; cid?: string }[];
  /** Nur SMTP mit Ablage (#2326): die fertige Nachricht, die nodemailer unverändert schickt, und ihr Umschlag */
  raw?: Buffer;
  envelope?: { from: string; to: string[] };
}

export interface MailTransport {
  /** Wirft bei jedem Fehler; `send()` macht daraus ein Ergebnis fürs Protokoll */
  sendMail(mail: OutgoingMail): Promise<unknown>;
}

export type MailTransportKind = MailSettingsRow["transport"];

/** Austauschbar für Tests */
let transportFactory = (settings: Sender): MailTransport => (settings.transport === "graph" ? graphTransport(settings) : smtpTransport(settings));

export function setMailTransportForTests(factory: typeof transportFactory): void {
  transportFactory = factory;
}

/** Der Transport für diesen Versand */
export function transportFor(settings: Sender): MailTransport {
  return transportFactory(settings);
}
