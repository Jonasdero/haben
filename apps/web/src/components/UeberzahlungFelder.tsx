import { formatEuro, UEBERZAHLUNG } from "@haben/core";
import { formatDate } from "../lib/format.ts";
import type { OffeneUeberzahlung } from "../server/modules/bank/index.ts";
import { Field } from "./Field.tsx";

/** Eintrag unter „Buchen als“: Beim Eingang die Überzahlung selbst, beim Ausgang ihre Rückzahlung */
export const ueberzahlungOption = (ausgabe: boolean) => ({ value: "ueberzahlung", label: ausgabe ? UEBERZAHLUNG.ausgang : UEBERZAHLUNG.eingang }) as const;

/**
 * Vorbelegung der Rückzahlung: die älteste Überzahlung derselben Gegenpartei, deren offener Rest genau dem Ausgang
 * entspricht, sonst die älteste derselben Gegenpartei, sonst die älteste überhaupt
 */
export function ueberzahlungFuer(ueberzahlungen: readonly OffeneUeberzahlung[], tx: { amount: number; counterpartyName: string }): string {
  const gleich = ueberzahlungen.filter((u) => u.gegenpartei === tx.counterpartyName);
  return (gleich.find((u) => u.offen === -tx.amount) ?? gleich[0] ?? ueberzahlungen[0])?.id ?? "";
}

export function UeberzahlungFelder({
  ausgabe,
  ueberzahlungen,
  value,
  onChange,
}: {
  ausgabe: boolean;
  ueberzahlungen: readonly OffeneUeberzahlung[];
  value: string;
  onChange: (id: string) => void;
}) {
  if (!ausgabe) {
    return (
      <span className="small muted">
        Erfolgsneutral: Bank an Verrechnungskonto (durchlaufende Posten), ohne Umsatzsteuer. Gehört der Eingang zu einer Rechnung, ordne zuerst die Rechnung zu;
        der Rest bleibt offen.
      </span>
    );
  }
  if (ueberzahlungen.length === 0) return <span className="small">Keine offene Überzahlung: Ordne zuerst den Eingang des Kunden als Überzahlung zu.</span>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <Field label="Überzahlung">
        {(control) => (
          <select {...control} value={value} onChange={(e) => onChange(e.target.value)}>
            {ueberzahlungen.map((u) => (
              <option key={u.id} value={u.id}>
                {u.gegenpartei || "Ohne Gegenpartei"} · {formatDate(u.datum)} · offen {formatEuro(u.offen)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <span className="small muted">Erfolgsneutral: Verrechnungskonto (durchlaufende Posten) an Bank, höchstens bis zum offenen Rest der Überzahlung.</span>
    </div>
  );
}
