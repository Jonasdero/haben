import { outgoingTaxIssues, section4Note, TAX_TREATMENTS, vatTerritory, VORSTEUER_BEFREIUNGEN, type OutgoingTaxDetails, type TaxTreatment } from "@haben/core";
import { useId } from "react";
import { Select, type SelectGroup } from "./Select.tsx";
import { Field } from "./Field.tsx";
import { treatmentHint } from "./treatment-hint.ts";
import { VatTerritoryHint } from "./VatTerritoryHint.tsx";
import { ExemptionFields, VorsteuerBefreiungField } from "./BefreiungFelder.tsx";

export { befreiungsOptionen } from "./BefreiungFelder.tsx";

export const EMPTY_DETAILS: OutgoingTaxDetails = { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false };
const KU_TREATMENTS: TaxTreatment[] = ["kleinunternehmer", "steuerfrei", "reverse_charge", "drittland", "eu_sonstige", "nicht_steuerbar"];

/** Die Behandlungen nach Ort des Kunden, je mit einem Satz; Paragrafen stehen im Hinweis unter der Auswahl (treatmentHint) */
const TREATMENT_GROUPS: { title: string; treatments: [TaxTreatment, string][] }[] = [
  {
    title: "Inland",
    treatments: [
      ["regulaer", "Mit Umsatzsteuer, den Satz wählst du je Position."],
      ["nicht_steuerbar", "Schadensersatz oder nachgewiesene Mahnkosten ohne Leistungsaustausch."],
      ["bauleistung_13b", "Bauleistung an ein Bauunternehmen, das die Steuer selbst abführt."],
      ["steuerfrei", "Ohne Umsatzsteuer, etwa für Heilbehandlung oder Unterricht; den Grund wählst du darunter."],
      [
        "steuerfrei_vorsteuer",
        "Ohne Umsatzsteuer, der Vorsteuerabzug bleibt, etwa für Ausrüstung oder Versorgung von Flugzeugen; den Grund wählst du darunter.",
      ],
      ["kleinunternehmer", "Die Rechnung weist keine Umsatzsteuer aus, weil du die Kleinunternehmerregelung nutzt."],
    ],
  },
  {
    title: "EU",
    treatments: [
      [
        "reverse_charge",
        "Dienstleistung oder Nutzungsrecht an ein Unternehmen mit USt\u2011IdNr. in einem anderen EU-Land; das Unternehmen führt die Steuer selbst ab.",
      ],
      [
        "eu_sonstige",
        "Nur wenn kein Reverse Charge gilt: Dienstleistung oder Nutzungsrecht mit Leistungsort in einem anderen EU-Land, etwa an Privatkunden; ohne ausländische Umsatzsteuer auf der Rechnung.",
      ],
      ["ig_lieferung", "Ware an ein Unternehmen mit USt\u2011IdNr. in einem anderen EU-Land, steuerfrei mit Nachweis der Lieferung."],
    ],
  },
  {
    title: "Außerhalb der EU",
    treatments: [
      [
        "drittland",
        "Dienstleistung oder Nutzungsrecht mit Leistungsort außerhalb der EU, etwa an ein Unternehmen in der Schweiz; in Deutschland ohne Umsatzsteuer.",
      ],
      ["ausfuhr", "Ware, die die EU verlässt, steuerfrei mit Ausfuhrnachweis."],
    ],
  },
];

/**
 * Passt die Behandlung zur Kleinunternehmerregelung aus den Firmeneinstellungen? Nach dem Wechsel zur Regelbesteuerung
 * bleibt § 19 für eine Leistung aus der Kleinunternehmerzeit offen (`amLeistungstag`, Abschn. 19.7 Abs. 1 UStAE, #2014).
 */
const allowed = (value: TaxTreatment, kleinunternehmer: boolean, amLeistungstag?: boolean) =>
  kleinunternehmer ? KU_TREATMENTS.includes(value) : value !== "kleinunternehmer" || amLeistungstag === true;

