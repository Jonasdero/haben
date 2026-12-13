import { createContext, type FocusEvent, type PointerEvent, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ladeVorschaudaten } from "../lib/belegseiten.ts";
import type { Fundstelle, Fundstellen as FundstellenDaten } from "../lib/fundstellen.ts";
import { nrLagen } from "../lib/fundstellen-lagen.ts";
import { Icon } from "./Icon.tsx";

/*
 * Fundstellen der Werte im Beleg (#2028): Im Blatt umrahmt eine nummerierte Box jeden Wert des Formulars, den Haben im
 * Text des PDF findet, am Feld steht dieselbe Nummer. Zeigen, Klick oder Fokus auf einer Seite hebt beide hervor; ein Fokus im
 * Feld rollt die Box ins Bild, die Nummer an der Box führt zum Feld, aus der Überblendung auch. Ein
 * ausgelesener Wert, der nicht im Text steht, trägt am Feld einen Hinweis in Warnfarbe. Ohne Anbieter (Bankseite,
 * Belegliste) zeigt die Seitenansicht nichts davon.
 */

interface FundstellenStand {
  daten: FundstellenDaten;
  nachFeld: Map<string, Fundstelle>;
  /** Hervorgehoben: der gezeigte Wert, sonst der zuletzt gewählte */
  aktiv: number | null;
  /** Zeiger darüber; null beim Verlassen, dann gilt wieder der gewählte */
  zeigen: (nr: number | null) => void;
  /** Klick oder Fokus: bleibt, bis ein anderer gewählt wird, auch wenn danach etwas anderes unter dem Zeiger wegrollt */
  waehlen: (nr: number | null) => void;
  sichtbar: boolean;
  setSichtbar: (sichtbar: boolean) => void;
}

const Kontext = createContext<FundstellenStand | null>(null);

const useFundstellen = () => useContext(Kontext);

/**
 * `stand`: wechselt mit jedem Speichern und Auslesen, dann sucht der Server neu. `laden` ruft die Serverfunktion; die Seite
 * gibt sie mit, damit Felder mit `FundMarke` keinen Servercode mitbringen
 */
