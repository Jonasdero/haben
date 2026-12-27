import { type ReactNode, useEffect, useRef, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { offenerEntwurf, suchziel, type Textfilter } from "../lib/suchziel.ts";
import { Field } from "./Field.tsx";

/**
 * Filter über einer Liste (DESIGN.md › Filter über Listen): eine Zeile mit Suchfeld, Chips für Zustände, weiteren
 * Filtern und rechts dem Zähler. `role="search"` macht sie zum Orientierungspunkt; der Zähler ist eine Statusmeldung,
 * damit ein Screenreader nach dem Tippen hört, wie viele Einträge noch passen. `aktion` gilt für alle gezeigten Einträge
 * und steht neben ihrer Zahl, etwa „Als ZIP herunterladen (14)“ (`ListeAlsZip`). `veraltet`: Der Server wählt gerade neu aus;
 * die alte Zahl bleibt blass stehen und die Aktion hält unsichtbar ihren Platz, damit die Leiste nicht springt.
 */
export function FilterLeiste({
  label,
  zaehler,
  aktion,
  veraltet = false,
  children,
}: {
  label: string;
  zaehler: string;
  aktion?: ReactNode;
  veraltet?: boolean;
  children: ReactNode;
}) {
  const zahl = (
    <p className="filter-zaehler" role="status">
      {zaehler}
    </p>
  );
  return (
    <div className="filter-leiste" role="search" aria-label={label}>
      {children}
      {aktion ? (
        <div className={veraltet ? "filter-ende veraltet" : "filter-ende"}>
          {zahl}
          {aktion}
        </div>
      ) : (
        zahl
      )}
    </div>
  );
}

/** Das Suchfeld vorn in der Leiste; der Feldname bleibt für Screenreader, zu sehen ist „Suchen: …“ als Platzhalter */
export function FilterSuche({
  label,
  placeholder,
  value,
  onChange,
  maxLength,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (wert: string) => void;
  maxLength?: number;
}) {
  return (
    <Field label={label} hideLabel className="filter-suche">
      {(control) => (
        <input {...control} type="search" value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      )}
    </Field>
  );
}

/** „9 Buchungen“, gefiltert „3 von 9 Buchungen“; nach „von“ der Dativ, wo er anders lautet („3 von 9 Belegen“) */
export function zaehlerText(gezeigt: number, gesamt: number, [einzahl, mehrzahl, mehrzahlDativ = mehrzahl]: readonly [string, string, string?]): string {
  const zahl = (n: number) => n.toLocaleString("de-DE");
  if (gezeigt === gesamt) return `${zahl(gesamt)} ${gesamt === 1 ? einzahl : mehrzahl}`;
  return `${zahl(gezeigt)} von ${zahl(gesamt)} ${gesamt === 1 ? einzahl : mehrzahlDativ}`;
}

/**
 * Satz unter einer Liste, die der Server begrenzt (Belege, Bank, Rechnungen): „Angezeigt sind die ersten 500 von 1.234 Umsätzen.“;
 * ohne bekannte Zahl der Treffer nur die Grenze
 */
export function grenzeText(gezeigt: number, treffer: number | null, [, mehrzahl, mehrzahlDativ = mehrzahl]: readonly [string, string, string?]): string {
  const anzahl = treffer === null ? `${gezeigt} ${mehrzahl}` : `${gezeigt} von ${treffer.toLocaleString("de-DE")} ${mehrzahlDativ}`;
  return `Angezeigt sind die ersten ${anzahl}. Suche und Filter finden auch die übrigen.`;
}

/**
 * Getippter Text, nachdem sich die Adresse geändert hat: Kam der neue Stand vom Feld selbst (`geschrieben`), bleibt
 * weiter Getipptes stehen; kam er von außen (Zurück, „Filter zurücksetzen“), gilt die Adresse, auch wenn das Feld
 * gerade noch auf die Pause wartet.
 */
export function entwurfNachAdresse(entwurf: string | null, vorher: string, adresse: string, geschrieben: string | null): string | null {
  return adresse !== vorher && adresse === geschrieben ? offenerEntwurf(entwurf, adresse) : null;
}

/** Bei zwei Textfeldern derselben Liste bleibt der Entwurf im Nachbarfeld erhalten, wenn der Timer das erste übernimmt. */
export function textfilterWechsel<T extends { __TSR_key?: string }>(state: T) {
  return { ...state, textfilterVon: state.__TSR_key };
}

/**
 * Text eines Filterfelds in der Adresse: Das Feld zeigt das Getippte sofort, die Adresse bekommt es nach einer kurzen
 * Pause (`schreibe`, mit `replace`, damit nicht jeder Buchstabe ein Schritt zurück ist). Ändert sich die Adresse von
 * außen, folgt das Feld ihr. Hat die Liste zwei Textfelder, navigiert `schreibe` mit `state: textfilterWechsel`.
 */
export function useTextInAdresse(
  adresse: string | undefined,
  schreibe: (wert: string | undefined) => void,
  feld: Textfilter = "suche",
  maxLaenge?: number,
): [string, (wert: string) => void] {
  const router = useRouter();
  const { key, stand, textfilterVon } = useRouterState({
    select: (state) => ({
      key: state.location.state.__TSR_key,
      stand: suchziel(state, adresse ?? "", feld).slice(0, maxLaenge),
      textfilterVon: "textfilterVon" in state.location.state ? state.location.state.textfilterVon : undefined,
    }),
  });
  const [entwurf, setEntwurf] = useState<string | null>(null);
  const schreibeRef = useRef(schreibe);
  schreibeRef.current = schreibe;
  const geschrieben = useRef<{ von: typeof key; wert: string } | null>(null);
  const [vorher, setVorher] = useState({ key, stand });
  if (key !== vorher.key || stand !== vorher.stand) {
    setVorher({ key, stand });
    if (!textfilterVon || textfilterVon !== vorher.key || stand !== vorher.stand) {
      const eigen = geschrieben.current;
      setEntwurf(entwurfNachAdresse(entwurf, vorher.stand, stand, eigen && eigen.von === vorher.key ? eigen.wert : null));
    }
  }
  useEffect(() => {
    const offen = offenerEntwurf(entwurf, stand);
    if (offen === null) return;
    const timer = setTimeout(() => {
      // Die Navigation kann schon begonnen haben, während React noch die alte Liste zeigt.
      if (router.history.location.state.__TSR_key !== key) return;
      geschrieben.current = { von: key, wert: offen };
      schreibeRef.current(offen || undefined);
    }, 300);
    return () => clearTimeout(timer);
  }, [entwurf, stand, key, router]);
  return [entwurf ?? stand, setEntwurf];
}
