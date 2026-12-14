import { computeInvoiceTotals, formatEuro, groupedQuoteLineNumbers, discountedLineAmount, lineSubtotals, type PriceMode } from "@haben/core";
import { useState } from "react";
import type { PlaceholderGroup } from "../lib/placeholders.ts";
import { insertCatalogLine, lineWithArticle, positionsSchluessel, updateEditorLine } from "../lib/editor-lines.ts";
import { type ArticleOption, CatalogCombobox } from "./ArticleCombobox.tsx";
import { AddButton } from "./AddButton.tsx";
import { BelegText } from "./BelegText.tsx";
import { Icon } from "./Icon.tsx";
import { EINZEILIG_AB, EINZEILIG_AB_MIT_ARBEITSKOSTEN, PREISE, Summen, usePositionenBreite } from "./InvoiceEditorLines.tsx";
import { GroupedNumberingField } from "./LineLayout.tsx";
import { LineRows } from "./LineRows.tsx";
import { type LineState, newLine, type ParsedLine, RecurringLineRow } from "./RecurringLines.tsx";
import { Segmented } from "./Segmented.tsx";
import type { TextBlockOption } from "./TextBlockField.tsx";

/*
 * Karte „Positionen“ der Serie und der Auftragsbestätigung, aufgebaut wie im Rechnungseditor (InvoiceEditorLines.tsx,
 * DESIGN.md, Beleg-Editoren): im Kopf Netto oder Brutto, Kopftext, die Positionen, darunter „Position hinzufügen“,
 * „Überschrift“ und „Zwischensumme“, die Summen wie auf dem Blatt und der Fußtext. Die direkte Bestätigung kennt
 * Positionsrabatte, die Serie nicht.
 */

type LinesCardProps = {
  lines: LineState[];
  setLines: (update: (prev: LineState[]) => LineState[]) => void;
  parsed: ParsedLine[];
  catalog?: { articles: ArticleOption[]; language: "de" | "en" };
  /** Die Behandlung lässt nur 0 % zu, die USt steht gesperrt */
  special: boolean;
  /** Netto oder Brutto; null, wenn die Behandlung keine Umsatzsteuer ausweist und die Preise netto gelten */
  priceMode: PriceMode | null;
  setPriceMode: (mode: PriceMode) => void;
  units: readonly string[];
  /** Fehler je Feld aus useSubmitCheck */
  error: (key: string) => string | undefined;
  texte: {
    intro: string;
    note: string;
    setIntro: (text: string) => void;
    setNote: (text: string) => void;
    blocks: TextBlockOption[];
    contactId: string | null;
  };
  /** Hinweis an Kopf- und Fußtext, welche Platzhalter gelten */
  platzhalterHinweis: string;
  /** Platzhalter für Kopf- und Fußtext, am Knopf des Feldnamens und nach „{“ */
  platzhalter: readonly PlaceholderGroup[];
  /** Namen, die die Ersetzung kennt, auch wenn sie nicht angeboten werden; nur andere meldet das Feld als unbekannt */
  platzhalterNamen: readonly string[];
  /** Gegliedert nummeriert (#2259); fehlt, wo es keine gegliederten Nummern gibt */
  gegliedert?: { an: boolean; setAn: (an: boolean) => void };
  /** Auswahl „Material oder Arbeit“ je Position (§ 35a EStG) */
  arbeitskosten: boolean;
  /** Unter „Preis ausblenden“, wo eine Rechnung entsteht */
  preisHinweis?: string;
  /** Name der letzten Summe, etwa „Gesamtbetrag“ */
  summe: string;
};

/** Einfügen in eine bestehende Position oder über den Knopf unter der Liste. Die Serie hat keinen Katalog. */
function catalogSelection({ catalog, setLines, texte, priceMode, special }: LinesCardProps, key?: number) {
  if (!catalog) return undefined;
  return {
    articles: catalog.articles,
    onPick(article: ArticleOption) {
      const fill = (line: LineState) => lineWithArticle(line, article, texte.contactId ?? "", catalog.language, priceMode, special ? 0 : null);
      if (key !== undefined) {
        setLines((prev) => prev.map((line) => (line.key === key ? fill(line) : line)));
      } else {
        const line = fill(newLine(undefined));
        setLines((prev) => insertCatalogLine(prev, line));
      }
    },
  };
}

