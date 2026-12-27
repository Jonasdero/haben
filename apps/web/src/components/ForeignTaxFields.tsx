import { vatTerritoriesFor, vatTerritory, type OutgoingTaxDetails, type TaxTreatment } from "@haben/core";
import { useId } from "react";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";
import { VatTerritoryField } from "./VatTerritoryField.tsx";
import { VatTerritoryHint } from "./VatTerritoryHint.tsx";

/** Tatsächlicher Leistungsort einer Auslandsleistung; auch die Übernahme einer Fremdrechnung fragt ihn so ab (#1392) */
export function ForeignTaxFields({
  values,
  disabled,
  update,
  treatment,
  kleinunternehmer,
}: {
  values: OutgoingTaxDetails;
  disabled: boolean;
  update: (patch: Partial<OutgoingTaxDetails>) => void;
  treatment: TaxTreatment;
  /** Gelten für die Leistung die Regeln des Kleinunternehmers (kleinunternehmerRegelnGelten)? Dann ist der Ort Pflicht */
  kleinunternehmer: boolean;
}) {
  const required = kleinunternehmer || treatment === "eu_sonstige";
  const hintId = useId();
  const place = values.foreignPlace;
  const country = place?.country ?? "";
  const hasPostalCode = vatTerritoriesFor(country).length > 0;
  const confirmed = place?.noForeignVat ? place.vatTerritory : undefined;
  const territory = vatTerritory(country, place?.postalCode, confirmed);
  const describedBy = territory ? hintId : undefined;
  return (
    <>
      <Field
        label="Land des tatsächlichen Leistungsorts"
        describedBy={describedBy}
        hint="Ländercode, z. B. AT oder CH. Der Leistungsort folgt der Leistung; die Kundenanschrift allein genügt nicht (§ 3a UStG)."
      >
        {(control) => (
          <input
            {...control}
            value={country}
            onChange={(event) => update({ foreignPlace: { country: event.target.value.toUpperCase(), noForeignVat: false } })}
            maxLength={2}
            pattern="[A-Z]{2}"
            placeholder={treatment === "drittland" ? "CH" : "AT"}
            disabled={disabled}
            required={required}
          />
        )}
      </Field>
      {hasPostalCode && (
        <Field
          label="PLZ des tatsächlichen Leistungsorts (optional)"
          describedBy={describedBy}
          hint="Bei einem umsatzsteuerlichen Sondergebiet selbst eintragen. Die Kundenanschrift wird nicht übernommen; danach die ausländische Behandlung erneut bestätigen."
        >
          {(control) => (
            <input
              {...control}
              value={place?.postalCode ?? ""}
              onChange={(event) => update({ foreignPlace: { ...place, country, postalCode: event.target.value, noForeignVat: false } })}
              maxLength={20}
              disabled={disabled}
            />
          )}
        </Field>
      )}
      <VatTerritoryField
        country={country}
        value={place?.vatTerritory}
        label="Umsatzsteuerliches Sondergebiet des Leistungsorts"
        disabled={disabled}
        onChange={(value) => update({ foreignPlace: { ...place, country, vatTerritory: value ?? undefined, noForeignVat: false } })}
      />
      <VatTerritoryHint id={hintId} country={country} postalCode={place?.postalCode} confirmed={confirmed} />
      <ForeignVatConfirmation
        checked={place?.noForeignVat ?? false}
        disabled={disabled}
        required={required || Boolean(place?.vatTerritory) || (treatment === "drittland" && Boolean(territory))}
        onChange={(noForeignVat) => update({ foreignPlace: { ...place, country, noForeignVat } })}
      />
      {!place && (
        <p className="field-hint" style={{ margin: 0 }}>
          Gesamtumsatz: Leistungsort ungeklärt.
        </p>
      )}
    </>
  );
}

function ForeignVatConfirmation({
  checked,
  disabled,
  required,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  required: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Field
      label="Ausländische Umsatzsteuer"
      hint="Leistungsort und ausländische Behandlung sind geprüft. Ausländische Steuersätze, One-Stop-Shop und das besondere EU-Kleinunternehmerverfahren sind nicht enthalten."
    >
      {(control) => (
        <Select
          {...control}
          value={checked ? "bestaetigt" : ""}
          options={[
            { value: "", label: "Noch nicht bestätigt" },
            {
              value: "bestaetigt",
              label: "Geprüft",
              closedLabel: "Geprüft: keine ausländische Umsatzsteuer",
              description: "Keine ausländische Umsatzsteuer auszuweisen.",
            },
          ]}
          disabled={disabled}
          required={required}
          onChange={(value) => onChange(value === "bestaetigt")}
        />
      )}
    </Field>
  );
}
