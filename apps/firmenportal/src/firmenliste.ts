import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { anfuehrungszeichenUm, parsePortalFirmen, type PortalFirma } from "@haben/core";
import type { PortalConfig } from "./env.ts";
import { type LogoDatei, ladeLogos } from "./logos.ts";

/*
 * Firmenliste aus PORTAL_FIRMEN_FILE (#1284): eine Firma je Zeile, sonst wie PORTAL_FIRMEN. Das Firmenportal liest die Datei
 * regelmäßig (main.ts) und übernimmt eine Änderung ohne Neustart. Gelesen statt beobachtet: Meldungen des Dateisystems
 * (inotify) kommen auf Netzlaufwerken und bei Docker Desktop nicht zuverlässig im Container an.
 */

type Geprueft = { firmen: PortalFirma[] } | { fehler: string };

/** Was beim letzten Lesen in der Datei stand; mit `fehler` war sie nicht lesbar */
export interface Gelesen {
  text: string;
  fehler?: string;
}

const nichtLesbar = (fehler: unknown): Gelesen => ({
  text: "",
  fehler: `nicht lesbar (${(fehler as NodeJS.ErrnoException).code ?? "unbekannter Fehler"})`,
});

/** Beim Start; danach liest `pruefen`, ohne das Firmenportal anzuhalten, wenn etwa ein Netzlaufwerk hängt */
export function dateiLesen(pfad: string): Gelesen {
  try {
    return { text: readFileSync(pfad, "utf8") };
  } catch (fehler) {
    return nichtLesbar(fehler);
  }
}

/** Eine leere Datei ist ein Fehler: So sieht sie auch aus, während jemand sie gerade neu schreibt */
export function dateiPruefen({ text, fehler }: Gelesen, logos: string | undefined): Geprueft {
  if (fehler) return { fehler };
  const inAnfuehrungszeichen = anfuehrungszeichenUm(text);
  if (inAnfuehrungszeichen) return inAnfuehrungszeichen;
  const ergebnis = parsePortalFirmen(text.replaceAll("\n", ";"));
  if ("fehler" in ergebnis) return ergebnis;
  if (ergebnis.firmen.length === 0) return { fehler: "enthält keine Firma" };
  if (!logos && ergebnis.firmen.some((f) => f.logo)) return { fehler: "nennt Logos, aber PORTAL_LOGOS fehlt" };
  return ergebnis;
}

/** Die Firmen, die gerade gelten, mit ihren Logos */
export interface Firmenstand {
  firmen: PortalFirma[];
  logos: ReadonlyMap<string, LogoDatei>;
}

/**
 * Der aktuelle Stand und `pruefen`, das eine geänderte Datei übernimmt. Ist sie fehlerhaft, bleibt der Stand, und der
 * Fehler steht einmal im Log, nicht bei jedem Lesen. Ohne Datei tut `pruefen` nichts. Der nächste Lauf darf erst nach dem
 * letzten beginnen (main.ts), sonst überschriebe ein langsamer den neueren Stand.
 */
export async function firmenliste({ firmen, logos: verzeichnis, firmenDatei }: PortalConfig, melden: (text: string) => void) {
  // let: wechselt mit jeder gültigen Änderung der Datei
  let stand: Firmenstand = { firmen, logos: await ladeLogos(verzeichnis, firmen, melden) };
  // let: was zuletzt in der Datei stand, auch wenn es fehlerhaft war
  let zuletzt = firmenDatei?.gelesen;
  const pruefen = async () => {
    if (!firmenDatei) return;
    const { pfad } = firmenDatei;
    const gelesen = await readFile(pfad, "utf8").then((text): Gelesen => ({ text }), nichtLesbar);
    if (gelesen.text === zuletzt?.text && gelesen.fehler === zuletzt.fehler) return;
    zuletzt = gelesen;
    const ergebnis = dateiPruefen(gelesen, verzeichnis);
    if ("fehler" in ergebnis) {
      melden(`Firmenportal: ${pfad}: ${ergebnis.fehler}. Es gilt weiter die letzte gültige Liste (${stand.firmen.length} Firmen).`);
      return;
    }
    const logos = await ladeLogos(verzeichnis, ergebnis.firmen, melden);
    stand = { firmen: ergebnis.firmen, logos };
    melden(`Firmenportal: ${pfad} neu gelesen: ${ergebnis.firmen.length} Firmen, ${logos.size} Logos`);
  };
  return { stand: () => stand, pruefen };
}
