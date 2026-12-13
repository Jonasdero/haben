import { compactIban, deutscheUstIdFehler, ibanProblem, normalizeUstId, plzProblem, ustIdEingabeProblem } from "@haben/core";
import type { Contact } from "../server/modules/stammdaten/index.ts";

/** Wie der Server (assertPlz): Eine gespeicherte PLZ, die nicht passt, hält das Speichern anderer Felder nicht auf (#914) */
export function plzFehler(contact: Contact | null, land: string, plz: string): string | null {
  if (contact && contact.plz === plz.trim() && contact.land === land) return null;
  return plzProblem(land, plz);
}

/**
 * Wie der Server (assertUstId): Aufbau je Land, eine gespeicherte, die nicht passt, hält das Speichern nicht auf. Dazu bei
 * einer deutschen die Prüfziffer, die der Server nicht prüft (deutscheUstIdFehler)
 */
export function ustIdFehler(contact: Contact | null, ustId: string): string | null {
  if (contact && normalizeUstId(contact.ustId) === normalizeUstId(ustId)) return null;
  return ustIdEingabeProblem(ustId) ?? deutscheUstIdFehler(ustId);
}

/** Wie der Server (assertIban): Prüfziffer und Länge, eine gespeicherte, die nicht passt, hält das Speichern nicht auf */
export function ibanFehler(contact: Contact | null, iban: string): string | null {
  if (contact && compactIban(contact.iban) === compactIban(iban)) return null;
  return ibanProblem(iban);
}
