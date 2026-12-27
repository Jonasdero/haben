import { Link } from "@tanstack/react-router";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { FORMAT_LABEL, FORMATS } from "../../lib/invoice.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import { Field } from "../Field.tsx";
import { type useZahlungslink, ZahlungslinkFelder } from "./ZahlungslinkFelder.tsx";
import { SkontoFields, type SkontoRow } from "../SkontoFields.tsx";

type Firma = Awaited<ReturnType<typeof loadCompany>>;

export function RechnungenAngebote({
  company,
  skontoRows,
  onSkonto,
  zahlungslink,
  error,
}: {
  company: Firma;
  skontoRows: SkontoRow[];
  onSkonto: (rows: SkontoRow[]) => void;
  zahlungslink: ReturnType<typeof useZahlungslink>;
  error: (name: "zahlungslink") => string | undefined;
}) {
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
      <ZahlungslinkFelder text={company.zahlungslinkText} link={zahlungslink.link} onLink={zahlungslink.onLink} error={error} />
      {textbausteine && (
        <p className="field-hint">
          Standard-Texte für neue Rechnungen, Angebote und Mahnungen sowie für Auftragsbestätigung und Lieferschein legst du unter{" "}
          <Link to="/textbausteine">Textbausteine</Link> fest: ein Baustein je Belegart, bei Mahnungen je Stufe, als „Standard für“ markiert.
        </p>
      )}
    </section>
  );
}
