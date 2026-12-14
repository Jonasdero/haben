import { formatCurrency, formatQuantity } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { Accordion, useAbschnitteHalten } from "../../../components/Accordion.tsx";
import { ContactCombobox } from "../../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { EditorHeaderGrid } from "../../../components/EditorHeaderGrid.tsx";
import { Field } from "../../../components/Field.tsx";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { bezugKurz } from "../../../components/invoice-editor-abschnitte.ts";
import { LinesCard } from "../../../components/LinesCard.tsx";
import { BELEG_NAMEN, BESTAETIGUNG_PLATZHALTER } from "../../../components/beleg-platzhalter-werte.ts";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../../lib/jahre.ts";
import type { ConfirmationFormState, NewConfirmation } from "./neu.tsx";

// Karten der neuen Auftragsbestätigung wie im Rechnungseditor (DESIGN.md, Beleg-Editoren): Auftragsdaten, Positionen und das
// Seltene eingeklappt. Aus einem Angebot stehen dessen Positionen fest da

export const CONFIRMATION_FORM_ID = "confirmation-form";
export const MIN_ISSUE_DATE = `${ERSTES_JAHR}-01-01`;
export const MAX_ISSUE_DATE = `${LETZTES_JAHR}-12-31`;

/** Anker-ID der Überschrift je eingeklapptem Abschnitt und die Felder darin (useAbschnitte) */
export const CONFIRMATION_ABSCHNITT_ID = { bestellung: "bestaetigung-bestellung" } as const;
export const CONFIRMATION_FELDER = { bestellung: /^buyerOrderReference$/ };

/** Wer und wann: Kunde oder das Angebot, Belegdatum, bei der direkten Bestätigung die Leistung */
export function ConfirmationDetails({ form }: { form: ConfirmationFormState }) {
  const { quote, direct, check } = form;
  return (
    <section className="card card-editor" aria-labelledby="auftrag">
      <h2 id="auftrag">Auftragsdaten</h2>
      <EditorHeaderGrid>
        {quote ? (
          <p className="ek-kunde" style={{ margin: 0 }}>
            Aus Angebot{" "}
            <Link to="/angebote/$id" params={{ id: quote.id }}>
              {quote.number}
            </Link>{" "}
            für {quote.customer}
          </p>
        ) : (
          <Field label="Kunde" error={check.error("contact")} className="ek-kunde">
            {(control) => (
              <ContactCombobox
                {...control}
                rolle="kunde"
                contacts={form.allContacts}
                contactId={form.contactId}
                onChoose={form.setContactId}
                onCreate={form.setNewName}
                required
              />
            )}
          </Field>
        )}
        <Field label="Belegdatum" error={check.error("date")} className="ek-datum">
          {(control) => (
            <DatumFeld {...control} name="issueDate" min={form.minDate} max={MAX_ISSUE_DATE} value={form.issueDate} onChange={form.setIssueDate} required />
          )}
        </Field>
        {direct && (
          <>
            <Field label="Leistung von" className="ek-datum">
              {(control) => <DatumFeld {...control} name="serviceFrom" value={form.serviceFrom} onChange={form.setServiceFrom} />}
            </Field>
            <Field label="Leistung bis" error={check.error("serviceTo")} className="ek-datum">
              {(control) => <DatumFeld {...control} name="serviceTo" value={form.serviceTo} onChange={form.setServiceTo} />}
            </Field>
          </>
        )}
      </EditorHeaderGrid>
    </section>
  );
}

/** Die Positionen, die der Kunde im Angebot angenommen hat; sie stehen fest */
export function QuotePositions({ quote }: { quote: NonNullable<NewConfirmation["quote"]> }) {
  return (
    <section className="card" aria-labelledby="auswahl">
      <h2 id="auswahl">Angenommene Positionen</h2>
      <ul>
        {quote.lines.map((line) => (
          <li key={line.position}>
            {formatQuantity(line.quantity)} {line.unit} {line.description}
          </li>
        ))}
      </ul>
      <p>
        <strong>{formatCurrency(quote.gross, quote.currency)} brutto</strong>
      </p>
    </section>
  );
}

/** Positionen der direkten Bestätigung, gebaut wie in Rechnung und Serie (LinesCard) */
export function ConfirmationLines({ form, direct }: { form: ConfirmationFormState; direct: NonNullable<NewConfirmation["direct"]> }) {
  return (
    <LinesCard
      lines={form.lines}
      setLines={form.setLines}
      parsed={form.parsed}
      special={form.special}
      // Ohne Steuerausweis (Kleinunternehmer) gelten die Preise ohne Wahl
      priceMode={form.special ? null : form.priceMode}
      setPriceMode={form.setPriceMode}
      units={direct.units}
      catalog={{ articles: direct.articles, language: form.allContacts.find((c) => c.id === form.contactId)?.language ?? "de" }}
      error={form.check.error}
      texte={{
        intro: form.intro,
        note: form.note,
        setIntro: form.setIntro,
        setNote: form.setNote,
        blocks: direct.textBlocks,
        contactId: form.contactId || null,
      }}
      platzhalterHinweis="Platzhalter wie {nummer} oder {betrag} setzt Haben beim Festschreiben ein."
      platzhalter={BESTAETIGUNG_PLATZHALTER}
      platzhalterNamen={BELEG_NAMEN}
      arbeitskosten={false}
      summe="Gesamtbetrag"
    />
  );
}

/** Was selten gebraucht wird, eingeklappt: die Bestellnummer des Kunden */
export function ConfirmationAbschnitte({ form }: { form: ConfirmationFormState }) {
  const { abschnitt, nachlauf } = useAbschnitteHalten(form.abschnitt, CONFIRMATION_ABSCHNITT_ID);
  return (
    <Accordion style={nachlauf ? { marginBottom: nachlauf } : undefined}>
      <EinklappAbschnitt
        titel="Bestellung"
        kurz={bezugKurz({ buyerOrderReference: form.orderNumber, sellerOrderReference: "", despatchAdviceReference: "", delivery: false })}
        ebene={2}
        {...abschnitt("bestellung")}
      >
        <Field label="Bestellnummer (optional)">
          {(control) => (
            <input {...control} name="buyerOrderReference" value={form.orderNumber} onChange={(e) => form.setOrderNumber(e.target.value)} maxLength={100} />
          )}
        </Field>
      </EinklappAbschnitt>
    </Accordion>
  );
}
