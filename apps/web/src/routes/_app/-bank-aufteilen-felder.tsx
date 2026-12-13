import { formatDecimal } from "@haben/core";
import { DarlehenFelder, type DarlehenOptionen } from "../../components/DarlehenFelder.tsx";
import { Field } from "../../components/Field.tsx";
import { KategorieFelder, type KategorieOptionen } from "../../components/KategorieFelder.tsx";
import { SteuerFelder, type SteuerOptionen } from "../../components/SteuerFelder.tsx";
import { DARLEHEN_OPTION, type Data, KATEGORIE_OPTION, STEUER_OPTION, itemLabel } from "./-bank-daten.ts";
import type { SplitRow, SplitTarget } from "./-bank-aufteilen.tsx";

export const signed = (cents: number) => `${cents < 0 ? "-" : ""}${formatDecimal(Math.abs(cents))}`;

export function SplitTargetField({
  index,
  target,
  candidates,
  directKinds,
  error,
  onChange,
}: {
  index: number;
  target: string;
  candidates: SplitTarget[];
  directKinds: Data["directKinds"];
  error: string | undefined;
  onChange: (value: string, item?: SplitTarget) => void;
}) {
  return (
    <Field label={`Teil ${index + 1}`} error={error}>
      {(control) => (
        <select
          {...control}
          value={target}
          onChange={(event) => {
            const value = event.target.value;
            onChange(
              value,
              candidates.find((candidate) => `${candidate.type}:${candidate.id}` === value),
            );
          }}
        >
          <option value="">Bitte wählen</option>
          <optgroup label="Rechnungen, Belege und Voranmeldungen">
            {candidates.map((candidate) => (
              <option key={`${candidate.type}:${candidate.id}`} value={`${candidate.type}:${candidate.id}`}>
                {itemLabel(candidate)} · {candidate.partyName} · offen {signed(candidate.open)} €
              </option>
            ))}
          </optgroup>
          {/* Die Aufladung bleibt eine Einzelbuchung und ist kein Teil einer Aufteilung (#1356). */}
          <optgroup label="Direkt buchen">
            {[...directKinds, KATEGORIE_OPTION, STEUER_OPTION, DARLEHEN_OPTION].map((kind) => (
              <option key={kind.value} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </optgroup>
        </select>
      )}
    </Field>
  );
}

/** Weitere Angaben eines Teils je nach Ziel: Steuerart und Jahr, Darlehen oder Kategorie; über die ganze Breite der Zeile */
export function ZielFelder({
  row,
  amount,
  optionen,
  buchungstag,
  error,
  update,
}: {
  row: SplitRow;
  amount: number | null;
  optionen: { steuer: SteuerOptionen; darlehen: DarlehenOptionen; kategorie: KategorieOptionen };
  buchungstag: string;
  error: (feld: string) => string | undefined;
  update: (patch: Partial<SplitRow>) => void;
}) {
  if (row.target === "steuer")
    return (
      <div style={{ gridColumn: "1 / -1" }}>
        <SteuerFelder options={optionen.steuer} value={row.steuer} onChange={(steuer) => update({ steuer })} jahrFehler={error("jahr")} />
      </div>
    );
  if (row.target === "darlehen")
    return (
      <div style={{ gridColumn: "1 / -1" }}>
        <DarlehenFelder options={optionen.darlehen} value={row.darlehen} onChange={(darlehen) => update({ darlehen })} />
      </div>
    );
  if (row.target === "kategorie")
    return (
      <div style={{ gridColumn: "1 / -1" }}>
        <KategorieFelder
          options={optionen.kategorie}
          value={row.kategorie}
          amount={amount}
          buchungstag={buchungstag}
          befreiungFehler={error("befreiung")}
          leistungsdatumFehler={error("leistungstag")}
          hilfsumsatzFehler={error("hilfsumsatz")}
          vollzahlungFehler={error("vollzahlung")}
          onChange={(kategorie) => update({ kategorie })}
        />
      </div>
    );
  return null;
}
