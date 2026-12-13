import { continuesQuoteBlock, discountedLineAmount, formatCurrency, formatPercent, lineSubtotals, type PriceMode, type TaxBreakdown } from "@haben/core";
import { useRouteContext } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import type { LineState } from "../lib/editor-lines.ts";
import { useWidthStep } from "../lib/use-width-step.ts";
import { CatalogCombobox } from "./ArticleCombobox.tsx";
import { AddAlternative, appendLine, AddLine, positionNumbers } from "./QuoteLines.tsx";
import { ABSCHNITT_ID } from "./invoice-editor-abschnitte.ts";
import { Segmented } from "./Segmented.tsx";
import { EditorLineRow } from "./InvoiceEditorLineRow.tsx";
import { AddButton } from "./AddButton.tsx";
import { BelegText, PLATZHALTER_HINWEIS } from "./BelegText.tsx";
import { GroupedNumberingField } from "./LineLayout.tsx";
import { RemoveButton } from "./LineHeader.tsx";
import { LineRows } from "./LineRows.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";
import { BELEG_NAMEN, belegPlatzhalter } from "./beleg-platzhalter-werte.ts";

// Karte „Positionen“: Einleitung, je Zeile eine Position, Gesamtrabatt und Hinweis

/**
 * Ab dieser Breite steht eine Position in einer Reihe: Zahlen (612 px) und Art.-Nr. lassen der Bezeichnung so noch 172 px.
 * So steht die Karte bei 1280 px Fenster schon einreihig, auch mit Scrollleiste (911 px, ohne 926 px). Mit der Spalte für
 * § 35a EStG braucht die Reihe 240 px mehr
 */
export const EINZEILIG_AB = 908;
export const EINZEILIG_AB_MIT_ARBEITSKOSTEN = 1148;

export type PositionenBreite = "breit" | "mittel" | "schmal" | "handy";

/** Breitenstufen der Positionskarte nach ihrer eigenen Inhaltsbreite (#358, ohne CSS container-type wegen Chromium-159-Bug #2611) */
export function positionenBreite(px: number, einzeiligAb = EINZEILIG_AB): PositionenBreite {
  if (px >= einzeiligAb) return "breit";
  if (px <= 520) return "handy";
  // Bis 720 px: Die Zahlenreihe von mittel (622 px) passt mit Innenabstand, Einzug einer Alternative, Rahmen einer
  // Gruppe und Touch-Knöpfen nicht in eine Reihe. Griff und Nummer stehen in der Linie über der Position (#355)
  if (px <= 720) return "schmal";
  return "mittel";
}

/** Misst die Breite der Positionskarte; `ref` und `step` gehören an `.positionen-beleg-rahmen` (`data-breite`) */
export function usePositionenBreite(einzeiligAb: number) {
  const stufe = useCallback((px: number) => positionenBreite(px, einzeiligAb), [einzeiligAb]);
  return useWidthStep(stufe, "mittel");
}

export function InvoiceEditorLines({ editor }: { editor: InvoiceEditorModel }) {
  const {
    abschnitt,
    arbeitskostenAusweisen,
    currencyCode,
    discountIssue,
    discountText,
    editable,
    groupedNumbering,
    grossPrices,
    intro,
    kindIssue,
    lines,
    note,
    previewGross,
    previewNet,
    previewTaxes,
    priceMode,
    quote,
    setDiscountText,
    setGroupedNumbering,
    setPriceMode,
    showsVat,
    touch,
  } = editor;
  const rahmen = usePositionenBreite(arbeitskostenAusweisen ? EINZEILIG_AB_MIT_ARBEITSKOSTEN : EINZEILIG_AB);
  // Seltenes steht als stiller Knopf da, bis es gebraucht wird; was einen Wert hat, bleibt stehen (DESIGN.md, Positionen im Editor)
  const [zeigt, setZeigt] = useState({ einleitung: intro.trim() !== "", hinweis: note.trim() !== "" });
  const oeffnen = (feld: keyof typeof zeigt) => setZeigt((aktuell) => ({ ...aktuell, [feld]: true }));
  // Der Gesamtrabatt steht als Zeile der Summen, sobald gesetzt oder gewählt; offen hält ihn der Editor, damit ein Fehler am
  // Server ihn zeigt (use-invoice-editor-abschnitte)
  const rabattZeile = abschnitt("rabatt");
  const rabattOffen = rabattZeile.offen || discountText.trim() !== "";
  return (
    <section className="card card-editor positionen-karte-beleg" aria-labelledby="lines-heading">
      <div className="editor-karten-kopf">
        <h2 id="lines-heading">Positionen</h2>
        {showsVat && (
          <span className="positionen-basis">
            <span className="small muted" aria-hidden="true">
              Preise
            </span>
            <Segmented label="Preise der Positionen" options={PREISE} value={priceMode} onChange={touch(setPriceMode)} disabled={!editable} />
          </span>
        )}
      </div>
      <EditorText editor={editor} art="kopf" offen={zeigt.einleitung} onOeffnen={() => oeffnen("einleitung")} />
      <div className="positionen-beleg-rahmen" ref={rahmen.ref} data-breite={rahmen.step}>
        {/* Kein Spaltenkopf: Jedes Feld nennt seinen Namen darüber, wie im Beleg (#355) */}
        <SortierbarePositionen editor={editor} />
        {kindIssue && (
          <p className="field-error" role="alert" style={{ margin: 0 }}>
            {kindIssue}.
          </p>
        )}
        <PositionenAktionen editor={editor} rabatt={!rabattOffen} onRabatt={() => rabattZeile.onOffen(true)} />
        <GroupedNumberingField lines={lines} checked={groupedNumbering} onChange={setGroupedNumbering} />
        <Summen
          geld={(cents) => formatCurrency(cents, currencyCode)}
          netto={previewNet}
          brutto={previewGross}
          steuern={showsVat ? previewTaxes : null}
          name={quote ? "Angebotssumme" : "Gesamtbetrag"}
          hinweis={quote && lines.some((l) => l.kind !== null) ? "Optionale Positionen und Alternativen zählen nicht mit" : null}
          rabatt={
            rabattOffen
              ? {
                  text: discountText,
                  fehler: discountIssue,
                  basis: grossPrices ? "brutto" : "netto",
                  onChange: touch(setDiscountText),
                  onEntfernen: () => {
                    touch(setDiscountText)("");
                    rabattZeile.onOffen(false);
                  },
                }
              : null
          }
        />
      </div>
      <EditorText editor={editor} art="fuss" offen={zeigt.hinweis} onOeffnen={() => oeffnen("hinweis")} />
    </section>
  );
}

