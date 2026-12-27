import { PERSONENKONTO_BEREICH, PERSONENKONTO_LABEL, type PersonenkontoRolle } from "@haben/core";
import { useRef } from "react";
import { flushSync } from "react-dom";
import type { ContactInput } from "../server/modules/stammdaten/index.ts";
import { Field } from "./Field.tsx";
import { NewTabLink } from "./NewTabLink.tsx";

const ROLLEN = ["debitor", "kreditor"] as const satisfies readonly PersonenkontoRolle[];
/** Rolle am Kontakt, zu der das Personenkonto gehört */
const KONTAKTROLLE = { debitor: "Kunde", kreditor: "Lieferant" } as const;

/** Feld am Kontakt, aus dem der Vorschlag kommen kann (#4174) */
const QUELLE = { debitor: "Kundennr.", kreditor: "Lieferantennr." } as const;

type Gespeichert = Pick<ContactInput, "debitorNr" | "kreditorNr">;

/** Eingabe je Rolle; `vergeben`: „Nummer vergeben“ gewählt, `text` ist dann nur der Vorschlag */
export type PersonenkontoEingaben = Record<PersonenkontoRolle, { text: string; vergeben: boolean }>;

export const personenkontoEingaben = (gespeichert: Gespeichert): PersonenkontoEingaben => ({
  debitor: { text: String(gespeichert.debitorNr ?? ""), vergeben: false },
  kreditor: { text: String(gespeichert.kreditorNr ?? ""), vergeben: false },
});

/** Gewählt, aber noch nicht gespeichert: Die Nummer folgt dem Vorschlag, der sich mit Kunden- bzw. Lieferantennummer ändert (#4174) */
const nummernText = (wert: PersonenkontoEingaben[PersonenkontoRolle], vorschlag: number | null | undefined) =>
  wert.vergeben && vorschlag != null ? String(vorschlag) : wert.text;

/** Die Nummern für die Überschrift von „Weitere Angaben“: die Eingabe, bei einer abgewählten Rolle die gespeicherte, denn sie bleibt */
export const personenkontenKurz = (
  gespeichert: Gespeichert,
  werte: PersonenkontoEingaben,
  { rollen, naechste }: Pick<PersonenkontenStand, "rollen" | "naechste">,
) => ({
  debitorNr: rollen.debitor ? nummernText(werte.debitor, naechste?.debitor) : String(gespeichert.debitorNr ?? ""),
  kreditorNr: rollen.kreditor ? nummernText(werte.kreditor, naechste?.kreditor) : String(gespeichert.kreditorNr ?? ""),
});

/** Fehler zu einer Nummer am Feld; kontaktId: der Kontakt, der sie schon hat */
export interface PersonenkontoFehler {
  rolle: PersonenkontoRolle;
  text: string;
  kontaktId: string | null;
  /** Der Fokus stand schon im Feld, der Screenreader liest die Meldung sonst nicht */
  ansagen: boolean;
}

export interface PersonenkontenStand {
  /** Debitor beim Kunden, Kreditor beim Lieferanten */
  rollen: Record<PersonenkontoRolle, boolean>;
  /** Nächste freie Nummern; null, solange sie laden */
  naechste: Record<PersonenkontoRolle, number | null> | null;
  fehler: PersonenkontoFehler | null;
  /** Kunden- bzw. Lieferantennummer, die als Personenkonto in Frage kommt (#4174); leer = keine */
  eigene?: Record<PersonenkontoRolle, string>;
  /** Eine Nummer wurde geändert: Die Meldung dazu gilt nicht mehr */
  onBearbeitet?: () => void;
}

export interface PersonenkontenProps extends PersonenkontenStand {
  /** Die Nummern am gespeicherten Kontakt */
  gespeichert: Gespeichert;
  werte: PersonenkontoEingaben;
  onWerte: (werte: PersonenkontoEingaben) => void;
  /** „Nummer vergeben“ gewählt: Der Knopf löst am Formular kein `input` aus (#2550) */
  onVergeben?: (() => void) | undefined;
}

/**
 * DATEV-Debitor und -Kreditor am Kontakt (#327), je nach Rolle (#1439). Das Feld einer nicht gewählten Rolle bleibt
 * ausgeblendet im Formular, damit Zurückwählen die Eingabe wiederbringt und nicht als Änderung zählt; beim Speichern geht es
 * nicht mit (kontaktEingaben), und eine gespeicherte Nummer bleibt am Kontakt.
 */
