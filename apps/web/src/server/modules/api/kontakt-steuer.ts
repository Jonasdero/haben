import { kontaktSteuerFelder, type KontaktSteuer } from "@haben/core";
import { loadCompany } from "../stammdaten/index.ts";

/**
 * Umsatzsteuer des Kunden für einen neuen Entwurf oder eine neue Vorlage über die API (#2512), wie beim Wählen des Kunden
 * im Editor; null, wenn der Aufruf eine eigene Behandlung nennt, kein Kunde gewählt ist oder er keine passende Vorgabe hat.
 * Mit der Vorgabe gilt ein fester Satz der Behandlung für alle Positionen (mitFestemSatz).
 */
export async function kundenSteuer(contact: KontaktSteuer | undefined, body: unknown) {
  if (!contact || (typeof body === "object" && body !== null && "taxTreatment" in body)) return null;
  return kontaktSteuerFelder(contact, (await loadCompany()).kleinunternehmer);
}
