// Hinweis unter einer Position zu 0,00 € im Rechnungseditor und in der wiederkehrenden Rechnung (#2430)

/** Id des Hinweises unter einer Position zu 0,00 €; der Einzelpreis verweist per `hinweisId` darauf */
export const zeroHintId = (key: number) => `pos-null-${key}`;

/** Hinweis unter einer Position zu 0,00 € (#2430, `nullPosition`), gestaltet wie die Hinweise unter einer Position */
export function ZeroHint({ lineKey }: { lineKey: number }) {
  return (
    <p id={zeroHintId(lineKey)} className="line-note small muted">
      Position zu 0,00 €: So steht sie auf dem Beleg. Fehlt der Preis, trag ihn ein.
    </p>
  );
}
