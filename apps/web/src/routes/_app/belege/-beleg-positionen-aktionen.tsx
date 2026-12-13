import { MAX_BELEG_POSITIONEN } from "@haben/core";
import { flushSync } from "react-dom";
import { LineActions } from "../../../components/LineHeader.tsx";
import type { ActionMenuItem } from "../../../components/MoreActionsMenu.tsx";
import { abspaltenPunkt } from "./-beleg-davon-privat.tsx";
import { flaechePunkt } from "./-beleg-flaeche-zeile.tsx";
import { istHandy, type PositionBlattSteuerung, usePositionBlatt } from "./-beleg-positionen-handy.tsx";
import { istAnteil, type PositionState } from "./-beleg-positionen.ts";
import { neuePositionenWieVorige } from "./-beleg-positionen-vorige.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";

// Positionen anlegen und entfernen (#1975), mit dem Fokus danach (WCAG 2.4.3); am Handy über das Blatt der Position

/** Neue Zeile mit Kategorie, Konto, Satz und Privatanteil der vorigen; der Fokus springt in ihr Kategoriefeld, am Handy im Blatt */
export function positionHinzufuegen(f: DocumentFormState, blatt: PositionBlattSteuerung) {
  const zeilen = neuePositionenWieVorige(f.positionen, 1900);
  const neu = zeilen[0]!;
  flushSync(() => f.setPositionen((prev) => [...prev, ...zeilen]));
  f.setDirty(true);
  blatt.zeigen(neu.key);
  document.querySelector<HTMLInputElement>(`[data-position="${neu.key}"] .position-kategorie input`)?.focus();
}

/** Neue Position direkt unter einer (und ihrem Privatanteil), mit ihrer Kategorie, ihrem Konto, Satz und Privatanteil */
function positionDarunter(f: DocumentFormState, blatt: PositionBlattSteuerung, key: number) {
  const index = f.positionen.findIndex((x) => x.key === key);
  let ende = index + 1;
  while (ende < f.positionen.length && istAnteil(f.positionen[ende]!)) ende++;
  const zeilen = neuePositionenWieVorige(f.positionen.slice(0, ende), 1900);
  const neu = zeilen[0]!;
  flushSync(() => f.setPositionen((prev) => [...prev.slice(0, ende), ...zeilen, ...prev.slice(ende)]));
  f.setDirty(true);
  blatt.zeigen(neu.key);
  document.querySelector<HTMLInputElement>(`[data-position="${neu.key}"] .position-kategorie input`)?.focus();
}

/** Menüpunkt „Position darunter einfügen“, gesperrt ab MAX_BELEG_POSITIONEN mit Verweis auf den Hinweis */
function darunterPunkt(f: DocumentFormState, blatt: PositionBlattSteuerung, key: number, anzahl: number) {
  return {
    key: "darunter",
    label: "Position darunter einfügen",
    disabled: anzahl >= MAX_BELEG_POSITIONEN,
    beschreibung: anzahl >= MAX_BELEG_POSITIONEN ? "positionen-grenze" : undefined,
    onSelect: () => positionDarunter(f, blatt, key),
  };
}

/**
 * Nach dem Entfernen bleibt der Fokus in der Liste (WCAG 2.4.3). Breit setzt ihn der Mülleimer (`RemoveButton`) auf den
 * nächsten Knopf davor wie in Rechnung und Angebot. Am Handy schließt das Blatt, der Fokus geht an den Knopf der nächsten
 * Position, sonst der vorigen, sonst an „Position hinzufügen“. Geht nur „davon privat“, nimmt ihn ⋯ ihrer Position
 */
export function entfernenUndFokus(f: DocumentFormState, blatt: PositionBlattSteuerung, weg: (p: PositionState) => boolean) {
  const vorher = f.positionen;
  const anteil = vorher.find((p) => weg(p) && p.parentKey !== null && !vorher.some((x) => x.key === p.parentKey && weg(x)));
  if (anteil) {
    // Nur die Unterzeile „davon privat“ geht: Der Fokus kommt auf das Menü ihrer Position, wo sie sich wieder abspalten lässt
    flushSync(() => f.setPositionen(vorher.filter((p) => !weg(p))));
    f.setDirty(true);
    document.querySelector<HTMLElement>(`[data-position="${anteil.parentKey}"] .line-actions [aria-haspopup]`)?.focus();
    return;
  }
  if (!istHandy()) {
    f.removePositionen(weg);
    return;
  }
  const index = vorher.findIndex(weg);
  const betrieblich = vorher.filter((p) => !weg(p) && !istAnteil(p));
  const ziel = betrieblich.find((p) => vorher.indexOf(p) > index) ?? betrieblich.findLast((p) => vorher.indexOf(p) < index);
  flushSync(() => {
    blatt.schliessen();
    f.removePositionen(weg);
  });
  const knopf = (ziel && document.querySelector<HTMLElement>(`[data-position-knopf="${ziel.key}"]`)) ?? document.querySelector<HTMLElement>(".positionen-neu");
  knopf?.focus();
}

/**
 * ⋯ und Mülleimer am Ende der Linie (`LineActions`): im Menü „Position darunter einfügen“, nach einer Linie „Privatanteil
 * abspalten“ und bei Räumen „nach Fläche“. Der Mülleimer fehlt an der einzigen Position (DESIGN.md, Gesperrte Knöpfe)
 */
export function PositionAktionen({ f, data, p, nummer }: { f: DocumentFormState; data: Detail; p: PositionState; nummer: number }) {
  const blatt = usePositionBlatt();
  const betrieblich = f.positionen.filter((x) => !istAnteil(x)).length;
  if (f.readOnly) return null;
  const privat = [abspaltenPunkt(f, data, p), flaechePunkt(f, data, p)].filter((item): item is ActionMenuItem => item !== null);
  return (
    <LineActions
      art="Position"
      nummer={String(nummer)}
      menue={[darunterPunkt(f, blatt, p.key, betrieblich), ...privat.map((item, i) => (i === 0 ? { ...item, trenner: true } : item))]}
      // Mit der Position geht ihr Privatanteil
      entfernen={betrieblich > 1 ? () => entfernenUndFokus(f, blatt, (x) => x.key === p.key || x.parentKey === p.key) : null}
    />
  );
}
