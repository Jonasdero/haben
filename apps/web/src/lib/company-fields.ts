/**
 * Felder der Firmendaten, die eine Erklärung an das Finanzamt braucht, so benannt wie über dem Feld in den Einstellungen.
 * Der Server nennt sie im Hinweis „In den Firmendaten fehlen …“, die Firmendaten springen damit ins Feld.
 */
export const COMPANY_FIELD_LABEL = {
  // Neutral: Über dem Feld steht „Name“ oder beim e.K. „Firma laut Handelsregister“
  name: "Firmenname",
  anschrift: "Anschrift",
  bundesland: "Bundesland",
  steuernummer: "Steuernummer",
  einkunftsart: "Einkunftsart",
  taetigkeit: "Art des Betriebs",
} as const;
export type CompanyField = keyof typeof COMPANY_FIELD_LABEL;

/** Aufzählung mit „und“ vor dem letzten Glied: „Name, Anschrift und Steuernummer“ */
export function joinWithAnd(teile: readonly string[]): string {
  return teile.length < 2 ? (teile[0] ?? "") : `${teile.slice(0, -1).join(", ")} und ${teile.at(-1)}`;
}
