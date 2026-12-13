import { ANGEBOT_PLATZHALTER, MAX_SATZ, RECHNUNG_PLATZHALTER, SATZ_VORGABE } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { FORMAT_LABEL, FORMATS } from "../../lib/invoice.ts";
import { placeholderGroups } from "../../lib/placeholders.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import { Field } from "../Field.tsx";
import { BELEG_NAMEN } from "../beleg-platzhalter-werte.ts";
import { PlaceholderField } from "../PlaceholderField.tsx";
import { SkontoFields, type SkontoRow } from "../SkontoFields.tsx";

type Firma = Awaited<ReturnType<typeof loadCompany>>;

// Ohne Werte: Die Sätze sind Vorlagen, jeder Beleg setzt seine eigenen ein
const RECHNUNG = placeholderGroups(RECHNUNG_PLATZHALTER);
const ANGEBOT = placeholderGroups(ANGEBOT_PLATZHALTER);

export function RechnungenAngebote({ company, skontoRows, onSkonto }: { company: Firma; skontoRows: SkontoRow[]; onSkonto: (rows: SkontoRow[]) => void }) {
  const textbausteine = useBereichAktiv("/textbausteine");
  return (
    <section className="form-section" aria-labelledby="company-invoices">
      <h3 id="company-invoices">Rechnungen und Angebote</h3>
      <div className="form-row cols-2">
        <Field label="Standard-Zahlungsziel in Tagen">
          {(control) => <input {...control} name="paymentTermDays" inputMode="numeric" defaultValue={company.paymentTermDays} />}
        </Field>
        <Field label="Standardformat für Rechnungen">
          {(control) => (
            <select {...control} name="defaultFormat" defaultValue={company.defaultFormat}>
              {FORMATS.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <SkontoFields
        id="company-skonto"
        rows={skontoRows}
        onChange={onSkonto}
        hint="Vorgabe für neue Rechnungen, z. B. 2 % bei Zahlung innerhalb von 10 Tagen; am Kunden und in der Rechnung änderbar. Die Frist zählt ab dem Rechnungsdatum und endet spätestens mit dem Zahlungsziel."
      />
      <PlaceholderField
        label="Zahlungssatz auf Rechnungen"
        placeholders={RECHNUNG}
        known={BELEG_NAMEN}
        hint="Steht unter der Summe; Skonto folgt dahinter. Lastschrift und „bereits bezahlt“ haben eigene Sätze."
      >
        {(control) => <textarea {...control} rows={2} name="zahlungssatz" defaultValue={company.zahlungssatz || SATZ_VORGABE.rechnung} maxLength={MAX_SATZ} />}
      </PlaceholderField>
      <PlaceholderField label="Schlusssatz auf Angeboten" placeholders={ANGEBOT} known={BELEG_NAMEN} hint="Steht unter der Summe.">
        {(control) => (
          <textarea {...control} rows={2} name="schlusssatzAngebot" defaultValue={company.schlusssatzAngebot || SATZ_VORGABE.angebot} maxLength={MAX_SATZ} />
        )}
      </PlaceholderField>
      <p className="field-hint">
        Beide Sätze gelten für Belege auf Deutsch, englische behalten den englischen. Zeilenumbrüche werden zu Leerzeichen, ein leeres Feld setzt den Satz auf
        die Vorgabe zurück.
      </p>
      {textbausteine && (
        <p className="field-hint">
          Standard-Texte für neue Rechnungen, Angebote und Mahnungen sowie für Auftragsbestätigung und Lieferschein legst du unter{" "}
          <Link to="/textbausteine">Textbausteine</Link> fest: ein Baustein je Belegart, bei Mahnungen je Stufe, als „Standard für“ markiert.
        </p>
      )}
    </section>
  );
}
