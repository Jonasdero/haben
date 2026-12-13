import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";
import { scrollleisteMerken } from "../lib/seitensperre.ts";
import { useWidthStep } from "../lib/use-width-step.ts";
import { type PreviewConfig, type PreviewMode, INVOICE_PREVIEW, previewLayout, readPreviewMode, writePreviewMode } from "../lib/vorschau.ts";
import { Icon } from "./Icon.tsx";
import { PreviewDialog } from "./PreviewDialog.tsx";
import { SheetScroll } from "./SheetScroll.tsx";

/**
 * Eine Vorschau-Hülle für alle Belegeditoren (#357): Der Split-Button „Vorschau“ im Seitenkopf öffnet die Überblendung
 * oder heftet die Vorschau neben das Formular. Das Formular wird dabei nie neu aufgebaut, Eingaben und Scrollposition
 * bleiben. Die Vorschau selbst steht nur im Dokument, wenn sie zu sehen ist; ausgeblendet rechnet sie nicht mit.
 */
export type DocumentPreview = {
  /** An den Container aus Formular und Vorschau: Seine Breite entscheidet, ob Anheften geht */
  layoutRef: RefObject<HTMLDivElement | null>;
  /** Hauptknopf „Vorschau“: Dorthin kehrt der Fokus zurück, wenn die angeheftete Vorschau verschwindet */
  triggerRef: RefObject<HTMLButtonElement | null>;
  canPin: boolean;
  pinned: boolean;
  /** Die angeheftete Vorschau fährt gerade; nur auf Zuruf, beim Laden und beim Ändern der Fenstergröße steht sie einfach da */
  paneMotion: PaneMotion;
  paneSettled: () => void;
  overlayOpen: boolean;
  /** Zählt jedes Öffnen: Wer klickt, während die Leiste noch hinausfährt, bekommt eine neue, statt ins Leere zu klicken */
  overlayRun: number;
  openOverlay: () => void;
  /** Spalte „Gestaltung“ neben dem Blatt; sie steht nur in der Überblendung, angeheftet wäre neben Formular und Blatt kein Platz */
  designOpen: boolean;
  openDesign: () => void;
  toggleDesign: () => void;
  /** Sofort beim Schließen, nicht erst nach der Fahrt: Wer dann schon im Formular ist, behält dort den Fokus */
  overlayClosing: () => void;
  closeOverlay: () => void;
  pin: () => void;
  unpin: () => void;
  /** „Vergrößern“ in der angehefteten Spalte; bekommt nach dem Anheften den Fokus, wenn der Auslöser dabei verschwand (Beleg) */
  paneFocusRef: RefObject<HTMLButtonElement | null>;
};

type PaneMotion = "in" | "out" | null;