export function FundstellenAnbieter({
  belegId,
  pdf,
  stand,
  laden,
  children,
}: {
  belegId: string;
  pdf: boolean;
  stand: string;
  laden: (belegId: string) => Promise<FundstellenDaten | null | "ausgelastet">;
  children?: ReactNode;
}) {
  const [daten, setDaten] = useState<FundstellenDaten | null>(null);
  const [gezeigt, zeigen] = useState<number | null>(null);
  const [gewaehlt, waehlen] = useState<number | null>(null);
  const [sichtbar, setSichtbarJetzt] = useState(gemerktSichtbar);
  const setSichtbar = useCallback((neu: boolean) => {
    setSichtbarJetzt(neu);
    merkeSichtbar(neu);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stand` löst die neue Suche aus, gelesen wird er nicht
  useEffect(() => {
    zeigen(null);
    waehlen(null);
    setDaten(null);
    if (!pdf) return;
    return ladeVorschaudaten(() => laden(belegId), setDaten);
  }, [belegId, pdf, stand, laden]);
  const wert = useMemo(
    () =>
      daten ? { daten, nachFeld: new Map(daten.gefunden.map((f) => [f.feld, f])), aktiv: gezeigt ?? gewaehlt, zeigen, waehlen, sichtbar, setSichtbar } : null,
    [daten, gezeigt, gewaehlt, sichtbar, setSichtbar],
  );
  return <Kontext.Provider value={wert}>{children}</Kontext.Provider>;
}

/**
 * Ausgeblendet bleibt es beim nächsten Beleg und nach dem Neuladen, je Gerät im Browser wie die Wahl der Vorschau.
 * Ohne localStorage (Server, gesperrte Websitedaten) gilt die Vorgabe: zu sehen
 */
const AUSGEBLENDET = "haben-fundstellen-aus";

function gemerktSichtbar() {
  try {
    return window.localStorage.getItem(AUSGEBLENDET) === null;
  } catch {
    return true;
  }
}

function merkeSichtbar(sichtbar: boolean) {
  try {
    if (sichtbar) window.localStorage.removeItem(AUSGEBLENDET);
    else window.localStorage.setItem(AUSGEBLENDET, "1");
  } catch {
    // Dann gilt die Wahl bis zum nächsten Beleg
  }
}

/** Rollt nur den Rollbereich der Seitenansicht, nie die Seite: Wer im Formular tippt, bleibt, wo er ist */
function rolleInsBild(element: Element) {
  const rollen = element.closest(".seiten-rollen");
  if (!rollen) return;
  const r = rollen.getBoundingClientRect();
  const e = element.getBoundingClientRect();
  const innen = e.top >= r.top && e.bottom <= r.bottom && e.left >= r.left && e.right <= r.right;
  if (innen) return;
  const glatt = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  rollen.scrollBy({ top: e.top + e.height / 2 - (r.top + r.height / 2), left: e.left + e.width / 2 - (r.left + r.width / 2), behavior: glatt });
}

/** Zur Box im Blatt neben dem Formular */
function zurBox(nr: number) {
  const box = document.querySelector(`.preview-pane-file [data-fund-box="${nr}"]`);
  if (box) rolleInsBild(box);
}

/**
 * Zum Feld im Formular (aus einem zugeklappten Abschnitt wie „Steuer und Währung“ klappt es auf). Aus der Überblendung (Handy, „Vergrößern“) wie neben dem
 * Formular: Sie schließt sich, dahinter steht das Feld
 */
function zumFeld(start: Element, fund: Fundstelle) {
  const bereich = document.querySelector(`#beleg-form [data-fund="${fund.feld}"]`);
  if (!bereich) return;
  // Geschlossen ist das Formular nicht mehr gesperrt; der Fokus landet danach im Feld, nicht wieder auf dem Auslöser
  start.closest<HTMLDialogElement>("dialog.preview-dialog")?.close();
  const zu = bereich.closest("details");
  if (zu && !zu.open) zu.open = true;
  const feld = bereich.matches("input, textarea") ? (bereich as HTMLElement) : bereich.querySelector<HTMLElement>("input, textarea, [role=combobox]");
  // Nach dem Aufklappen: Erst dann lässt sich das Feld fokussieren
  requestAnimationFrame(() => {
    feld?.focus({ preventScroll: true });
    (feld ?? bereich).scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
}

const prozent = (anteil: number) => `${Math.round(anteil * 100_000) / 1000}%`;

/** Die Boxen einer Seite, im Blatt: So drehen und zoomen sie mit dem Bild */
export function FundBoxen({ seite }: { seite: number }) {
  const stand = useFundstellen();
  const ebene = useRef<HTMLDivElement>(null);
  const [blatt, setBlatt] = useState({ breite: 595, hoehe: 842 });
  const sichtbar = Boolean(stand?.sichtbar);
  const hier = useMemo(() => (stand ? stand.daten.gefunden.filter((f) => f.seite === seite) : []), [stand, seite]);
  useEffect(() => {
    const el = ebene.current;
    if (!el || !sichtbar || hier.length === 0) return;
    const messen = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0)
        setBlatt((alt) => (alt.breite === el.clientWidth && alt.hoehe === el.clientHeight ? alt : { breite: el.clientWidth, hoehe: el.clientHeight }));
    };
    messen();
    if (typeof ResizeObserver === "undefined") return;
    const beobachter = new ResizeObserver(messen);
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, [sichtbar, hier.length]);
  const text = stand?.daten.text?.[seite] ?? [];
  const lagen = useMemo(() => nrLagen(hier, text, blatt), [hier, text, blatt]);
  if (!stand || !sichtbar || hier.length === 0) return null;
  return (
    <div ref={ebene} className="fund-ebene">
      {hier.map((f) => {
        const lage = lagen[f.nr];
        const stil = lage
          ? { left: `${Math.round((lage.x - f.box.x * blatt.breite) * 10) / 10}px`, top: `${Math.round((lage.y - f.box.y * blatt.hoehe) * 10) / 10}px` }
          : undefined;
        return (
          <div
            key={f.nr}
            className={stand.aktiv === f.nr ? "fund-box aktiv" : "fund-box"}
            data-fund-box={f.nr}
            style={{ left: prozent(f.box.x), top: prozent(f.box.y), width: prozent(f.box.breite), height: prozent(f.box.hoehe) }}
          >
            {/* Nur die Nummer nimmt Zeiger und Fokus an: Den Text darunter markiert und kopiert man weiter. Gezeigt wird erst bei
                Bewegung: Rollt nach einem Klick ein anderer Eintrag unter den stehenden Zeiger, bleibt der gewählte hervorgehoben */}
            <button
              type="button"
              className="fund-nr"
              style={stil}
              aria-label={`${f.nr}: ${f.name} ${f.wert}, zum Feld`}
              onPointerMove={() => stand.zeigen(f.nr)}
              onPointerLeave={() => stand.zeigen(null)}
              onFocus={() => stand.waehlen(f.nr)}
              onClick={(e) => {
                stand.waehlen(f.nr);
                zumFeld(e.currentTarget, f);
              }}
            >
              {f.nr}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Schalter in der Leiste der Seitenansicht; ohne Fundstellen fehlt er */
export function FundSchalter() {
  const stand = useFundstellen();
  if (!stand || stand.daten.gefunden.length === 0) return null;
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost btn-icon"
      aria-label="Fundstellen zeigen"
      title={stand.sichtbar ? "Fundstellen ausblenden" : "Fundstellen zeigen"}
      aria-pressed={stand.sichtbar}
      onClick={() => stand.setSichtbar(!stand.sichtbar)}
    >
      <Icon name={stand.sichtbar ? "eye" : "eye-off"} size={16} />
    </button>
  );
}

/** Die Nummer am Feld, in seinem Namen; nicht gefunden der Hinweis in Warnfarbe, der mit vorgelesen wird */
export function FundMarke({ feld }: { feld: string }) {
  const stand = useFundstellen();
  if (!stand) return null;
  const fund = stand.nachFeld.get(feld);
  if (fund) {
    return (
      <span className={stand.aktiv === fund.nr ? "fund-marke aktiv" : "fund-marke"} data-fund-marke={fund.nr} aria-hidden="true">
        {fund.nr}
      </span>
    );
  }
  if (!stand.daten.nichtGefunden.some((f) => f.feld === feld)) return null;
  return (
    <span className="fund-marke fund-hinweis" title="So nicht im Beleg gefunden">
      <span aria-hidden="true">!</span>
      <span className="visually-hidden">so nicht im Beleg gefunden</span>
    </span>
  );
}

/**
 * Der Bereich um das Formular: Zeigen und Fokus auf einem Feld mit `data-fund` heben seine Box hervor, ein Fokus rollt
 * sie ins Bild. Ereignisse bubbeln, so braucht kein Feld eigene Rückrufe.
 */
export function FundFormular({ className, children }: { className?: string; children: ReactNode }) {
  const stand = useFundstellen();
  const fundVon = (ziel: EventTarget) => {
    const feld = (ziel as Element).closest?.("[data-fund]")?.getAttribute("data-fund");
    return feld ? stand?.nachFeld.get(feld) : undefined;
  };
  return (
    <div
      className={className}
      onPointerOver={(e: PointerEvent) => stand?.zeigen(fundVon(e.target)?.nr ?? null)}
      onPointerLeave={() => stand?.zeigen(null)}
      onFocus={(e: FocusEvent) => {
        const fund = fundVon(e.target);
        stand?.waehlen(fund?.nr ?? null);
        if (fund && stand?.sichtbar) zurBox(fund.nr);
      }}
    >
      {children}
    </div>
  );
}

/**
 * Die gefundenen Werte unter dem Beleg, nur in der Überblendung (am Handy und im vergrößerten Beleg): Dort steht kein
 * Formular daneben. Ein Eintrag rollt zu seiner Box.
 */
export function FundListe() {
  const stand = useFundstellen();
  if (!stand || (stand.daten.gefunden.length === 0 && stand.daten.nichtGefunden.length === 0)) return null;
  return (
    <section className="fund-liste" aria-label="Im Beleg gefunden">
      <h3 className="small muted">Im Beleg gefunden</h3>
      <ul>
        {stand.daten.gefunden.map((f) => (
          <li key={f.nr}>
            <button
              type="button"
              className={stand.aktiv === f.nr ? "fund-eintrag aktiv" : "fund-eintrag"}
              data-fund-eintrag={f.nr}
              onPointerMove={() => stand.zeigen(f.nr)}
              onPointerLeave={() => stand.zeigen(null)}
              onFocus={() => stand.waehlen(f.nr)}
              onClick={(e) => {
                stand.waehlen(f.nr);
                if (!stand.sichtbar) stand.setSichtbar(true);
                const box = e.currentTarget.closest(".seitenansicht")?.querySelector(`[data-fund-box="${f.nr}"]`);
                if (box) rolleInsBild(box);
              }}
            >
              <span className="fund-marke" aria-hidden="true">
                {f.nr}
              </span>
              <span className="fund-eintrag-text">
                <span className="small muted">{f.name}</span>
                <span>{f.wert}</span>
              </span>
            </button>
          </li>
        ))}
        {stand.daten.nichtGefunden.map((f) => (
          <li key={f.feld} className="fund-eintrag">
            <span className="fund-marke fund-hinweis" aria-hidden="true">
              !
            </span>
            <span className="fund-eintrag-text">
              <span className="small muted">{f.name}, so nicht im Beleg gefunden</span>
              <span>{f.wert}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
