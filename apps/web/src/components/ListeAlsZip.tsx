import { LISTEN_ZIP_GRENZE } from "../lib/listen-zip.ts";

/**
 * „Als ZIP herunterladen (14)“ neben dem Zähler einer Liste (#4059): packt genau die Einträge des Filters. Ohne Einträge
 * fehlt der Knopf, über der Grenze steht dort, was zu tun ist.
 */
export function ListeAlsZip({ adresse, anzahl, art }: { adresse: string; anzahl: number; art: "Rechnungen" | "Belege" }) {
  if (anzahl === 0) return null;
  if (anzahl > LISTEN_ZIP_GRENZE) {
    return (
      <p className="filter-zip">
        ZIP bis {LISTEN_ZIP_GRENZE} {art}: Zeitraum verkleinern
      </p>
    );
  }
  return (
    <a className="btn btn-sm filter-zip" href={adresse} download>
      Als ZIP herunterladen ({anzahl})
    </a>
  );
}
