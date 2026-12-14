import { discountedLineAmount, formatCurrency, ITEM_NUMBER_MAX } from "@haben/core";
import { type ReactNode, useState } from "react";
import { articleTexts, type LineState, nullPosition, type PositionsFeld, positionsSchluessel, sameText } from "../lib/editor-lines.ts";
import { unitOptions } from "../lib/units.ts";
import { canRemoveLine, KindTag, kindActions, mainNumberOf, positionNumbers, removeLine } from "./QuoteLines.tsx";
import { LineArbeitskosten } from "./ArbeitskostenField.tsx";
import { ArticleCombobox } from "./ArticleCombobox.tsx";
import { AddDescription, LineDescription } from "./LineDescription.tsx";
import { ComboField } from "./ComboField.tsx";
import { Field } from "./Field.tsx";
import { LineAmount } from "./LineCell.tsx";
import { lineLayoutActions, PREIS_AUSBLENDEN_HINWEIS } from "./LineLayout.tsx";
import { LineActions, LineHeader } from "./LineHeader.tsx";
import { ZeroHint, zeroHintId } from "./LineErrors.tsx";
import { Select } from "./Select.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

// Eine Position im Editor von Rechnung und Angebot: Bezeichnung mit Artikelsuche, Beschreibung, Zahlen und Knöpfe

export const STEUERSAETZE = [
  { value: "1900", label: "19 %" },
  { value: "700", label: "7 %" },
  { value: "0", label: "0 %" },
];

/** Spaltenkopf und Name am Handy: ob die Einzelpreise netto oder brutto gelten (#358) */
export const einzelpreisKopf = (brutto: boolean) => `Einzelpreis ${brutto ? "brutto" : "netto"}`;

/**
 * Meldung eines Felds der Position aus useSubmitCheck. Rot erst, wenn eine Aktion an ihm scheitert (Speichern,
 * Festschreiben, Als Artikel speichern), nicht schon beim Verlassen der Position (#355)
 */
const zellenFehler =
  (editor: InvoiceEditorModel, line: LineState) =>
  (feld: PositionsFeld): string | undefined =>
    editor.error(positionsSchluessel(line.key, feld)) ?? undefined;

/**
 * Eine Position: vorn Bezeichnung, Beschreibung und die Knöpfe zum Ergänzen, dahinter die Zahlen und Knöpfe. Ob beides
 * nebeneinander, untereinander oder die Zahlen in zwei Reihen stehen, entscheidet die Breite der Karte (styles.css, #358)
 */
export function EditorLineRow(props: { editor: InvoiceEditorModel; line: LineState; index: number; nummer: string; griff: ReactNode }) {
  const { editor, line, index, nummer, griff } = props;
  const { editable, quote, updateLine } = editor;
  const zelle = zellenFehler(editor, line);
  // Eine leere Beschreibung steht als Knopf da (#358). Einmal gezeigt, bleibt das Feld, auch wieder geleert: Jede Eingabe
  // hält es offen, sonst verschwände ein vorbelegtes Feld (Artikel, gespeicherter Entwurf) unter dem Fokus
  const [offen, setOffen] = useState(false);
  const oeffnen = () => setOffen(true);
  const zeigt = line.detail !== "" || offen;
  return (
    <div className={quote && line.kind ? `line-row with-discount line-${line.kind}` : "line-row with-discount"} data-line-key={line.key}>
      {/* Griff und Nummer (wie die Spalte „Pos.“ auf dem Blatt: 3, im Angebot 1a, gegliedert 2.1, #2259) vorn, ⋯ und Mülleimer
          am Ende der Linie über der Position: Sie trennt die Positionen, und Art.-Nr. und Zahlen haben die ganze Breite (#355) */}
      <LineHeader
        griff={griff}
        nummer={nummer}
        pos
        zusatz={<KindTag kind={quote ? line.kind : null} mainNumber={line.kind === "alternative" ? mainNumberOf(nummer) : null} hidePrice={line.hidePrice} />}
        aktionen={<InvoiceLineActions editor={editor} line={line} index={index} nummer={nummer} p={editor.parsed[index]!} />}
      />
      <div className="line-main">
        {/* Beschreibung und ihr Knopf stehen unter der Bezeichnung, bündig mit deren Feld */}
        <LineTitle editor={editor} line={line} nummer={nummer} fehler={zelle("bezeichnung")}>
          {zeigt && (
            <LineDescription
              nummer={nummer}
              value={line.detail}
              fokus={offen && line.detail === ""}
              onChange={(detail) => {
                oeffnen();
                updateLine(line.key, { detail });
              }}
            />
          )}
          {editable && !zeigt && (
            <div className="line-add">
              <AddDescription nummer={nummer} onClick={oeffnen} />
            </div>
          )}
        </LineTitle>
      </div>
      <LineZahlen
        line={line}
        nummer={nummer}
        parsed={editor.parsed[index]!}
        zelle={zelle}
        units={editor.units}
        amountLabel={editor.amountLabel}
        currencyCode={editor.currencyCode}
        grossPrices={editor.grossPrices}
        fixedRate={editor.fixedRate}
        mitRabatt
        update={(patch) => updateLine(line.key, patch)}
      />
      {nullPosition(editor.parsed[index]!) && <ZeroHint lineKey={line.key} />}
    </div>
  );
}