export function LinesCard(props: LinesCardProps) {
  const { lines, setLines, parsed, priceMode, texte } = props;
  const grossPrices = priceMode === "brutto";
  const rahmen = usePositionenBreite(props.arbeitskosten ? EINZEILIG_AB_MIT_ARBEITSKOSTEN : EINZEILIG_AB);
  // Seltenes steht als leiser Knopf da, bis es gebraucht wird; was einen Wert hat, bleibt stehen
  const [zeigt, setZeigt] = useState({ kopf: texte.intro.trim() !== "", fuss: texte.note.trim() !== "" });
  const grouped = props.gegliedert?.an ?? false;
  const nummern = groupedQuoteLineNumbers(lines, grouped);
  const updateLine = (key: number, patch: Partial<LineState>) =>
    setLines((prev) => prev.map((line) => (line.key === key ? updateEditorLine(line, patch) : line)));
  // Zwischensummen wie auf dem Blatt (#2084); eine unvollständige Position zählt wie in der Summe noch nicht mit
  const subtotals = lineSubtotals(parsed, (p) => (p.valid ? discountedLineAmount(p) : 0), undefined, grouped);
  const totals = computeInvoiceTotals(
    parsed.filter((p) => p.valid),
    priceMode ?? "netto",
  );
  const text = (art: "kopf" | "fuss") => (
    <BelegText
      art={art}
      offen={zeigt[art]}
      onOeffnen={() => setZeigt((bisher) => ({ ...bisher, [art]: true }))}
      hint={props.platzhalterHinweis}
      value={art === "kopf" ? texte.intro : texte.note}
      onChange={art === "kopf" ? texte.setIntro : texte.setNote}
      blocks={texte.blocks}
      contactId={texte.contactId}
      placeholders={props.platzhalter}
      known={props.platzhalterNamen}
    />
  );
  return (
    <section className="card card-editor positionen-karte-beleg" aria-labelledby="lines-heading">
      <div className="editor-karten-kopf">
        <h2 id="lines-heading">Positionen</h2>
        {priceMode && (
          <span className="positionen-basis">
            <span className="small muted" aria-hidden="true">
              Preise
            </span>
            <Segmented label="Preise der Positionen" options={PREISE} value={priceMode} onChange={props.setPriceMode} />
          </span>
        )}
      </div>
      {text("kopf")}
      <div className="positionen-beleg-rahmen" ref={rahmen.ref} data-breite={rahmen.step}>
        <LineRows
          lines={lines}
          setLines={setLines}
          nummern={nummern}
          grouped={grouped}
          subtotals={subtotals}
          updateHeading={(key, heading) => updateLine(key, { heading })}
          removeLayout={(key, was) => updateLine(key, was === "ueberschrift" ? { heading: null } : { subtotalAfter: false })}
          renderLine={(line, index, griff) => (
            <RecurringLineRow
              key={line.key}
              line={line}
              catalog={catalogSelection(props, line.key)}
              parsed={parsed[index]!}
              nummer={nummern[index]!}
              special={props.special}
              grossPrices={grossPrices}
              amountLabel={grossPrices ? "Gesamt brutto" : "Gesamt netto"}
              units={props.units}
              meldung={(feld) => props.error(positionsSchluessel(line.key, feld))}
              removable={lines.length > 1}
              griff={griff}
              arbeitskosten={props.arbeitskosten}
              preisHinweis={props.preisHinweis}
              update={(patch) => updateLine(line.key, patch)}
              remove={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
            />
          )}
        />
        <Aktionen lines={lines} setLines={setLines} updateLine={updateLine} catalog={catalogSelection(props)} />
        {props.gegliedert && <GroupedNumberingField lines={lines} checked={grouped} onChange={props.gegliedert.setAn} />}
        <Summen
          geld={formatEuro}
          netto={totals.net}
          brutto={totals.gross}
          steuern={priceMode ? totals.taxes : null}
          name={props.summe}
          hinweis={null}
          rabatt={null}
        />
      </div>
      {text("fuss")}
    </section>
  );
}

/** Höchstens so viele Positionen nimmt der Server an */
const MAX_POSITIONEN = 200;

/** Unter den Positionen: neue Position, Überschrift, Zwischensumme; wie im Rechnungseditor (PositionenAktionen) */
function Aktionen(props: {
  catalog: ReturnType<typeof catalogSelection>;
  lines: LineState[];
  setLines: (update: (prev: LineState[]) => LineState[]) => void;
  updateLine: (key: number, patch: Partial<LineState>) => void;
}) {
  const { lines, setLines, updateLine } = props;
  const anhaengen = (patch: Partial<LineState> = {}) => setLines((prev) => [...prev, { ...newLine(prev.at(-1)), ...patch }]);
  const voll = lines.length >= MAX_POSITIONEN;
  return (
    // Linie darüber schließt die letzte Position ab: Die Knöpfe gehören zur Liste, nicht zu ihr (#355)
    <div className="actions positionen-aktionen">
      {!voll && (
        <button type="button" className="btn" onClick={() => anhaengen()}>
          <Icon name="plus" size={16} /> Position hinzufügen
        </button>
      )}
      {!voll && !!props.catalog?.articles.length && <CatalogCombobox {...props.catalog} />}
      {!voll && (
        <AddButton
          name="Position mit Überschrift hinzufügen"
          onClick={() => anhaengen({ heading: "" })}
          fokus={() => [...document.querySelectorAll<HTMLElement>("input.line-heading")].at(-1)}
        >
          Überschrift
        </AddButton>
      )}
      {/* Fehlt, solange die letzte Position schon eine hat, statt gesperrt ohne Grund dazustehen (DESIGN.md, Gesperrte Knöpfe) */}
      {lines.length > 0 && lines.at(-1)?.subtotalAfter !== true && (
        <AddButton
          name="Zwischensumme nach der letzten Position hinzufügen"
          fokus={() => [...document.querySelectorAll<HTMLElement>(".line-subtotal-row > .btn-danger")].at(-1)}
          onClick={() => {
            const letzte = lines.at(-1);
            if (letzte) updateLine(letzte.key, { subtotalAfter: true });
          }}
        >
          Zwischensumme
        </AddButton>
      )}
    </div>
  );
}
