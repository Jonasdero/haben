import { useEffect, useState } from "react";
import { fehlerFelder } from "../lib/format.ts";
import type { Aufklappen } from "./firma/EinklappAbschnitt.tsx";
import { ABSCHNITT_ID, abschnitteFuerFelder, type EditorAbschnitt } from "./invoice-editor-abschnitte.ts";
import type { InvoiceEditorProps } from "./invoice-editor-types.ts";
import { type Aktion, fokussiereFeld } from "./use-abschnitte.ts";

// Welche eingeklappten Abschnitte des Rechnungs- und Angebotseditors offen stehen (#2457). Der Editor hält den Zustand selbst, damit
// ein Fehler an einem Feld darin den Abschnitt aufklappen kann.

/**
 * Ohne `abschnitt` steht das Feld offen im Formular, etwa „Leistung bis“ in den Rechnungsdaten. `feld` ist dann der Pfad
 * des Fehlers (`["draft", "serviceTo"]`); den Fokus nimmt das erste Feld, das einen der Namen trägt.
 */
type Fokus = { abschnitt: keyof typeof ABSCHNITT_ID; feld: string } | { abschnitt?: undefined; feld: readonly string[] };

/** Das Feld mit dem Namen des Fehlers (`name`), im Abschnitt sonst dessen erstes Feld */
function fokussiere({ abschnitt, feld }: Fokus) {
  // Der Gesamtrabatt ist eine Zeile der Summen, die übrigen sind eingeklappte Abschnitte
  const anker = abschnitt ? document.getElementById(ABSCHNITT_ID[abschnitt]) : null;
  const inhalt = abschnitt
    ? (anker?.closest("tr") ?? anker?.closest("section")?.querySelector(".form-section-inhalt"))
    : document.getElementById("invoice-form");
  fokussiereFeld(typeof feld === "string" ? [feld] : feld, inhalt, abschnitt ? inhalt : null);
}

/**
 * `initial` bestimmt den Anfangszustand: Plan und Gesamtrabatt stehen offen, wenn sie gesetzt sind, die Steuer, solange die
 * Frage zu einem Kunden im EU-Ausland offen ist (`steuerOffen`, #3656); Zahlung, Bezug, Dokument und Anhänge stehen zu, ihre
 * Überschrift nennt das Gesetzte. `run` klappt auf und setzt den Fokus aufs Feld, sobald
 * die Aktion fertig und das Formular wieder frei ist, wenn der Server einen Fehler an einem Feld in einem zugeklappten
 * Abschnitt meldet.
 */
export function useEditorAbschnitte({
  initial,
  steuerOffen,
  busy,
  runAction,
}: {
  initial: InvoiceEditorProps["initial"];
  steuerOffen: boolean;
  busy: boolean;
  runAction: Aktion;
}) {
  const [offen, setOffen] = useState<Record<EditorAbschnitt, boolean>>(() => ({
    zahlung: false,
    steuer: steuerOffen,
    bezug: false,
    dokument: false,
    plan: (initial.paymentPlan?.length ?? 0) > 0,
    anhaenge: false,
    rabatt: Boolean(initial.discount),
  }));
  const [fokus, setFokus] = useState<Fokus | null>(null);

  // Erst wenn die Felder nicht mehr gesperrt sind: Ein gesperrtes Feld nimmt den Fokus nicht an
  useEffect(() => {
    if (busy || !fokus) return;
    setFokus(null);
    fokussiere(fokus);
  }, [busy, fokus]);

  const aufklappen = (ids: readonly EditorAbschnitt[]) => setOffen((aktuell) => ({ ...aktuell, ...Object.fromEntries(ids.map((id) => [id, true])) }));
  const abschnitt = (id: EditorAbschnitt): Aufklappen => ({ offen: offen[id], onOffen: (neu) => setOffen((aktuell) => ({ ...aktuell, [id]: neu })) });

  async function mitFeldfehlern<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const felder = fehlerFelder(error);
      const treffer = abschnitteFuerFelder(felder);
      if (treffer[0]) {
        aufklappen(treffer.map((t) => t.abschnitt));
        setFokus(treffer[0]);
      } else if (felder.length > 0) {
        setFokus({ feld: felder });
      }
      throw error;
    }
  }

  /** Eine Aktion; meldet der Server einen Fehler an einem Feld, steht danach der Fokus darauf, ein zugeklappter Abschnitt klappt auf */
  const run: Aktion = (work, success) => runAction(() => mitFeldfehlern(work), success);

  return { abschnitt, aufklappen, run };
}
