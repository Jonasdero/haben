import { VORSTEUER_HINWEIS } from "@haben/core";
import type { RefObject } from "react";
import type { Fehler } from "./DauerbelegTeile.tsx";
import { Field } from "./Field.tsx";
import { FilePicker } from "./FilePicker.tsx";

/* Abschnitt „Dokument“ des Formulars für einen Dauerbeleg (DauerbelegForm.tsx): Vertrag und was er zur Umsatzsteuer sagt */

/**
 * Was das Dokument zur Umsatzsteuer sagt: Steuer gesondert ausgewiesen (§ 14 Abs. 4 Nr. 8 UStG), nur Endbetrag und Steuersatz
 * bis 250 € je Termin (Kleinbetragsrechnung, § 33 UStDV, #1101) oder keine Steuer
 */
export type SteuerNachweis = "ausweis" | "kleinbetrag" | "keine";

const NACHWEIS_LABEL: Record<SteuerNachweis, string> = {
  ausweis: "Weist die Umsatzsteuer gesondert aus (Dauerrechnung oder Vertrag mit Steuerbetrag)",
  kleinbetrag: "Nennt nur Endbetrag und Steuersatz, höchstens 250 € je Termin (Kleinbetragsrechnung)",
  keine: "Weist keine Umsatzsteuer aus",
};

export function DauerbelegDokument(props: {
  error: Fehler;
  isNew: boolean;
  withoutFile: boolean;
  fileRef: RefObject<HTMLInputElement | null>;
  setHasFile: (has: boolean) => void;
  nachweis: SteuerNachweis;
  chooseNachweis: (nachweis: SteuerNachweis) => void;
  kleinunternehmer: boolean;
}) {
  const { error, isNew, withoutFile, fileRef, setHasFile, nachweis, chooseNachweis, kleinunternehmer } = props;
  return (
    <section className="form-section" aria-labelledby="dauerbeleg-dokument">
      <h2 id="dauerbeleg-dokument">Dokument</h2>
      <Field
        label={
          isNew
            ? "Vertrag oder Dauerrechnung"
            : withoutFile
              ? "Vertrag oder Dauerrechnung (vor dem Fortsetzen nötig)"
              : "Neuer Vertrag oder Nachtrag (optional, gilt für künftige Belege)"
        }
        hint="Der Vertrag ersetzt bei der Miete die monatliche Rechnung (GoBD: keine Buchung ohne Beleg). Jeder Beleg verweist auf diese Datei."
        error={error("file")}
      >
        {(control) => (
          <FilePicker
            {...control}
            inputRef={fileRef}
            accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.xml"
            required={isNew}
            onChange={(e) => setHasFile((e.target.files?.length ?? 0) > 0)}
          />
        )}
      </Field>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <legend>Umsatzsteuer im Dokument</legend>
        {(Object.keys(NACHWEIS_LABEL) as SteuerNachweis[]).map((n) => (
          <label key={n} className="checkbox">
            <input type="radio" name="steuer-nachweis" checked={nachweis === n} onChange={() => chooseNachweis(n)} />
            {NACHWEIS_LABEL[n]}
          </label>
        ))}
      </fieldset>
      {nachweis === "keine" && (
        <p className="small banner banner-info" style={{ margin: 0 }}>
          {VORSTEUER_HINWEIS} Wohnraum- und viele Gewerbemieten sind steuerfrei (§ 4 Nr. 12 UStG), Versicherungen ebenso.
        </p>
      )}
      {kleinunternehmer && <p className="field-hint">Als Kleinunternehmer ziehst du keine Vorsteuer ab; Haben bucht den Bruttobetrag als Aufwand.</p>}
    </section>
  );
}
