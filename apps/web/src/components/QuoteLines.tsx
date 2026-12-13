import {
  alternativeInsertIndex,
  alternativeOutOrder,
  canOfferAsOptional,
  canRemoveQuoteLine,
  followingAlternatives,
  groupedQuoteLineNumbers,
  type QuoteLineKind,
  withoutQuoteLine,
  withQuoteLineKind,
} from "@haben/core";
import { emptyLine, type LineState } from "../lib/editor-lines.ts";
import { Icon } from "./Icon.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "./MoreActionsMenu.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

/*
 * Positionen im Angebot (#358): Statt einer Auswahl „Art“ legt man optionale Positionen und Alternativen gezielt an und
 * stellt sie im Menü der Position um. Die Regeln (Nummern 1a, 1b, wer mitwandert, wer nachrückt) stehen in
 * angebotspositionen.ts.
 */

type Editor = Pick<InvoiceEditorModel, "lines" | "setLines" | "setDirty" | "fixedRate" | "quote">;

const kindsOf = (lines: readonly LineState[]) => lines.map((l) => l.kind);
const withKinds = (lines: LineState[], kinds: readonly (QuoteLineKind | null)[]) => lines.map((l, i) => (l.kind === kinds[i] ? l : { ...l, kind: kinds[i]! }));

/** Nummern der Positionen wie auf dem Blatt: im Angebot mit 1a, gegliedert 2.1 (#2259) */
export function positionNumbers(lines: readonly LineState[], quote: boolean, grouped: boolean): string[] {
  return groupedQuoteLineNumbers(quote ? lines : lines.map((l) => ({ ...l, kind: null })), grouped);
}

function newLine(editor: Editor, kind: QuoteLineKind | null, like: LineState | undefined): LineState {
  return { ...emptyLine(like?.unit ?? "Std.", editor.fixedRate ?? like?.taxRate ?? 1900), kind };
}

/** Neue Position ans Ende, mit `patch` etwa als Beginn eines Abschnitts (Überschrift davor) */
export function appendLine(editor: Editor, patch: Partial<LineState> = {}) {
  editor.setLines((prev) => [...prev, { ...newLine(editor, null, prev.at(-1)), ...patch }]);
  editor.setDirty(true);
}

/** Position entfernen; im Angebot rückt die erste Alternative an die Stelle ihrer Hauptposition */
export function removeLine(editor: Editor, key: number) {
  editor.setLines((prev) => {
    const index = prev.findIndex((l) => l.key === key);
    const rest = prev.filter((l) => l.key !== key);
    return editor.quote ? withKinds(rest, withoutQuoteLine(kindsOf(prev), index)) : rest;
  });
  editor.setDirty(true);
}

/** Nummer der Hauptposition einer Alternative: „1“ aus „1a“ */
export const mainNumberOf = (nummer: string) => nummer.replace(/[a-z]$/, "");

/**
 * Nach dem Umstellen wechselt die Zeile oft den Block zum Verschieben, und React hängt sie neu ein; der Fokus geht dann
 * zurück auf ihr Menü `⋯`
 */
function fokusAufMenue(key: number) {
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) {
      document.querySelector<HTMLButtonElement>(`[data-line-key="${key}"] .line-actions .more-actions-menu > button`)?.focus();
    }
  });
}

/**
 * Umstellen im Menü der Position: optional oder fest anbieten, eine Alternative als eigene Position. Folgen einer Alternative weitere
 * derselben Hauptposition, gibt es zwei Wege: hinter die Gruppe (die übrigen bleiben bei der Hauptposition) oder an ihrer
 * Stelle (die folgenden gehören dann zu ihr). An der letzten Position, die zählt, fehlt „Als optional anbieten“.
 */
export function kindActions(editor: Editor, index: number, nummern: readonly string[]): ActionMenuItem[] {
  const kinds = kindsOf(editor.lines);
  const key = editor.lines[index]!.key;
  const aendern = (update: (prev: LineState[]) => LineState[]) => {
    editor.setLines(update);
    editor.setDirty(true);
    fokusAufMenue(key);
  };
  const umstellen = (kind: QuoteLineKind | null) => aendern((prev) => withKinds(prev, withQuoteLineKind(kindsOf(prev), index, kind)));
  if (kinds[index] === null) {
    return canOfferAsOptional(kinds, index) ? [{ key: "optional", label: "Als optional anbieten", onSelect: () => umstellen("optional") }] : [];
  }
  const folgende = kinds[index] === "alternative" ? followingAlternatives(kinds, index) : [];
  if (folgende.length === 0) {
    // Gegenstück zu „Als optional anbieten“: Die Position zählt danach zur Angebotssumme (#355)
    return [{ key: "summe", label: "Als feste Position anbieten", onSelect: () => umstellen(null) }];
  }
  const nachher = folgende.map((i) => nummern[i]!);
  return [
    {
      key: "summe-hinter",
      label: `Als feste Position hinter Pos. ${mainNumberOf(nummern[index]!)} anbieten`,
      onSelect: () => aendern((prev) => alternativeOutOrder(kindsOf(prev), index).map((i) => (i === index ? { ...prev[i]!, kind: null } : prev[i]!))),
    },
    {
      key: "summe-mit",
      label: `Als feste Position anbieten, mit ${nachher.join(", ")} als ${nachher.length > 1 ? "Alternativen" : "Alternative"}`,
      onSelect: () => umstellen(null),
    },
  ];
}

