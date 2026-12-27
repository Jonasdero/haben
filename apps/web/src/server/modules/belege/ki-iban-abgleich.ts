import { compactIban } from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { supplierSuggestion } from "./lieferantenvorschlag.ts";

/** Von der KI gelesene IBAN, die von der des Kontakts abweicht; beide ohne Leerzeichen */
export interface KiIbanAbweichung {
  kontaktIban: string;
  geleseneIban: string;
  /** Wörtlicher Ausschnitt des Belegs, in dem die IBAN steht, wenn die KI ihn nennt */
  fundstelle: string | null;
}

/**
 * Der Beleg, dessen Auslesung gilt: er selbst, nach „Neu erfassen“ (reenterDocument) der stornierte Vorgänger, auch über
 * mehrere Schritte. Die Neuerfassung nutzt dieselbe Datei, aber ohne die Auslesung der KI; liest die KI sie neu aus, gilt
 * die neue. `union` statt `union all` beendet die Suche auch, falls sich Belege im Kreis ersetzen.
 */
async function belegMitAuslesung(documentId: string): Promise<string | null> {
  const [zeile] = await db.execute<{ id: string }>(sql`with recursive kette(id, vorgaenger, ausgelesen) as (
    select id, replaces_document_id, extraction is not null from documents where id = ${documentId}
    union select d.id, d.replaces_document_id, d.extraction is not null
      from kette join documents d on d.id = kette.vorgaenger where not kette.ausgelesen
  ) select id from kette where ausgelesen`);
  return zeile?.id ?? null;
}

/**
 * Abweichende IBAN auf einem PDF oder Foto (#487), nur als Hinweis auf der Belegseite: Die KI kann sich verlesen, deshalb
 * sperrt er nichts und verlangt keine Entscheidung. Bewusst getrennt vom Abgleich der E-Rechnung (#410) und von
 * document-payees.ts im Modul bank: Eine gelesene IBAN geht nie in SEPA-Datei, GiroCode oder Bankabgleich. Eine IBAN mit
 * falscher Prüfziffer (ISO 13616) gilt als verlesen und ergibt keinen Hinweis.
 */
export async function kiIbanAbweichung(documentId: string): Promise<KiIbanAbweichung | null> {
  const [kontakt] = await db
    .select({ iban: schema.contacts.iban })
    .from(schema.documents)
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.documents.supplierContactId))
    .where(eq(schema.documents.id, documentId));
  const kontaktIban = compactIban(kontakt?.iban ?? "");
  if (kontaktIban === "") return null;
  const quelle = await belegMitAuslesung(documentId);
  if (!quelle) return null;
  const { iban: gelesen } = await supplierSuggestion(quelle);
  if (gelesen?.source !== "ki" || !gelesen.valid || gelesen.iban === kontaktIban) return null;
  return { kontaktIban, geleseneIban: gelesen.iban, fundstelle: gelesen.fundstelle };
}
