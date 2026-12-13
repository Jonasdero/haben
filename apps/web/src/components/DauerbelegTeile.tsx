import {
  flaecheMoeglich,
  formatEuro,
  ownerLabels,
  PRIVATENTNAHME,
  RECURRENCE_KEYS,
  RECURRENCES,
  type Recurrence,
  recurrenceParts,
  type Rechtsform,
} from "@haben/core";
import type { Betragszeile } from "../lib/betragszeile.ts";
import { satzVergeben, zeilenKategorie } from "../lib/dauerbeleg.ts";
import type { PlaceholderGroup } from "../lib/placeholders.ts";
import { entnahmeAusFlaeche, flaecheAendern, LEERE_FLAECHE } from "../lib/flaeche.ts";
import { CategoryCombobox } from "./CategoryCombobox.tsx";
import type { SteuerNachweis } from "./DauerbelegDokument.tsx";
import { DauerbelegFlaeche, DauerbelegFlaechePunkt } from "./DauerbelegFlaeche.tsx";
import { ContactCombobox, type ContactChoice } from "./ContactCombobox.tsx";
import type { DauerbelegValues } from "./DauerbelegForm.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { AddButton } from "./AddButton.tsx";
import { asCombobox, PlaceholderField } from "./PlaceholderField.tsx";

/* Abschnitte des Formulars für einen Dauerbeleg (DauerbelegForm.tsx) */

export type Rate = 1900 | 700 | 0;
export const RATES: Rate[] = [1900, 700, 0];

/** Bearbeitbarer Stand ohne Beträge; Fälligkeit und Ende als Text */
export type DauerbelegState = Omit<DauerbelegValues, "amounts" | "taxShown" | "kleinbetrag" | "endDate" | "dueDays"> & {
  endDate: string;
  dueDays: string;
};

export type Fehler = (key: string) => string | undefined;
type TeilProps = { v: DauerbelegState; set: (patch: Partial<DauerbelegState>) => void; error: Fehler };

/** Aus eigenem Geld bezahlt heißt je nach Rechtsform Privateinlage oder Verrechnungskonto des Gesellschafters */
const paymentLabels = (rechtsform: Rechtsform) =>
  ({ bank: "Über das Geschäftskonto (Bankabgleich)", privat: ownerLabels(rechtsform).documentPaid, kasse: "Bar aus der Kasse" }) as const;

