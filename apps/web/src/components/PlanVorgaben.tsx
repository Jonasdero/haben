import { parsePercent, type BasisPoints, type PlanVorgaben as Vorgaben } from "@haben/core";
import { useRef, useState } from "react";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";

/*
 * Vorgaben für einen neuen Plan (#1611): Regler und Verteilung. Beide stehen in der Adresse, der Server rechnet den Vorschlag neu.
 */

/** Dieselben Grenzen wie beim Speichern: −100 % bis +1.000 % */
export function reglerEingabe(text: string): { regler: BasisPoints; fehler: string | null } {
  const regler = text.trim() === "" ? 0 : parsePercent(text.replace(/^\s*\+/, ""), { negative: true });
  return regler === null || regler < -10_000 || regler > 100_000
    ? { regler: 0, fehler: "Trag Prozent von −100 bis 1000 ein, etwa 5 oder −10." }
    : { regler, fehler: null };
}

/** „5“, „−2,5“, ohne Prozentzeichen */
export const prozentText = (regler: BasisPoints) =>
  String(regler / 100)
    .replace(".", ",")
    .replace("-", "−");

/**
 * Der getippte Regler. Er gilt erst nach `uebernehmen` (mit Enter und, wenn er stimmt, beim Verlassen, nicht bei jeder Ziffer): Jede
 * Änderung rechnet den Vorschlag neu. Bis dahin ist `gilt` falsch. `regler` gehört zum gezeigten Vorschlag, `adresse` ist ihm voraus,
 * solange der neue lädt. `onTippen` meldet jede Änderung am Text.
 */
export function useReglerEingabe(
  { regler, adresse }: { regler: BasisPoints; adresse: BasisPoints },
  onChange: (regler: BasisPoints) => void,
  onTippen: () => void,
) {
  const [text, setText] = useState(prozentText(regler));
  /** Übernommen, aber noch nicht in der Adresse, solange der neue Vorschlag lädt */
  const [unterwegs, setUnterwegs] = useState<{ regler: BasisPoints; text: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [stand, setStand] = useState(regler);
  // Neuer Regler aus der Adresse, auch über „Zurück“: angleichen, ohne das Feld neu aufzubauen. Was inzwischen neu getippt ist, bleibt
  if (stand !== regler) {
    setStand(regler);
    setUnterwegs(null);
    if (unterwegs?.regler !== regler || unterwegs.text === text) {
      setText(prozentText(regler));
      setFehler(null);
    }
  }
  // „Zurück“, während der neue Vorschlag lädt: `regler` ändert sich dann nie
  const [ziel, setZiel] = useState(adresse);
  if (ziel !== adresse) {
    setZiel(adresse);
    if (unterwegs && unterwegs.regler !== adresse) {
      setUnterwegs(adresse === regler ? null : { regler: adresse, text: prozentText(adresse) });
      setText(prozentText(adresse));
      setFehler(null);
    }
  }
  const eingabe = reglerEingabe(text);
  const uebernehmen = () => {
    setFehler(eingabe.fehler);
    const zurueck = eingabe.regler === regler;
    if (eingabe.fehler || (zurueck && !unterwegs)) return;
    setUnterwegs(zurueck ? null : { regler: eingabe.regler, text });
    onChange(eingabe.regler);
  };
  // Rot wird das Feld erst, wenn eine Aktion daran scheitert (DESIGN.md, Gesperrte Knöpfe)
  const verlassen = () => {
    if (!eingabe.fehler) uebernehmen();
  };
  const feld = useRef<HTMLInputElement>(null);
  /** Vor dem Anlegen: Eine ungültige Eingabe zeigt ihren Fehler und bekommt den Fokus (DESIGN.md, Gesperrte Knöpfe) */
  const pruefen = () => {
    if (!eingabe.fehler) return true;
    setFehler(eingabe.fehler);
    feld.current?.focus();
    return false;
  };
  const tippen = (neu: string) => {
    setText(neu);
    onTippen();
  };
  // Der Fehler verschwindet, sobald die Angabe stimmt, nicht erst beim Verlassen
  return { text, setText: tippen, fehler: eingabe.fehler && fehler, uebernehmen, verlassen, pruefen, feld, gilt: !eingabe.fehler && eingabe.regler === regler };
}

const VERTEILUNGEN = [
  { value: "saisonal", label: "Wie bisher gebucht" },
  { value: "gleichmaessig", label: "Gleichmäßig" },
] satisfies { value: Vorgaben["verteilung"]; label: string }[];

interface PlanVorgabenProps {
  eingabe: ReturnType<typeof useReglerEingabe>;
  verteilung: Vorgaben["verteilung"];
  onVerteilung: (verteilung: Vorgaben["verteilung"]) => void;
}

export function PlanVorgaben({ eingabe, verteilung, onVerteilung }: PlanVorgabenProps) {
  return (
    <div className="form-row plan-vorgaben">
      <Field
        label="Veränderung in %"
        hint="Gilt für alles Geschätzte und Übernommene, nicht für Dauerbelege, wiederkehrende Rechnungen, Abschreibungen und Zinsen, die weiterlaufen"
        error={eingabe.fehler}
        announceError
      >
        {(control) => (
          <input
            {...control}
            ref={eingabe.feld}
            inputMode="text"
            autoComplete="off"
            value={eingabe.text}
            onChange={(e) => eingabe.setText(e.target.value)}
            onBlur={eingabe.verlassen}
            onKeyDown={(e) => e.key === "Enter" && eingabe.uebernehmen()}
          />
        )}
      </Field>
      <Field label="Verteilung auf die Monate">
        {(control) => <Select {...control} value={verteilung} options={VERTEILUNGEN} onChange={(neu) => onVerteilung(neu as Vorgaben["verteilung"])} />}
      </Field>
    </div>
  );
}
