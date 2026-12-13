import { Fragment, type ReactNode, type RefObject, useCallback, useLayoutEffect, useState } from "react";
import { COMPANY_FIELD_LABEL, type CompanyField } from "../../lib/company-fields.ts";

/** Formularfelder je Angabe; bei der Anschrift das erste leere */
const FELDNAMEN: Record<CompanyField, string[]> = {
  name: ["name"],
  anschrift: ["strasse", "plz", "ort"],
  bundesland: ["bundesland"],
  steuernummer: ["steuernummer"],
  einkunftsart: ["einkunftsart"],
  taetigkeit: ["taetigkeit"],
};

/** Bedienbare Felder einer Angabe; ein verstecktes oder gesperrtes zählt nicht (Bundesland aus der Steuernummer) */
function felderVon(form: HTMLFormElement | null, feld: CompanyField): (HTMLInputElement | HTMLSelectElement)[] {
  return FELDNAMEN[feld].flatMap((name) => {
    const element = form?.elements.namedItem(name);
    const bedienbar = (element instanceof HTMLInputElement && element.type !== "hidden") || element instanceof HTMLSelectElement;
    return bedienbar && !element.disabled ? [element] : [];
  });
}

/**
 * Setzt den Fokus ins erste leere Feld der Angabe; das Formular scrollt es dabei ins Bild. Geht das Feld nicht, etwa das
 * Bundesland, das die Steuernummer festlegt, geht der Fokus in die Steuernummer.
 */
export function insFeld(form: HTMLFormElement | null, feld: CompanyField) {
  const felder = felderVon(form, feld);
  const ziel = felder.find((element) => element.value.trim() === "") ?? felder[0] ?? felderVon(form, "steuernummer")[0];
  ziel?.focus();
}

/** Formularfelder, die ELSTER braucht und die leer sind; versteckte, gesperrte und nicht angezeigte zählen nicht */
function leereFelder(form: HTMLFormElement): Set<string> {
  const felder = (Object.keys(FELDNAMEN) as CompanyField[]).flatMap((feld) => felderVon(form, feld));
  return new Set(felder.filter((element) => element.value.trim() === "").map((element) => element.name));
}

/**
 * Welche Felder ELSTER braucht und gerade leer sind, damit sie den Hinweis „Nötig für ELSTER“ tragen, solange sie leer
 * sind. Bis zum ersten Lauf im Browser aus den gespeicherten Werten (beim e.K. steht die Einkunftsart auf Gewerbe vor),
 * danach aus dem Formular, bei jeder Eingabe neu. `pruefen` gehört an onInput und onChange des Formulars.
 */
export function useLeereElsterFelder(form: RefObject<HTMLFormElement | null>, gespeichert: Partial<Record<string, unknown>>) {
  const [leer, setLeer] = useState(
    () =>
      new Set(
        Object.values(FELDNAMEN)
          .flat()
          .filter((name) => !(name === "einkunftsart" && gespeichert.rechtsform === "ek") && !String(gespeichert[name] ?? "").trim()),
      ),
  );
  const pruefen = useCallback(() => {
    if (!form.current) return;
    const neu = leereFelder(form.current);
    setLeer((alt) => (alt.size === neu.size && [...neu].every((name) => alt.has(name)) ? alt : neu));
  }, [form]);
  // Nach jedem Rendern: Ein Wechsel der Rechtsform blendet die Einkunftsart ein oder aus und setzt sie vor
  useLayoutEffect(pruefen);
  return { leer: (name: string) => leer.has(name), pruefen };
}

/** Hinweis eines Felds, das ELSTER braucht, solange es leer ist; ein eigener Hinweis des Felds folgt dahinter */
export function elsterHinweis(leer: boolean, hint?: ReactNode): ReactNode {
  if (!leer) return hint;
  return hint ? <>Nötig für ELSTER. {hint}</> : "Nötig für ELSTER";
}

/**
 * Was ELSTER an den Firmendaten noch fehlt, als ein Satz über dem Formular. Jede Angabe springt ins Feld, damit man
 * sie im langen Formular nicht suchen muss; eine Steuernummer, die nicht passt, steht als eigener Satz dahinter.
 */
export function ElsterLuecken({ missingFields, taxNumberIssue }: { missingFields: CompanyField[]; taxNumberIssue: string | null }) {
  if (missingFields.length === 0 && !taxNumberIssue) return null;
  return (
    <div className="banner">
      <span>
        {missingFields.length > 0 && (
          <>
            Für ELSTER {missingFields.length === 1 ? "fehlt" : "fehlen"} noch{" "}
            {missingFields.map((feld, i) => (
              <Fragment key={feld}>
                {i > 0 && (i === missingFields.length - 1 ? " und " : ", ")}
                {/* Der Punkt bleibt beim letzten Feldnamen: Hinter einem Knopf darf die Zeile sonst umbrechen */}
                <span style={{ whiteSpace: "nowrap" }}>
                  <button type="button" className="link-button" onClick={(event) => insFeld(event.currentTarget.form, feld)}>
                    {COMPANY_FIELD_LABEL[feld]}
                  </button>
                  {i === missingFields.length - 1 && "."}
                </span>
              </Fragment>
            ))}{" "}
          </>
        )}
        {taxNumberIssue && (
          <>
            <button type="button" className="link-button" onClick={(event) => insFeld(event.currentTarget.form, "steuernummer")}>
              Steuernummer
            </button>
            : {taxNumberIssue}
          </>
        )}
      </span>
    </div>
  );
}