/** Unter den Positionen: neue Position, Artikel aus dem Katalog, Überschrift, Zwischensumme und Gesamtrabatt */
function PositionenAktionen({ editor, rabatt, onRabatt }: { editor: InvoiceEditorModel; rabatt: boolean; onRabatt: () => void }) {
  const { articles, editable, insertArticle, lines, updateLine } = editor;
  return (
    // Linie darüber schließt die letzte Position ab: Die Knöpfe gehören zur Liste, nicht zu ihr (#355)
    <div className="actions positionen-aktionen">
      <AddLine editor={editor} />
      {articles.length > 0 && <CatalogCombobox articles={articles} onPick={insertArticle} />}
      {editable && (
        <>
          {/* Gliederung von oben nach unten: neuer Abschnitt mit Überschrift, Zwischensumme hinter der letzten Position;
            mitten in der Liste über das Menü ⋯ der Position */}
          <AddButton
            name="Position mit Überschrift hinzufügen"
            onClick={() => appendLine(editor, { heading: "" })}
            fokus={() => [...document.querySelectorAll<HTMLElement>("input.line-heading")].at(-1)}
          >
            Überschrift
          </AddButton>
          {/* Fehlt, solange die letzte Position schon eine hat, statt gesperrt ohne Grund dazustehen (DESIGN.md, Gesperrte Knöpfe) */}
          {lines.length > 0 && lines.at(-1)?.subtotalAfter !== true && (
            <AddButton
              name="Zwischensumme nach der letzten Position hinzufügen"
              // Der Knopf fehlt danach; den Fokus nimmt der Mülleimer der neuen Zwischensumme
              fokus={() => [...document.querySelectorAll<HTMLElement>(".line-subtotal-row > .btn-danger")].at(-1)}
              onClick={() => {
                const letzte = lines.at(-1);
                if (letzte) updateLine(letzte.key, { subtotalAfter: true });
              }}
            >
              Zwischensumme
            </AddButton>
          )}
          {rabatt && (
            <AddButton name="Gesamtrabatt hinzufügen" onClick={onRabatt}>
              Gesamtrabatt
            </AddButton>
          )}
        </>
      )}
    </div>
  );
}

/** Kopftext oder Fußtext des Belegs mit den Feldern des Editors */
function EditorText({ editor, art, offen, onOeffnen }: { editor: InvoiceEditorModel; art: "kopf" | "fuss"; offen: boolean; onOeffnen: () => void }) {
  const { contactId, editable, intro, note, setIntro, setNote, textBlocks, touch } = editor;
  const { firma } = useRouteContext({ from: "/_app" });
  return (
    <BelegText
      art={art}
      offen={offen}
      onOeffnen={onOeffnen}
      hint={editable ? PLATZHALTER_HINWEIS : undefined}
      value={art === "kopf" ? intro : note}
      onChange={touch(art === "kopf" ? setIntro : setNote)}
      blocks={textBlocks}
      contactId={contactId || null}
      placeholders={editable ? belegPlatzhalter(editor, firma) : []}
      known={BELEG_NAMEN}
    />
  );
}

export const PREISE: { value: PriceMode; label: string; name: string }[] = [
  { value: "netto", label: "Netto", name: "Netto, zuzüglich Umsatzsteuer: üblich zwischen Unternehmen" },
  { value: "brutto", label: "Brutto", name: "Brutto, inklusive Umsatzsteuer: Endpreise für Verbraucher" },
];

