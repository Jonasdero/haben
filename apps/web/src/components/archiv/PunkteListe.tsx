import { TrimmedList } from "../TrimmedList.tsx";

export type Punkt = { key: string; text: string };

/**
 * Hinweise und nicht Übernommenes eines Umzugslaufs (#355): offen unter einer kleinen Überschrift statt zugeklappt hinter
 * einem `▶`, lange Listen gekürzt wie jede Liste (`TrimmedList`). Jeder Punkt ist eine Zeile Text. `gesamt` ist die volle
 * Zahl, wenn der Server nur die ersten Punkte mitliefert (Hinweise zum DATEV-Export, höchstens 50): Dann sagt die Liste
 * das, statt mit „Alle 50 …“ unter „120 Hinweise“ Vollständigkeit zu versprechen.
 */
export function PunkteListe({ titel, punkte, noun, gesamt = punkte.length }: { titel: string; punkte: readonly Punkt[]; noun: string; gesamt?: number }) {
  if (punkte.length === 0) return null;
  const gekuerzt = gesamt > punkte.length;
  return (
    <div className="punkte-liste">
      <h3 className="punkte-titel">{titel}</h3>
      {gekuerzt && <p className="punkte-zeile muted">Haben nennt die ersten {punkte.length}.</p>}
      <TrimmedList
        items={punkte}
        noun={gekuerzt ? `gezeigten ${noun}` : noun}
        title={titel}
        renderItem={(p) => (
          <p key={p.key} className="punkte-zeile">
            {p.text}
          </p>
        )}
      />
    </div>
  );
}

/** Was ein Abruf oder Upload nicht übernommen hat, als Punkte: Nummer (sonst Kennung) und Grund */
export const fehlerPunkte = (failed: readonly { lexofficeId: string; number?: string | null; message: string }[]): Punkt[] =>
  failed.map((f) => ({ key: f.lexofficeId, text: `${f.number || f.lexofficeId}: ${f.message}` }));
