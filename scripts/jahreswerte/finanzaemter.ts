/*
 * Finanzamtsliste: Haben erkennt das Finanzamt aus der Steuernummer (packages/core/src/steuernummer.ts) mit
 * packages/core/src/finanzaemter.json, einem Auszug aus „Finanzamtsdaten.xlsx“ von ELSTER (scripts/finanzaemter/).
 * Finanzämter werden zusammengelegt, umbenannt oder bekommen neue Nummern; ELSTER erzeugt die Datei dann neu (am
 * 12.12.2026: Daten vom 01.09.2026, rund 57 KB). Die Prüfung lädt sie, liest sie wie auszug.ts und vergleicht die
 * Finanzämter mit der Datei im Repo. Ein anderer Stand ohne geänderte Finanzämter ist kein Befund.
 */
import { FINANZAMTSDATEN_URL, type Finanzamtsliste, leseFinanzamtsliste } from "../finanzaemter/liste.ts";
import { abrufen, befund, beschreibe, type Ergebnis, type Holen, LEER, SKILL_JAHRESWERTE, warnung } from "./abruf.ts";

type Eintrag = [nummer: string, name: string];

export interface Aenderungen {
  neu: Eintrag[];
  entfallen: Eintrag[];
  umbenannt: [nummer: string, bisher: string, jetzt: string][];
}

/** Was sich zwischen der Liste in Haben und der aktuellen geändert hat, je Art nach Nummer sortiert */
export function vergleicheFinanzaemter(hinterlegt: Record<string, string>, aktuell: Record<string, string>): Aenderungen {
  const sortiert = (liste: Record<string, string>) => Object.entries(liste).sort(([a], [b]) => a.localeCompare(b));
  return {
    neu: sortiert(aktuell).filter(([nummer]) => !Object.hasOwn(hinterlegt, nummer)),
    entfallen: sortiert(hinterlegt).filter(([nummer]) => !Object.hasOwn(aktuell, nummer)),
    umbenannt: sortiert(aktuell).flatMap(([nummer, name]): Aenderungen["umbenannt"] => {
      const bisher = Object.hasOwn(hinterlegt, nummer) ? hinterlegt[nummer] : undefined;
      return bisher !== undefined && bisher !== name ? [[nummer, bisher, name]] : [];
    }),
  };
}

export async function pruefeFinanzaemter(hinterlegt: Finanzamtsliste, holen: Holen): Promise<Ergebnis> {
  const a = await abrufen(holen, FINANZAMTSDATEN_URL);
  if (a.art === "fehler" || a.status !== 200) return warnung(`Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht erreichbar (${beschreibe(a)})`);
  const gelesen = lesen(a.inhalt);
  if ("fehler" in gelesen) return warnung(`Finanzamtsliste: ${FINANZAMTSDATEN_URL} nicht lesbar (${gelesen.fehler})`);
  const aenderungen = vergleicheFinanzaemter(hinterlegt.finanzaemter, gelesen.finanzaemter);
  const anzahl = aenderungen.neu.length + aenderungen.entfallen.length + aenderungen.umbenannt.length;
  return anzahl === 0 ? LEER : befund(geaendert(hinterlegt.stand, gelesen.stand, anzahl, aenderungen));
}

function lesen(xlsx: Uint8Array): Finanzamtsliste | { fehler: string } {
  try {
    return leseFinanzamtsliste(xlsx);
  } catch (e) {
    return { fehler: e instanceof Error ? e.message : String(e) };
  }
}

const abschnitt = (ueberschrift: string, zeilen: readonly string[]) =>
  zeilen.length === 0 ? [] : [`**${ueberschrift}:**`, "", ...zeilen.map((z) => `- ${z}`), ""];

const geaendert = (bisher: string, stand: string, anzahl: number, { neu, entfallen, umbenannt }: Aenderungen) => ({
  schluessel: "finanzaemter",
  titel: `Finanzamtsliste: ${anzahl === 1 ? "1 Finanzamt" : `${anzahl} Finanzämter`} geändert (Stand ${stand})`,
  text: [
    `Die Finanzamtsliste von ELSTER (Stand ${stand}) weicht von \`packages/core/src/finanzaemter.json\` (Stand ${bisher}) ab: ${FINANZAMTSDATEN_URL}`,
    "",
    ...abschnitt(
      "Neu",
      neu.map(([nummer, name]) => `${nummer} ${name}`),
    ),
    ...abschnitt(
      "Entfallen",
      entfallen.map(([nummer, name]) => `${nummer} ${name}`),
    ),
    ...abschnitt(
      "Umbenannt",
      umbenannt.map(([nummer, alt, jetzt]) => `${nummer} ${alt} → ${jetzt}`),
    ),
    "Haben nennt das Finanzamt aus der Steuernummer nach dieser Liste und nimmt eine neu eingegebene Steuernummer eines Finanzamts, das darin fehlt, nicht an (`packages/core/src/steuernummer.ts`).",
    "",
    `Zu tun: \`finanzaemter.json\` mit \`scripts/finanzaemter/auszug.ts\` neu erzeugen und die Tests der Steuernummer laufen lassen. Schritte in [Skill jahreswerte, „Finanzamtsliste“](${SKILL_JAHRESWERTE}#finanzamtsliste).`,
  ].join("\n"),
});
