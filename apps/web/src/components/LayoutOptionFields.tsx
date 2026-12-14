import { eingebautesLayout, type LetterheadDesign, optionenZurWahl } from "@haben/core";
import { FieldGroup } from "./FieldGroup.tsx";
import { Segmented } from "./Segmented.tsx";

/**
 * Optionen eines eingebauten Layouts (layout-katalog.ts), etwa wo der Fuß steht. Ein Wert, den eine frühere Option
 * ausschließt, ist ausgegraut; das Blatt setzt dann den ersten erlaubten, und der ist gedrückt.
 */
export function LayoutOptionFields({
  layoutId,
  design,
  onChange,
  disabled,
}: {
  layoutId: string;
  design: LetterheadDesign;
  /** Die Wahl für dieses Layout, aufgelöst; die anderer Layouts bleibt */
  onChange: (layoutOptions: LetterheadDesign["layoutOptions"]) => void;
  disabled?: boolean;
}) {
  const layout = eingebautesLayout(layoutId);
  if (!layout) return null;
  const gewaehlt = design.layoutOptions[layoutId] ?? {};
  const optionen = optionenZurWahl(layout, gewaehlt);
  return (
    <>
      {optionen.map((option) => (
        <FieldGroup key={option.id} label={option.name}>
          <Segmented
            label={`${option.name} (${layout.name})`}
            options={option.werte.map((wert) => ({ value: wert.id, label: wert.name, name: wert.name }))}
            value={option.wert}
            disabled={disabled}
            disabledValues={option.werte.filter((wert) => !wert.erlaubt).map((wert) => wert.id)}
            // Die Wahl, nicht das Aufgelöste: Ein gesperrter Wert bleibt gespeichert und gilt wieder, sobald die Sperre fällt
            onChange={(wert) => onChange({ ...design.layoutOptions, [layoutId]: { ...gewaehlt, [option.id]: wert } })}
          />
        </FieldGroup>
      ))}
    </>
  );
}
