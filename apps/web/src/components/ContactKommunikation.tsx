import { KOMMUNIKATION_ZWECKE, type KommunikationArt, type KommunikationEintrag, MAX_KOMMUNIKATION_JE_ART } from "@haben/core";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { Select } from "./Select.tsx";
import { AddButton } from "./AddButton.tsx";

/** Je Art: Überschrift der Gruppe, Name der Zeile, Eingabetyp, Vorgabe für den Zweck und ein Beispiel */
const ARTEN: Record<KommunikationArt, { titel: string; zeile: string; inputMode: string; vorgabe: string; beispiel: string }> = {
  email: { titel: "E-Mail", zeile: "E-Mail-Adresse", inputMode: "email", vorgabe: "allgemein", beispiel: "rechnung@kunde.de" },
  telefon: { titel: "Telefon", zeile: "Telefonnummer", inputMode: "tel", vorgabe: "arbeit", beispiel: "+49 941 123456" },
  webseite: { titel: "Webseite", zeile: "Webseite", inputMode: "url", vorgabe: "allgemein", beispiel: "www.kunde.de" },
};

const zwecke = (art: KommunikationArt) => Object.entries(KOMMUNIKATION_ZWECKE[art]).map(([value, label]) => ({ value, label }));

/**
 * E-Mail-Adressen, Telefonnummern und Webseiten des Kontakts (#912): je Art eine Gruppe mit einer Zeile je Eintrag aus
 * Feld, Zweck und Entfernen, darunter der Knopf zum Anfügen. Webseiten haben keinen Zweck.
 */
export function ContactKommunikation({ value, onChange }: { value: KommunikationEintrag[]; onChange: (liste: KommunikationEintrag[]) => void }) {
  const setzen = (index: number, patch: Partial<KommunikationEintrag>) => onChange(value.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  return (
    <div className="stack" style={{ gap: 20, gridColumn: "1 / -1" }}>
      {(Object.keys(ARTEN) as KommunikationArt[]).map((art) => {
        const { titel, zeile, inputMode, vorgabe, beispiel } = ARTEN[art];
        const zeilen = value.flatMap((eintrag, index) => (eintrag.art === art ? [{ eintrag, index }] : []));
        return (
          <fieldset key={art} className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
            <legend className="small" style={{ padding: 0, marginBottom: 4 }}>
              {titel}
            </legend>
            {art === "email" && (
              <p className="small muted" style={{ margin: 0 }}>
                Der Versand nimmt den spezifischsten Zweck; die allgemeineren bekommen keine Kopie.
              </p>
            )}
            {zeilen.map(({ eintrag, index }, nummer) => {
              const name = `${zeile} ${nummer + 1}`;
              return (
                <div key={index} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
                  <Field label={name} style={{ flex: "2 1 220px" }}>
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        inputMode={inputMode as "email" | "tel" | "url"}
                        value={eintrag.wert}
                        placeholder={beispiel}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => setzen(index, { wert: e.target.value })}
                      />
                    )}
                  </Field>
                  {art !== "webseite" && (
                    <Field
                      label={
                        <>
                          Zweck<span className="visually-hidden"> für {name}</span>
                        </>
                      }
                      style={{ flex: "1 1 150px" }}
                    >
                      {(control) => <Select {...control} value={eintrag.zweck} options={zwecke(art)} onChange={(zweck) => setzen(index, { zweck })} />}
                    </Field>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-danger"
                    aria-label={`${name} entfernen`}
                    onClick={() => onChange(value.filter((_, i) => i !== index))}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              );
            })}
            {zeilen.length < MAX_KOMMUNIKATION_JE_ART ? (
              <AddButton flush onClick={() => onChange([...value, { art, zweck: vorgabe, wert: "" }])}>
                {`${zeile} hinzufügen`}
              </AddButton>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                Höchstens {MAX_KOMMUNIKATION_JE_ART} Einträge: {titel}.
              </p>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
