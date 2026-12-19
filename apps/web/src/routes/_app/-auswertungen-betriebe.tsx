import { Link } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { useFokusUeberWechsel } from "../../lib/use-fokus-ueber-wechsel.ts";
import type { getBetriebeBericht } from "../../server/functions/reports.ts";
import { Kost1Ansicht, type Kost1Texte } from "./-auswertungen-kost1.tsx";

type Bericht = NonNullable<Awaited<ReturnType<typeof getBetriebeBericht>>>;

const TEXTE: Kost1Texte = {
  titel: "Betriebe",
  gruppe: "Betrieb",
  ueberschrift: "Ertrag und Aufwand je Betrieb",
  erklaerung:
    "Nach Buchungsdatum, aus der KOST1-Kennung jeder Buchungszeile; das ist nicht der Gewinn der EÜR nach Zufluss. Zeilen ohne KOST1 stehen getrennt und gehören zum Betrieb für Buchungen ohne KOST1. Alle Zeilen zusammen ergeben das Gesamtergebnis.",
  gesamt: "Gesamtergebnis",
  buchungenLabel: "Seiten der Betriebsbuchungen",
};

/**
 * Umschalter „Ergebnis | Umsatzsteuer“ des Berichts je Betrieb (#484): zwei Links mit aria-current statt Knöpfe, weil er die
 * Adresse wechselt. `exact` markiert nur die Ansicht, deren Suche genau der Adresse entspricht; aria-current setzt die Ansicht
 * selbst, auch wenn die Adresse mehr trägt (Betrieb, Seite). Der Zeitraum geht mit: ein Monat des Ergebnisses als Monat der
 * Umsatzsteuer und umgekehrt. Die zwei Ansichten sind verschiedene Seitenbäume: Der Fokus geht beim Wechsel über `useFokusUeberWechsel`
 * auf den gleichen Link der neuen Seite.
 */
export function BetriebeSchalter({ ansicht, jahr, zeitraum }: { ansicht: "ergebnis" | "umsatzsteuer"; jahr: number; zeitraum?: number | undefined }) {
  const monat = zeitraum !== undefined && zeitraum <= 12 ? zeitraum : undefined;
  const { ref, merken } = useFokusUeberWechsel<HTMLDivElement>("betriebe-schalter");
  const klick = (event: MouseEvent) => {
    if (
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.target instanceof Element &&
      event.target.closest("a")
    )
      merken();
  };
  return (
    <div ref={ref} className="segmented betriebe-schalter" role="group" aria-label="Ansicht der Betriebe" onClickCapture={klick}>
      <Link
        to="/auswertungen"
        search={{ jahr, betriebe: "ja", ...(monat ? { monat } : {}) }}
        activeOptions={{ exact: true }}
        className="btn"
        data-fokus="ergebnis"
        aria-current={ansicht === "ergebnis" ? "page" : undefined}
      >
        Ergebnis
      </Link>
      <Link
        to="/auswertungen"
        search={{ jahr, betriebe: "ja", betriebeAnsicht: "umsatzsteuer", ...(zeitraum ? { ustZeitraum: zeitraum } : {}) }}
        activeOptions={{ exact: true }}
        className="btn"
        data-fokus="umsatzsteuer"
        aria-current={ansicht === "umsatzsteuer" ? "page" : undefined}
      >
        Umsatzsteuer
      </Link>
    </div>
  );
}

/** Bericht je Betrieb (#484): Ertrag, Aufwand und Ergebnis je Betrieb und gesamt, mit Durchstieg zu den Buchungszeilen */
export function BetriebeAnsicht({
  data,
  jahr,
  beginnMonat,
  monat,
  betrieb,
  seite,
}: {
  data: Bericht;
  jahr: number;
  beginnMonat: number;
  monat?: number;
  betrieb?: string;
  seite: number;
}) {
  return (
    <Kost1Ansicht<string>
      data={data}
      texte={TEXTE}
      jahr={jahr}
      beginnMonat={beginnMonat}
      monat={monat}
      gruppe={betrieb}
      seite={seite}
      schalter={<BetriebeSchalter ansicht="ergebnis" jahr={jahr} zeitraum={monat} />}
      suche={({ gruppe, ...angaben }) => ({ betriebe: "ja", betrieb: gruppe, ...angaben })}
    />
  );
}