/**
 * Warum die Behandlung nicht zur Kleinunternehmerregelung der Firma passt: derselbe Satz wie der Fehler beim Speichern
 * (outgoingTaxIssues), damit Grund in der Liste und Fehler unter dem Feld nicht auseinanderlaufen; passt sie, undefined
 */
export function exclusionReason(value: TaxTreatment, kleinunternehmer: boolean, amLeistungstag?: boolean): string | undefined {
  return allowed(value, kleinunternehmer, amLeistungstag) ? undefined : outgoingTaxIssues(value, null, kleinunternehmer, amLeistungstag)[0];
}

/**
 * Die Auswahl „Umsatzsteuer“ in ihren Gruppen. Was die Kleinunternehmerregelung der Firma ausschließt, steht gesperrt
 * mit Grund am Ende seiner Gruppe, damit man es findet und weiß, warum (DESIGN.md, Auswahllisten). Bei Kleinunternehmern
 * steht § 19 als Normalfall vorn.
 */
export function treatmentGroups(kleinunternehmer: boolean, amLeistungstag?: boolean): SelectGroup[] {
  return TREATMENT_GROUPS.map(({ title, treatments }) => {
    const options = treatments.map(([value, description]) => {
      const reason = exclusionReason(value, kleinunternehmer, amLeistungstag);
      return { value, label: TAX_TREATMENTS[value].label, closedLabel: TAX_TREATMENTS[value].kurz, description, ...(reason ? { disabledReason: reason } : {}) };
    });
    const rank = (value: string) => (kleinunternehmer && value === "kleinunternehmer" ? 0 : 1);
    return { title, options: options.sort((a, b) => Number(Boolean(a.disabledReason)) - Number(Boolean(b.disabledReason)) || rank(a.value) - rank(b.value)) };
  });
}

export interface TaxFieldsProps {
  treatment: TaxTreatment;
  details: OutgoingTaxDetails | null;
  exemptionReason: string;
  kleinunternehmer: boolean;
  /** Firma heute regelbesteuert, Rechnung mit § 19: War sie am Leistungstag Kleinunternehmer? Sonst undefined (#2014) */
  kleinunternehmerAmLeistungstag?: boolean | undefined;
  disabled?: boolean;
  error?: string;
  reasonError?: string;
  describedBy?: string | undefined;
  onTreatmentChange: (value: TaxTreatment) => void;
  onDetailsChange: (value: OutgoingTaxDetails) => void;
  onReasonChange: (value: string) => void;
}

export interface DetailsProps {
  values: OutgoingTaxDetails;
  disabled: boolean;
  update: (patch: Partial<OutgoingTaxDetails>) => void;
}

