import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { fehlerFelder } from "../lib/format.ts";
import type { Aufklappen } from "./firma/EinklappAbschnitt.tsx";

// Welche Abschnitte im Accordion eines Beleg-Editors offen stehen (DESIGN.md, Beleg-Editoren), für Serie und
// Auftragsbestätigung. Wie use-invoice-editor-abschnitte im Rechnungseditor: Ein Fehler an einem Feld darin klappt seinen
// Abschnitt auf, vom Browser vor dem Fokus, vom Server mit dem Fokus aufs Feld, sobald das Formular wieder frei ist.

/** Aus `run` von useAction: führt die Arbeit aus, zeigt einen Fehler als Meldung und sagt, ob es geklappt hat */
export type Aktion = (work: () => Promise<unknown>, success?: string) => Promise<boolean>;

export function useAbschnitte<K extends string>(props: {
  /** Anker-ID der Überschrift je Abschnitt, eindeutig auf der Seite */
  ids: Record<K, string>;
  /** Die Felder je Abschnitt: Schlüssel der Prüfung im Browser und Namen, die der Server am Fehler nennt (`felder`) */
  felder: Record<K, RegExp>;
  /** ID des Formulars; ein Feld außerhalb der Abschnitte findet der Fokus darin über `name` */
  formId: string;
  busy: boolean;
  runAction: Aktion;
  /** Der Abschnitt, in dem beim Öffnen schon etwas zu tun ist; er steht dann offen (DESIGN.md, Aufklappen) */
  zuTun?: NoInfer<K> | undefined;
}) {
  const { ids, felder, formId, busy, runAction, zuTun } = props;
  const [offen, setOffen] = useState(() => Object.fromEntries(Object.keys(ids).map((k) => [k, k === zuTun])) as Record<K, boolean>);
  const [fokus, setFokus] = useState<readonly string[] | null>(null);

  // Erst wenn die Felder nicht mehr gesperrt sind: Ein gesperrtes Feld nimmt den Fokus nicht an
  useEffect(() => {
    if (busy || !fokus) return;
    setFokus(null);
    fokussiere(
      fokus,
      formId,
      betroffen(felder, fokus).map((k) => ids[k]),
    );
  }, [busy, fokus, formId, felder, ids]);

  const aufklappen = (namen: readonly string[]) => {
    const treffer = betroffen(felder, namen);
    if (treffer.length > 0) setOffen((aktuell) => ({ ...aktuell, ...Object.fromEntries(treffer.map((k) => [k, true])) }));
  };

  return {
    abschnitt: (id: K): Aufklappen => ({ offen: offen[id], onOffen: (neu) => setOffen((aktuell) => ({ ...aktuell, [id]: neu })) }),
    /** Vor `check` von useSubmitCheck: klappt auf, wo ein Fehler steht, damit das Feld den Fokus annimmt */
    vorPruefung: (fehler: Record<string, string | null>) => {
      const namen = Object.keys(fehler).filter((feld) => fehler[feld]);
      if (betroffen(felder, namen).length > 0) flushSync(() => aufklappen(namen));
    },
    /** Eine Aktion; meldet der Server einen Fehler an einem Feld, steht danach der Fokus darauf, ein zugeklappter Abschnitt klappt auf */
    run: ((work, success) =>
      runAction(async () => {
        try {
          return await work();
        } catch (error) {
          const namen = fehlerFelder(error);
          aufklappen(namen);
          if (namen.length > 0) setFokus(namen);
          throw error;
        }
      }, success)) as Aktion,
  };
}

/** Die Abschnitte, in denen eines der Felder liegt */
function betroffen<K extends string>(felder: Record<K, RegExp>, namen: readonly string[]): K[] {
  return (Object.keys(felder) as K[]).filter((k) => namen.some((feld) => felder[k].test(feld)));
}

/** Das Feld mit dem Namen des Fehlers im Formular, sonst das erste Feld im ersten betroffenen Abschnitt */
function fokussiere(namen: readonly string[], formId: string, anker: readonly string[]) {
  const inhalt = anker.length > 0 ? document.getElementById(anker[0]!)?.closest("section")?.querySelector(".form-section-inhalt") : null;
  fokussiereFeld(namen, document.getElementById(formId), inhalt);
}

/**
 * Fokus aufs Feld mit einem der Namen (`name`) in `bereich`, sonst aufs erste Feld in `ersatz`. `DatumFeld` schickt den
 * Wert in einem versteckten Feld mit dem Namen; den Fokus nimmt das Textfeld daneben. Auch für den Rechnungseditor
 * (use-invoice-editor-abschnitte).
 */
export function fokussiereFeld(namen: readonly string[], bereich: ParentNode | null | undefined, ersatz?: ParentNode | null) {
  const benannt = namen.map((name) => bereich?.querySelector<HTMLElement>(`[name="${name}"]`)).find(Boolean);
  const sichtbar =
    benannt instanceof HTMLInputElement && benannt.type === "hidden" ? benannt.parentElement?.querySelector<HTMLElement>("input:not([type=hidden])") : benannt;
  const erstes = ersatz?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button[role=combobox]");
  (sichtbar ?? erstes)?.focus();
}
