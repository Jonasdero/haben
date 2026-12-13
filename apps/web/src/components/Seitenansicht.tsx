import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  aktuelleSeite,
  type Drehung,
  SEITEN_MELDUNG,
  type SeitenAngaben,
  type SeitenGrund,
  seitenStand,
  weiterGedreht,
  zoomStufe,
  zoomText,
} from "../lib/belegseiten.ts";
import { getBelegSeiten } from "../server/functions/belegseiten.ts";
import { FundListe, FundSchalter } from "./Fundstellen.tsx";
import { useWidthStep } from "../lib/use-width-step.ts";
import { Icon } from "./Icon.tsx";
import { BildSeite, PdfSeite, type Seitenrahmen, type WortKlick } from "./SeitenansichtSeite.tsx";

/** Was die Ansicht zeigt: die Seiten eines PDF-Belegs (Bilder und Text vom Server) oder ein Bild als ein Blatt */
export type Seitenquelle = { art: "pdf"; belegId: string } | { art: "bild"; src: string /** Alternativtext des Bildes */; alt: string };

/** A4 hoch, bis die Seitengrößen da sind: So springt die Ansicht beim Laden nicht */
const PLATZHALTER = { breite: 210, hoehe: 297 };

/** Seitenzahl und Größen eines PDF-Belegs; null, solange sie laden */
function useSeitenAngaben(quelle: Seitenquelle, versuch: number): SeitenAngaben | null {
  const belegId = quelle.art === "pdf" ? quelle.belegId : null;
  const [stand, setStand] = useState<{ schluessel: string; angaben: SeitenAngaben } | null>(null);
  const schluessel = `${belegId}:${versuch}`;
  useEffect(() => {
    if (!belegId) return;
    let gilt = true;
    getBelegSeiten({ data: belegId }).then(
      (angaben) => gilt && setStand({ schluessel, angaben }),
      () => gilt && setStand({ schluessel, angaben: { ok: false, grund: "stoerung" } }),
    );
    return () => {
      gilt = false;
    };
  }, [belegId, schluessel]);
  return stand?.schluessel === schluessel ? stand.angaben : null;
}

/** Bis 400 px Breite (300 px Spalte neben dem Formular) zeigt die Leiste „1 / 2“ statt „Seite 1 von 2“ und „Öffnen“ nur als Symbol */
const leistenBreite = (px: number) => (px > 400 ? "breit" : "schmal");

/**
 * Der Rollbereich und seine Breite ohne Innenabstand, in CSS-Pixeln (null vor der ersten Messung). Gemessen wird das
 * Element, das gerade im Dokument steht: Nach der Karte „Erneut versuchen“ ist es ein neues.
 */
function useRollbereich(): { rollen: RefObject<HTMLDivElement | null>; setzen: (element: HTMLDivElement | null) => void; innenbreite: number | null } {
  const rollen = useRef<HTMLDivElement | null>(null);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [innenbreite, setInnenbreite] = useState<number | null>(null);
  const setzen = useCallback((neu: HTMLDivElement | null) => {
    rollen.current = neu;
    setElement(neu);
  }, []);
  useEffect(() => {
    if (!element) return;
    const messen = () => {
      // Ausgehängt hat das Element keinen Stil mehr: Die Breite wäre keine Zahl, und der Browser lüde jedes Bild in voller Fensterbreite
      if (!element.isConnected) return;
      const stil = getComputedStyle(element);
      setInnenbreite(element.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight));
    };
    const beobachter = new ResizeObserver(messen);
    beobachter.observe(element);
    return () => beobachter.disconnect();
  }, [element]);
  return { rollen, setzen, innenbreite };
}

/**
 * Zoom und Drehung der Ansicht. Beim Wechsel bleibt die Mitte des Sichtbaren stehen: Die Stelle wird vorher als Anteil
 * des Inhalts gemerkt und danach wieder angefahren. Steht die Ansicht am Anfang, bleibt sie dort: Wer von da vergrößert,
 * will den Kopf des Belegs lesen.
 */
