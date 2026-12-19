import { formatiereUstId, gruppierteIban } from "@haben/core";
import { useId, useRef, useState } from "react";
import type { ContactInput } from "../server/modules/stammdaten/index.ts";
import { Field } from "./Field.tsx";
import { IbanInput } from "./IbanInput.tsx";
import { ContactKommunikation } from "./ContactKommunikation.tsx";
import type { KommunikationEintrag } from "@haben/core";

// Abschnitte des Kontaktformulars (ContactForm): Allgemein, Anschrift, Steuer und Zahlung, Rechnungen

export interface IbanSuggestion {
  iban: string;
  source: "e-rechnung" | "ki";
  /** Textausschnitt des Belegs, in dem die IBAN steht (KI-Auslesung) */
  fundstelle: string | null;
  /** Prüfziffer nach ISO 13616 stimmt */
  valid: boolean;
}

/** Abschnitt „Allgemein“: Name, Rolle, Kontaktwege und Nummern; isNew: beim Anlegen nennt das Feld Kundennummer die voraussichtlich nächste (nextNumber) */
export function ContactBasics({
  initial,
  isNew,
  nextNumber,
  kommunikation,
  onKommunikation,
}: {
  initial: ContactInput;
  isNew: boolean;
  nextNumber: string | null;
  kommunikation: KommunikationEintrag[];
  onKommunikation: (liste: KommunikationEintrag[]) => void;
}) {
  const [kunde, setKunde] = useState(initial.isCustomer ?? true);
  const sammelHinweisId = useId();
  return (
    <section className="form-section" aria-labelledby="contact-basics">
      <h2 id="contact-basics">Allgemein</h2>
      <Field label="Name oder Firma">
        {(control) => <input {...control} name="name" defaultValue={initial.name} required autoComplete="off" placeholder="z. B. Muster GmbH" />}
      </Field>
      <fieldset className="field-group" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="small">Rolle</legend>
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
          <label className="checkbox">
            <input type="checkbox" name="isCustomer" defaultChecked={initial.isCustomer ?? true} onChange={(e) => setKunde(e.target.checked)} />
            Kunde
          </label>
          <label className="checkbox">
            <input type="checkbox" name="isSupplier" defaultChecked={initial.isSupplier ?? false} />
            Lieferant
          </label>
        </div>
        <p className="field-hint">Kunden stehen bei Rechnungen und Angeboten zur Auswahl, Lieferanten bei den Belegen. Beides geht.</p>
        {/* Gesperrte Felder gehen nicht mit: Wer kein Kunde ist, speichert auch keinen Sammelkontakt (#3442) */}
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              name="isSammelkontakt"
              defaultChecked={initial.isSammelkontakt ?? false}
              disabled={!kunde}
              aria-describedby={sammelHinweisId}
            />
            Sammelkontakt
          </label>
          <span id={sammelHinweisId} className="field-hint">
            Für viele Privatkunden, etwa aus einem Webshop: Rechnungen ohne USt-IdNr. des Käufers lassen sich diesem Kunden zuordnen, wenn das Fremdsystem ihn
            nennt.
          </span>
        </div>
      </fieldset>
      <ContactKommunikation value={kommunikation} onChange={onKommunikation} />
      <div className="form-row cols-2">
        <Field label="Kundennummer" hint={isNew && nextNumber ? `Leer lassen: Haben vergibt die nächste Nummer, voraussichtlich ${nextNumber}.` : undefined}>
          {(control) => (
            <input {...control} name="kundennummer" defaultValue={initial.kundennummer} placeholder={isNew && nextNumber ? nextNumber : "optional"} />
          )}
        </Field>
        <Field label="Lieferantennummer">
          {(control) => (
            <input
              {...control}
              name="lieferantennummer"
              defaultValue={initial.lieferantennummer}
              placeholder="optional, z. B. deine Kundennummer beim Lieferanten"
            />
          )}
        </Field>
      </div>
    </section>
  );
}

