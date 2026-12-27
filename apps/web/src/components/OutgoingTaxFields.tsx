import {
  behandlungPasstZurFirma,
  kleinunternehmerRegelnGelten,
  outgoingTaxIssues,
  section4Note,
  TAX_TREATMENTS,
  VORSTEUER_BEFREIUNGEN,
  type OutgoingTaxDetails,
  type TaxTreatment,
} from "@haben/core";
import { land } from "../lib/land.ts";
import { useId } from "react";
import { Select, type SelectGroup } from "./Select.tsx";
import { Field } from "./Field.tsx";
import { EuKundeFields } from "./EuKundeFields.tsx";
import { ForeignTaxFields } from "./ForeignTaxFields.tsx";
import { treatmentHint } from "./treatment-hint.ts";
import { ExemptionFields, VorsteuerBefreiungField } from "./BefreiungFelder.tsx";

export { befreiungsOptionen } from "./BefreiungFelder.tsx";

export const EMPTY_DETAILS: OutgoingTaxDetails = { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false };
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
 * bleibt § 19 für eine Leistung aus der Kleinunternehmerzeit offen (`amLeistungstag`, Abschn. 19.7 Abs. 1 UStAE, #2014);
 * nach dem Wechsel zum Kleinunternehmer gelten für eine Leistung aus einem Jahr davor die Regeln ohne § 19 (Abs. 5, #2938).
 */
const allowed = (value: TaxTreatment, kleinunternehmer: boolean, amLeistungstag?: boolean) =>
  behandlungPasstZurFirma(value, kleinunternehmerRegelnGelten(kleinunternehmer, amLeistungstag)) || (value === "kleinunternehmer" && amLeistungstag === true);

/**
 * Warum die Behandlung nicht zur Kleinunternehmerregelung der Firma passt: derselbe Satz wie der Fehler beim Speichern
 * (outgoingTaxIssues), damit Grund in der Liste und Fehler unter dem Feld nicht auseinanderlaufen; passt sie, undefined
 */
export function exclusionReason(value: TaxTreatment, kleinunternehmer: boolean, amLeistungstag?: boolean): string | undefined {
  return allowed(value, kleinunternehmer, amLeistungstag) ? undefined : outgoingTaxIssues(value, null, kleinunternehmer, land.inland, amLeistungstag)[0];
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
    const rank = (value: string) => (kleinunternehmerRegelnGelten(kleinunternehmer, amLeistungstag) && value === "kleinunternehmer" ? 0 : 1);
    return { title, options: options.sort((a, b) => Number(Boolean(a.disabledReason)) - Number(Boolean(b.disabledReason)) || rank(a.value) - rank(b.value)) };
  });
}

export interface TaxFieldsProps {
  treatment: TaxTreatment;
  details: OutgoingTaxDetails | null;
  exemptionReason: string;
  kleinunternehmer: boolean;
  /** Rechnung mit Leistungstag nach einem Wechsel: Fällt die Leistung unter § 19 (#2014, #2938)? Sonst undefined */
  kleinunternehmerAmLeistungstag?: boolean | undefined;
  disabled?: boolean;
  error?: string;
  reasonError?: string;
  describedBy?: string | undefined;
  /** Land eines Kunden im EU-Ausland, für das eine Rechnung oder Serie nach Privatkunde und Leistung fragt (euFrage, #3656) */
  euLand?: string | undefined;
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
    describedBy,
    euLand,
    onTreatmentChange,
    onDetailsChange,
    onReasonChange,
  } = props;
  const values = details ?? EMPTY_DETAILS;
  const foreign = treatment === "reverse_charge" || treatment === "drittland" || treatment === "eu_sonstige";
  // Pflichtangaben wie beim Kleinunternehmer nur, wenn seine Regeln für die Leistung gelten (#2938), wie in outgoingTaxIssues
  const kuRegelnGelten = kleinunternehmerRegelnGelten(kleinunternehmer, kleinunternehmerAmLeistungstag);
  // Passt die Behandlung nicht zur Firma (alter Entwurf), zeigt das schon das geschlossene Feld: als Fehler direkt darunter
  const fieldError = error ?? (disabled ? undefined : exclusionReason(treatment, kleinunternehmer, kleinunternehmerAmLeistungstag));
  const problemsId = useId();
  const problems = disabled
    ? []
    : outgoingTaxIssues(treatment, details, kleinunternehmer, land.inland, kleinunternehmerAmLeistungstag).filter((problem) => problem !== fieldError);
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
        announceHint
        announceError="polite"
        error={fieldError}
        describedBy={problems.length ? [problemsId, describedBy].filter(Boolean).join(" ") : describedBy}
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
      {treatment === "steuerfrei" && <ExemptionFields {...detailsProps} kleinunternehmer={kuRegelnGelten} onReasonChange={onReasonChange} />}
      {treatment === "steuerfrei_vorsteuer" && <VorsteuerBefreiungField {...detailsProps} exemptionReason={exemptionReason} onReasonChange={onReasonChange} />}
      {foreign && <ForeignTaxFields {...detailsProps} treatment={treatment} kleinunternehmer={kuRegelnGelten} />}
      {euLand && <EuKundeFields {...detailsProps} land={euLand} treatment={treatment} />}
      <TaxNoteField {...props} />
      <AssetDisposalField {...detailsProps} />
      {treatment === "steuerfrei" && <TurnoverFields {...detailsProps} />}
      {/* Auch der Leistungsort kann die Meldungen beim Tippen ändern. Wie beim Hinweis die laufende Ansage nicht unterbrechen. */}
      <div id={problemsId} className="stack field-errors" aria-live="polite">
        {problems.map((problem) => (
          <p key={problem} className="field-error" style={{ margin: 0 }}>
            {problem}
          </p>
        ))}
      </div>
    </div>
  );
}

/** Bei einer zugeordneten Vorschrift steht der vorgegebene Hinweis auf dem Beleg. */
function TaxNoteField({ treatment, details, exemptionReason, disabled, reasonError, onReasonChange }: TaxFieldsProps) {
  const note = TAX_TREATMENTS[treatment].note;
  if (note === null) return null;
  const canonicalNote =
    treatment === "steuerfrei"
      ? section4Note(details?.exemption ?? null)
      : treatment === "steuerfrei_vorsteuer"
        ? (VORSTEUER_BEFREIUNGEN.find((b) => b.note === exemptionReason)?.note ?? null)
        : null;
  const exempt = treatment === "steuerfrei" || treatment === "steuerfrei_vorsteuer";
  return (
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
          placeholder={note}
          readOnly={disabled || Boolean(canonicalNote)}
          required={exempt}
        />
      )}
    </Field>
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
