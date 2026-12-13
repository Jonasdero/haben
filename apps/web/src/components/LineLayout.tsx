import { formatEuro, LINE_DESCRIPTION_MAX } from "@haben/core";
import { useId } from "react";
import type { ActionMenuItem } from "./MoreActionsMenu.tsx";

// Gliederung einer Position (#2084): Überschrift davor, Zwischensumme danach, Preis ausgeblendet. Beträge und Steuer
// bleiben gleich; die E-Rechnung bündelt Positionen ohne Preis zu einer Pauschale (paketpositionen.ts in packages/dokumente).

/** Gliederung im Eingabestand einer Position, in Rechnung, Angebot und wiederkehrender Rechnung gleich */
export interface LineLayoutState {
  /** null = keine Überschrift, "" = Feld offen und noch leer */
  heading: string | null;
  subtotalAfter: boolean;
  hidePrice: boolean;
}

/** Feld der Überschrift über der Position `key`, um nach „Überschrift darüber einfügen“ hineinzuspringen */
const ueberschriftFeld = (key: number) => document.querySelector<HTMLInputElement>(`[data-heading-key="${key}"]`);

/**
 * Punkte im Menü `⋯` der Position; jeder nennt, was er tut, mit dem Verb am Ende („Zeile oberhalb einfügen“ wie in
 * Textprogrammen, #355). Erst die Gliederung, nach einer Linie der Preis
 */
export function lineLayoutActions(
  line: LineLayoutState & { key: number },
  change: (patch: Partial<LineLayoutState>) => void,
  /** Unter „Preis ausblenden“: was die E-Rechnung dann nennt (preisHinweis), in der Rechnung */
  preisHinweis?: string,
  /** Ohne „Überschrift darüber einfügen“, an einer Alternative: Die Überschrift trennte sie beim Sortieren von ihrer
   * Hauptposition (setztBlockFort), und eine Gruppe mitten in den Alternativen ergibt auf dem Blatt keinen Sinn */
  { ueberschrift = true }: { ueberschrift?: boolean } = {},
): ActionMenuItem[] {
  return [
    // Entfernen steht an der Überschrift und an der Zwischensumme selbst (LineRows)
    ...(line.heading === null && ueberschrift
      ? [
          {
            key: "ueberschrift",
            label: "Überschrift darüber einfügen",
            onSelect: () => {
              change({ heading: "" });
              // Das Menü gibt den Fokus an ⋯ zurück; das neue Feld steht erst nach dem Zeichnen da
              requestAnimationFrame(() => ueberschriftFeld(line.key)?.focus());
            },
          },
        ]
      : []),
    ...(line.subtotalAfter ? [] : [{ key: "zwischensumme", label: "Zwischensumme darunter einfügen", onSelect: () => change({ subtotalAfter: true }) }]),
    {
      key: "preis",
      label: line.hidePrice ? "Preis einblenden" : "Preis ausblenden",
      trenner: true,
      ...(preisHinweis ? { hinweis: preisHinweis } : {}),
      onSelect: () => change({ hidePrice: !line.hidePrice }),
    },
  ];
}

/** Überschrift über der Position: eigenes Feld, solange sie gesetzt ist; leer gelassen steht keine auf dem Blatt */
export function LineHeading({ nummer, lineKey, value, onChange }: { nummer: string; lineKey: number; value: string; onChange: (heading: string) => void }) {
  return (
    <input
      className="line-heading"
      data-heading-key={lineKey}
      aria-label={`Überschrift über Position ${nummer}`}
      placeholder="Überschrift, z. B. „Paket“"
      value={value}
      maxLength={LINE_DESCRIPTION_MAX}
      autoComplete="off"
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Zwischensumme nach der Position, wie sie auf dem Blatt steht: Beträge seit der vorigen; „–“, solange eine Position unvollständig ist */
export function LineSubtotal({ amount, format = formatEuro }: { amount: number | null; format?: (cents: number) => string }) {
  return (
    <div className="line-subtotal">
      <span>Zwischensumme</span>
      <span className="num">{amount === null || Number.isNaN(amount) ? "–" : format(amount)}</span>
    </div>
  );
}

/**
 * Unter „Preis ausblenden“ im Menü der Rechnung: kurz, gilt für eine allein und für mehrere ohne Preis (priceBundles); die
 * Einzelheiten je Steuersatz stehen in der Doku. Beim Einblenden steht nichts darunter (#355)
 */
export const PREIS_AUSBLENDEN_HINWEIS = "Die E-Rechnung (XML) fasst Positionen ohne Preis bis zur nächsten Überschrift oder Zwischensumme zusammen.";

/**
 * Schalter „gegliedert nummerieren“ (#2259), je Beleg; nur sichtbar, solange es eine Überschrift gibt. Aus bleibt es bei
 * 1, 2, 3, damit Belege, die Überschriften nur zur Gliederung nutzen, ihre Nummern behalten.
 */
export function GroupedNumberingField({ lines, checked, onChange }: { lines: readonly LineLayoutState[]; checked: boolean; onChange: (on: boolean) => void }) {
  const hintId = useId();
  if (!lines.some((line) => line.heading?.trim())) return null;
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-describedby={hintId} />
        Positionen nach Überschriften nummerieren (1, 2.1, 2.2)
      </label>
      <span id={hintId} className="field-hint">
        Eine Überschrift beginnt eine Gruppe, ihre Zwischensumme schließt sie ab. Ohne Zwischensumme reicht die Gruppe bis zur nächsten Überschrift.
      </span>
    </div>
  );
}
