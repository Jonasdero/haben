import { countsInTotal, TAX_TREATMENTS } from "@haben/core";
import { type Aufklappen, EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { planKurz } from "./invoice-editor-abschnitte.ts";
import { PaymentPlanFields } from "./PaymentPlanFields.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

// Zahlungsplan des Angebots, eingeklappt mit der Zahl der Teile in der Überschrift (#2457), in der Karte der Abschnitte (#355)

export function InvoiceEditorPlan({ editor, aufklappen }: { editor: InvoiceEditorModel; aufklappen: Aufklappen & { id: string } }) {
  const {
    currencyCode,
    grossPrices,
    parsed,
    planAmounts,
    planInConfirmation,
    planRows,
    planTemplates,
    setPlanInConfirmation,
    setPlanRows,
    showsVat,
    taxTreatment,
    touch,
  } = editor;
  const gesperrt =
    currencyCode !== "EUR" &&
    TAX_TREATMENTS[taxTreatment].vatPayable &&
    parsed.some((line) => line.valid && countsInTotal({ kind: line.kind ?? null }) && line.taxRate > 0);
  return (
    <EinklappAbschnitt titel="Zahlungsplan" kurz={planKurz(planRows.length)} ebene={2} {...aufklappen}>
      {gesperrt ? (
        <p className="small muted" style={{ margin: 0 }}>
          Einen Zahlungsplan mit Abschlägen gibt es in Fremdwährung nur ohne deutsche Umsatzsteuer. Mit deutscher Umsatzsteuer rechnest du über alles ab oder
          teilst die Leistung als Teilleistung ab.
        </p>
      ) : (
        <>
          <p className="small muted" style={{ margin: 0 }}>
            Optional: in welchen Teilen der Auftrag abgerechnet wird, etwa 30 % bei Auftragserteilung, 40 % bei Lieferung und der Rest mit der Schlussrechnung.
            Der Plan steht im Angebots-PDF; aus jeder Zeile entsteht später mit einem Klick die Abschlagsrechnung.
          </p>
          <PaymentPlanFields
            id="quote-plan"
            rows={planRows}
            onChange={touch(setPlanRows)}
            templates={planTemplates}
            amounts={planAmounts}
            priceMode={grossPrices ? "brutto" : "netto"}
            taxed={showsVat}
            currency={currencyCode}
          />
          {planRows.length > 0 && (
            <label className="checkbox">
              <input type="checkbox" checked={planInConfirmation} onChange={(e) => touch(setPlanInConfirmation)(e.target.checked)} />
              <span>Zahlungsplan auch in der Auftragsbestätigung</span>
            </label>
          )}
        </>
      )}
    </EinklappAbschnitt>
  );
}
