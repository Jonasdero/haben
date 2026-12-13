import { ContactCombobox, savedAsChoice } from "../../../components/ContactCombobox.tsx";
import { NewContactDialog } from "../../../components/NewContactDialog.tsx";
import { formatDayMonth } from "../../../lib/format.ts";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { EditorHeaderGrid } from "../../../components/EditorHeaderGrid.tsx";
import { Field } from "../../../components/Field.tsx";
import { FundMarke } from "../../../components/Fundstellen.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import { Leistung } from "./-beleg-weitere-angaben.tsx";
import { Bezahlung } from "./-beleg-bezahlung.tsx";
import { BelegUmsatzsteuer } from "../../../components/BelegUmsatzsteuer.tsx";

/**
 * Erste Karte des Belegformulars (#1975): Lieferant und Rechnungsnummer, Belegdatum und Leistung, Fälligkeit und Bezahlung,
 * Umsatzsteuer; die Kontierung steht in den Positionen, Seltenes in den Abschnitten darunter
 */
export function Belegdaten({ f, data }: { f: DocumentFormState; data: Detail }) {
  const { fieldsDisabled, invoiceNumber, setInvoiceNumber, documentDate, setDocumentDate, touch } = f;
  return (
    <fieldset className="card" disabled={fieldsDisabled} style={{ margin: 0 }} aria-describedby={extractionSource(data, f.running) ? SOURCE_ID : undefined}>
      <legend className="card-legend">
        <span>Belegdaten</span>
        <ExtractionSource data={data} running={f.running} />
      </legend>
      <EditorHeaderGrid className="belegdaten-grid">
        <Lieferant f={f} data={data} />
        <Field
          label={
            <>
              Rechnungsnummer <FundMarke feld="invoiceNumber" />
            </>
          }
          className="bd-nummer"
        >
          {(control) => (
            <input
              {...control}
              data-fund="invoiceNumber"
              value={invoiceNumber}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => touch(setInvoiceNumber)(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={
            <>
              Belegdatum <FundMarke feld="documentDate" />
            </>
          }
          className="bd-datum"
        >
          {(control) => <DatumFeld {...control} data-fund="documentDate" value={documentDate} onChange={touch(setDocumentDate)} disabled={fieldsDisabled} />}
        </Field>
        <Leistung f={f} />
        <Field
          label={
            <>
              Fällig am <FundMarke feld="dueDate" />
            </>
          }
          className="bd-faellig"
        >
          {(control) => <DatumFeld {...control} data-fund="dueDate" value={f.dueDate} onChange={touch(f.setDueDate)} disabled={fieldsDisabled} />}
        </Field>
        <Bezahlung f={f} data={data} />
        <BelegUmsatzsteuer value={f.reverseCharge} onChange={f.chooseReverseCharge} looksLikeReverseCharge={f.looksLikeReverseCharge} />
      </EditorHeaderGrid>
    </fieldset>
  );
}

const SOURCE_ID = "beleg-ausgelesen";

/** Woher die Felder kommen: „mit KI ausgelesen am 05.11.“; von Hand erfasst und während der Auslesung nichts */
function extractionSource(data: Detail, running: boolean): string | null {
  const { extractedBy } = data.document;
  if (!extractedBy || extractedBy === "manuell" || running) return null;
  const woher = extractedBy === "ki" ? "mit KI" : `aus ${extractedBy === "zugferd" ? "ZUGFeRD" : "XRechnung"}`;
  return `${woher} ausgelesen${data.extractedAt ? ` am ${formatDayMonth(data.extractedAt)}` : ""}`;
}

/**
 * Neben der Überschrift zu sehen, aber nicht Teil des Gruppennamens: Screenreader läsen ihn sonst bei jedem Feld der
 * Gruppe mit; das fieldset bindet ihn als Beschreibung an
 */
function ExtractionSource({ data, running }: { data: Detail; running: boolean }) {
  const text = extractionSource(data, running);
  if (!text) return null;
  return (
    <span id={SOURCE_ID} className="small muted" aria-hidden="true">
      {text}
    </span>
  );
}

/** Lieferant als Name oder Kontakt (#1253), mit dem Dialog für einen neuen Kontakt */
function Lieferant({ f, data }: { f: DocumentFormState; data: Detail }) {
  const {
    readOnly,
    fieldsDisabled,
    supplierName,
    supplierUstId,
    supplierContactId,
    newSupplierName,
    setNewSupplierName,
    touch,
    pickSupplier,
    typeSupplierName,
  } = f;
  return (
    <>
      {/* Ein Feld für Name und Kontakt (#1253): Der Name darf frei stehen, eine Wahl aus den Kontakten verknüpft ihn */}
      <Field
        label={
          <>
            Lieferant <FundMarke feld="supplierName" />
          </>
        }
        className="bd-lieferant"
        hint={supplierContactId ? "Aus den Kontakten gewählt." : undefined}
      >
        {(control) => (
          // Ohne eigene Box im Raster: nur die Marke für die Fundstelle (#2028)
          <div data-fund="supplierName" style={{ display: "contents" }}>
            <ContactCombobox
              {...control}
              rolle="lieferant"
              contacts={data.suppliers}
              contactId={supplierContactId ?? ""}
              freitext={{ value: supplierName, onInput: touch(typeSupplierName) }}
              placeholder="Name oder Kontakt suchen"
              disabled={fieldsDisabled}
              onChoose={(id) => touch(pickSupplier)(data.suppliers.find((s) => s.id === id) ?? null)}
              onCreate={readOnly ? undefined : setNewSupplierName}
            />
          </div>
        )}
      </Field>
      <NewContactDialog
        rolle="lieferant"
        name={newSupplierName}
        // Anschrift und E-Mail aus E-Rechnung oder KI-Auslesung, Name und USt-IdNr. wie am Beleg; die IBAN nur als Vorschlag zum Übernehmen (#329)
        prefill={{
          ...data.supplierSuggestion?.contact,
          ...(supplierName ? { name: supplierName } : {}),
          ...(supplierUstId ? { ustId: supplierUstId } : {}),
        }}
        ibanSuggestion={data.supplierSuggestion?.iban ?? null}
        onSaved={(saved) => touch(pickSupplier)(savedAsChoice(saved))}
        onPickExisting={(id) => touch(pickSupplier)(data.suppliers.find((c) => c.id === id) ?? null)}
        onClose={() => setNewSupplierName(null)}
      />
    </>
  );
}