export function DauerbelegAllgemein({
  v,
  platzhalter,
  set,
  error,
  suppliers,
  categories,
  rechtsform,
  pickSupplier,
  onCreateSupplier,
}: TeilProps & {
  /** Platzhalter für Vertragsnummer und Notiz (dauerbelegPlatzhalter) */
  platzhalter: readonly PlaceholderGroup[];
  suppliers: ContactChoice[];
  categories: { value: string; label: string }[];
  rechtsform: Rechtsform;
  pickSupplier: (supplier: ContactChoice | null) => void;
  onCreateSupplier: (name: string) => void;
}) {
  return (
    <section className="form-section" aria-labelledby="dauerbeleg-allgemein">
      <h2 id="dauerbeleg-allgemein">Allgemein</h2>
      <Field label="Bezeichnung" error={error("name")}>
        {(control) => (
          <input
            {...control}
            value={v.name}
            onChange={(e) => set({ name: e.target.value })}
            maxLength={200}
            placeholder="z. B. Büromiete Hafenstraße"
            required
          />
        )}
      </Field>
      <Field label="Aus den Kontakten">
        {(control) => (
          <ContactCombobox
            {...control}
            rolle="lieferant"
            contacts={suppliers}
            contactId={v.supplierContactId ?? ""}
            onChoose={(id) => pickSupplier(suppliers.find((s) => s.id === id) ?? null)}
            onCreate={onCreateSupplier}
          />
        )}
      </Field>
      <div className="form-row cols-2">
        <Field label="Lieferant" error={error("supplier")}>
          {(control) => (
            <input
              {...control}
              value={v.supplierName}
              onChange={(e) => set({ supplierName: e.target.value, supplierContactId: null })}
              maxLength={200}
              placeholder="Vermieter, Versicherung, Leasinggeber"
              required
            />
          )}
        </Field>
        <Field label="USt-IdNr. des Lieferanten (optional)">
          {(control) => (
            <input
              {...control}
              value={v.supplierUstId}
              onChange={(e) => set({ supplierUstId: e.target.value })}
              maxLength={20}
              spellCheck={false}
              autoCapitalize="off"
            />
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Kategorie" error={error("category")}>
          {(control) => <CategoryCombobox {...control} categories={categories} value={v.category} onChoose={(category) => set({ category })} required />}
        </Field>
        <Field label="Bezahlung">
          {(control) => (
            <select {...control} value={v.payment} onChange={(e) => set({ payment: e.target.value as DauerbelegValues["payment"] })}>
              {Object.entries(paymentLabels(rechtsform)).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {/* Platzhalter wie bei wiederkehrenden Rechnungen (#2855); Haben ersetzt sie beim Anlegen jedes Belegs mit dessen Termin */}
      <PlaceholderField
        label="Vertrags- oder Kundennummer (optional)"
        placeholders={platzhalter}
        value={v.reference}
        hint="Steht als Rechnungsnummer an jedem Beleg und hilft im Bankabgleich. Platzhalter setzt Haben mit dem Termin des Belegs ein."
      >
        {(control) => <input {...asCombobox(control)} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={100} />}
      </PlaceholderField>
    </section>
  );
}

export function DauerbelegTermine({
  v,
  set,
  error,
  isNew,
  onTerminUngueltig,
}: TeilProps & { isNew: boolean; onTerminUngueltig: (ungueltig: boolean) => void }) {
  const { weeks } = recurrenceParts(v.recurrence);
  return (
    <section className="form-section" aria-labelledby="dauerbeleg-termine">
      <h2 id="dauerbeleg-termine">Termine</h2>
      {/* Die Hinweise stehen unter der Zeile, damit beide Felder einer Zeile auf einer Höhe bleiben */}
      <div className="form-row cols-2">
        <Field label={isNew ? "Erster Beleg am" : "Nächster Beleg am"} describedBy="dauer-next-hint" error={error("nextDate")}>
          {(control) => <DatumFeld {...control} value={v.nextDate} onChange={(wert) => set({ nextDate: wert })} onUngueltig={onTerminUngueltig} required />}
        </Field>
        <Field label="Intervall">
          {(control) => (
            <select {...control} value={v.recurrence} onChange={(e) => set({ recurrence: e.target.value as Recurrence })}>
              {RECURRENCE_KEYS.map((key) => (
                <option key={key} value={key}>
                  {RECURRENCES[key]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <p id="dauer-next-hint" className="field-hint">
        Belegdatum, etwa der Zahlungsbeginn laut Vertrag.{" "}
        {weeks === null
          ? "Die folgenden Termine liegen am selben Tag im Monat; der 31. wird zum Monatsende."
          : `Die folgenden Termine liegen ${7 * weeks} Tage später, am selben Wochentag.`}{" "}
        Liegt er in der Vergangenheit, legt Haben die verpassten Belege mit ihrem Datum an.
      </p>
      <div className="form-row cols-2">
        <Field label="Fällig Tage nach dem Termin" describedBy="due-hint" error={error("due")}>
          {(control) => <input {...control} inputMode="numeric" value={v.dueDays} onChange={(e) => set({ dueDays: e.target.value })} />}
        </Field>
        <Field label="Endet nach dem (optional)" error={error("endDate")}>
          {(control) => <DatumFeld {...control} value={v.endDate} onChange={(wert) => set({ endDate: wert })} />}
        </Field>
      </div>
      <p id="due-hint" className="field-hint">
        0 = am Termin, etwa 3 für eine Miete bis zum dritten des Monats.
      </p>
    </section>
  );
}

export function DauerbelegBetraege(props: {
  v: DauerbelegState;
  platzhalter: readonly PlaceholderGroup[];
  set: (patch: Partial<DauerbelegState>) => void;
  error: Fehler;
  categories: { value: string; label: string }[];
  /** Kategorie, mit der die Vorlage geladen wurde: Eine Zeile, die sie trägt, folgt einem Wechsel (#2875) */
  geladen: string;
  amounts: Betragszeile[];
  /** Netto und Steuer je Zeile in Cent, wie eingegeben: daraus folgt die Entnahme an einer Fläche */
  parsed: readonly { net: number; tax: number }[];
  nachweis: SteuerNachweis;
  sums: { net: number; tax: number; gross: number };
  updateAmount: (key: number, patch: Partial<Omit<Betragszeile, "key">>) => void;
  removeAmount: (key: number) => void;
  /** Eine Zeile mit einem Satz, den ihre Kategorie noch nicht trägt (#2816) */
  addRate: (kategorie: string) => void;
  addFlaeche: (key: number) => void;
}) {
  const { v, platzhalter, set, error, categories, geladen, amounts, parsed, nachweis, sums, updateAmount, addRate, removeAmount, addFlaeche } = props;
  const taxShown = nachweis === "ausweis";
  // Kleinbetragsrechnung: nur der Endbetrag je Satz, Haben teilt ihn auf (§ 35 Abs. 1 UStDV)
  const nurBrutto = nachweis === "kleinbetrag";
  // Eine Entnahme mit Fläche steht als Unterzeile unter ihrer Position (#2812), nicht als eigene Betragszeile
  const unterzeile = (a: Betragszeile) => a.flaeche !== undefined && a.parentKey != null;
  const sichtbar = amounts.filter((a) => !unterzeile(a));
  // Die Kategorie der Vorlage hat noch einen freien Satz: nur dann lässt sich eine Zeile hinzufügen (#2816)
  const vorlage = { gewaehlt: v.category, geladen };
  const satzFrei = RATES.some((r) => !satzVergeben(amounts, vorlage, r));
  /** Die Entnahme, die aus der Fläche folgt: aus dem ganzen Betrag der Position (flaechenTeile, B2) */
  const entnahmeVon = (ausgang: Betragszeile, anteil: Betragszeile) => entnahmeAusFlaeche(parsed[amounts.indexOf(ausgang)], anteil.flaeche ?? LEERE_FLAECHE);
  return (
    <section className="form-section" aria-labelledby="dauerbeleg-betraege">
      <h2 id="dauerbeleg-betraege">Beträge je Termin</h2>
      <div className="dauerbeleg-positionen">
        {sichtbar.map((a, nr) => {
          const nummer = nr + 1;
          // Ohne eigene Kategorie gilt die der Vorlage, eine Zeile mit der geladenen folgt ihrem Wechsel; die Auswahl zeigt, was
          // gebucht wird (#2816, #2875)
          const eigene = zeilenKategorie(a.category, vorlage);
          const anteile = amounts.filter((x) => unterzeile(x) && a.zeilenKey !== undefined && x.parentKey === a.zeilenKey);
          // Eine Entnahme unter der Position, auch eine nach Prozent aus #1975: Sie wird zur Zeile nach Fläche, nicht verdoppelt
          const entnahmeDa = amounts.find((x) => a.zeilenKey !== undefined && x.category === PRIVATENTNAHME && x.parentKey === a.zeilenKey);
          return (
            <div key={a.key} className="dauerbeleg-zeile">
              <Field label={<>Kategorie {nummer}</>} error={error(`kategorie-${a.key}`)}>
                {(control) => (
                  <CategoryCombobox
                    {...control}
                    label={`Kategorie Position ${nummer}`}
                    categories={categories}
                    value={eigene}
                    onChoose={(category) => updateAmount(a.key, { category: category === "" ? null : category })}
                  />
                )}
              </Field>
              <Field label={<>Steuersatz {nummer}</>} error={error(`satz-${a.key}`)}>
                {(control) => (
                  <select {...control} value={a.taxRate} onChange={(e) => updateAmount(a.key, { taxRate: Number(e.target.value) as Rate })}>
                    {/* Je Kategorie einmal: Eine Position in einer anderen Kategorie darf denselben Satz tragen (#2816) */}
                    {RATES.filter((r) => r === a.taxRate || !satzVergeben(amounts, vorlage, r, eigene, amounts.indexOf(a))).map((r) => (
                      <option key={r} value={r}>
                        {r / 100} %
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {!nurBrutto && (
                <Field label={<>Netto {nummer}</>} error={error(`netto-${a.key}`) ?? (nr === sichtbar.length - 1 ? error("summe") : undefined)}>
                  {(control) => (
                    <input {...control} inputMode="decimal" className="num" value={a.net} onChange={(e) => updateAmount(a.key, { net: e.target.value })} />
                  )}
                </Field>
              )}
              {taxShown && (
                <Field label={<>Umsatzsteuer {nummer}</>} error={error(`steuer-${a.key}`)}>
                  {(control) => (
                    <input
                      {...control}
                      inputMode="decimal"
                      className="num"
                      value={a.tax}
                      onChange={(e) => updateAmount(a.key, { tax: e.target.value, taxTouched: true })}
                    />
                  )}
                </Field>
              )}
              {(taxShown || nurBrutto) && (
                <Field label={<>Brutto {nummer}</>} error={error(`brutto-${a.key}`) ?? (nurBrutto && nr === sichtbar.length - 1 ? error("summe") : undefined)}>
                  {(control) => (
                    <input {...control} inputMode="decimal" className="num" value={a.gross} onChange={(e) => updateAmount(a.key, { gross: e.target.value })} />
                  )}
                </Field>
              )}
              <div className="zeilen-aktionen">
                {flaecheMoeglich(eigene) && (
                  <DauerbelegFlaechePunkt
                    nummer={nummer}
                    flaeche={anteile.length > 0}
                    entnahme={entnahmeDa !== undefined}
                    hinzufuegen={() => addFlaeche(a.key)}
                  />
                )}
                {sichtbar.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-danger"
                    aria-label={`Position ${nummer} entfernen`}
                    onClick={() => removeAmount(a.key)}
                  >
                    <Icon name="close" size={16} />
                  </button>
                )}
              </div>
              {anteile.map((anteil) => (
                <DauerbelegFlaeche
                  key={anteil.key}
                  id={`dauerbeleg-flaeche-${anteil.key}`}
                  flaeche={anteil.flaeche!}
                  nummer={nummer}
                  kategorie={eigene}
                  entnahme={entnahmeVon(a, anteil)}
                  steuerAusgewiesen={taxShown}
                  fehler={error(`flaeche-${anteil.key}`)}
                  entfernen={() => removeAmount(anteil.key)}
                  onAendern={(teil) => updateAmount(anteil.key, { flaeche: flaecheAendern({ ...anteil.flaeche!, ...teil }).flaeche })}
                />
              ))}
            </div>
          );
        })}
      </div>
      {satzFrei && (
        <AddButton flush onClick={() => addRate(v.category)}>
          Steuersatz hinzufügen
        </AddButton>
      )}
      <p className="dauerbeleg-summe">
        Je Termin: {formatEuro(sums.net)} netto{nachweis !== "keine" ? ` + ${formatEuro(sums.tax)} Umsatzsteuer` : ""} ={" "}
        <strong>{formatEuro(sums.gross)}</strong>
      </p>
      <PlaceholderField
        label="Notiz an jedem Beleg (optional)"
        placeholders={platzhalter}
        value={v.note}
        hint="Platzhalter setzt Haben mit dem Termin des Belegs ein."
      >
        {(control) => <textarea {...control} value={v.note} onChange={(e) => set({ note: e.target.value })} maxLength={2000} rows={2} />}
      </PlaceholderField>
    </section>
  );
}
