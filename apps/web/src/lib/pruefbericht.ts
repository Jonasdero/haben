import type { FileCheck, FileProblem, IntegrityProblem, IntegrityReport, PruefwertResult } from "../server/modules/auswertungen/index.ts";
import { formatSize } from "./format.ts";
import type { Notice } from "./use-action.ts";

/** Texte zur Prüfung von Kette, Siegeln, Sperren und Dateien, gleich in „Änderungsprotokoll prüfen“ und der Wochenmail */

export const dateienText = (n: number) => (n === 1 ? "1 Datei fehlt oder ist verändert" : `${n} Dateien fehlen oder sind verändert`);

/** Frühere Läufe haben verwaiste Dateien nicht gezählt. */
export function verwaisteDateienText({ orphanCount, orphanBytes }: Pick<FileCheck, "orphanCount" | "orphanBytes">, form: "kurz" | "hinweis" = "kurz"): string {
  if (orphanCount === null || orphanBytes === null) return "";
  if (orphanCount === 0) return "Keine verwaisten Dateien (0 B).";
  const dateien = `${orphanCount.toLocaleString("de-DE")} verwaiste ${orphanCount === 1 ? "Datei" : "Dateien"} (${formatSize(orphanBytes)})`;
  if (form === "kurz") return `Dazu ${orphanCount === 1 ? "kommt" : "kommen"} ${dateien}.`;
  return `Auf ${dateien} verweist kein Datensatz. „haben dateien-aufraeumen“ zeigt sie auf dem Server an, ohne sie zu löschen.`;
}

/** „und 1 weiterer Datensatz“, wenn mehrere Datensätze auf dieselbe Datei verweisen, sonst leer */
export const weitereText = (weitere: number) => (weitere === 0 ? "" : ` (und ${weitere} ${weitere === 1 ? "weiterer Datensatz" : "weitere Datensätze"})`);

/** Ein Befund als Zeile der Wochenmail: „Beleg hosting.pdf: fehlt“; den Namen einer Unterlage am Kontakt nennt nur die Seite, die der Inhaber sieht (#4066) */
export const dateiBefund = (p: FileProblem) => `${p.art}${p.tabelle === "contact_files" ? "" : ` ${p.datei}`}: ${p.befund}${weitereText(p.weitere)}`;

/** Anfang des Befunds, wenn haben_integrity_problems abbricht (auswertungen/integrity.ts, #1604, #1716) */
export const PRUEFUNG_ABGEBROCHEN = "Prüfung von Kette und Siegeln abgebrochen";

/** Höchstlänge der Begründung zu einem erklärten Befund (#2267), wie der Check in der Datenbank */
export const BEGRUENDUNG_MAX_ZEICHEN = 500;

const TABELLEN: Record<string, string> = {
  audit_log: "Audit-Log",
  audit_chain: "Kopf der Kette",
  journal_entries: "Buchung",
  invoices: "Rechnung",
  documents: "Beleg",
  vat_returns: "Voranmeldung",
  cash_entries: "Kassenbuch",
  allocations: "Zuordnung",
  pauschalen: "Pauschale",
  asset_depreciations: "AfA",
  quotes: "Angebot",
  assets: "Anlage",
  seal_formats: "Format der Siegel",
  integrity_explanations: "Erklärter Befund",
};

/** Teile eines Befunds: „Rechnung“, „ Nr. 94“ und die ID des Datensatzes, soweit der Befund sie nennt */
export const kettenbefundTeile = (p: Pick<IntegrityProblem, "art" | "tabelle" | "zeile" | "seq">) => ({
  tabelle: TABELLEN[p.tabelle] ?? p.tabelle,
  nummer: p.seq === null ? "" : ` Nr. ${p.seq}`,
  zeile: (p.art === "siegel" || p.art === "abgleich") && p.zeile ? ` ${p.zeile}` : "",
});

/** Ein Befund als Zeile: „Rechnung Nr. 94 <ID>: Siegel fehlt, steht aber im Audit-Log“ */
export function kettenbefundText(p: IntegrityProblem): string {
  const { tabelle, nummer, zeile } = kettenbefundTeile(p);
  return `${tabelle}${nummer}${zeile}: ${p.befund}`;
}

/** Was ein Vermerk „erklärt“ vom Befund festhält; null, wenn er sich nicht erklären lässt (Sperren, Kopf der Kette, ohne Datensatz) */
export function erklaerbar({ art, tabelle, zeile, seq, befund, stand }: IntegrityProblem) {
  if (art === "sperre" || art === "kopf" || zeile === null || !stand) return null;
  return { art, tabelle, zeile, seq, befund, stand };
}

/** Dateien ohne Verweis sind ein Hinweis. Ein gleichzeitiger Integritätsfehler bleibt ein Alarm. */
export function integrityNotice(result: IntegrityReport): NonNullable<Notice> {
  const notice = pruefmeldung(result);
  if (!result.files?.orphanCount) return notice;
  return { tone: notice.tone === "danger" ? "danger" : "info", text: `${notice.text}\n${verwaisteDateienText(result.files, "hinweis")}` };
}

