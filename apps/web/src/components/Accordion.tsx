import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Aufklappen } from "./firma/EinklappAbschnitt.tsx";

/**
 * Karte mit einklappbaren Abschnitten untereinander (DESIGN.md, Aufklappen): je Abschnitt ein `EinklappAbschnitt`, eine Zeile
 * über die ganze Karte mit Trennlinie, der Titel in fester Breite, die Auskunft dahinter. Bricht die Auskunft auf schmalen
 * Karten in eine eigene Zeile um, steht sie bündig unter dem Titel, nicht unter dem Pfeil. Den Zustand der Abschnitte hält die
 * Seite, wie bei jedem `EinklappAbschnitt`. Jedes Kind ist selbst ein `EinklappAbschnitt` (das CSS wählt mit `>`), keine eigene
 * Karte: Die stünde als Karte in der Karte.
 *
 * Als eigene Karte unter der Seite tragen die Abschnitte `ebene={2}`. `inKarte` setzt dieselben Zeilen in eine Karte, die schon
 * da ist (Jahreserklärung, #355): ohne eigene Fläche und ohne Linie außen herum, bündig mit deren Inhalt; die Abschnitte bleiben
 * dann `h3` unter der Überschrift der Karte.
 */
export function Accordion({ children, style, inKarte = false }: { children: ReactNode; style?: CSSProperties; inKarte?: boolean }) {
  if (inKarte)
    return (
      <div className="accordion accordion-in-karte" style={style}>
        {children}
      </div>
    );
  return (
    <section className="card accordion" style={style}>
      {children}
    </section>
  );
}

/**
 * Die angeklickte Zeile bleibt unter der Maus: Wächst oder schrumpft die Seite beim Umschalten, gleicht das Rollen den Versatz
 * aus. Am Seitenende reicht Rollen nicht, wenn ein Abschnitt zuklappt und die Seite kürzer wird: Dann hält freier Platz unter
 * der Karte (`nachlauf`, als `marginBottom` an `Accordion`) die Zeile an ihrer Stelle; er verschwindet wieder, sobald er unter
 * dem Bildrand liegt. `abschnitt` gibt den Zustand, den die Seite hält, `ids` die Anker-ID der Überschrift je Abschnitt.
 */
export function useAbschnitteHalten<K extends string>(abschnitt: (id: K) => Aufklappen, ids: Record<K, string>) {
  const halten = useRef<{ zeile: HTMLElement; oben: number } | null>(null);
  const [nachlauf, setNachlauf] = useState(0);
  // Nach jedem Bild, nicht nur nach einem Wechsel von offen und zu: Auch ein Fehler, der einen Abschnitt aufklappt, verschiebt;
  // ohne gemerkte Zeile kehrt der Effekt gleich zurück
  useLayoutEffect(() => {
    const gehalten = halten.current;
    if (!gehalten) return;
    const versatz = () => gehalten.zeile.getBoundingClientRect().top - gehalten.oben;
    if (versatz() !== 0) window.scrollBy(0, versatz());
    const rest = versatz();
    if (rest > 0.5) setNachlauf((bisher) => bisher + rest);
    else halten.current = null;
  });
  useEffect(() => {
    if (nachlauf === 0) return;
    const kuerzen = () => {
      const frei = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
      if (frei > 0 && !halten.current) setNachlauf((bisher) => Math.max(0, bisher - frei));
    };
    window.addEventListener("scroll", kuerzen, { passive: true });
    return () => window.removeEventListener("scroll", kuerzen);
  }, [nachlauf]);
  const gehalten = (id: K): Aufklappen & { id: string } => {
    const { offen, onOffen } = abschnitt(id);
    return {
      id: ids[id],
      offen,
      onOffen: (neu: boolean) => {
        const zeile = document.getElementById(ids[id])?.closest("summary");
        if (zeile) halten.current = { zeile, oben: zeile.getBoundingClientRect().top };
        onOffen(neu);
      },
    };
  };
  return { abschnitt: gehalten, nachlauf };
}