export function ContactPersonenkonten({ gespeichert, werte, onWerte, onVergeben, rollen, naechste, fehler, eigene, onBearbeitet }: PersonenkontenProps) {
  const gewaehlt = ROLLEN.filter((rolle) => rollen[rolle]);
  const bereiche = gewaehlt.map((rolle) => `${PERSONENKONTO_LABEL[rolle]} ${PERSONENKONTO_BEREICH[rolle].von} bis ${PERSONENKONTO_BEREICH[rolle].bis}`);
  const behalten = ROLLEN.filter((rolle) => !rollen[rolle] && gespeichert[`${rolle}Nr`] != null);
  return (
    <>
      {ROLLEN.map((rolle) => (
        <div key={rolle} hidden={!rollen[rolle]}>
          <PersonenkontoFeld
            rolle={rolle}
            wert={werte[rolle]}
            // An einem Kontakt mit Nummer nichts anbieten: Ab dem ersten Export ist sie fest
            vorschlag={gespeichert[`${rolle}Nr`] == null ? (naechste?.[rolle] ?? null) : null}
            fehler={fehler?.rolle === rolle ? fehler : null}
            eigene={eigene?.[rolle]}
            onWert={(wert) => {
              onWerte({ ...werte, [rolle]: wert });
              onBearbeitet?.();
            }}
            onVergeben={onVergeben}
          />
        </div>
      ))}
      <div className="field-hint" style={{ gridColumn: "1 / -1" }}>
        <p id="personenkonten-hint" hidden={gewaehlt.length === 0} style={{ margin: 0 }}>
          Personenkonten für den DATEV-Export an die Steuerberatung, eigene Felder neben Kunden- und Lieferantennummer. {`Optional, ${bereiche.join(", ")}.`}
        </p>
        {/* Folge der Rolle weiter oben: steht leer bereit, damit der Screenreader sie ansagt */}
        <div aria-live="polite" style={{ marginTop: behalten.length > 0 ? 8 : 0 }}>
          {behalten.map((rolle) => (
            <p key={rolle} style={{ margin: 0 }}>
              {`DATEV-${PERSONENKONTO_LABEL[rolle]} ${gespeichert[`${rolle}Nr`]} bleibt gespeichert; das Feld dazu erscheint mit der Rolle ${KONTAKTROLLE[rolle]}.`}
            </p>
          ))}
        </div>
      </div>
    </>
  );
}

function PersonenkontoFeld({
  rolle,
  wert,
  vorschlag,
  fehler,
  eigene,
  onWert,
  onVergeben,
}: {
  rolle: PersonenkontoRolle;
  wert: PersonenkontoEingaben[PersonenkontoRolle];
  vorschlag: number | null;
  fehler: PersonenkontoFehler | null;
  eigene: string | undefined;
  onWert: (wert: PersonenkontoEingaben[PersonenkontoRolle]) => void;
  onVergeben: (() => void) | undefined;
}) {
  const feld = useRef<HTMLInputElement>(null);
  const label = PERSONENKONTO_LABEL[rolle];
  const { von, bis } = PERSONENKONTO_BEREICH[rolle];
  const herkunft = String(vorschlag) === eigene ? `wie ${QUELLE[rolle]}` : "nächste freie";
  return (
    <Field
      label={`DATEV-${label}`}
      describedBy="personenkonten-hint"
      labelEnd={
        vorschlag !== null &&
        !wert.vergeben &&
        // Eine getippte Nummer ersetzt der Klick nicht, außer sie wurde abgelehnt
        (wert.text.trim() === "" || fehler !== null) && (
          <button
            type="button"
            className="btn btn-ghost field-label-action"
            aria-label={`Nummer vergeben: ${label}`}
            onClick={() => {
              // Erst zeichnen, dann den Fokus setzen: Der Screenreader liest beim Fokus Nummer und Hinweis; der Knopf verschwindet
              flushSync(() => {
                onWert({ text: String(vorschlag), vergeben: true });
                onVergeben?.();
              });
              feld.current?.focus();
            }}
          >
            Nummer vergeben
          </button>
        )
      }
      hint={wert.vergeben && "Haben vergibt die Nummer beim Speichern. Nimmt sie vorher ein anderer Kontakt, wird es die nächste freie."}
      error={
        fehler && (
          <>
            {fehler.text}
            {fehler.kontaktId && (
              <>
                {" "}
                <NewTabLink href={`/kontakte/${fehler.kontaktId}`}>Kontakt öffnen</NewTabLink>
              </>
            )}
          </>
        )
      }
      announceError={fehler?.ansagen ?? false}
    >
      {(control) => (
        <>
          <input
            {...control}
            ref={feld}
            name={`${rolle}Nr`}
            value={nummernText(wert, vorschlag)}
            onChange={(e) => onWert({ text: e.target.value, vergeben: false })}
            inputMode="numeric"
            autoComplete="off"
            placeholder={vorschlag === null ? `optional, ${von} bis ${bis}` : `${herkunft}: ${vorschlag}`}
            className="mono"
          />
          {wert.vergeben && <input type="hidden" name={`${rolle}NrVergeben`} value="ja" />}
        </>
      )}
    </Field>
  );
}
