import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../lib/use-action.ts";
import { saveLiquiditaetLohn } from "../server/functions/liquiditaet.ts";
import type { LohnSchalter } from "../server/modules/liquiditaet/index.ts";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

export type Wahl = "auto" | "an" | "aus";

export const wahlAus = (einstellung: boolean | null): Wahl => (einstellung === null ? "auto" : einstellung ? "an" : "aus");
export const einstellungAus = (wahl: Wahl): boolean | null => (wahl === "auto" ? null : wahl === "an");

/** Text der Auswahl; bei „Automatisch“ mit dem, was gerade gilt */
export function wahlText(wahl: Wahl, automatisch: boolean): string {
  if (wahl === "an") return "An";
  if (wahl === "aus") return "Aus";
  return `Automatisch (jetzt ${automatisch ? "an" : "aus"})`;
}

/** Meldung nach dem Speichern: ob die Vorschau jetzt mit oder ohne Löhne rechnet */
export function lohnMeldung(einstellung: boolean | null, automatisch: boolean): string {
  return (einstellung ?? automatisch) ? "Gespeichert. Die Vorschau rechnet mit den Löhnen." : "Gespeichert. Die Vorschau rechnet ohne Löhne.";
}

/**
 * Schalter „Lohn in der Vorschau“ (#1381): Der Inhaber wählt Automatisch, An oder Aus, die Steuerberatung sieht die Wahl.
 * Steht nur da, wenn es Mitarbeiter gibt oder der Schalter gesetzt ist.
 */
export function LohnVorschauKarte({ schalter, aendern }: { schalter: LohnSchalter; aendern: boolean }) {
  if (!schalter.mitarbeiter && schalter.einstellung === null) return null;
  return (
    <section className="card" aria-labelledby="liq-lohn-titel">
      <h2 id="liq-lohn-titel">Lohn in der Vorschau</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Auszahlungen am Zahltag; automatisch an, sobald eine Abrechnung in Haben festgeschrieben ist.
      </p>
      {aendern ? <LohnForm schalter={schalter} /> : <p style={{ margin: 0 }}>{wahlText(wahlAus(schalter.einstellung), schalter.automatisch)}</p>}
    </section>
  );
}

function LohnForm({ schalter }: { schalter: LohnSchalter }) {
  const router = useRouter();
  const save = useServerFn(saveLiquiditaetLohn);
  const { busy, notice, run } = useAction();
  const [wahl, setWahl] = useState<Wahl>(wahlAus(schalter.einstellung));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lohn = einstellungAus(wahl);
    await run(
      async () => {
        await save({ data: { lohn } });
        await router.invalidate();
      },
      lohnMeldung(lohn, schalter.automatisch),
    );
  }

  return (
    <form noValidate className="stack" style={{ gap: 12 }} onSubmit={nachPruefung((e) => void onSubmit(e))}>
      <div className="form-row liq-lohn">
        <Field label="Lohn in der Vorschau">
          {(control) => (
            <select {...control} name="lohn" value={wahl} onChange={(e) => setWahl(e.target.value as Wahl)}>
              {(["auto", "an", "aus"] as const).map((w) => (
                <option key={w} value={w}>
                  {wahlText(w, schalter.automatisch)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