/** Dieselbe ausdrückliche Zuordnung für Rechnung, Angebot und Serienvorlage; kein Lesen der Vorschrift aus freiem Text. */
export function OutgoingTaxFields(props: TaxFieldsProps) {
  const {
    treatment,
    details,
    exemptionReason,
    kleinunternehmer,
    kleinunternehmerAmLeistungstag,
    disabled = false,
    error,
    reasonError,
    describedBy,
    onTreatmentChange,
    onDetailsChange,
    onReasonChange,
  } = props;
  const values = details ?? EMPTY_DETAILS;
  const canonicalNote =
    treatment === "steuerfrei"
      ? section4Note(values.exemption)
      : treatment === "steuerfrei_vorsteuer"
        ? (VORSTEUER_BEFREIUNGEN.find((b) => b.note === exemptionReason)?.note ?? null)
        : null;
  const exempt = treatment === "steuerfrei" || treatment === "steuerfrei_vorsteuer";
  const foreign = treatment === "reverse_charge" || treatment === "drittland" || treatment === "eu_sonstige";
  const problems = disabled ? [] : outgoingTaxIssues(treatment, details, kleinunternehmer, kleinunternehmerAmLeistungstag);
  // Passt die Behandlung nicht zur Firma (alter Entwurf), zeigt das schon das geschlossene Feld: als Fehler direkt darunter
  const fieldError = error ?? (disabled ? undefined : exclusionReason(treatment, kleinunternehmer, kleinunternehmerAmLeistungstag));
  const update = (patch: Partial<OutgoingTaxDetails>) => onDetailsChange({ ...values, ...patch });
  const detailsProps = { values, disabled, update };

  function chooseTreatment(value: TaxTreatment) {
    onTreatmentChange(value);
    onReasonChange("");
    // Eine neue Behandlung braucht eine eigene Zuordnung und bei Auslandsleistungen eine erneute Bestätigung.
    update({ exemption: null, ancillary: null, foreignPlace: null, ...(value === "nicht_steuerbar" ? { assetDisposal: false } : {}) });
  }

  return (
    <div className="stack" style={{ gridColumn: "1 / -1" }}>
      <Field
        label="Umsatzsteuer"
        hint={treatmentHint(treatment, kleinunternehmer, kleinunternehmerAmLeistungstag)}
        error={fieldError}
        describedBy={describedBy}
      >
        {(control) => (
          <Select
            {...control}
            name="taxTreatment"
            value={treatment}
            groups={treatmentGroups(kleinunternehmer, kleinunternehmerAmLeistungstag)}
            disabled={disabled}
            onChange={(value) => chooseTreatment(value as TaxTreatment)}
          />
        )}
      </Field>
      {treatment === "steuerfrei" && <ExemptionFields {...detailsProps} kleinunternehmer={kleinunternehmer} onReasonChange={onReasonChange} />}
      {treatment === "steuerfrei_vorsteuer" && <VorsteuerBefreiungField {...detailsProps} exemptionReason={exemptionReason} onReasonChange={onReasonChange} />}
      {foreign && <ForeignTaxFields {...detailsProps} treatment={treatment} kleinunternehmer={kleinunternehmer} />}
      {TAX_TREATMENTS[treatment].note !== null && (
        <Field
          label={exempt ? "Hinweis zur Steuerbefreiung" : "Hinweis zur Umsatzsteuer (optional)"}
          hint={canonicalNote ? "Aus der zugeordneten Vorschrift; steht auf dem Beleg." : undefined}
          error={reasonError}
        >
          {(control) => (
            <input
              {...control}
              value={canonicalNote ?? exemptionReason}
              onChange={(event) => onReasonChange(event.target.value)}
              maxLength={300}
              placeholder={TAX_TREATMENTS[treatment].note ?? ""}
              readOnly={disabled || Boolean(canonicalNote)}
              required={exempt}
            />
          )}
        </Field>
      )}
      <AssetDisposalField {...detailsProps} />
      {treatment === "steuerfrei" && <TurnoverFields {...detailsProps} />}
      {problems
        .filter((problem) => problem !== fieldError)
        .map((problem) => (
          <p key={problem} className="field-error" style={{ margin: 0 }}>
            {problem}
          </p>
        ))}
    </div>
  );
}