export function useDocumentPreview(config: PreviewConfig = INVOICE_PREVIEW): DocumentPreview {
  const layoutRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [stored, setStored] = useState<PreviewMode | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [overlayRun, setOverlayRun] = useState(0);
  const [designOpen, setDesignOpen] = useState(false);
  const [paneMotion, setPaneMotion] = useState<PaneMotion>(null);
  // Steht „Vorschau“ erst nach dem Ausblenden im Kopf (Beleg), bekommt der neue Knopf den Fokus nach dem Zeichnen
  const [refocus, setRefocus] = useState(0);
  useEffect(() => {
    if (refocus > 0) triggerRef.current?.focus({ preventScroll: true });
  }, [refocus]);
  // Umgekehrt nach dem Anheften: Verschwindet „Vorschau“ samt Pfeil aus dem Kopf, stünde der Fokus sonst auf <body>
  const paneFocusRef = useRef<HTMLButtonElement>(null);
  const [pinFocus, setPinFocus] = useState(0);
  useEffect(() => {
    if (pinFocus > 0 && document.activeElement === document.body) paneFocusRef.current?.focus({ preventScroll: true });
  }, [pinFocus]);

  // Erst im Browser: localStorage und die Breite gibt es auf dem Server nicht
  useEffect(() => setStored(readPreviewMode(browserStorage(), config.key)), [config.key]);
  useEffect(() => {
    const layout = layoutRef.current;
    if (!layout) return;
    const resize = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? layout.clientWidth));
    resize.observe(layout);
    return () => resize.disconnect();
  }, []);

  const { canPin, pinned } = previewLayout(stored, width, config);

  // Falls das Ende der Fahrt nie gemeldet wird (Tab im Hintergrund), steht sonst dauerhaft eine leere Spalte da
  useEffect(() => {
    if (!paneMotion) return;
    const settle = window.setTimeout(() => setPaneMotion(null), 500);
    return () => window.clearTimeout(settle);
  }, [paneMotion]);

  const choose = useCallback(
    (mode: PreviewMode) => {
      setStored(mode);
      writePreviewMode(browserStorage(), mode, config.key);
    },
    [config.key],
  );

  const showOverlay = (withDesign: boolean) => {
    // Safari und Firefox auf dem Mac fokussieren Knöpfe beim Klick nicht: Dann steht der Fokus auf <body>
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : triggerRef.current;
    // Vor der Sperre messen, solange die Scrollleiste noch steht
    scrollleisteMerken();
    setDesignOpen(withDesign);
    setOverlayRun((run) => run + 1);
    setOverlayOpen(true);
  };

  return {
    layoutRef,
    triggerRef,
    paneFocusRef,
    canPin,
    pinned,
    paneMotion,
    paneSettled: () => setPaneMotion(null),
    overlayOpen,
    overlayRun,
    openOverlay: () => showOverlay(false),
    designOpen,
    openDesign: () => showOverlay(true),
    toggleDesign: () => setDesignOpen((open) => !open),
    overlayClosing: () => {
      // Zurück auf den Auslöser, ohne dass die Seite dorthin springt (er steht im festen Kopf oder in der Vorschau)
      (returnFocus.current?.isConnected ? returnFocus.current : triggerRef.current)?.focus({ preventScroll: true });
    },
    closeOverlay: () => setOverlayOpen(false),
    pin: () => {
      setPaneMotion("in");
      choose("angeheftet");
      setPinFocus((n) => n + 1);
    },
    unpin: () => {
      if (pinned && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPaneMotion("out");
      choose("ueberblendung");
      triggerRef.current?.focus({ preventScroll: true });
      setRefocus((n) => n + 1);
    },
  };
}

/** Spalte mit einer Originaldatei: Bis 480 px Breite zeigen „Vergrößern“ und „Ausblenden“ nur das Symbol */
const paneStep = (px: number) => (px > 480 ? "breit" : "schmal");

/**
 * Container für Formular (children) und Vorschau (sheet); angeheftet zwei Spalten, sonst hat das Formular die volle Breite.
 * Das Blatt einer Rechnung steht rechts und scrollt in einer Karte; eine Originaldatei (`file`, der Beleg beim Prüfen) steht links, und ihre
 * Seitenansicht füllt die Spalte und rollt selbst.
 */
export function PreviewLayout({
  preview,
  label,
  caption,
  sheet,
  design,
  file = false,
  children,
}: {
  preview: DocumentPreview;
  label: string;
  caption: ReactNode;
  sheet: ReactNode;
  file?: boolean;
  /** Spalte zum Ändern der Gestaltung; beim Schließen der Überblendung fallen ungespeicherte Änderungen weg, sonst zeigte das Blatt etwas anderes als das PDF */
  design?: { panel: ReactNode; onClosed: () => void };
  children: ReactNode;
}) {
  // Hinausfahrend bleibt die Spalte bis zum Schluss: So springt das Formular einmal auf volle Breite, statt mitzufließen
  const leaving = preview.paneMotion === "out";
  const showPane = preview.pinned || leaving;
  const pane = useWidthStep(paneStep);
  return (
    <div ref={preview.layoutRef} className={file ? "preview-layout preview-layout-file" : "preview-layout"} data-pinned={showPane || undefined}>
      {!file && children}
      {showPane && (
        <section
          className="preview-pane"
          ref={file ? pane.ref : undefined}
          data-breite={file ? pane.step : undefined}
          aria-label={label}
          data-motion={preview.paneMotion ?? undefined}
          inert={leaving}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget) preview.paneSettled();
          }}
        >
          <div className="preview-pane-head">
            <span className="small muted">{caption}</span>
            <div className="preview-pane-actions">
              {design && (
                <button type="button" className="btn btn-sm btn-ghost btn-icon" aria-label="Gestaltung" aria-haspopup="dialog" onClick={preview.openDesign}>
                  <Icon name="settings" size={16} />
                </button>
              )}
              {/* In der schmalen Spalte nur die Symbole; der Text bleibt der Name des Knopfs */}
              <button ref={preview.paneFocusRef} type="button" className="btn btn-sm btn-ghost" aria-haspopup="dialog" onClick={preview.openOverlay}>
                <Icon name="expand" size={16} />
                <span className="preview-pane-label">Vergrößern</span>
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={preview.unpin}>
                <Icon name="eye-off" size={16} />
                <span className="preview-pane-label">Ausblenden</span>
              </button>
            </div>
          </div>
          {file ? <div className="preview-pane-file">{sheet}</div> : <SheetScroll className="preview-pane-body">{sheet}</SheetScroll>}
        </section>
      )}
      {file && children}
      {preview.overlayOpen && (
        <PreviewDialog
          key={preview.overlayRun}
          label={label}
          caption={caption}
          onClosing={preview.overlayClosing}
          onDismissed={() => design?.onClosed()}
          onClose={preview.closeOverlay}
          designPanel={design?.panel}
          designOpen={preview.designOpen}
          onToggleDesign={preview.toggleDesign}
        >
          {sheet}
        </PreviewDialog>
      )}
    </div>
  );
}

