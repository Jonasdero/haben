import { formatEuro } from "@haben/core";
import { ERSTES_ERKLAERUNGSJAHR } from "@haben/elster";
import { companyIssuesWithField, type Company, type CompanyField } from "../stammdaten/index.ts";
import type { Issue } from "./typen.ts";

/**
 * Was in den Firmendaten fehlt, als ein Hinweis mit Link in die Firmendaten statt einer Zeile je Feld. `weitere`: Felder,
 * die nur diese Erklärung braucht (missingAnnualFields).
 */
export function companyDataIssues(company: Company, weitere: CompanyField[] = []): Issue[] {
  return companyIssuesWithField(company, weitere).map(({ text, feld }) => ({ tone: "fehler", text, link: "/einstellungen", bereich: "firma", feld }));
}

export function yearIssues(year: number, today: string): Issue[] {
  if (year < ERSTES_ERKLAERUNGSJAHR) return [{ tone: "fehler", text: `Jahreserklärungen sendet Haben ab ${ERSTES_ERKLAERUNGSJAHR}.` }];
  if (year >= Number(today.slice(0, 4))) return [{ tone: "fehler", text: "Die Erklärung lässt sich erst nach Ablauf des Jahres übermitteln." }];
  return [];
}

/**
 * Weicht die erklärte Schlusszeile vom Betrag des Vermerks ab, sagt die Seite das als Hinweis (#997). Gesperrt
 * wird nichts: Was beim Finanzamt liegt, steht im Übermittlungsprotokoll.
 */
export function abweichungHinweis(form: "ust" | "euer", zeilen: Record<string, number>, vermerk: { amount: number | null } | null): Issue[] {
  const erklaert = zeilen[form === "ust" ? "abschluss" : "gewinn"];
  if (erklaert === undefined || !vermerk || vermerk.amount === null || erklaert === vermerk.amount) return [];
  const zeile = form === "ust" ? "Abschlusszahlung" : "Gewinn";
  return [
    {
      tone: "hinweis",
      text: `Im Übermittlungsprotokoll steht eine ${zeile} von ${formatEuro(erklaert)}, der Vermerk nennt ${formatEuro(vermerk.amount)}.`,
    },
  ];
}
