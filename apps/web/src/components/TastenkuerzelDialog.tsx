import { Fragment, useEffect, useId, useState, useSyncExternalStore } from "react";
import { angemeldeteKuerzel, imFeldTasten, type KuerzelAbschnitt, TEXTFELD_GRUPPE, UEBERSICHT_GRUPPE } from "../lib/tastenkuerzel.ts";
import { useTastenkuerzel } from "../lib/use-tastenkuerzel.ts";
import { FormDialog } from "./FormDialog.tsx";
import { Kuerzel } from "./Kuerzel.tsx";

const EREIGNIS = "haben:tastenkuerzel";

/** Öffnet die Übersicht von außen, etwa aus der Schnellsuche; der Fokus kehrt beim Schließen dorthin zurück, wo er vorher stand */
export function zeigeTastenkuerzel() {
  window.dispatchEvent(new Event(EREIGNIS));
}

/**
 * Übersicht der Tastenkürzel (#2453): `?` außerhalb von Eingabefeldern oder „Tastenkürzel anzeigen“ in der Suche öffnet
 * sie. Sie zeigt, was die Bauteile der Seite mit `useTastenkuerzel` angemeldet haben: oben die Kürzel der Seite, dann die
 * der Textfelder, zuletzt die globalen. Der modale Dialog hält den Fokus, `Esc` und „Schließen“ beenden ihn, der Browser
 * gibt den Fokus dem Element zurück, das ihn vorher hatte.
 */
export function TastenkuerzelDialog() {
  const [offen, setOffen] = useState(false);
  const gezeigt = useSyncExternalStore(angemeldeteKuerzel.abonnieren, angemeldeteKuerzel.lesen, angemeldeteKuerzel.aufDemServer);
  useTastenkuerzel(UEBERSICHT_GRUPPE, { zeigen: () => setOffen(true) });

  useEffect(() => {
    const oeffnen = () => setOffen(true);
    window.addEventListener(EREIGNIS, oeffnen);
    return () => window.removeEventListener(EREIGNIS, oeffnen);
  }, []);

  return (
    <FormDialog open={offen} title="Tastenkürzel" onClose={() => setOffen(false)}>
      <KuerzelUebersicht gezeigt={gezeigt} />
    </FormDialog>
  );
}

/** Inhalt der Übersicht; für sich exportiert, damit ein Test das Markup ohne Browser prüft */
export function KuerzelUebersicht({ gezeigt }: { gezeigt: readonly KuerzelAbschnitt[] }) {
  const imFeld = imFeldTasten(gezeigt);
  const mitTextfeld = gezeigt.some((abschnitt) => abschnitt.titel === TEXTFELD_GRUPPE.titel);
  return (
    <form noValidate method="dialog" className="tastenkuerzel">
      {gezeigt.map((abschnitt) => (
        <Abschnitt key={abschnitt.titel} abschnitt={abschnitt} />
      ))}
      {imFeld.length > 0 && (
        <p className="small muted">
          Im Eingabefeld {imFeld.length > 1 ? "wirken" : "wirkt"}
          {mitTextfeld && " außer fett, kursiv und unterstrichen"} nur{" "}
          {imFeld.map((tasten, index) => (
            <Fragment key={tasten.join("+")}>
              {index > 0 && " und "}
              <Kuerzel tasten={tasten} />
            </Fragment>
          ))}
          .
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn">
          Schließen
        </button>
      </div>
    </form>
  );
}

function Abschnitt({ abschnitt }: { abschnitt: KuerzelAbschnitt }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{abschnitt.titel}</h3>
      <dl>
        {abschnitt.kuerzel.map((kuerzel) => (
          <div key={kuerzel.text}>
            <dt>
              {kuerzel.tasten.map((tasten, index) => (
                <Fragment key={tasten.join("+")}>
                  {index > 0 && " oder "}
                  <Kuerzel tasten={tasten} />
                </Fragment>
              ))}
            </dt>
            <dd>{kuerzel.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