/** Tatsächlicher Leistungsort einer Auslandsleistung; auch die Übernahme einer Fremdrechnung fragt ihn so ab (#1392) */
export function ForeignTaxFields({
  values,
  disabled,
  update,
  treatment,
  kleinunternehmer,
}: DetailsProps & Pick<TaxFieldsProps, "treatment" | "kleinunternehmer">) {
  const required = kleinunternehmer || treatment === "eu_sonstige";
  const hintId = useId();
  const hasPostalCode = ["DE", "ES", "IT", "GR"].includes(values.foreignPlace?.country ?? "");
  const territory = vatTerritory(values.foreignPlace?.country, values.foreignPlace?.postalCode);
  const describedBy = hasPostalCode && territory ? hintId : undefined;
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
            value={values.foreignPlace?.country ?? ""}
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
        <>
          <Field
            label="PLZ des tatsächlichen Leistungsorts (optional)"
            describedBy={describedBy}
            hint="Bei einem umsatzsteuerlichen Sondergebiet selbst eintragen. Die Kundenanschrift wird nicht übernommen; danach die ausländische Behandlung erneut bestätigen."
          >
            {(control) => (
              <input
                {...control}
                value={values.foreignPlace?.postalCode ?? ""}
                onChange={(event) => update({ foreignPlace: { country: values.foreignPlace!.country, postalCode: event.target.value, noForeignVat: false } })}
                maxLength={20}
                disabled={disabled}
              />
            )}
          </Field>
          <VatTerritoryHint id={hintId} country={values.foreignPlace?.country} postalCode={values.foreignPlace?.postalCode} />
        </>
      )}
      <Field
        label="Ausländische Umsatzsteuer"
        hint="Leistungsort und ausländische Behandlung sind geprüft. Ausländische Steuersätze, OSS und das besondere EU-Kleinunternehmerverfahren sind nicht enthalten."
      >
        {(control) => (
          <Select
            {...control}
            value={values.foreignPlace?.noForeignVat ? "bestaetigt" : ""}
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
            required={required || (treatment === "drittland" && Boolean(territory))}
            onChange={(value) =>
              update({
                foreignPlace: { ...values.foreignPlace, country: values.foreignPlace?.country ?? "", noForeignVat: value === "bestaetigt" },
              })
            }
          />
        )}
      </Field>
      {!values.foreignPlace && (
        <p className="field-hint" style={{ margin: 0 }}>
          Gesamtumsatz: Leistungsort ungeklärt.
        </p>
      )}
    </>
  );
}

/**
 * Verkauf einer Anlage (#2022): bucht auf die Verkaufskonten, zählt in der EÜR in Zeile 19 und im Gesamtumsatz nicht
 * (§ 19 Abs. 2 Satz 2 UStG). Sichtbar bei den Steuerangaben, weil es Buchung und EÜR jeder Rechnung betrifft; auch beim
 * Übernehmen einer Fremdrechnung (#2873).
 */
export function AssetDisposalField({ values, disabled, update }: DetailsProps) {
  return (
    <Field
      label="Verkauf aus dem Anlagevermögen"
      hint="Etwa ein gebrauchtes betriebliches Gerät. Der Erlös zählt in der EÜR in Zeile 19 und nicht im Gesamtumsatz. Den Abgang trägst du zusätzlich an der Anlage ein."
    >
      {(control) => (
        <Select
          {...control}
          value={values.assetDisposal ? "ja" : "nein"}
          options={[
            { value: "nein", label: "Nein" },
            { value: "ja", label: "Ja", description: "Verkauf eines Wirtschaftsguts des Anlagevermögens" },
          ]}
          disabled={disabled}
          onChange={(value) => update({ assetDisposal: value === "ja" })}
        />
      )}
    </Field>
  );
}

/** Seltene Angaben zur Zählung des Gesamtumsatzes bei Befreiungen nach § 4 UStG, eingeklappt */
function TurnoverFields({ values, disabled, update }: DetailsProps) {
  return (
    <details>
      <summary className="small">Angaben zum Gesamtumsatz (§ 19 Abs. 2 UStG)</summary>
      <div className="stack" style={{ marginTop: 8 }}>
        <Field
          label="Hilfsumsatz"
          hint="Für die Zählung bei § 4 Nr. 8 Buchst. a–h, Nr. 9 Buchst. a und Nr. 10 UStG; bei Heilbehandlung und Unterricht ohne Auswirkung."
        >
          {(control) => (
            <Select
              {...control}
              value={values.ancillary === null ? "" : values.ancillary ? "ja" : "nein"}
              options={[
                { value: "", label: "Nicht geklärt" },
                { value: "nein", label: "Nein" },
                { value: "ja", label: "Ja", description: "Wird vom Gesamtumsatz abgezogen (§ 19 Abs. 2 Satz 1 Nr. 2 UStG)." },
              ]}
              disabled={disabled}
              onChange={(value) => update({ ancillary: value === "" ? null : value === "ja" })}
            />
          )}
        </Field>
      </div>
    </details>
  );
}
