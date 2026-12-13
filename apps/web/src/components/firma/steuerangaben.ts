import { eigeneUstIdFehler, erkenneSteuernummer, formatiereUstId, formatiereSteuernummer } from "@haben/core";
import { useState } from "react";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";

type Firma = Awaited<ReturnType<typeof loadCompany>>;
type Wie = { formatieren: boolean; verlassen: boolean };

/**
 * Steuernummer, Bundesland, Finanzamt und USt-IdNr. der Firmendaten: Eingabe, Formatierung, Erkennung und Fehler. Ein Fehler
 * steht am Feld, sobald man es verlässt, beim Tippen nicht. Eine gespeicherte Angabe, die nicht stimmt, hält das Speichern
 * anderer Felder nicht auf (#914); erst wer sie ändert, braucht eine passende.
 */
export function useSteuerangaben(company: Firma) {
  const [steuernummer, setSteuernummer] = useState(company.steuernummer);
  const [steuernummerVerlassen, setSteuernummerVerlassen] = useState(false);
  const [bundesland, setBundesland] = useState(company.bundesland);
  const [finanzamt, setFinanzamt] = useState(company.finanzamt);
  const [ustId, setUstId] = useState(company.ustId);
  const [ustIdVerlassen, setUstIdVerlassen] = useState(false);
  const erkannt = steuernummer.trim() ? erkenneSteuernummer(steuernummer, bundesland) : null;
  const gueltig = erkannt && erkannt.fehler === undefined ? erkannt : null;
  const gleich = (bisher: string, jetzt: string) => bisher.replace(/[\s./-]/g, "").toUpperCase() === jetzt.replace(/[\s./-]/g, "").toUpperCase();
  const fehler = {
    steuernummer: gleich(company.steuernummer, steuernummer) ? null : (erkannt?.fehler ?? null),
    ustId: gleich(company.ustId, ustId) ? null : eigeneUstIdFehler(ustId),
  };

  /**
   * Fertig ist eine Nummer beim Verlassen des Felds oder mit 13 Ziffern (ELSTER-Format, das Land steht darin); mitten im
   * Tippen passt sie manchmal kurz in ein anderes Land. Land und Finanzamt einer fertigen Nummer bleiben dann auch, wenn
   * man sie danach ändert.
   */
  function steuernummerGeaendert(eingabe: string, { formatieren, verlassen }: Wie) {
    const neu = erkenneSteuernummer(eingabe, bundesland);
    const fertig = neu.fehler === undefined && (verlassen || eingabe.replace(/\D/g, "").length === 13);
    if (fertig && neu.eindeutig) setBundesland(neu.land);
    if (fertig) setFinanzamt(neu.finanzamt);
    setSteuernummer(formatieren ? formatiereSteuernummer(eingabe, bundesland) : eingabe);
    setSteuernummerVerlassen(verlassen);
  }

  return {
    fehler,
    anschrift: { bundesland: gueltig?.land ?? bundesland, onBundesland: setBundesland, ausSteuernummer: Boolean(gueltig?.eindeutig) },
    /** Die Eigenschaften für `Steuern`; `error` aus useSubmitCheck zeigt die Fehler nach dem Speichern */
    felder: (error: (feld: "steuernummer" | "ustId") => string | undefined) => ({
      nummer: {
        steuernummer,
        onSteuernummer: steuernummerGeaendert,
        erkannt: gueltig?.finanzamt ?? null,
        finanzamt,
        onFinanzamt: setFinanzamt,
        fehler: error("steuernummer") ?? (steuernummerVerlassen ? (fehler.steuernummer ?? undefined) : undefined),
      },
      ustId: {
        wert: ustId,
        onWert: (eingabe: string, { formatieren, verlassen }: Wie) => {
          setUstId(formatieren ? formatiereUstId(eingabe) : eingabe);
          setUstIdVerlassen(verlassen);
        },
        fehler: error("ustId") ?? (ustIdVerlassen ? (fehler.ustId ?? undefined) : undefined),
      },
    }),
    /** Gespeichert wird die formatierte Form, auch wenn mit Enter abgeschickt wurde, bevor das Feld sie beim Verlassen setzt */
    insFormular(form: FormData) {
      if (gueltig) form.set("steuernummer", gueltig.bescheid);
      form.set("ustId", formatiereUstId(ustId));
    },
  };
}