/** Abschnitt „Steuer und Zahlung“: USt-IdNr. (gehört dem Formular, für den Hinweis auf gleiche Nummern) und IBAN samt Vorschlag vom Beleg */
export function ContactTax({
  ustId,
  onUstId,
  iban,
  onIban,
  error,
  ibanSuggestion,
}: {
  ustId: string;
  onUstId: (ustId: string) => void;
  iban: string;
  onIban: (iban: string) => void;
  error: (name: "ustId" | "iban") => string | undefined;
  ibanSuggestion: IbanSuggestion | null;
}) {
  const ibanInput = useRef<HTMLInputElement>(null);
  const takeIban = (iban: string) => {
    onIban(gruppierteIban(iban));
    ibanInput.current?.focus();
  };
  return (
    <section className="form-section" aria-labelledby="contact-tax">
      <h2 id="contact-tax">Steuer und Zahlung</h2>
      <div className="form-row cols-2">
        <Field label="USt-IdNr." error={error("ustId")}>
          {(control) => (
            <input
              {...control}
              name="ustId"
              value={ustId}
              // Wie in den Firmendaten: ohne Trennzeichen beim Tippen am Ende und beim Verlassen, sonst springt der Cursor
              onChange={(e) => onUstId(e.target.selectionStart === e.target.value.length ? formatiereUstId(e.target.value) : e.target.value)}
              onBlur={(e) => onUstId(formatiereUstId(e.target.value))}
              placeholder="DE123456789"
              className="mono"
              spellCheck={false}
              autoCapitalize="off"
            />
          )}
        </Field>
        <div className="stack" style={{ gap: 4 }}>
          <Field label="IBAN" error={error("iban")} describedBy={ibanSuggestion ? "iban-suggestion" : undefined}>
            {(control) => (
              <IbanInput
                {...control}
                ref={ibanInput}
                name="iban"
                value={iban}
                onChange={onIban}
                placeholder="DE00 0000 0000 0000 0000 00"
                className="mono"
                spellCheck={false}
                autoCapitalize="off"
              />
            )}
          </Field>
          {ibanSuggestion && <IbanSuggestionHint suggestion={ibanSuggestion} onTake={() => takeIban(ibanSuggestion.iban)} />}
        </div>
      </div>
    </section>
  );
}

/** Abschnitt „Rechnungen“: die Sprache */
export function ContactInvoices({ initial }: { initial: ContactInput }) {
  return (
    <section className="form-section" aria-labelledby="contact-invoices">
      <h2 id="contact-invoices">Rechnungen</h2>
      <div className="form-row cols-2">
        <Field label="Sprache von Rechnungen und Angeboten">
          {(control) => (
            <select {...control} name="language" defaultValue={initial.language ?? "de"}>
              <option value="de">Deutsch</option>
              <option value="en">Englisch</option>
            </select>
          )}
        </Field>
      </div>
    </section>
  );
}

/** Vorschlag unter dem Feld: IBAN in Vierergruppen, Herkunft, Fundstelle und Prüfziffer; übernommen wird nur auf Klick */
function IbanSuggestionHint({ suggestion, onTake }: { suggestion: IbanSuggestion; onTake: () => void }) {
  return (
    <div id="iban-suggestion" className="small muted" style={{ overflowWrap: "anywhere" }}>
      Vorschlag vom Beleg: <span className="mono">{suggestion.iban.replace(/(.{4})/g, "$1 ").trim()}</span>,{" "}
      {suggestion.source === "e-rechnung" ? "aus der E-Rechnung (BT-84)" : "aus der KI-Auslesung"}
      {suggestion.fundstelle && <> („{suggestion.fundstelle}“)</>}.{" "}
      {suggestion.valid ? "Prüfziffer stimmt." : <strong style={{ color: "var(--danger-ink)" }}>Prüfziffer stimmt nicht.</strong>} Prüfe die IBAN beim
      Lieferanten, bevor du sie übernimmst.{" "}
      <button type="button" className="link-button" onClick={onTake}>
        IBAN übernehmen
      </button>
    </div>
  );
}
