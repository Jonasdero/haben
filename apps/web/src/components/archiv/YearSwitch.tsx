import { useNavigate } from "@tanstack/react-router";
import { jahrSchritt } from "../../lib/jahre.ts";
import type { ArchiveSearch } from "../../routes/_app/archiv/index.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../Zeitraumwahl.tsx";

/**
 * Jahr der Ansicht über ihrer Liste: Auswahl mit den Jahren mit Daten, Pfeile zum Blättern (DESIGN.md › Seitenkopf, Jahr
 * und Zeitraum). Es gilt nur für die Ansicht, nicht für das ganze Archiv, deshalb steht es nicht im Seitenkopf. Behält
 * die übrigen Filter der Ansicht. `beginnMonat`: 1 für Listen im Kalenderjahr, sonst der Beginn des Wirtschaftsjahres (#2881)
 */
export function YearSwitch({ year, years, search, beginnMonat }: { year: number; years: number[]; search: ArchiveSearch; beginnMonat: number }) {
  const navigate = useNavigate();
  const options = [...new Set([...years, year])].sort((a, b) => b - a);
  const zurueck = jahrSchritt(year, -1, beginnMonat);
  const vor = jahrSchritt(year, 1, beginnMonat);
  return (
    <Zeitraumwahl
      label="Jahr wählen"
      zurueck={zurueck ? { label: zurueck.label, link: { to: "/archiv", search: { ...search, jahr: zurueck.jahr, seite: undefined } } } : null}
      vor={vor ? { label: vor.label, link: { to: "/archiv", search: { ...search, jahr: vor.jahr, seite: undefined } } } : null}
    >
      <JahrAuswahl
        jahr={year}
        jahre={options}
        beginnMonat={beginnMonat}
        onWahl={(jahr) => void navigate({ to: "/archiv", search: { ...search, jahr, seite: undefined } })}
      />
    </Zeitraumwahl>
  );
}
