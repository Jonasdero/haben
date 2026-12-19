import { parseArgs } from "node:util";

/**
 * Befehl `haben` im Image (Wrapper /usr/local/bin/haben, gebaut mit `bun build` im Containerfile):
 *
 *   haben status                Version, ERiC, letzte Sicherung und Speicher
 *   haben status --json         dasselbe als JSON mit dem Zeichen der Firma, für deploy/instanzen/haben-instanzen.ts
 *   haben kennzeichen           das Logo der Firma als Bytes nach stdout (#1036)
 *   haben dateien-aufraeumen    verwaiste Dateien anzeigen oder löschen (#2834)
 *   haben dateien-umstellen     Belegdateien nach STORAGE_ENCRYPTION_KEY ver- oder entschlüsseln, Schlüssel wechseln (#3434)
 *   haben eric pruefen          ERiC ohne Zertifikat, Sendung und Datenbank prüfen (#3204); --json für Skripte
 */
const HILFE = `Aufruf: haben status [--json]
        haben kennzeichen > logo.png
        haben dateien-aufraeumen [--loeschen]
        haben dateien-umstellen       Belegdateien nach STORAGE_ENCRYPTION_KEY umstellen, bei angehaltener App
        haben eric pruefen [--json]   ERiC, Plugin und Hersteller-ID prüfen, ohne Zertifikat und ohne Sendung`;

/** Befehle aus einem oder mehr Wörtern; ob sie --json kennen */
const BEFEHLE: Record<string, { json: boolean }> = {
  status: { json: true },
  kennzeichen: { json: false },
  "dateien-aufraeumen": { json: false },
  "dateien-umstellen": { json: false },
  "eric pruefen": { json: true },
};

function argumente(): { befehl: string | undefined; json: boolean; loeschen: boolean; hilfe: boolean } | null {
  try {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(2),
      options: { loeschen: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
      allowPositionals: true,
    });
    const befehl = positionals.length > 0 ? positionals.join(" ") : undefined;
    const hilfeFlag = values.help === true;
    // Wie auf main: --help rettet nur einen einzelnen Wortbefehl und den Unterbefehl „eric <wort>“ (eric pruefen); sonst gelten die Ablehnungen
    const unbekanntErlaubt = befehl === "hilfe" || (hilfeFlag && (positionals.length <= 1 || (positionals.length === 2 && positionals[0] === "eric")));
    if (befehl !== undefined && !unbekanntErlaubt && !Object.hasOwn(BEFEHLE, befehl)) return null;
    if (values.json && !(befehl !== undefined && BEFEHLE[befehl]?.json)) return null;
    if (values.loeschen && befehl !== "dateien-aufraeumen") return null;
    return { befehl, json: values.json === true, loeschen: values.loeschen === true, hilfe: hilfeFlag || befehl === "hilfe" };
  } catch {
    return null;
  }
}

/** Nur der Fehlercode, auch aus dem Fehler, den Drizzle um den von postgres legt: die Meldungen enthalten Verbindungsangaben */
function datenbankFehler(text: string, error: unknown): void {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.code ?? e?.cause?.code;
  console.error(`${text}; ist die Datenbank erreichbar?${typeof code === "string" ? ` (${code})` : ""}`);
  process.exitCode = 1;
}

const args = argumente();
if (args?.hilfe) {
  console.log(HILFE);
} else if (args?.befehl === "status") {
  // Erst hier: Die Datenbank prüft beim Laden die Umgebung, Hilfe und Aufruffehler gehen auch ohne
  const { closeDatabase } = await import("../../db/index.ts");
  const { betriebsStatus, statusAlsText } = await import("./status.ts");
  try {
    const status = await betriebsStatus();
    console.log(args.json ? JSON.stringify(status) : statusAlsText(status));
  } catch (error) {
    datenbankFehler("Der Stand konnte nicht gelesen werden", error);
  } finally {
    await closeDatabase();
  }
} else if (args?.befehl === "kennzeichen") {
  const { closeDatabase } = await import("../../db/index.ts");
  const { kennzeichenAusgeben } = await import("./kennzeichen.ts");
  try {
    process.exitCode = await kennzeichenAusgeben(process.stdout, (text) => console.error(text));
  } catch (error) {
    datenbankFehler("Das Logo konnte nicht gelesen werden", error);
  } finally {
    await closeDatabase();
  }
} else if (args?.befehl === "dateien-aufraeumen") {
  const { closeDatabase } = await import("../../db/index.ts");
  const { dateienAufraeumen } = await import("./dateien-aufraeumen.ts");
  try {
    process.exitCode = await dateienAufraeumen(args.loeschen);
  } catch (error) {
    datenbankFehler("Aufräumen abgebrochen. Prüfe den Zugriff auf den Dokumentenspeicher", error);
  } finally {
    await closeDatabase();
  }
} else if (args?.befehl === "dateien-umstellen") {
  const { closeDatabase } = await import("../../db/index.ts");
  const { dateienUmstellen } = await import("./dateien-umstellen.ts");
  try {
    process.exitCode = await dateienUmstellen();
  } catch (error) {
    datenbankFehler("Umstellen abgebrochen; ein neuer Lauf macht weiter. Prüfe den Zugriff auf den Dokumentenspeicher", error);
  } finally {
    await closeDatabase();
  }
} else if (args?.befehl === "eric pruefen") {
  // Ohne Datenbank: ERiC läuft im Worker-Prozess, nie in diesem
  const { ericPruefenAusgeben } = await import("./eric-pruefen.ts");
  process.exitCode = await ericPruefenAusgeben(args.json);
} else {
  console.error(HILFE);
  process.exitCode = 2;
}
