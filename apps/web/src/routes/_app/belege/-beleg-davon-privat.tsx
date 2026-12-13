import { formatDecimal, privatZulaessig, prozentText, type Prozent } from "@haben/core";
import { useState } from "react";
import { flushSync } from "react-dom";
import { Field } from "../../../components/Field.tsx";
import { Icon } from "../../../components/Icon.tsx";
import type { ActionMenuItem } from "../../../components/MoreActionsMenu.tsx";
import { nextPositionKey, type PositionState } from "./-beleg-positionen.ts";
import {
  anteilFehler,
  anteilVon,
  entnahme,
  neuerAnteil,
  nettoSteuer,
  positionVon,
  privatanteilMoeglich,
  PROZENT_FELD_HINWEIS,
  prozentAnzeige,
  vorschlagText,
} from "./-beleg-privatanteil.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";
import { mitWaehrung } from "./-beleg-positionen-zellen.tsx";

/*
 * Unterzeile „davon privat“ unter einer Position (#1975, #2274; DESIGN.md, Positionen eines Belegs): Prozentfeld, die
 * Entnahme und was betrieblich bleibt. Dazu der Vorschlag aus den Firmendaten, wenn eine Kategorie mit Vorgabe gewählt
 * wird: bewusst mit „Nur betrieblich“ oder „Privatanteil 40 %“, nie still angewendet. Nur im Einzelunternehmen; in GmbH und
 * UG wäre ein Privatanteil Arbeitslohn oder verdeckte Gewinnausschüttung.
 */

/** Vorgabe der Firmendaten für eine Kategorie; 0 und fehlend heißen keine */
export function vorgabe(data: Detail, category: string): Prozent | null {
  const wert = data.privateShares[category];
  return wert && wert > 0 && wert < 100 ? wert : null;
}

/** Vorgabe als Text fürs Prozentfeld; ohne Vorgabe leer (#2623: „81,63“ statt „81.63“) */
const vorgabeText = (wert: Prozent | null) => (wert === null ? "" : prozentText(wert));

/** Ob die Firma überhaupt einen Privatanteil haben kann */
export const privatErlaubt = (data: Detail) => privatZulaessig(data.rechtsform);

/** Unterzeile mit Prozentsatz anlegen; der Fokus geht in ihr Prozentfeld */
export function anteilAnlegen(f: DocumentFormState, key: number, prozent: string) {
  const anteil = neuerAnteil(key, nextPositionKey(), prozent, f.positionen.find((p) => p.key === key)?.taxRate);
  flushSync(() =>
    f.setPositionen((prev) => {
      const i = prev.findIndex((p) => p.key === key);
      return [...prev.slice(0, i + 1), anteil, ...prev.slice(i + 1)].map((p) => (p.key === key ? { ...p, vorschlag: false } : p));
    }),
  );
  f.setDirty(true);
  document.getElementById(`position-privat-${anteil.key}`)?.focus();
}

/** Der Menüpunkt „Privatanteil abspalten“; gesperrt mit Grund, wenn es schon eine Unterzeile gibt oder die Kategorie keine kennt */
export function abspaltenPunkt(f: DocumentFormState, data: Detail, p: PositionState): ActionMenuItem | null {
  if (!privatErlaubt(data)) return null;
  const schon = Boolean(anteilVon(f.positionen, p.key));
  const moeglich = privatanteilMoeglich(p.category);
  return {
    key: "privat",
    label: "Privatanteil abspalten",
    disabled: schon || !moeglich,
    hinweis: schon ? "Steht schon als Zeile darunter" : moeglich ? undefined : "Nicht bei Anlage oder Einfuhrumsatzsteuer",
    onSelect: () => anteilAnlegen(f, p.key, vorgabeText(vorgabe(data, p.category))),
  };
}

/**
 * Der betriebliche Anteil eines häuslichen Arbeitszimmers gehört nicht in die Zeile der Miete (#2391): Die Kategorie `miete`
 * bucht nach `E6003201` (Miete und Pacht für Geschäftsräume), ein häusliches Arbeitszimmer nach `E6003101`. Ob ein Raum der
 * Wohnung ein Arbeitszimmer ist, weiß nur, wer den Beleg liest — deshalb ein Hinweis mit Knopf, nie eine stille Umstellung der
 * Kategorie. Ein Lager oder eine Werkstatt in der Wohnung ist kein Arbeitszimmer; die Position bleibt `miete` und damit in
 * `E6003201`.
 */
const ARBEITSZIMMER_HINWEIS = "Arbeitszimmer in der Wohnung? Dann gehört der betriebliche Anteil in die Kategorie Häusliches Arbeitszimmer.";

/** Der Hinweis unter „davon privat“: nur, wenn die betriebliche Position `miete` ist */
export function arbeitszimmerStattMiete(positionen: readonly PositionState[], anteil: PositionState): string | null {
  return positionVon(positionen, anteil)?.category === "miete" ? ARBEITSZIMMER_HINWEIS : null;
}

