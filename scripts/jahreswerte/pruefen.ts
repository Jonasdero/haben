/*
 * Jahreswerte prüfen: beobachtet amtliche Quellen und meldet, was Haben aktualisieren muss – wie Renovate für
 * Abhängigkeiten, aber für Lohnsteuer-PAP, Sozialversicherungswerte, ERiC, DATEV-Kontenrahmen, die Finanzamtsliste
 * von ELSTER und die Normen, auf die Haben sich stützt. Im Dezember meldet er außerdem, wenn Haben die Werte des nächsten Jahres
 * noch fehlen (jahresbeginn.ts). Läuft wöchentlich und am 1. Dezember in .github/workflows/jahreswerte.yml.
 *
 *   bun scripts/jahreswerte/pruefen.ts                    Befunde als Issues (GITHUB_TOKEN, GITHUB_REPOSITORY)
 *   bun scripts/jahreswerte/pruefen.ts --trocken          nur ausgeben, keine Issues
 *   bun scripts/jahreswerte/pruefen.ts --normen-schreiben aktuelle Hashes nach normen.json übernehmen
 *   … --stand-vorher <datei> --stand <datei>              stand.json des vorigen Laufs lesen, den eigenen schreiben
 *   … --spiegel <ordner>                                  gesetze-im-internet.de aus dem Spiegel lesen (spiegel.ts)
 *
 * Eine Quelle, die nicht antwortet oder sich nicht lesen lässt, ist eine Warnung; der Lauf schlägt deshalb nicht fehl. Bleibt eine Norm zwei Läufe
 * hintereinander unerreichbar, wird daraus ein Befund (unerreichbar.ts).
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AUSLANDSPAUSCHALEN_JAHRE } from "../../packages/core/src/auslandspauschalen.ts";
import { LOHNSTEUER_JAHRE, lohnsteuerPapQuelle } from "../../packages/core/src/lohnsteuer/index.ts";
import finanzamtsliste from "../../packages/core/src/finanzaemter.json" with { type: "json" };
import { SOZIALVERSICHERUNG_JAHRE } from "../../packages/core/src/sozialversicherung/index.ts";
import { DEFAULT_ERIC_VERSION } from "../../packages/elster/src/install.ts";
import { befund, type Ergebnis, type Holen, LEER, mitWiederholung, zusammen } from "./abruf.ts";
import { pruefeKontenrahmen } from "./datev.ts";
import { pruefeEric } from "./eric.ts";
import { pruefeFinanzaemter } from "./finanzaemter.ts";
import { beschreibeAktion, githubApi, issuesAbgleichen, issueTitel } from "./issues.ts";
import { checkYearStart } from "./jahresbeginn.ts";
import { pruefeLohnsteuer } from "./lohnsteuer.ts";
import { mitAktuellenHashes, type Norm, type NormStand, pruefeNormen } from "./normen.ts";
import { normenDatei } from "./normendatei.ts";
import { pruefeSozialversicherung } from "./sozialversicherung.ts";
import { ausSpiegel, spiegelLeser } from "./spiegel.ts";
import { leseStand, schreibeStand, unerreichbarBefund } from "./unerreichbar.ts";

const NORMEN_DATEI = join(import.meta.dirname, "normen.json");

/**
 * Alle Prüfungen mit dem Stand des Repos; `holen` von außen. `vorherNichtErreichbar`: Normen, die der vorige Lauf nicht
 * abrufen konnte (aus seinem stand.json); `nichtErreichbar` im Ergebnis ist dasselbe für den nächsten Lauf.
 */
export async function pruefeAlles(
  heute: Date,
  normen: readonly Norm[],
  holen: Holen,
  vorherNichtErreichbar: readonly string[] = [],
): Promise<{ ergebnis: Ergebnis; normen: NormStand[]; nichtErreichbar: string[] }> {
  const [lohnsteuer, sv, eric, datev, finanzaemter, gesetze] = await Promise.all([
    pruefeLohnsteuer({ heute, papSha256: (j) => lohnsteuerPapQuelle(j)?.sha256 ?? null }, holen),
    pruefeSozialversicherung({ heute, hinterlegt: SOZIALVERSICHERUNG_JAHRE }, holen),
    pruefeEric(DEFAULT_ERIC_VERSION, holen),
    pruefeKontenrahmen(holen),
    pruefeFinanzaemter(finanzamtsliste, holen),
    pruefeNormen(normen, holen),
  ]);
  const jahresbeginn = checkYearStart({
    today: heute,
    papYears: LOHNSTEUER_JAHRE,
    svYears: SOZIALVERSICHERUNG_JAHRE,
    auslandYears: AUSLANDSPAUSCHALEN_JAHRE,
  });
  const unerreichbar = unerreichbarBefund(vorherNichtErreichbar, gesetze.nichtErreichbar, normen);
  return {
    ergebnis: zusammen([lohnsteuer, sv, jahresbeginn, eric, datev, finanzaemter, gesetze.ergebnis, unerreichbar ? befund(unerreichbar) : LEER]),
    normen: gesetze.stand,
    nichtErreichbar: gesetze.nichtErreichbar,
  };
}

