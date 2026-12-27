import { ownAccounts } from "./accounts.ts";
import { openItems } from "./offene-posten.ts";
import { vorschlagsverteilung } from "./vorschlaege-verteilen.ts";

/** Lädt beim ersten Aufruf und gibt danach dasselbe Ergebnis zurück */
function einmal<T>(laden: () => Promise<T>): () => Promise<T> {
  // let: das Ergebnis des ersten Aufrufs, für alle weiteren
  let ergebnis: Promise<T> | undefined;
  return () => (ergebnis ??= laden());
}

/**
 * Offene Posten, eigene Konten und die Verteilung der Posten auf die Umsätze, für einen Aufruf der Bankseite (#4129): Liste und
 * Details brauchen dieselben, geladen werden sie beim ersten Bedarf und nur einmal.
 *
 * Die Verteilung fragt zuerst die Liste, danach die Details, nie beide zugleich: Ein als privat gekennzeichneter Umsatz oder
 * einer auf einem ausgeschlossenen Konto hat nur in den Details Vorschläge und nähme sonst einem Umsatz der Liste den Posten
 * weg. Aus demselben Grund gibt es je Aufruf nur die Details eines Umsatzes. Was die Liste schon verteilt hat, ändert an den
 * Details nichts, denn zu jedem gefragten Betrag sind alle offenen Umsätze dabei.
 */
export function postenJeAufruf() {
  const posten = einmal(openItems);
  const konten = einmal(ownAccounts);
  const verteilung = einmal(async () => vorschlagsverteilung(await posten(), await konten()));
  return { posten, konten, verteilung };
}
