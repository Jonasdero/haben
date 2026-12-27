/*
 * Welches Project (Board) die Automatik bewegt und wohin ihre Antworten verlinken: `board` und `uebernehmen` in
 * .github/werkbank.json, derselben Datei wie für die Werkbank. Die Variable BOARD_NUMMER (Settings → Secrets and
 * variables → Actions → Variables) geht vor, für eine Übergangszeit.
 */

import werkbank from "../../.github/werkbank.json" with { type: "json" };

const einstellungen: { board?: { owner: string; nummer: number } | null; uebernehmen?: string | null } = werkbank;
const HABEN = "Speicherstadt/haben";

function boardAusDatei() {
  if (!einstellungen.board) throw new Error("In .github/werkbank.json fehlt „board“ mit Inhaber und Nummer.");
  return einstellungen.board;
}

export function boardInhaber(): string {
  return boardAusDatei().owner;
}

/** Speicherstadt und 3 sind das Board von Haben (zieht es um, hier mitziehen): Ein Fork, der die Datei unverändert übernommen hat, bricht ab, statt Karten auf das Board von Haben zu schreiben */
export function boardNummer(): number {
  const { owner, nummer } = boardAusDatei();
  const variable = process.env.BOARD_NUMMER?.trim();
  const repo = process.env.GITHUB_REPOSITORY ?? HABEN;
  if (!variable && repo !== HABEN && owner === "Speicherstadt" && nummer === 3) {
    throw new Error(`In ${repo} nennt weder .github/werkbank.json noch die Variable BOARD_NUMMER das eigene Board.`);
  }
  const wert = variable || String(nummer);
  if (!/^[1-9]\d*$/.test(wert)) throw new Error(`BOARD_NUMMER bzw. „board.nummer“ ist keine Nummer eines Projects: „${wert}“`);
  return Number(wert);
}

export function boardLink(): string {
  return `[Board](https://github.com/orgs/${boardInhaber()}/projects/${boardNummer()})`;
}

export function anleitungsLink(): string {
  return einstellungen.uebernehmen ? `[Etwas übernehmen](${einstellungen.uebernehmen})` : "„Etwas übernehmen“ in docs/mitwirken.md";
}