/**
 * Meldung eines Workflow-Befehls, maskiert wie in GitHubs @actions/core (`escapeData`): Warnungen tragen Text von außen,
 * etwa einen Pfad aus der Finanzamtsliste, und eine neue Zeile darin, die mit `::` beginnt, läse der Runner als eigenen Befehl.
 */
const befehlsDaten = (text: string) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/**
 * Zeilen mit Text von außen, etwa Namen aus der Finanzamtsliste, ohne dass der Runner darin Workflow-Befehle liest: Er
 * liest außer `::befehl::` am Zeilenanfang auch `##[befehl]` an jeder Stelle einer Zeile. Dazwischen schaltet
 * `stop-commands` mit einem Wort je Aufruf, das niemand vorher kennt, die Befehle ab (GitHub-Doku, „Stopping and starting
 * workflow commands“). `stop-commands` hält Problem Matcher nicht an: Registriert ein Schritt davor im Workflow welche,
 * können sie aus diesen Zeilen Annotationen machen.
 */
export function ohneBefehle(zeilen: string[], imWorkflow: boolean): string[] {
  const wort = randomUUID();
  return imWorkflow ? [`::stop-commands::${wort}`, ...zeilen, `::${wort}::`] : zeilen;
}

/** Was der Lauf ausgibt, je Eintrag ein console.log; im Workflow sind Warnungen Workflow-Befehle (`::warning::`) */
export function ausgabe({ befunde, warnungen }: Ergebnis, imWorkflow: boolean): string[] {
  return [
    ...warnungen.map((w) => (imWorkflow ? `::warning::${befehlsDaten(w)}` : `Warnung: ${w}`)),
    ...ohneBefehle([`\n${befunde.length} Befund(e), ${warnungen.length} Warnung(en)`, ...befunde.map((b) => `\n## ${issueTitel(b)}\n\n${b.text}`)], imWorkflow),
  ];
}

/** Wert hinter einem Schalter, etwa `--stand <datei>` */
function wert(argv: readonly string[], schalter: string): string | undefined {
  const i = argv.indexOf(schalter);
  return i < 0 ? undefined : argv[i + 1];
}

async function main(argv: readonly string[]): Promise<void> {
  const trocken = argv.includes("--trocken");
  const normen = (JSON.parse(readFileSync(NORMEN_DATEI, "utf8")) as { normen: Norm[] }).normen;
  const vorherDatei = wert(argv, "--stand-vorher");
  const vorher = leseStand(vorherDatei && existsSync(vorherDatei) ? readFileSync(vorherDatei, "utf8") : null);
  const spiegel = wert(argv, "--spiegel");
  const holen = spiegel ? ausSpiegel(spiegelLeser(spiegel), new Date(), mitWiederholung(fetch)) : mitWiederholung(fetch);
  const { ergebnis, normen: stand, nichtErreichbar } = await pruefeAlles(new Date(), normen, holen, vorher);
  const imWorkflow = process.env.GITHUB_ACTIONS === "true";
  for (const zeile of ausgabe(ergebnis, imWorkflow)) console.log(zeile);

  // Vor den Issues: Scheitert die GitHub-API, hat der nächste Lauf trotzdem den Stand
  const standDatei = wert(argv, "--stand");
  if (standDatei) {
    mkdirSync(dirname(standDatei), { recursive: true });
    writeFileSync(standDatei, schreibeStand(nichtErreichbar));
  }

  if (argv.includes("--normen-schreiben")) {
    writeFileSync(NORMEN_DATEI, normenDatei(mitAktuellenHashes(stand)));
    console.log(`\nHashes nach ${NORMEN_DATEI} geschrieben`);
  }
  if (trocken) return;

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) throw new Error("GITHUB_TOKEN und GITHUB_REPOSITORY fehlen; ohne Issues: --trocken");
  const aktionen = await issuesAbgleichen(githubApi(token), repo, ergebnis.befunde);
  const zeilen = aktionen.map((a) => `${issueTitel(a.befund)}: ${beschreibeAktion(a)}`);
  for (const zeile of ohneBefehle(zeilen, imWorkflow)) console.log(zeile);
}

if (import.meta.main) await main(process.argv.slice(2));