/**
 * Split-Button nach dem Muster „Menu Button“ der WAI-ARIA APG: Hauptaktion und Pfeil sind getrennt fokussierbar, das
 * Menü öffnet mit Enter, Leertaste oder Pfeil und hält den Fokus in seinen Einträgen. Ohne Platz zum Anheften (Handy,
 * schmales Fenster) entfällt der Pfeil.
 */
export function PreviewButton({
  preview,
  text = "Vorschau",
}: {
  preview: DocumentPreview /** Am Handy beim Beleg „Beleg“: Die Leiste hat sonst keinen Platz */;
  text?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const hintId = useId();

  const closeMenu = (focusArrow: boolean) => {
    setMenuOpen(false);
    if (focusArrow) arrow.current?.focus();
  };

  useEffect(() => {
    if (!menuOpen) return;
    menuItems(menu.current)[0]?.focus();
    const outside = (e: PointerEvent) => {
      if (!group.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  // Wird das Fenster schmal, während das Menü offen ist, verschwindet der Pfeil mit ihm
  useEffect(() => {
    if (!preview.canPin) setMenuOpen(false);
  }, [preview.canPin]);

  const main = (
    <button
      ref={preview.triggerRef}
      type="button"
      className="btn"
      aria-haspopup="dialog"
      // Kopf und Leiste am Handy heißen beim Beleg verschieden („Vorschau“, „Beleg“); ActionBar findet ihn darüber
      data-action="preview"
      onClick={() => {
        setMenuOpen(false);
        preview.openOverlay();
      }}
    >
      <Icon name="eye" size={16} />
      {text}
    </button>
  );
  const onArrowKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setMenuOpen(true);
    }
  };

  const onMenuKey = (e: KeyboardEvent) => {
    const all = menuItems(menu.current);
    const at = all.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      e.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    };
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(all.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      closeMenu(true);
    } else if (e.key === "Tab") setMenuOpen(false);
  };

  const toggle = () => {
    closeMenu(true);
    if (preview.pinned) preview.unpin();
    else preview.pin();
  };

  // Immer dieselbe Hülle: Sonst baute React den Knopf neu auf, sobald der Pfeil entfällt, und der Fokus wäre weg (auch beim Zoomen)
  return (
    <div
      ref={group}
      className={preview.canPin ? "split-btn" : "split-btn-solo"}
      role={preview.canPin ? "group" : undefined}
      aria-label={preview.canPin ? "Vorschau" : undefined}
    >
      {main}
      {preview.canPin && (
        <button
          ref={arrow}
          type="button"
          className="btn split-btn-arrow"
          aria-label="Weitere Vorschau-Optionen"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          onClick={() => setMenuOpen((open) => !open)}
          onKeyDown={onArrowKey}
        >
          <Icon name="chevron-down" size={16} />
        </button>
      )}
      {preview.canPin && menuOpen && (
        <div ref={menu} id={menuId} role="menu" aria-label="Vorschau" className="split-menu" onKeyDown={onMenuKey}>
          <button type="button" role="menuitem" tabIndex={-1} aria-describedby={hintId} onClick={toggle}>
            <Icon name={preview.pinned ? "eye-off" : "pin"} />
            <span className="split-menu-text">
              <span>{preview.pinned ? "Vorschau abheften" : "Neben Formular anheften"}</span>
              <span id={hintId} className="small muted">
                {preview.pinned ? "Formular wieder in voller Breite" : "Formular und Vorschau nebeneinander"}
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Chrome mit gesperrten Websitedaten wirft schon beim Zugriff auf window.localStorage; dann gilt die Wahl bis zum Neuladen */
function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []);
}