/**
 * Der Knopf unter dem Hinweis: Die betriebliche Position wird zum Arbeitszimmer, der Anteil darunter bleibt stehen (#2391).
 * `ownAccountId` geht mit, wie bei jeder Kategorieauswahl (`ausWahl`): Ein eigenes Konto der Miete bliebe sonst an der
 * Position stehen, obwohl `arbeitszimmer` keins kennt (kontenplan.ts, `nicht: ["direkt", "eigenesKonto"]`). Der betriebliche
 * Anteil buchte dann weiter auf das Konto der Miete statt auf 4288.
 */
export function arbeitszimmerStellen(f: DocumentFormState, anteil: PositionState) {
  const position = positionVon(f.positionen, anteil);
  if (position) f.updatePosition(position.key, { category: "arbeitszimmer", ownAccountId: "" });
}

/**
 * Der Hinweis samt Knopf unter einem Anteil: an „davon privat“ und an der Zeile nach Fläche dieselbe Stelle (#2391).
 */
export function ArbeitszimmerHinweis({ f, p, text }: { f: DocumentFormState; p: PositionState; text: string }) {
  return (
    <div className="position-vorschlag" role="group" aria-label="Kategorie für den betrieblichen Anteil">
      <Icon name="info" size={16} />
      <span className="position-vorschlag-text">{text}</span>
      <span className="position-vorschlag-knoepfe">
        <button type="button" className="btn btn-sm" onClick={() => arbeitszimmerStellen(f, p)}>
          Kategorie auf Häusliches Arbeitszimmer stellen
        </button>
      </span>
    </div>
  );
}

/**
 * Vorschlag unter einer Position, deren Kategorie gerade gewählt wurde und laut Firmendaten auch privat genutzt wird.
 * „Nur betrieblich“ blendet ihn für diese Position aus, der Fokus geht in ihren Betrag.
 */
export function PrivatVorschlag({ f, data, p }: { f: DocumentFormState; data: Detail; p: PositionState }) {
  const prozent = vorgabe(data, p.category);
  if (!p.vorschlag || prozent === null || f.readOnly || !privatErlaubt(data) || anteilVon(f.positionen, p.key) || !privatanteilMoeglich(p.category)) {
    return null;
  }
  const kategorie = data.categories.find((c) => c.value === p.category)?.label.replace(/\s*\(\d+\)$/, "") ?? p.category;
  return (
    <div className="position-vorschlag" role="group" aria-label={`Vorschlag Privatanteil ${kategorie}`}>
      <Icon name="info" size={16} />
      <span className="position-vorschlag-text">{vorschlagText(kategorie, prozent)}</span>
      <span className="position-vorschlag-knoepfe">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            f.updatePosition(p.key, { vorschlag: false });
            document.getElementById(`position-betrag-${p.key}`)?.focus();
          }}
        >
          Nur betrieblich
        </button>
        <button type="button" className="btn btn-sm" onClick={() => anteilAnlegen(f, p.key, prozentText(prozent))}>
          Privatanteil {prozentText(prozent)} %
        </button>
      </span>
    </div>
  );
}

/**
 * Unterzeile „davon privat“ einer Position: Prozentfeld, Betrag der Entnahme (beide eingebbar, das zuletzt bearbeitete gilt),
 * betrieblicher Rest, „wie oben“ beim Satz und das Kreuz zum Entfernen. Eine Entnahme ohne Verweis ist eine gewöhnliche
 * Position mit der Kategorie Privatentnahme.
 */
