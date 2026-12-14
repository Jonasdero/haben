import { useId } from "react";
import { FieldGroup } from "./FieldGroup.tsx";

/**
 * Schalter im Formular, der zwischen wenigen Arten mit eigenen Feldern wechselt (Art der Nachricht ans Finanzamt, der
 * Buchung in der manuellen Buchung): Optionsfelder mit sichtbarem Feldnamen, nebeneinander, am Handy umbrechend
 * (DESIGN.md › Felder, #2112). Mehr Arten oder eine wachsende Liste, etwa die bisherige Buchhaltung im Umzug, wählt eine
 * Auswahl (`Field` mit `Select`, Grenze in DESIGN.md). Chips bleiben den Filtern über Listen. describedBy nennt einen
 * Satz zur gewählten Art.
 */
export function Optionsfelder<T extends string>({
  label,
  options,
  value,
  onChange,
  describedBy,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  describedBy?: string | undefined;
}) {
  const name = useId();
  return (
    <FieldGroup label={label} className="optionsfelder" describedBy={describedBy}>
      <div className="optionsfelder-reihe">
        {options.map((option) => (
          <label key={option.value} className="checkbox">
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </FieldGroup>
  );
}
