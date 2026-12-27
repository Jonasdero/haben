import {
  bewirtungHinweis,
  bewirtungsbetraege,
  bewirtungsstand,
  fehlendeBewirtungsangaben,
  gleicheBewirtungsangaben,
  hatBewirtung,
  type BelegDerBewirtung,
  type Bewirtungsangaben,
  type Bewirtungsbetraege,
  type Bewirtungsfassung,
} from "@haben/core";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { zugangName } from "../../zugang-name.ts";
import { DocumentError } from "./document-error.ts";
import { loadPositionen, type Belegposition } from "./positionen.ts";

/*
 * Angaben zur Bewirtung am Beleg (#4055). Sie stehen neben dem versiegelten Beleg, jede Änderung und jede Bestätigung als
 * neue Zeile mit Person und Zeitpunkt: So lassen sie sich auch nach dem Buchen ergänzen, ohne Buchung oder Siegel zu
 * berühren, und eine Änderung bleibt sichtbar (BMF 19.11.2025, Rn. 19 und 22). Was fehlt, ist ein Hinweis, keine Sperre.
 *
 * Teilnehmer sind Namen anderer Personen: Keine Meldung hier nennt sie.
 */

const einzeilig = (text: string) => text.replace(/\s+/g, " ").trim();

export const hospitalitySchema = z.object({
  occasion: z.string().trim().max(500, "Der Anlass hat höchstens 500 Zeichen."),
  participants: z
    .array(z.string().max(200, "Je Teilnehmer höchstens 200 Zeichen."))
    .max(100, "Höchstens 100 Teilnehmer.")
    .transform((namen) => namen.map(einzeilig).filter((name) => name !== "")),
  place: z.string().trim().max(200, "Der Ort hat höchstens 200 Zeichen."),
  day: z.iso.date().nullable(),
});

/** Eine Fassung mit Person und Zeitpunkt, wie Formular, Export und Bewirtungsbeleg sie zeigen */
export interface HospitalityVersion extends Bewirtungsfassung {
  id: string;
  createdAt: Date;
  /** Name des Zugangs; null, wenn Haben ihn nicht kennt */
  createdByName: string | null;
}

/** Fassungen je Beleg, die jüngste zuerst; Belege ohne Angaben fehlen */
export async function hospitalityByDocument(ids: readonly string[], q: Db | Tx = db): Promise<Map<string, HospitalityVersion[]>> {
  if (ids.length === 0) return new Map();
  const h = schema.documentHospitality;
  const rows = await q
    .select({ fassung: h, createdByName: zugangName(h.createdBy) })
    .from(h)
    .leftJoin(schema.user, eq(schema.user.id, h.createdBy))
    .where(inArray(h.documentId, [...ids]))
    .orderBy(desc(h.seq));
  const jeBeleg = new Map<string, HospitalityVersion[]>();
  for (const { fassung, createdByName } of rows) {
    const { seq: _seq, createdBy: _createdBy, documentId, ...angaben } = fassung;
    jeBeleg.set(documentId, [...(jeBeleg.get(documentId) ?? []), { ...angaben, createdByName }]);
  }
  return jeBeleg;
}

export async function hospitalityVersions(documentId: string, q: Db | Tx = db): Promise<HospitalityVersion[]> {
  return (await hospitalityByDocument([documentId], q)).get(documentId) ?? [];
}

type MitAngaben = Pick<Belegposition, "category" | "taxRate" | "net" | "tax" | "originalNet"> & { description?: string };

const betraegeVon = (positionen: readonly MitAngaben[], beleg: BelegDerBewirtung): Bewirtungsbetraege =>
  bewirtungsbetraege(
    positionen.map((p) => ({ ...p, description: p.description ?? "" })),
    beleg,
  );

/** Hinweis zu den gespeicherten Angaben, ohne Namen; null ohne Bewirtung oder wenn nichts fehlt */
export function hospitalityNotice(fassungen: readonly HospitalityVersion[], positionen: readonly MitAngaben[], beleg: BelegDerBewirtung): string | null {
  return hatBewirtung(positionen) ? bewirtungHinweis(fassungen, betraegeVon(positionen, beleg)) : null;
}

/** Geltende Angaben mit dem Zeitpunkt der Bestätigung, null, solange dieser Stand nicht bestätigt ist; null ohne Angaben oder ohne Bewirtung */
export function currentHospitality(fassungen: readonly HospitalityVersion[], positionen: readonly MitAngaben[], beleg: BelegDerBewirtung) {
  const [jetzt] = fassungen;
  if (!jetzt || !hatBewirtung(positionen)) return null;
  const { occasion, participants, place, day, createdAt } = jetzt;
  return { occasion, participants, place, day, confirmedAt: hospitalityNotice(fassungen, positionen, beleg) === null ? createdAt : null };
}