interface RabattZeile {
  text: string;
  fehler: string | null;
  basis: "netto" | "brutto";
  onChange: (text: string) => void;
  onEntfernen: () => void;
}

/**
 * Summen unter den Positionen, rechtsbündig wie am Beleg und in der Folge des Blatts: Gesamtrabatt, Netto, Umsatzsteuer je
 * Steuersatz, Gesamtbetrag. `steuern` null: Die Behandlung weist keine Umsatzsteuer aus, es bleibt die eine Summe.
 */
export function Summen(props: {
  geld: (cents: number) => string;
  netto: number;
  brutto: number;
  steuern: readonly TaxBreakdown[] | null;
  name: string;
  hinweis: string | null;
  rabatt: RabattZeile | null;
}) {
  const { geld, netto, brutto, steuern, name, hinweis, rabatt } = props;
  return (
    <table className="summen-tabelle editor-summe">
      <tbody>
        {rabatt && (
          <>
            <tr>
              <th scope="row" id={ABSCHNITT_ID.rabatt}>
                Gesamtrabatt
              </th>
              <td className="num">
                {/* Mülleimer vor dem Feld: So endet das Feld an der Kante der Beträge darunter */}
                <span className="editor-rabatt">
                  <RemoveButton
                    name="Gesamtrabatt entfernen"
                    onClick={rabatt.onEntfernen}
                    danach={() => document.querySelector<HTMLElement>('button[aria-label="Gesamtrabatt hinzufügen"]')}
                  />
                  <input
                    className="zeilen-feld num"
                    name="discount"
                    aria-label="Gesamtrabatt, Prozent oder Betrag"
                    aria-invalid={rabatt.fehler ? true : undefined}
                    aria-describedby="gesamtrabatt-hinweis"
                    value={rabatt.text}
                    placeholder="5 % / 100 €"
                    autoComplete="off"
                    autoFocus={rabatt.text === ""}
                    onChange={(e) => rabatt.onChange(e.target.value)}
                  />
                </span>
              </td>
            </tr>
            <tr>
              <td colSpan={2} id="gesamtrabatt-hinweis" className={rabatt.fehler ? "field-error" : "small muted"}>
                {rabatt.fehler ?? `Prozent oder Betrag (${rabatt.basis}). Skonto bleibt davon getrennt.`}
              </td>
            </tr>
          </>
        )}
        {steuern && (
          <>
            <tr>
              <th scope="row">Summe netto</th>
              <td className="num">{geld(netto)}</td>
            </tr>
            {(steuern.length > 0 ? steuern : [{ rate: 1900, tax: 0 }]).map((satz) => (
              <tr key={satz.rate}>
                <th scope="row">Umsatzsteuer {formatPercent(satz.rate)}</th>
                <td className="num">{geld(satz.tax)}</td>
              </tr>
            ))}
          </>
        )}
        <tr className="summen-gesamt">
          <th scope="row">{name}</th>
          <td className="num">{geld(brutto)}</td>
        </tr>
        {hinweis && (
          <tr>
            <td colSpan={2} className="small muted">
              {hinweis}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** Im Angebot wandert eine Hauptposition mit ihren Alternativen (#358) */
const angebotsBlock = (list: LineState[], i: number) =>
  continuesQuoteBlock(
    list.map((l) => l.kind),
    i,
  );

/** Die Positionen, mit Griff zum Verschieben; Überschrift und Zwischensumme als eigene Zeilen (LineRows) */
function SortierbarePositionen({ editor }: { editor: InvoiceEditorModel }) {
  const { currencyCode, groupedNumbering, lines, parsed, quote, setDirty, setLines, updateLine } = editor;
  // Zwischensummen wie auf dem Blatt (#2084); eine unvollständige Position zählt wie in der Summe noch nicht mit
  const subtotals = lineSubtotals(
    parsed,
    (p) => (p.valid ? discountedLineAmount(p) : 0),
    (p) => !quote || p.kind === null,
    groupedNumbering,
  );
  const nummern = positionNumbers(lines, quote, groupedNumbering);
  return (
    <LineRows
      lines={lines}
      setLines={(update) => {
        setLines(update);
        setDirty(true);
      }}
      nummern={nummern}
      grouped={groupedNumbering}
      subtotals={subtotals}
      formatAmount={(cents) => formatCurrency(cents, currencyCode)}
      continuesLine={quote ? angebotsBlock : undefined}
      updateHeading={(key, heading) => updateLine(key, { heading })}
      removeLayout={(key, was) => updateLine(key, was === "ueberschrift" ? { heading: null } : { subtotalAfter: false })}
      renderLine={(line, index, griff) => <EditorLineRow key={line.key} editor={editor} line={line} index={index} nummer={nummern[index]!} griff={griff} />}
      // Unter der letzten Alternative einer normalen Position (#358)
      unterBlock={(index) =>
        quote && lines[index]!.kind === null && <AddAlternative key="alternative" editor={editor} index={index} nummer={nummern[index]!} />
      }
    />
  );
}
