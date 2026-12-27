import { TAX_TREATMENTS } from "@haben/core";
import type { ReactNode } from "react";
import { Accordion, useAbschnitteHalten } from "./Accordion.tsx";
import { ArbeitskostenField } from "./ArbeitskostenField.tsx";
import { Field } from "./Field.tsx";
import type { EuFrage } from "../lib/eu-kunde.ts";
import { type Aufklappen, EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { FORMAT_KURZ, steuerKurz, zahlungKurz } from "./invoice-editor-abschnitte.ts";
import { type AttachmentRow, InvoiceAttachments } from "./InvoiceAttachments.tsx";
import { InvoiceFormatField } from "./InvoiceFormatField.tsx";
import { OutgoingTaxFields } from "./OutgoingTaxFields.tsx";
import { PaymentMethodField, PaymentTermField } from "./PaymentMethodFields.tsx";
import { PropertyRetentionField } from "./PropertyRetentionField.tsx";
import type { FormState, TeilProps } from "./RecurringFormParts.tsx";
import { Select } from "./Select.tsx";

// Karte unter den Positionen der Serie (DESIGN.md, Beleg-Editoren): was eine Vorgabe hat, eingeklappt, das Gesetzte hinter dem
// Titel, in der Folge des Blatts wie im Rechnungseditor. Danach, was am Termin geschieht, und an der gespeicherten Vorlage die
// Anhänge der Rechnungen. Offen oder zu hält RecurringForm
// (useAbschnitte), damit ein Fehler an einem Feld darin den Abschnitt aufklappt.

export type RecurringAbschnitt = "zahlung" | "steuer" | "format" | "termin" | "anhaenge" | "anhaengeNaechste";

/** Anker-IDs der Überschriften; über sie findet der Fokus den Abschnitt eines Felds mit Fehler */
export const RECURRING_ABSCHNITT_ID: Record<RecurringAbschnitt, string> = {
  zahlung: "serie-zahlung",
  steuer: "serie-steuer",
  format: "serie-format",
  termin: "serie-termin",
  anhaenge: "serie-anhaenge",
  anhaengeNaechste: "serie-anhaenge-naechste",
};

/** Die Felder je Abschnitt: Schlüssel der Prüfung im Browser (RecurringForm) und Namen am Fehler des Servers */
export const RECURRING_FELDER: Record<RecurringAbschnitt, RegExp> = {
  zahlung: /^(term|paymentTermDays|paymentMethod)$/,
  steuer: /^(tax|taxTreatment|taxDetails|exemption\w*|propertyRetention|arbeitskosten\w*)$/,
  format: /^format$/,
  termin: /^(mode|sendByMail|active)$/,
  // Die Anhänge haben kein Feld im Formular: Sie sind mit der Auswahl gespeichert, ihre Fehler stehen bei ihnen
  anhaenge: /^$/,
  anhaengeNaechste: /^$/,
};

/** Die Vorlage kennt keine Zahlung vorab; das Mandat wählt jeder Lauf selbst */
const ZAHLUNGSARTEN = ["ueberweisung", "lastschrift"] as const;

/** Was am Termin entsteht: `mode` und `sendByMail` der Vorlage in einer Auswahl */
const AM_TERMIN = [
  { value: "entwurf", label: "Als Entwurf anlegen", description: "Du prüfst die Rechnung und schreibst sie selbst fest." },
  { value: "festschreiben", label: "Sofort festschreiben", description: "Haben vergibt die Nummer, erzeugt PDF und E-Rechnung und bucht sie." },
  {
    value: "mail",
    label: "Festschreiben und per E-Mail senden",
    description: "Wie „Sofort festschreiben“, dazu geht die Rechnung per E-Mail an den Kunden.",
  },
] as const;
type AmTermin = (typeof AM_TERMIN)[number]["value"];

/** Die Wahl unter „Neue Rechnung“ aus `mode` und `sendByMail`; ein Entwurf geht nie per Mail */
export const amTermin = (v: Pick<FormState, "mode" | "sendByMail">): AmTermin => (v.mode === "entwurf" ? "entwurf" : v.sendByMail ? "mail" : "festschreiben");

/** Umkehrung von amTermin: was die Wahl in der Vorlage setzt */
export const amTerminWerte = (wahl: AmTermin): Pick<FormState, "mode" | "sendByMail"> => ({
  mode: wahl === "entwurf" ? "entwurf" : "festschreiben",
  sendByMail: wahl === "mail",
});

/** Die Anhänge einer gespeicherten Vorlage (#2165): für jede Rechnung oder nur für die nächste */
export type RecurringAnhaenge = { id: string; dateien: (AttachmentRow & { nextOnly: boolean })[] };

export function RecurringAbschnitte(
  props: TeilProps & {
    /** euKunde: Frage zu einem Kunden im EU-Ausland (#3656) */
    steuer: { kleinunternehmer: boolean; euKunde: EuFrage };
    abschnitt: (id: RecurringAbschnitt) => Aufklappen;
    arbeitskosten: boolean;
    setArbeitskosten: (an: boolean) => void;
    kostenstellen?: ReactNode;
    /** Nur an der gespeicherten Vorlage */
    anhaenge?: RecurringAnhaenge | undefined;
  },
) {
  const { v, set, error } = props;
  const { abschnitt, nachlauf } = useAbschnitteHalten(props.abschnitt, RECURRING_ABSCHNITT_ID);
  return (
    <Accordion style={nachlauf ? { marginBottom: nachlauf } : undefined}>
      <EinklappAbschnitt
        titel="Zahlung"
        kurz={zahlungKurz({ rechnung: true, zahlungsart: v.paymentMethod, tage: v.paymentTermDays, faellig: null, skonto: false })}
        ebene={2}
        {...abschnitt("zahlung")}
      >
        <Raster>
          <PaymentTermField
            name="paymentTermDays"
            value={v.paymentTermDays}
            dueDate=""
            valid={!error("term")}
            error={error("term")}
            onChange={(paymentTermDays) => set({ paymentTermDays })}
          />
          <PaymentMethodField
            value={v.paymentMethod}
            methods={ZAHLUNGSARTEN}
            style={{ gridColumn: "1 / -1" }}
            announceHint
            hint={
              v.paymentMethod === "lastschrift"
                ? "Jede Rechnung nimmt das jüngste Mandat des Kunden, das am Fälligkeitstag gilt, und kündigt den Einzug an diesem Tag an. Ohne gültiges Mandat entsteht keine Rechnung, der Hinweis steht dann an der Vorlage."
                : undefined
            }
            onChange={(paymentMethod) => set({ paymentMethod: paymentMethod === "lastschrift" ? "lastschrift" : "ueberweisung" })}
          />
        </Raster>
      </EinklappAbschnitt>
      <EinklappAbschnitt
        titel="Steuer"
        kurz={steuerKurz({
          behandlung: TAX_TREATMENTS[v.taxTreatment].kurz,
          waehrung: null,
          kurs: "",
          grundstueck: v.propertyRetention,
          arbeitskosten: props.arbeitskosten,
          euKundeOffen: props.steuer.euKunde?.offen,
        })}
        ebene={2}
        {...abschnitt("steuer")}
      >
        <Raster>
          <OutgoingTaxFields
            treatment={v.taxTreatment}
            details={v.taxDetails}
            exemptionReason={v.exemptionReason}
            kleinunternehmer={props.steuer.kleinunternehmer}
            error={error("tax")}
            reasonError={error("exemption")}
            euLand={props.steuer.euKunde?.land}
            onTreatmentChange={(taxTreatment) => set({ taxTreatment })}
            onDetailsChange={(taxDetails) => set({ taxDetails })}
            onReasonChange={(exemptionReason) => set({ exemptionReason })}
          />
        </Raster>
        <PropertyRetentionField checked={v.propertyRetention} onChange={(propertyRetention) => set({ propertyRetention })} />
        <ArbeitskostenField checked={props.arbeitskosten} onChange={props.setArbeitskosten} />
      </EinklappAbschnitt>
      <EinklappAbschnitt titel="E-Rechnung" kurz={FORMAT_KURZ[v.format]} ebene={2} {...abschnitt("format")}>
        <InvoiceFormatField value={v.format} onChange={(format) => set({ format })} />
      </EinklappAbschnitt>
      {props.kostenstellen}
      <EinklappAbschnitt titel="Am Termin" kurz={terminKurz(v)} ebene={2} {...abschnitt("termin")}>
        <Raster>
          <Field label="Neue Rechnung" hint={terminHinweis(v, props.steuer.euKunde)} announceHint style={{ gridColumn: "1 / -1" }}>
            {(control) => (
              <Select {...control} name="mode" value={amTermin(v)} options={[...AM_TERMIN]} onChange={(wahl) => set(amTerminWerte(wahl as AmTermin))} />
            )}
          </Field>
        </Raster>
        <VorlageAktiv checked={v.active} onChange={(active) => set({ active })} />
      </EinklappAbschnitt>
      {props.anhaenge && (
        <>
          <InvoiceAttachments
            kind="vorlage"
            ownerId={props.anhaenge.id}
            attachments={props.anhaenge.dateien.filter((datei) => !datei.nextOnly)}
            editable
            aufklappen={abschnitt("anhaenge")}
          />
          <InvoiceAttachments
            kind="vorlage-naechste"
            ownerId={props.anhaenge.id}
            attachments={props.anhaenge.dateien.filter((datei) => datei.nextOnly)}
            editable
            aufklappen={abschnitt("anhaengeNaechste")}
          />
        </>
      )}
    </Accordion>
  );
}

const Raster = ({ children }: { children: ReactNode }) => <div className="form-grid">{children}</div>;

/** „Als Entwurf anlegen“, „Festschreiben und per E-Mail senden, inaktiv“; „inaktiv“ wie das Merkmal in der Liste */
export function terminKurz(v: Pick<FormState, "mode" | "sendByMail" | "active">): string {
  const was = AM_TERMIN.find((wahl) => wahl.value === amTermin(v))!.label;
  return v.active ? was : `${was}, inaktiv`;
}

/** Unter „Neue Rechnung“: Was Haben selbst festschreibt, sieht vorher niemand mehr, auch keine offene Frage zum Privatkunden (#3656) */
export function terminHinweis(v: Pick<FormState, "mode" | "sendByMail">, euKunde: EuFrage): string | undefined {
  if (v.mode !== "festschreiben") return undefined;
  const saetze = [
    v.sendByMail && "Die E-Mail nimmt die Vorlage aus Einstellungen › E-Mail-Versand.",
    euKunde?.offen && "Unter „Steuer“ fehlt noch, ob der Kunde Privatkunde ist und was er bekommt; bis dahin zählt jede Rechnung als ungeklärt.",
  ].filter(Boolean);
  return saetze.length > 0 ? saetze.join(" ") : undefined;
}

function VorlageAktiv({ checked, onChange }: { checked: boolean; onChange: (active: boolean) => void }) {
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" name="active" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby="serie-aktiv-hinweis" />
        Vorlage aktiv
      </label>
      <span id="serie-aktiv-hinweis" className="field-hint">
        Ausgeschaltet entstehen keine neuen Rechnungen.
      </span>
    </div>
  );
}
