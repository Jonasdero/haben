import { useState } from "react";

/**
 * Eigene Angaben je Markenprofil (#245) in einer Karte, die für alle Marken zusammen speichert: welches Profil offen ist
 * und was an welchem schon geändert wurde. `wert` null = offen ist die Angabe für alle Marken.
 */
export function useJeMarke<P extends { id: string }, T>(markenprofile: readonly P[], gespeichert: (profil: P) => T, hatEigenes: (profil: P) => boolean) {
  const [werte, setWerte] = useState<Record<string, T>>({});
  const [gewaehlt, setProfil] = useState<string | null>(null);
  // Ein inzwischen gelöschtes Profil fällt weg
  const offen = markenprofile.find((p) => p.id === gewaehlt);
  return {
    profil: offen?.id ?? null,
    setProfil,
    wert: offen ? (werte[offen.id] ?? gespeichert(offen)) : null,
    setWert: (wert: T) => offen && setWerte((alle) => ({ ...alle, [offen.id]: wert })),
    /** Nur geänderte */
    geaendert: markenprofile.flatMap(({ id }) => (werte[id] === undefined ? [] : [{ id, wert: werte[id] }])),
    waehlbar: markenprofile.length > 1 || markenprofile.some(hatEigenes),
  };
}