/** „3 Befunde“, bei mehr als den angezeigten „100 oder mehr Befunde“; neben erklärten „1 neuer Befund“ */
export function kettenbefundeAnzahl({ problems, erklaert, truncated }: Pick<IntegrityReport, "problems" | "erklaert" | "truncated">): string {
  const einer = problems.length === 1 && !truncated;
  const neu = erklaert.length > 0 ? (einer ? "neuer " : "neue ") : "";
  return `${problems.length}${truncated ? " oder mehr" : ""} ${neu}${einer ? "Befund" : "Befunde"}`;
}

/** Ergebnis ohne neuen Befund; gibt es erklärte, heißt es nicht „unverändert“ (#2267) */
const ohneNeue = (erklaert: number) =>
  erklaert === 0
    ? "Kette, Siegel und Sperren sind unverändert"
    : `Kette, Siegel und Sperren zeigen keinen neuen Befund, ${erklaert} ${erklaert === 1 ? "ist" : "sind"} erklärt`;

/** Befunde zuerst, Abweichungen immer dazu, dann Kollisionen */
function pruefmeldung(result: IntegrityReport): NonNullable<Notice> {
  const differences = result.abgleich.abweichungen.length;
  const collisions = result.accountCollisions.length;
  const erklaert = result.erklaert.length;
  const kette = ohneNeue(erklaert);
  const fileProblems = result.files?.problemCount ?? 0;
  const dateien = fileProblems > 0 ? ` ${dateienText(fileProblems)}.` : "";
  const abweichungen = differences > 0 ? ` Der Abgleich im Journal zeigt ${differences === 1 ? "eine Abweichung" : `${differences} Abweichungen`}.` : "";
  if (result.problems.length > 0)
    return {
      tone: "danger",
      text: `${kettenbefundeAnzahl(result)}. Die Datenbank wurde außerhalb von Haben verändert.${erklaert > 0 ? ` ${erklaert} ${erklaert === 1 ? "weiterer ist" : "weitere sind"} erklärt.` : ""}${dateien}${abweichungen}`,
    };
  if (fileProblems > 0) return { tone: "danger", text: `${kette}, aber ${dateienText(fileProblems)}.${abweichungen}` };
  if (differences > 0)
    return {
      tone: "danger",
      text: `${kette}, aber der Abgleich im Journal zeigt ${differences === 1 ? "eine Abweichung" : `${differences} Abweichungen`}.`,
    };
  if (collisions > 0)
    return {
      tone: "info",
      text: `${kette}. ${collisions} ${collisions === 1 ? "Kontenkollision" : "Kontenkollisionen"}: Bitte kläre die Kontenzuordnung.`,
    };
  return {
    tone: erklaert > 0 ? "info" : "ok",
    text: `${kette}${erklaert > 0 ? ". Geprüft: " : ": "}${result.entries} Einträge, ${result.seals} Siegel${erklaert > 0 ? "" : " geprüft"}. Die geprüften Journal-, Steuer- und OPOS-Werte stimmen überein.`,
  };
}

/** Meldung zum Vergleich mit einem Prüfwert von außerhalb */
export function pruefwertNotice(result: PruefwertResult): NonNullable<Notice> {
  switch (result.status) {
    case "ok":
      return {
        tone: "ok",
        text: `Prüfwert Nr. ${result.seq} stimmt und die Kette ist bis dorthin lückenlos: Das Protokoll ist bis zu diesem Eintrag unverändert. Siegel und spätere Einträge prüft „Kette prüfen“.`,
      };
    case "beschaedigt":
      return {
        tone: "danger",
        text: `Prüfwert Nr. ${result.seq} stimmt, aber Eintrag Nr. ${result.first} davor passt nicht mehr zur Kette (${result.befund}). Er wurde nachträglich verändert.`,
      };
    case "unbestaetigt":
      return {
        tone: "danger",
        text: `Prüfwert Nr. ${result.seq} stimmt, die Kette lässt sich aber nicht bestätigen: ${result.befunde.every((b) => b.startsWith(`haben_integrity_problems: ${PRUEFUNG_ABGEBROCHEN}: `)) ? "Das Nachrechnen der Kette ist abgebrochen" : "Die Datenbank weicht vom Sollbestand ab"} (${result.befunde.length === 1 ? "ein Befund" : `${result.befunde.length} Befunde`}, etwa „${result.befunde[0]}“). Wer Trigger oder Funktionen ändern kann, kann auch das Nachrechnen fälschen. „Kette prüfen“ nennt alle Befunde.`,
      };
    case "abweichend":
      return {
        tone: "danger",
        text: `Prüfwert Nr. ${result.seq} stimmt nicht. Das Protokoll wurde bis zu diesem Eintrag verändert und neu verkettet. Erwartet ${result.expected}, gefunden ${result.actual}.`,
      };
    case "fehlt":
      return {
        tone: "danger",
        text: `Eintrag Nr. ${result.seq} fehlt, das Protokoll endet bei Nr. ${result.head ?? "–"}. Entweder wurde ein älteres Backup eingespielt oder Einträge wurden gelöscht.`,
      };
  }
}
