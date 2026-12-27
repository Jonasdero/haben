/*
 * Karten der Übersicht unter „Zu erledigen“ (#4067). Jeder Inhaber ordnet sie für sich und blendet aus, was er nicht
 * braucht. „Zu erledigen“ steht bewusst nicht in der Liste: Es bleibt immer oben, damit keine Frist verschwindet.
 */

/** Reihenfolge ab Werk; `breit` nimmt die ganze Zeile, die übrigen stehen zu zweit nebeneinander */
export const KARTEN = [
  { id: "kennzahlen", name: "Kennzahlen", breit: true, ohneInhalt: "Erscheint, sobald es Zahlen gibt." },
  { id: "voranmeldungen", name: "Letzte Voranmeldungen", breit: false, ohneInhalt: "Erscheint, sobald du Voranmeldungen abgeben musst." },
  { id: "rechnungen", name: "Letzte Rechnungen", breit: false, ohneInhalt: "" },
] as const;

export type KarteId = (typeof KARTEN)[number]["id"];
export interface Karte {
  id: KarteId;
  sichtbar: boolean;
}

export const KARTEN_AB_WERK: readonly Karte[] = KARTEN.map(({ id }) => ({ id, sichtbar: true }));

const istKarte = (karte: { id: string; sichtbar: boolean }): karte is Karte => KARTEN.some(({ id }) => id === karte.id);

/**
 * Die gespeicherte Wahl, `null` ohne Anpassung. Eine Karte, die erst ein Update gebracht hat, fehlt darin: Sie kommt
 * sichtbar hinter die, die ab Werk vor ihr steht. Karten, die es nicht mehr gibt, fallen weg.
 */
export function kartenLesen(gespeichert: readonly { id: string; sichtbar: boolean }[] | null): readonly Karte[] {
  return KARTEN.reduce<readonly Karte[]>(
    (karten, { id }, index) => {
      if (karten.some((karte) => karte.id === id)) return karten;
      const platz = karten.findIndex((karte) => karte.id === KARTEN[index - 1]?.id) + 1;
      return karten.toSpliced(platz, 0, { id, sichtbar: true });
    },
    (gespeichert ?? []).filter(istKarte),
  );
}

/** Schiebt eine Karte einen Platz nach oben (-1) oder unten (1); am Rand bleibt die Liste, wie sie ist */
export function karteVerschieben(karten: readonly Karte[], id: KarteId, richtung: -1 | 1): readonly Karte[] {
  const von = karten.findIndex((karte) => karte.id === id);
  const nach = von + richtung;
  if (nach < 0 || nach >= karten.length) return karten;
  return karten.toSpliced(von, 1).toSpliced(nach, 0, karten[von]!);
}

/** Zeilen der Übersicht: breite Karten allein, aufeinander folgende schmale zusammen */
export function kartenReihen(ids: readonly KarteId[]): readonly (readonly KarteId[])[] {
  const schmal = (id: KarteId | undefined) => KARTEN.find((karte) => karte.id === id)?.breit === false;
  const anfaenge = ids.flatMap((id, index) => (schmal(id) && schmal(ids[index - 1]) ? [] : [index]));
  return anfaenge.map((von, reihe) => ids.slice(von, anfaenge[reihe + 1]));
}
