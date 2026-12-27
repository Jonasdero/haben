import type { BankCsvMapping } from "@haben/import/bank-zuordnung";
import { vorzeichenZaehlt } from "./bank-csv-zuordnung-start.ts";
import { NewTabLink } from "./NewTabLink.tsx";

/** Text der Warnung zu „Soll/Haben-Kennzeichen“; das Feld „Richtung“ nennt ihn als Beschreibung */
export const KENNZEICHEN_ID = "csv-zuordnung-kennzeichen";
const HAKEN_ID = "csv-zuordnung-haken-herkunft";

const DOKU = "https://haben.app/bank-spaltenzuordnung.html";

/**
 * „Vorzeichen umkehren“ und die Hinweise dazu (#521). Den Haken gibt es nur, solange das Vorzeichen am Betrag die Richtung
 * angibt. Die Live-Region darunter sagt an, was eine Änderung an einem anderen Feld bewirkt: Der gesetzte Haken
 * entfällt, er kommt nach dem Wechsel des Kontos noch vom vorigen, oder Richtung und Vorzeichen weichen von der Zuordnung
 * am Konto ab. Der Satz zur Herkunft bittet nicht um die Prüfung der Vorschau, wenn eine Warnung es schon tut. Die Warnung zu einer Spalte, die wohl
 * die Richtung nennt (`unassignedDirection`), steht meist schon beim Öffnen da und wird dann nicht angesagt; sie hängt
 * deshalb auch per `describedBy` am Feld „Richtung“.
 */
export function VorzeichenFeld({
  mapping,
  geaendert,
  entfallen,
  vomVorigenKonto,
  offen,
  onInvertSign,
}: {
  mapping: BankCsvMapping;
  /** Richtung oder Vorzeichen sind anders als in der gespeicherten Zuordnung für diese Kopfzeile */
  geaendert: boolean;
  /** Der Haken war gesetzt und entfällt durch eine zugeordnete Spalte */
  entfallen: boolean;
  /** Der Haken kommt noch aus der Zuordnung des vorigen Kontos (hakenVomVorigenKonto) */
  vomVorigenKonto: boolean;
  /** Name der Spalte, die wohl die Richtung nennt und die man selbst zuordnen muss */
  offen: string | null;
  onInvertSign: (invertSign: boolean) => void;
}) {
  return (
    <>
      {vorzeichenZaehlt(mapping) && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={mapping.invertSign ?? false}
              onChange={(e) => onInvertSign(e.target.checked)}
              aria-describedby={vomVorigenKonto ? `${HAKEN_ID} csv-zuordnung-vorzeichen-hint` : "csv-zuordnung-vorzeichen-hint"}
            />
            Vorzeichen umkehren
          </label>
          <span id="csv-zuordnung-vorzeichen-hint" className="field-hint">
            Wenn Ausgänge in der Datei ohne Minus stehen und Eingänge mit, wie bei manchen Kreditkarten.
          </span>
        </div>
      )}
      <div className="field-hint stack" aria-live="polite">
        {entfallen && <span>„Vorzeichen umkehren“ entfällt: Eine zugeordnete Spalte sagt schon, was ein Ausgang ist.</span>}
        {vomVorigenKonto && (
          <span id={HAKEN_ID}>
            {`„Vorzeichen umkehren“ kommt noch aus der Zuordnung des vorigen Kontos.${offen || geaendert ? "" : " Prüfe in der Vorschau, ob Ausgänge ein Minus tragen."}`}
          </span>
        )}
        {offen && (
          <div className="banner">
            <span style={{ position: "relative" }}>
              <span id={KENNZEICHEN_ID}>
                {`Prüfe die Vorschau: Ohne Richtung können Ausgänge als Eingänge ankommen. Ist die Datei ein Kontoauszug der Bank, wähle „${offen}“ als Richtung; „S“ (Soll) steht dort üblicherweise für einen Ausgang. In einem DATEV-Buchungsstapel kann „S“ auch ein Eingang sein: Importiere dann lieber den Kontoauszug.`}
              </span>{" "}
              <NewTabLink href={`${DOKU}#richtung-und-vorzeichen`}>Richtung und Vorzeichen</NewTabLink>
            </span>
          </div>
        )}
        {geaendert && (
          <div className="banner">
            {/* relative hält den unsichtbaren Zusatz des Links im Dialog, sonst rollt er am schmalen Handy seitlich */}
            <span style={{ position: "relative" }}>
              Richtung oder Vorzeichen sind anders als beim letzten Import in dieses Konto. Prüfe die Vorschau: Ausgänge brauchen ein Minus. Fehlt es, stell die
              Einstellung wieder zurück. Schon importierte Umsätze ändert Haben nicht: Enthält die Datei sie noch einmal, stehen sie danach doppelt da, als
              Eingang und als Ausgang. <NewTabLink href={`${DOKU}#mit-falschem-vorzeichen-importiert`}>Mit falschem Vorzeichen importiert?</NewTabLink>
            </span>
          </div>
        )}
      </div>
    </>
  );
}

/** Allgemeiner Hinweis zu Dubletten nach einer Änderung an der gespeicherten Zuordnung; `vorzeichen`: Die Warnung dazu steht auch da */
export function DublettenHinweis({ vorzeichen }: { vorzeichen: boolean }) {
  return (
    <div className="banner banner-info">
      {vorzeichen
        ? "Außer Richtung oder Vorzeichen ist noch etwas geändert: Schon importierte Umsätze erkennt Haben dann nicht mehr als Dubletten, auch wenn du das Vorzeichen zurückstellst."
        : "Geändert gegenüber der gespeicherten Zuordnung: Umsätze, die schon importiert sind, erkennt Haben dann nicht mehr als Dubletten."}
    </div>
  );
}