/** Entfernen fehlt, wenn danach keine Position mehr zur Angebotssumme zählt */
export const canRemoveLine = (editor: Editor, index: number) => editor.lines.length > 1 && (!editor.quote || canRemoveQuoteLine(kindsOf(editor.lines), index));

/**
 * Unter einer normalen Position: „Alternative hinzufügen“ und „Optionale Position hinzufügen“. Beide fügen hinter ihrer
 * letzten Alternative ein, die optionale Position als eigene Position dort statt am Ende der Liste
 */
export function AddAlternative({ editor, index, nummer }: { editor: Editor; index: number; nummer: string }) {
  const einfuegen = (kind: QuoteLineKind) => {
    editor.setLines((prev) => {
      const at = alternativeInsertIndex(kindsOf(prev), index);
      return [...prev.slice(0, at), newLine(editor, kind, prev[index]), ...prev.slice(at)];
    });
    editor.setDirty(true);
  };
  return (
    <div className="line-add-alternative">
      <div className="line-add">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label={`Alternative hinzufügen zu Position ${nummer}`}
          onClick={() => einfuegen("alternative")}
        >
          <Icon name="plus" size={16} /> Alternative hinzufügen
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label={`Optionale Position hinzufügen nach Position ${nummer}`}
          onClick={() => einfuegen("optional")}
        >
          <Icon name="plus" size={16} /> Optionale Position hinzufügen
        </button>
      </div>
    </div>
  );
}

/** Unter der Liste: „Position hinzufügen“, im Angebot mit Pfeil für „Optionale Position“ (ohne „hinzufügen“, das steht auf
 * dem Knopf; sonst wäre das Menü breiter als er). Ein normaler Knopf, nicht
 * gestrichelt: Neben den leisen Knöpfen für Überschrift und Zwischensumme wirkte die gestrichelte Kante gesperrt (DESIGN.md, Beleg-Editoren) */
export function AddLine({ editor }: { editor: Editor }) {
  const anhaengen = (kind: QuoteLineKind | null) => {
    editor.setLines((prev) => [...prev, newLine(editor, kind, prev.at(-1))]);
    editor.setDirty(true);
  };
  const knopf = (
    <button type="button" className="btn" onClick={() => anhaengen(null)}>
      <Icon name="plus" size={16} /> Position hinzufügen
    </button>
  );
  if (!editor.quote) return knopf;
  return (
    <div className="split-btn">
      {knopf}
      <MoreActionsMenu
        label="Weitere Arten von Positionen"
        icon="chevron-down"
        items={[{ key: "optional", label: "Optionale Position", onSelect: () => anhaengen("optional") }]}
      />
    </div>
  );
}

/**
 * Kennzeile über einer optionalen Position oder Alternative, wie auf dem Blatt („Optional, nicht in der Angebotssumme“).
 * Am Handy fallen „zu Pos. 1“ und der Hinweis zur Summe weg, damit die Linie nicht umbricht: Nummer (1a), Einzug, der
 * gedämpfte Betrag und der Satz unter den Summen sagen es dort. Dort steht auch „Opt.“, „Alt.“ und „ohne Preis“, vorgelesen
 * wird das ganze Wort (#355)
 */
export function KindTag({ kind, mainNumber, hidePrice = false }: { kind: QuoteLineKind | null; mainNumber: string | null; hidePrice?: boolean }) {
  if (kind === null && !hidePrice) return null;
  const summe = <span className="line-kind-zusatz">, nicht in der Angebotssumme</span>;
  // Ohne Preis steht das in derselben Zeile wie die Art, nicht unter den Zahlen (#355)
  const preis = hidePrice && (
    <>
      {kind !== null && ", "}
      <Kurz lang="Preis ausgeblendet" kurz="ohne Preis" />
    </>
  );
  if (kind === null) return <p className="line-kind-tag">{preis}</p>;
  if (kind !== "alternative" || !mainNumber)
    return (
      <p className="line-kind-tag">
        <Kurz lang="Optional" kurz="Opt." />
        {summe}
        {preis}
      </p>
    );
  return (
    <p className="line-kind-tag">
      <Kurz lang="Alternative" kurz="Alt." />
      <span className="line-kind-zusatz"> zu Pos. {mainNumber}</span>
      {summe}
      {preis}
    </p>
  );
}

/**
 * Am Handy die kurze Form sichtbar, die lange vorgelesen. Die kurze kommt aus CSS (`content` mit leerem Alternativtext), so
 * bleibt der Text im Dokument „Alternative zu Pos. 1“ und nicht „AlternativeAlt. zu Pos. 1“
 */
function Kurz({ lang, kurz }: { lang: string; kurz: string }) {
  return (
    <span className="kurz" data-kurz={kurz}>
      <span className="kurz-lang">{lang}</span>
    </span>
  );
}