/** Zahlen der Position, jede mit ihrem Namen darüber: Menge mit Einheit, Einzelpreis, USt, Rabatt, Betrag */
export function LineZahlen({
  line,
  nummer,
  parsed: p,
  zelle,
  units,
  amountLabel,
  currencyCode,
  grossPrices,
  fixedRate,
  mitRabatt,
  update,
}: {
  line: LineState;
  nummer: string;
  parsed: Parameters<typeof discountedLineAmount>[0] & { valid: boolean };
  zelle: (feld: PositionsFeld) => string | undefined;
  units: readonly string[];
  amountLabel: string;
  currencyCode: string;
  grossPrices: boolean;
  fixedRate: LineState["taxRate"] | null;
  mitRabatt: boolean;
  update: (patch: Partial<LineState>) => void;
}) {
  return (
    <div className={mitRabatt ? "line-zahlen" : "line-zahlen line-zahlen-ohne-rabatt"}>
      {/* Der Name „Menge“ gehört zum Feld Menge; die Einheit daneben benennt ihr aria-label */}
      <Field className="line-cell" label="Menge" error={zelle("menge")}>
        {(control) => (
          <ComboField name={`Menge und Einheit Position ${nummer}`}>
            <input
              {...control}
              className="num"
              inputMode="decimal"
              aria-label={`Menge Position ${nummer}`}
              value={line.quantity}
              onChange={(e) => update({ quantity: e.target.value })}
            />
            {/* Zweites Feld im Rahmen von „Menge“ (ComboField), sein Name nennt es; `Select` wie jede feste Liste (DESIGN.md) */}
            <Select
              label={`Einheit Position ${nummer}`}
              value={line.unit}
              options={unitOptions(units, line.unit).map((unit) => ({ value: unit, label: unit }))}
              onChange={(unit) => update({ unit })}
            />
          </ComboField>
        )}
      </Field>
      {/* Am Handy der kurze Name, damit er nicht umbricht und das Feld tiefer setzt */}
      <Field
        className="line-cell"
        label={
          <>
            <span className="label-lang">{einzelpreisKopf(grossPrices)}</span>
            <span className="label-kurz">Preis {grossPrices ? "brutto" : "netto"}</span>
          </>
        }
        error={zelle("einzelpreis")}
        describedBy={nullPosition(p) ? zeroHintId(line.key) : undefined}
      >
        {(control) => (
          // Währung als Zeichen im Feld; der zugängliche Name nennt sie schon
          <span className="feld-waehrung" data-waehrung={currencyCode === "EUR" ? "€" : currencyCode}>
            <input
              {...control}
              className="num"
              inputMode="decimal"
              aria-label={`${einzelpreisKopf(grossPrices)} Position ${nummer} in ${currencyCode === "EUR" ? "Euro" : currencyCode}`}
              value={line.unitPrice}
              placeholder="0,00"
              onChange={(e) => update({ unitPrice: e.target.value })}
            />
          </span>
        )}
      </Field>
      <Field label="USt" className="line-cell">
        {(control) => (
          <Select
            {...control}
            label={`Steuersatz Position ${nummer}`}
            value={String(fixedRate ?? line.taxRate)}
            options={STEUERSAETZE}
            disabled={fixedRate !== null}
            onChange={(rate) => update({ taxRate: Number(rate) as 1900 | 700 | 0 })}
          />
        )}
      </Field>
      {/* Immer da statt hinter „Rabatt hinzufügen“: Die Spalte steht so in jeder Position gleich. Der Platzhalter nennt
          beide Formen, weil eine Zahl ohne „%“ als Betrag gilt */}
      {mitRabatt && (
        <Field className="line-cell" label="Rabatt" error={zelle("rabatt")}>
          {(control) => (
            <input
              {...control}
              className="num"
              value={line.discount}
              placeholder="5 % / 30 €"
              autoComplete="off"
              aria-label={`Rabatt Position ${nummer}, Prozent oder Betrag`}
              onChange={(e) => update({ discount: e.target.value })}
            />
          )}
        </Field>
      )}
      {/* Der Betrag steht, sobald Menge und Preis da sind; gedämpft, solange die Position unvollständig ist und nicht mitzählt */}
      <LineAmount label={amountLabel} offen={!p.valid}>
        {formatCurrency(discountedLineAmount(p), currencyCode)}
      </LineAmount>
    </div>
  );
}