/** Hängt eine Fassung an; nur innerhalb von `withActor` */
async function addVersion(tx: Tx, documentId: string, angaben: Bewirtungsangaben, betraege: Bewirtungsbetraege, confirmed: boolean): Promise<void> {
  await tx.insert(schema.documentHospitality).values({
    documentId,
    occasion: angaben.occasion,
    participants: angaben.participants,
    place: angaben.place,
    day: angaben.day,
    ...betraege,
    confirmed,
    createdBy: sql<string>`current_setting('haben.actor')`,
  });
}

/**
 * Angaben beim Speichern eines Entwurfs, unbestätigt. Ohne Angaben in der Eingabe bleibt der Stand (REST-API, ältere Masken),
 * ohne Position der Bewirtung gibt es nichts anzugeben
 */
export async function saveHospitality(
  tx: Tx,
  documentId: string,
  angaben: Bewirtungsangaben | undefined,
  beleg: BelegDerBewirtung & { positionen: readonly MitAngaben[] },
): Promise<void> {
  if (!angaben || !hatBewirtung(beleg.positionen)) return;
  const [bisher] = await hospitalityVersions(documentId, tx);
  if (bisher && gleicheBewirtungsangaben(bisher, angaben)) return;
  await addVersion(tx, documentId, angaben, betraegeVon(beleg.positionen, beleg), false);
}

/**
 * Beim Neu erfassen eines stornierten Belegs mit Bewirtung: die geltenden Angaben, unbestätigt, denn bestätigt hat sie niemand
 * am neuen Beleg
 */
export async function copyHospitality(tx: Tx, vonId: string, nachId: string, positionen: readonly MitAngaben[]): Promise<void> {
  if (!hatBewirtung(positionen)) return;
  const [bisher] = await hospitalityVersions(vonId, tx);
  if (bisher) await addVersion(tx, nachId, bisher, { gross: bisher.gross, tip: bisher.tip, currency: bisher.currency }, false);
}

const GEAENDERT = "Der Beleg wurde zwischenzeitlich geändert. Lade die Seite neu und prüfe ihn, bevor du bestätigst.";

export const hospitalityConfirmSchema = hospitalitySchema.extend({ version: z.string().max(40), gesehen: z.uuid().nullable() });

/**
 * Bestätigt die Angaben, wie die Person sie vor sich hat, vor oder nach dem Buchen; `version` ist der Stand des Belegs
 * (belegVersion). Am Beleg selbst ändert sich nichts, auch nicht seine Version: `gesehen` ist die jüngste Fassung, die sie
 * vor sich hatte, damit ein älterer Tab keine neuere Bestätigung ablöst.
 */
export async function confirmHospitality(actor: string, documentId: string, input: z.input<typeof hospitalityConfirmSchema>): Promise<void> {
  const { version, gesehen, ...angaben } = hospitalityConfirmSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, documentId)).for("update");
    if (!doc) throw new DocumentError("Beleg nicht gefunden.");
    if (doc.updatedAt.toISOString() !== version) throw new DocumentError(GEAENDERT);
    if (doc.abgelegtAm) throw new DocumentError("Der Beleg ist abgelegt. Angaben zur Bewirtung gehören an einen Beleg, den du buchst.");
    const c = schema.documentCancellations;
    const [storno] = await tx.select({ id: c.id }).from(c).where(eq(c.documentId, documentId));
    if (storno) throw new DocumentError("Der Beleg ist storniert. Angaben zur Bewirtung gehören an den neu erfassten Beleg.");
    const positionen = await loadPositionen(documentId, tx);
    if (!hatBewirtung(positionen))
      throw new DocumentError("Angaben zur Bewirtung gibt es nur an einem Beleg mit der Kategorie „Bewirtung von Geschäftspartnern“.");
    const amounts = await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, documentId));
    const betraege = betraegeVon(positionen, { ...doc, amounts });
    if (fehlendeBewirtungsangaben(angaben).length > 0) {
      throw new DocumentError(bewirtungHinweis([{ ...angaben, ...betraege, confirmed: false }], betraege) ?? undefined);
    }
    const [bisher] = await hospitalityVersions(documentId, tx);
    // Ein zweiter Klick auf denselben Stand ist keine neue Fassung
    if (bisher && gleicheBewirtungsangaben(bisher, angaben) && bewirtungsstand([bisher], betraege) === "bestaetigt") return;
    if (bisher?.confirmed && bisher.id !== gesehen) throw new DocumentError(GEAENDERT);
    await addVersion(tx, documentId, angaben, betraege, true);
  });
}