export function AnteilZeile({ f, p, nummer, entfernen }: { f: DocumentFormState; p: PositionState; nummer: number; entfernen: () => void }) {
  const { readOnly, error, updatePosition, positionen } = f;
  // Erst nach dem Verlassen meldet das Prozentfeld einen Fehler selbst, nicht schon beim ersten Tastendruck (#2623)
  const [verlassen, setVerlassen] = useState(false);
  // Mit dem Fokus im Feld sagt der Screenreader beim Korrigieren nichts mitten ins Tippen, erst das nächste Verlassen
  const [imFeld, setImFeld] = useState(false);
  const basis = f.reverseCharge ? "netto" : f.basis;
  const position = positionVon(positionen, p);
  if (!position) return null;
  const id = `position-privat-${p.key}`;
  const betragId = `position-privat-betrag-${p.key}`;
  const betragFehler = error(betragId);
  const prozentEingabe = !readOnly && p.privatBetrag === null && !p.fest;
  const leer = prozentEingabe && !p.prozent.trim();
  // Mehr als zwei Nachkommastellen oder kein Anteil: beim Verlassen, nicht erst beim Speichern, und die Eingabe bleibt stehen.
  // Wie beim Speichern nur unter einer Position mit Betrag; ohne ihn ginge die Zeile beim Speichern mit der Position
  const fehlerBeimVerlassen = verlassen && prozentEingabe && !leer && position.net !== null ? anteilFehler(position, p, basis) : null;
  const prozentFehler = error(id) ?? fehlerBeimVerlassen;
  const fehler = prozentFehler ?? betragFehler;
  const privat = entnahme(position, p, basis);
  const anzeige = prozentAnzeige(position, p, basis, f.foreign);
  // Gilt ein Betrag ohne ganzen Prozentsatz, sagt der Hinweis, dass ein Prozentsatz ihn neu rechnet; gebucht ändert nichts mehr
  const hinweis = !readOnly && !fehler && !anzeige.ganz;
  // Leer sagt das Feld darunter, was hineingehört (#2623); leer ist es nur, solange man es ausfüllen kann
  const feldHinweis = !fehler && leer;
  const hinweisId = hinweis ? `${id}-hinweis` : feldHinweis ? `${id}-feld-hinweis` : undefined;
  // Der Hinweis steht nur im offenen Beleg: Gebucht ändert ihn niemand mehr (#2391)
  const arbeitszimmer = !readOnly ? arbeitszimmerStattMiete(positionen, p) : null;
  const gesamt = nettoSteuer(position, basis);
  const brutto = basis === "brutto";
  const entnahmeBetrag = privat && (brutto ? privat.net + privat.tax : privat.net);
  const restBetrag = privat && gesamt && (brutto ? gesamt.net + gesamt.tax - privat.net - privat.tax : gesamt.net - privat.net);
  return (
    <>
      <div className="position-anteil" data-position={p.key}>
        <div className="anteil-name">
          <span>davon privat</span>
          {restBetrag !== null && !fehler && <span className="small muted">betrieblich {mitWaehrung(f, restBetrag)}</span>}
        </div>
        {/* Field nur für den Namen darüber (`<label>`), Beschreibung und Fehler setzt das Feld selbst */}
        <Field id={id} className="feld-zelle anteil-mitte" label="Prozent">
          {() => (
            <span className="prozent-feld">
              <input
                id={id}
                className="zeilen-feld num"
                inputMode="decimal"
                autoComplete="off"
                aria-label={`Prozent privat Position ${nummer}`}
                value={anzeige.text}
                readOnly={readOnly}
                aria-invalid={prozentFehler ? true : undefined}
                aria-describedby={prozentFehler ? `${id}-fehler` : hinweisId}
                onChange={(e) => {
                  // Steht kein Fehler da, meldet eine neue Eingabe erst das nächste Verlassen; einen Fehler räumt die Korrektur gleich ab
                  if (!prozentFehler) setVerlassen(false);
                  updatePosition(p.key, { prozent: e.target.value });
                }}
                onFocus={() => setImFeld(true)}
                onBlur={() => {
                  setImFeld(false);
                  setVerlassen(true);
                }}
              />
              <span aria-hidden="true">%</span>
            </span>
          )}
        </Field>
        <Field id={betragId} className="feld-zelle anteil-betrag" label={`Privat ${brutto ? "brutto" : "netto"}`}>
          {() => (
            <input
              id={betragId}
              className="zeilen-feld num"
              inputMode="decimal"
              autoComplete="off"
              aria-label={`Privat ${brutto ? "brutto" : "netto"} Position ${nummer}${f.foreign ? ` in ${f.currencyCode}` : " in Euro"}`}
              value={p.privatBetrag ?? (entnahmeBetrag !== null && !fehler ? formatDecimal(entnahmeBetrag) : "")}
              readOnly={readOnly}
              aria-invalid={betragFehler ? true : undefined}
              aria-describedby={betragFehler ? `${id}-fehler` : hinweis ? `${id}-hinweis` : undefined}
              onChange={(e) => updatePosition(p.key, { privatBetrag: e.target.value })}
            />
          )}
        </Field>
        {/* Unter dem Satz: „wie oben“ und das Kreuz, weil nur der Anteil geht, nicht die Position */}
        <div className="anteil-ende">
          <span className="small muted">wie oben</span>
          {!readOnly && (
            <button type="button" className="btn btn-ghost btn-icon" aria-label={`Privatanteil Position ${nummer} entfernen`} onClick={entfernen}>
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      </div>
      {(fehler || hinweis || feldHinweis) && (
        <div className="position-meldungen anteil-meldungen">
          {fehler ? (
            // Die Meldung beim Verlassen sagt der Screenreader an: Der Schlüssel fügt sie beim Verlassen neu ein, im Feld bleibt sie still
            <span
              key={imFeld ? "im-feld" : "verlassen"}
              id={`${id}-fehler`}
              className="field-error"
              role={fehler === fehlerBeimVerlassen && !imFeld ? "alert" : undefined}
            >
              {fehler}
            </span>
          ) : hinweis ? (
            <span id={`${id}-hinweis`} className="field-hint">
              Gilt als Betrag, kein ganzer Prozentsatz. Ein Prozentsatz rechnet ihn neu.
            </span>
          ) : (
            <span id={`${id}-feld-hinweis`} className="field-hint">
              {PROZENT_FELD_HINWEIS}
            </span>
          )}
        </div>
      )}
      {arbeitszimmer && <ArbeitszimmerHinweis f={f} p={p} text={arbeitszimmer} />}
    </>
  );
}
