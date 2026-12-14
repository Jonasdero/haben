import { useState } from "react";
import { jahreAufzaehlung } from "../../lib/jahre.ts";
import { FASTBILL_DATEV_SCRIPT_URL, FASTBILL_YEARS_MARKER } from "../../lib/fastbill-skript.ts";
import { FieldGroup } from "../FieldGroup.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { KonsolenWarnung } from "./KonsolenWarnung.tsx";
import { ScriptCopy } from "./ScriptCopy.tsx";

/**
 * Anfangs abgewählt: das laufende Jahr. In ihm ändert sich meist noch etwas, und ein Stapel bis heute sperrte später den für
 * das ganze Jahr (Überschneidung im Archiv).
 */
export function anfangsAbgewaehlt(years: number[], heute = new Date()): ReadonlySet<number> {
  return new Set(years.filter((year) => year === heute.getFullYear()));
}

/** Welche Jahre angehakt sind und wie man eines umhakt */
export function useJahreFuersSkript(years: number[]) {
  // Nur, was die Person umgehakt hat; sonst gilt die Vorgabe, auch für Jahre, die erst nach dem Abruf in Schritt 2 dazukommen:
  // Der Abschnitt entsteht dabei nicht neu, ein Anfangswert aus dem ersten Rendern hätte das laufende Jahr nie gesehen
  const [choice, setChoice] = useState<ReadonlyMap<number, boolean>>(() => new Map());
  const preset = anfangsAbgewaehlt(years);
  const isChecked = (year: number) => choice.get(year) ?? !preset.has(year);
  const toggle = (year: number, on: boolean) => setChoice((current) => new Map(current).set(year, on));
  return { selected: years.filter(isChecked), isChecked, toggle };
}

/**
 * DATEV-Buchungsstapel aus FastBill per Browser-Skript (#2027), eingeklappt in Schritt 4 des Umzugs: FastBill erzeugt den Stapel
 * nur im angemeldeten Browser und je Zeitraum. Das Skript holt die angehakten Jahre, für die noch kein Stapel im Archiv liegt;
 * die ZIP daraus nimmt „Ins Archiv legen“ darunter. Fehlt kein Jahr, entfällt der Abschnitt.
 */
export function FastbillDatev({ years }: { years: number[] }) {
  const [offen, setOffen] = useState(false);
  const { selected, isChecked, toggle } = useJahreFuersSkript(years);
  if (years.length === 0) return null;
  const scriptYears = async () => {
    if (selected.length === 0) throw new Error("Hake mindestens ein Jahr an.");
    return selected;
  };
  return (
    <EinklappAbschnitt id="fastbill-datev" titel="Buchungsstapel per Skript holen" kurz={`fehlen: ${jahreAufzaehlung(years)}`} offen={offen} onOffen={setOffen}>
      <div className="stack" style={{ gap: 12 }}>
        <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
          <li>In my.fastbill.com anmelden und die Entwicklerwerkzeuge öffnen (F12), dort die Konsole. Welche Seite offen ist, spielt keine Rolle.</li>
          <li>
            „Skript kopieren“, in der Konsole einfügen und mit Enter starten. Fragt der Browser beim ersten Einfügen nach einer Bestätigung, tippe ein, was er
            verlangt (in Chrome, Edge und Brave „allow pasting“).
          </li>
          <li>Die heruntergeladene ZIP-Datei unten mit „Ins Archiv legen“ hochladen.</li>
        </ol>
        <FieldGroup
          label="Jahre fürs Skript"
          className="optionsfelder"
          hint="Ein Jahr, das du in FastBill noch änderst, erst nach dem Abschluss hochladen: Im Archiv lässt es sich nicht mehr ersetzen. Das laufende Jahr ist deshalb anfangs nicht angehakt."
        >
          <div className="optionsfelder-reihe">
            {years.map((year) => (
              <label key={year} className="checkbox">
                <input type="checkbox" checked={isChecked(year)} onChange={(event) => toggle(year, event.target.checked)} />
                {year}
              </label>
            ))}
          </div>
        </FieldGroup>
        <KonsolenWarnung />
        <ScriptCopy url={FASTBILL_DATEV_SCRIPT_URL} marker={FASTBILL_YEARS_MARKER} data={scriptYears} manualLabel="Skript mit den gewählten Jahren" />
      </div>
    </EinklappAbschnitt>
  );
}
