import type { getSphaerenBericht } from "../../server/functions/reports.ts";
import { Kost1Ansicht, type Kost1Texte } from "./-auswertungen-kost1.tsx";

type Bericht = NonNullable<Awaited<ReturnType<typeof getSphaerenBericht>>>;
type Gruppe = Bericht["gruppen"][number]["gruppe"];

const TEXTE: Kost1Texte = {
  titel: "Sphären",
  gruppe: "Sphäre",
  ueberschrift: "Ertrag und Aufwand je Sphäre",
  erklaerung:
    "Nach Buchungsdatum, aus der KOST1-Kennung jeder Buchungszeile. Die Summe ist das Ergebnis der GuV im selben Zeitraum. Der reine Ausgleich einer Forderung oder Verbindlichkeit ändert das Ergebnis nicht.",
  gesamt: "Ergebnis der GuV",
  buchungenLabel: "Seiten der Sphärenbuchungen",
};

/** Sphärenbericht (#497): Ertrag, Aufwand und Ergebnis je Sphäre, mit Durchstieg zu den Buchungszeilen */
export function SphaerenAnsicht({
  data,
  jahr,
  beginnMonat,
  monat,
  gruppe,
  seite,
}: {
  data: Bericht;
  jahr: number;
  beginnMonat: number;
  monat?: number;
  gruppe?: Gruppe;
  seite: number;
}) {
  return (
    <Kost1Ansicht<Gruppe>
      data={data}
      texte={TEXTE}
      jahr={jahr}
      beginnMonat={beginnMonat}
      monat={monat}
      gruppe={gruppe}
      seite={seite}
      suche={(angaben) => ({ sphaeren: "ja", ...angaben })}
    />
  );
}
