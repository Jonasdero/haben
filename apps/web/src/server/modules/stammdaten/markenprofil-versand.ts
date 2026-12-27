import { MAX_MAIL_SIGNATURE, type MailTemplates } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { genauesProfil, MarkenprofilError, profilBedingung, profilZumSchreiben } from "./markenprofil-zeile.ts";

/*
 * E-Mails je Markenprofil (#245): Absender, Vorlagen und Signatur (#4021) für Rechnung, Angebot und Mahnung einer Marke.
 * Gesendet wird über den einen Zugang aus den E-Mail-Einstellungen; was am Profil leer ist, kommt von dort (modules/mail).
 * Erinnerungen, Prüfwert und Test-Mail des Zugangs bleiben beim Absender der Firma.
 */

const profiles = schema.letterheadProfiles;

const adresse = z.union([z.literal(""), z.string().trim().pipe(z.email("Keine gültige E-Mail-Adresse").max(320))]);

export const markenAbsenderSchema = z.object({
  mailFromAddress: adresse,
  mailFromName: z.string().trim().max(200),
  mailReplyTo: adresse,
});
export type MarkenAbsender = z.infer<typeof markenAbsenderSchema>;

/** Signatur unter Mails an Kunden (#4021), allgemein und je Profil: mehrzeiliger reiner Text, leer = keine eigene */
export const mailSignaturSchema = z
  .string()
  .trim()
  .max(MAX_MAIL_SIGNATURE, `Signatur: höchstens ${MAX_MAIL_SIGNATURE.toLocaleString("de-DE")} Zeichen`);

/** Was der Versand aus dem Profil braucht; `brand` füllt {marke} in den Vorlagen */
export interface MarkenVersand extends MarkenAbsender {
  id: string;
  name: string;
  brand: string;
  mailTemplates: MailTemplates;
  mailSignature: string;
}

const spalten = {
  id: profiles.id,
  name: profiles.name,
  brand: profiles.brand,
  mailFromAddress: profiles.mailFromAddress,
  mailFromName: profiles.mailFromName,
  mailReplyTo: profiles.mailReplyTo,
  mailTemplates: profiles.mailTemplates,
  mailSignature: profiles.mailSignature,
};

/** Profil eines Belegs für den Versand, wie markenprofilFuerBeleg ohne Angabe das Standardprofil; null, solange es keins gibt */
export async function markenversandFuerBeleg(q: Db | Tx, profil: string | null | undefined): Promise<MarkenVersand | null> {
  const [row] = await q.select(spalten).from(profiles).where(profilBedingung(profil));
  return row ?? null;
}

/** Genau dieses Profil, für seine Test-Mail */
export async function markenversand(q: Db | Tx, profil: string): Promise<MarkenVersand> {
  const [row] = await q.select(spalten).from(profiles).where(genauesProfil(profil));
  if (!row) throw new MarkenprofilError("Das Markenprofil gibt es nicht mehr. Bitte die Seite neu laden.");
  return row;
}

async function aendern(tx: Tx, profil: string, werte: Partial<typeof profiles.$inferInsert>): Promise<void> {
  const id = await profilZumSchreiben(tx, profil);
  await tx
    .update(profiles)
    .set({ ...werte, updatedAt: new Date() })
    .where(eq(profiles.id, id));
}

export async function markenAbsenderSpeichern(actor: string, profil: string, input: MarkenAbsender): Promise<void> {
  const werte = markenAbsenderSchema.parse(input);
  await withActor(actor, (tx) => aendern(tx, profil, werte));
}

/** Vorlagen eines Profils, zusammen mit denen der Firma gespeichert (saveMailTemplates im Modul mail) */
export const markenVorlagenSetzen = (tx: Tx, profil: string, mailTemplates: MailTemplates): Promise<void> => aendern(tx, profil, { mailTemplates });

/** Signatur eines Profils, zusammen mit der allgemeinen gespeichert (saveMailSignature im Modul mail) */
export const markenSignaturSetzen = (tx: Tx, profil: string, mailSignature: string): Promise<void> => aendern(tx, profil, { mailSignature });