function useAnsicht(rollen: RefObject<HTMLElement | null>) {
  const [zoom, setZoom] = useState(1);
  const [drehung, setDrehung] = useState<Drehung>(0);
  const stelle = useRef<{ x: number; y: number | null } | null>(null);
  const merken = () => {
    const el = rollen.current;
    if (!el) return;
    const y = el.scrollTop === 0 ? null : (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    stelle.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: läuft nach jedem Wechsel von Zoom oder Drehung, gelesen werden sie nicht
  useLayoutEffect(() => {
    const el = rollen.current;
    if (!el || !stelle.current) return;
    el.scrollLeft = stelle.current.x * el.scrollWidth - el.clientWidth / 2;
    if (stelle.current.y !== null) el.scrollTop = stelle.current.y * el.scrollHeight - el.clientHeight / 2;
    stelle.current = null;
  }, [zoom, drehung]);
  return {
    zoom,
    drehung,
    /** Auf die Stufe, die schon gilt, geschieht nichts: So bleibt der Knopf am Ende der Stufen ohne Wirkung */
    zoomen: (auf: number) => {
      if (auf === zoom) return;
      merken();
      setZoom(auf);
    },
    drehen: () => {
      merken();
      setDrehung(weiterGedreht);
    },
  };
}

/**
 * `stand`: aktuelle Seite und Seitenzahl eines PDF; ein Bild hat keine. Die Knöpfe heißen „Heranzoomen“ und
 * „Herauszoomen“: „Vergrößern“ heißt über dem Beleg schon der Knopf, der ihn im Blatt öffnet. Am Ende der Stufen sind
 * sie `aria-disabled`, nicht `disabled`: Einem gesperrten Knopf nimmt der Browser den Fokus, und wer mit der Tastatur
 * bis ans Ende zoomt, stünde danach auf der Seite, wo Esc und die Pfeile den Beleg verlassen.
 */
function Leiste({ stand, ansicht, oeffnen }: { stand: { aktuell: number; seiten: number } | null; ansicht: ReturnType<typeof useAnsicht>; oeffnen: string }) {
  const { zoom } = ansicht;
  const kleiner = zoomStufe(zoom, -1);
  const groesser = zoomStufe(zoom, 1);
  return (
    <div className="seiten-leiste" role="group" aria-label="Ansicht">
      {stand && (
        <span className="seiten-stand small muted">
          <span className="seiten-stand-lang">{seitenStand(stand.aktuell, stand.seiten)}</span>
          {/* In der schmalen Spalte nur die Zahlen; vorgelesen wird der ganze Satz */}
          <span className="seiten-stand-kurz" aria-hidden="true">
            {stand.aktuell} / {stand.seiten}
          </span>
        </span>
      )}
      <div className="seiten-werkzeuge">
        <FundSchalter />
        <button
          type="button"
          className="btn btn-sm btn-ghost btn-icon"
          aria-label="Herauszoomen"
          aria-disabled={kleiner === zoom}
          onClick={() => ansicht.zoomen(kleiner)}
        >
          <Icon name="minus" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost seiten-zoom"
          aria-label={`${zoomText(zoom)}, auf Breite einpassen`}
          title="Auf Breite einpassen"
          aria-disabled={zoom === 1}
          onClick={() => ansicht.zoomen(1)}
        >
          {zoomText(zoom)}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost btn-icon"
          aria-label="Heranzoomen"
          aria-disabled={groesser === zoom}
          onClick={() => ansicht.zoomen(groesser)}
        >
          <Icon name="plus" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost btn-icon"
          aria-label="Drehen"
          title="Ansicht drehen; die Datei bleibt, wie sie ist"
          onClick={ansicht.drehen}
        >
          <Icon name="rotate" size={16} />
        </button>
        <a className="btn btn-sm btn-ghost" href={oeffnen} target="_blank" rel="noreferrer">
          <Icon name="external" size={16} />
          <span className="seiten-knopftext">Öffnen</span>
        </a>
      </div>
    </div>
  );
}

/** Statt der Ansicht, wenn sich das PDF nicht lesen lässt: der Grund und der Weg zur Datei, bei einer Störung ein neuer Versuch */
function Ersatz({
  grund,
  oeffnen,
  erneut,
  onErneut,
}: {
  grund: SeitenGrund;
  oeffnen: string;
  erneut: RefObject<HTMLButtonElement | null>;
  onErneut: () => void;
}) {
  return (
    <section className="card seiten-ersatz">
      <p className="muted" role="status">
        {SEITEN_MELDUNG[grund]}
      </p>
      <div className="actions">
        {(grund === "stoerung" || grund === "ausgelastet") && (
          <button ref={erneut} type="button" className="btn" onClick={onErneut}>
            Erneut versuchen
          </button>
        )}
        <a className="btn" href={oeffnen} target="_blank" rel="noreferrer">
          <Icon name="external" size={16} />
          Datei öffnen
        </a>
      </div>
    </section>
  );
}

/**
 * Vorschau eines Belegs im Stil von Haben statt der PDF-Anzeige des Browsers (#2155): die Seiten als Blätter, darüber
 * eine Leiste mit Seite, Zoom, Drehen und „Öffnen“ (das Original im eigenen Tab). Die Seiten eines PDF kommen als Bild
 * vom Server, darüber liegt unsichtbar ihr Text: Er lässt sich markieren und kopieren, und `onWort` meldet ein
 * angeklicktes Wort mit seiner Lage. Ein Bildbeleg sieht genauso aus, ohne Text. Drehen und Zoom ändern nur die Ansicht.
 * Um Leiste und Seiten liegt kein eigener Bereich: Die Ansicht steht im Bereich „Beleg“ oder in einem Dialog. Nur der
 * rollende Teil ist einer mit Namen, weil er den Fokus annimmt (DESIGN.md, „Seitenansicht des Belegs“).
 */
export function Seitenansicht({
  quelle,
  oeffnen,
  onWort,
  wahl,
}: {
  quelle: Seitenquelle;
  /** Adresse der Originaldatei */
  oeffnen: string;
  onWort?: WortKlick;
  /** Zeile unter der Leiste, etwa die Wahl des Feldes für ein angeklicktes Wort */
  wahl?: ReactNode;
}) {
  const { rollen, setzen, innenbreite } = useRollbereich();
  const leiste = useWidthStep(leistenBreite);
  const [versuch, setVersuch] = useState(0);
  const angaben = useSeitenAngaben(quelle, versuch);
  const ansicht = useAnsicht(rollen);
  const [aktuell, setAktuell] = useState(1);
  const rahmen: Seitenrahmen = { rollen, drehung: ansicht.drehung, breite: innenbreite === null ? null : innenbreite * ansicht.zoom };
  const gescheitert = quelle.art === "pdf" && angaben && !angaben.ok ? angaben.grund : null;
  // „Erneut versuchen“ verschwindet unter dem Fokus: Er geht auf das, was an seiner Stelle steht, die Ansicht oder nach
  // einer zweiten Störung wieder der Knopf. Sonst stünde er auf der Seite, wo Esc und die Pfeile den Beleg verlassen
  const erneut = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: läuft, wenn nach einem Versuch Ansicht und Karte wechseln; gelesen wird `gescheitert` nicht
  useEffect(() => {
    // Nur ein verlorener Fokus: Wer inzwischen im Formular steht, bleibt dort
    const verloren = !document.activeElement?.isConnected || document.activeElement === document.body;
    if (versuch > 0 && verloren) (rollen.current ?? erneut.current)?.focus();
  }, [versuch, gescheitert, rollen]);

  if (gescheitert) return <Ersatz grund={gescheitert} oeffnen={oeffnen} erneut={erneut} onErneut={() => setVersuch((n) => n + 1)} />;

  const seiten = quelle.art === "pdf" && angaben?.ok ? angaben : null;
  const aktuelleMessen = () => {
    const el = rollen.current;
    if (!el) return;
    const oben = Array.from(el.querySelectorAll<HTMLElement>(".seite"), (seite) => seite.offsetTop);
    setAktuell(aktuelleSeite(oben, el.scrollTop, el.clientHeight));
  };
  return (
    <div className="seitenansicht" ref={leiste.ref} data-breite={leiste.step}>
      <Leiste stand={seiten ? { aktuell: Math.min(aktuell, seiten.groessen.length), seiten: seiten.seiten } : null} ansicht={ansicht} oeffnen={oeffnen} />
      {wahl && <div className="seiten-wahl">{wahl}</div>}
      <div
        ref={setzen}
        className="seiten-rollen"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Der Bereich rollt und nimmt dafür den Fokus an (WCAG 2.1.1), wie SheetScroll
        tabIndex={0}
        role="region"
        aria-label="Seitenansicht"
        aria-busy={quelle.art === "pdf" && !seiten}
        onScroll={aktuelleMessen}
      >
        <div className="seiten-stapel" style={{ width: `${ansicht.zoom * 100}%` }}>
          {quelle.art === "bild" && <BildSeite src={quelle.src} alt={quelle.alt} rahmen={rahmen} />}
          {quelle.art === "pdf" && !seiten && (
            <div className="seite seite-leer" data-seite={1} style={{ aspectRatio: PLATZHALTER.breite / PLATZHALTER.hoehe }} />
          )}
          {quelle.art === "pdf" &&
            seiten?.groessen.map((groesse, i) => <PdfSeite key={i} belegId={quelle.belegId} nr={i + 1} groesse={groesse} rahmen={rahmen} onWort={onWort} />)}
          {seiten && seiten.seiten > seiten.groessen.length && (
            <p className="seiten-mehr small muted">
              Die Vorschau zeigt die ersten {seiten.groessen.length} von {seiten.seiten} Seiten.{" "}
              <a href={oeffnen} target="_blank" rel="noreferrer">
                Ganze Datei öffnen
              </a>
            </p>
          )}
        </div>
        <FundListe />
      </div>
    </div>
  );
}
