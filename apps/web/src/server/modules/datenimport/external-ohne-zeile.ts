import { kontenOhneEuerZeile, type Kontenrahmen } from "@haben/core";
import type { Tx } from "../../db/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { ExternalImportError } from "./external-validation.ts";

/** So viele Funde nennt die Meldung, der Rest steht als Anzahl dahinter */
const HOECHSTENS = 10;

/**
 * Im Einzelunternehmen und in der GbR muss jedes Erfolgskonto eine Zeile der EÜR haben, wie bei der freien Buchung (#2650):
 * Sonst fiele die Buchung aus der EÜR, die Haben an ELSTER sendet. Geprüft werden die neuen Buchungen des Pakets; was schon
 * übernommen ist, nennt der Abgleich (auswertungen/abgleich-ohne-zeile.ts). Bei GmbH und UG zählt die Übersicht nach
 * Zahlung solche Konten nach der Kontoart.
 */
export async function ohneEuerZeileAblehnen(
  tx: Tx,
  kontenrahmen: Kontenrahmen,
  entries: readonly { kind: string; externalId: string; lines?: readonly { account: string }[] }[],
): Promise<void> {
  const eigene = await loadOwnAccountParents(kontenrahmen, tx);
  const funde = entries.flatMap((e) =>
    e.kind === "journal" && e.lines
      ? kontenOhneEuerZeile(kontenrahmen, e.lines, eigene).map((konto) => `Konto ${konto} hat keine Zeile in der EÜR (Quellbuchung ${e.externalId})`)
      : [],
  );
  if (funde.length === 0) return;
  const weitere = funde.length > HOECHSTENS ? `, dazu ${funde.length - HOECHSTENS} weitere` : "";
  const folge = funde.length === 1 ? "fiele die Buchung" : "fielen die Buchungen";
  throw new ExternalImportError(
    `${funde.slice(0, HOECHSTENS).join(". ")}${weitere}. Im Einzelunternehmen und in der GbR ${folge} aus der EÜR; die Quelle bucht sie auf ein Konto mit Zeile um.`,
  );
}
