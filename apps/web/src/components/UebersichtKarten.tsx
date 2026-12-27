import { Fragment, type ReactNode } from "react";
import { type Karte, type KarteId, kartenReihen } from "../lib/uebersicht-karten.ts";

/** Was jede Karte der Übersicht zeigt; `null`, solange sie nichts zu zeigen hat */
export type KartenInhalt = Record<KarteId, ReactNode>;

/** Die Karten unter „Zu erledigen“ in der Reihenfolge des Benutzers (#4067) */
export function UebersichtKarten({ karten, inhalt }: { karten: readonly Karte[]; inhalt: KartenInhalt }) {
  return kartenReihen(karten.filter(({ id, sichtbar }) => sichtbar && inhalt[id]).map(({ id }) => id)).map((reihe) =>
    reihe[0] === "kennzahlen" ? (
      <Fragment key="kennzahlen">{inhalt.kennzahlen}</Fragment>
    ) : (
      <div key={reihe[0]} className="grid-main uebersicht-listen">
        {reihe.map((id) => (
          <Fragment key={id}>{inhalt[id]}</Fragment>
        ))}
      </div>
    ),
  );
}
