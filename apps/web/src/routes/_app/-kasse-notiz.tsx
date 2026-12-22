import { cashBookingLabel, type Rechtsform } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import type { Mode } from "./-kasse-hinweis.ts";

const beispiel = (kind: Mode, rechtsform: Rechtsform) => {
  if (kind === "einnahme") return "z. B. Weihnachtsmarkt 28.11., Tagessumme";
  return kind === "rechnung" ? "Rechnungsnummer und Kunde" : cashBookingLabel(kind, rechtsform);
};

/** Text einer Kassenbuchung; ohne Rechnung ist er als Notiz der Nachweis und Pflicht. Mit der Pflicht wechselt auch der `key` am Aufruf. */
export function NotizFeld({ kind, rechtsform }: { kind: Mode; rechtsform: Rechtsform }) {
  const pflicht = kind === "einnahme";
  return (
    <Field label={pflicht ? "Notiz" : "Text (optional)"} style={{ gridColumn: "1 / -1" }}>
      {(control) => <input {...control} name="text" maxLength={300} required={pflicht} placeholder={beispiel(kind, rechtsform)} />}
    </Field>
  );
}