/** Artikelnummer und Bezeichnung mit Artikelsuche */
function LineTitle({
  editor,
  line,
  nummer,
  fehler,
  children,
}: {
  editor: InvoiceEditorModel;
  line: LineState;
  nummer: string;
  /** Meldung zur Bezeichnung, direkt unter ihr */
  fehler: string | undefined;
  /** Unter der Bezeichnung: Beschreibung und „Beschreibung ergänzen“ */
  children: ReactNode;
}) {
  const { arbeitskostenAusweisen, articles, openNewArticle, pickArticle, updateLine } = editor;
  return (
    <div className={arbeitskostenAusweisen ? "line-title with-kind" : "line-title"}>
      {/* Wie die Zahlen mit ihrem Namen darüber, wie im Beleg (#355) */}
      <Field className="line-cell" label="Art.-Nr.">
        {(control) => (
          <input
            {...control}
            className="line-item"
            aria-label={`Artikelnummer Position ${nummer} (optional)`}
            value={line.itemNumber}
            maxLength={ITEM_NUMBER_MAX}
            autoComplete="off"
            onChange={(e) => updateLine(line.key, { itemNumber: e.target.value })}
          />
        )}
      </Field>
      <Field className="line-cell" label="Bezeichnung" error={fehler}>
        {(control) => (
          <ArticleCombobox
            id={control.id}
            label={`Bezeichnung Position ${nummer}`}
            placeholder={`Position ${nummer}`}
            value={line.description}
            articles={articles}
            invalid={control["aria-invalid"] === true}
            describedBy={control["aria-describedby"]}
            onInput={(description) => updateLine(line.key, { description })}
            onPick={(article) => pickArticle(line.key, article)}
            onCreate={(description) => openNewArticle(line, description)}
          />
        )}
      </Field>
      {arbeitskostenAusweisen && (
        <Field className="line-cell" label="§ 35a EStG">
          {(control) => (
            <LineArbeitskosten
              control={control}
              nummer={nummer}
              value={line.arbeitskosten}
              onChange={(arbeitskosten) => updateLine(line.key, { arbeitskosten })}
            />
          )}
        </Field>
      )}
      <div className="line-unter-name">{children}</div>
    </div>
  );
}

/**
 * Menü und Mülleimer einer Position in Rechnung und Angebot (LineActions). Steht die Position schon im Katalog, fehlt
 * „Als Artikel speichern“; stimmt sie nicht, meldet der Knopf die Fehler an ihren Feldern. An der einzigen Position fehlt
 * „Entfernen“ (DESIGN.md, Gesperrte Knöpfe)
 */
function InvoiceLineActions(props: { editor: InvoiceEditorModel; line: LineState; index: number; nummer: string; p: InvoiceEditorModel["parsed"][number] }) {
  const { editor, line, index, nummer, p } = props;
  const { articles, busy, grossPrices, language, lines, pruefePosition, quote, storeAsArticle, updateLine } = editor;
  // Verglichen mit den Texten, die der Artikel in der Sprache des Belegs einfügt (#2150)
  const inCatalog = articles.some(
    (a) =>
      sameText(articleTexts(a, language).description, p.description) &&
      sameText(articleTexts(a, language).detail, p.detail) &&
      a.number === p.itemNumber &&
      a.unitPrice === p.unitPrice &&
      a.unit === p.unit &&
      a.priceIncludesTax === grossPrices,
  );
  return (
    <LineActions
      art="Position"
      nummer={nummer}
      // Einfügen, dann wie die Position auf dem Blatt steht, zuletzt was außerhalb des Belegs wirkt (Katalog), #355
      menue={[
        ...lineLayoutActions(line, (patch) => updateLine(line.key, patch), quote || line.hidePrice ? undefined : PREIS_AUSBLENDEN_HINWEIS, {
          ueberschrift: line.kind !== "alternative",
        }),
        ...(quote ? kindActions(editor, index, positionNumbers(lines, quote, editor.groupedNumbering)) : []),
        ...(inCatalog
          ? []
          : [{ key: "artikel", label: "Als Artikel speichern", trenner: true, disabled: busy, onSelect: () => pruefePosition(line.key) && storeAsArticle(p) }]),
      ]}
      entfernen={canRemoveLine(editor, index) ? () => removeLine(editor, line.key) : null}
      platzHalten={lines.length > 1}
    />
  );
}
