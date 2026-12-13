import { formatTaxRate, parseEuro, type BasisPoints } from "@haben/core";
import { flushSync } from "react-dom";
import { AddButton } from "../../../components/AddButton.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { Select } from "../../../components/Select.tsx";
import { saetzeOhnePosition } from "./-beleg-pruefung.ts";
import {
  istAusgelesen,
  naechsterSatz,
  ohnePositionFehler,
  ohnePositionSchluessel,
  ohnePositionWege,
  SAETZE_VOM_BELEG,
  satzAendern,
  satzEntfernen,
  type SaetzeVomBeleg,
  summenBetrag,
  zielFrei,
} from "./-beleg-satz-vom-beleg.ts";
import type { Detail } from "./-beleg-vorschau.tsx";
import type { DocumentFormState } from "./-beleg-zustand.ts";

/*
 * Zeilen der Summen für Sätze laut Beleg ohne Position (#1975, -beleg-satz-vom-beleg.ts): Satz als Auswahl, Steuer laut
 * Beleg, Mülleimer zum Entfernen; darunter „Steuersatz vom Beleg“ und je Zeile mit Betrag der Hinweis, dass sie keine Position hat.
 */

const gelesen = (data: Detail): BasisPoints[] => Object.keys(data.lautBeleg?.steuer ?? {}).map(Number);

/** Neuer Stand der Sätze laut Beleg übernehmen; das Formular gilt als geändert */
function uebernehmen(f: DocumentFormState, aendern: (stand: SaetzeVomBeleg) => SaetzeVomBeleg) {
  const neu = aendern({ zusatz: f.zusatzSaetze, steuer: f.steuerLautBeleg, verworfen: f.verworfeneSaetze });
  f.setZusatzSaetze(neu.zusatz);
  f.setSteuerLautBeleg(neu.steuer);
  f.setVerworfeneSaetze(neu.verworfen);
  f.setDirty(true);
}

const betrag = summenBetrag;

export function OhnePositionZeilen({ f, data }: { f: DocumentFormState; data: Detail }) {
  const zeilen = saetzeOhnePosition(f, Boolean(f.reverseCharge));
  const gezeigt = [...(f.saetze ?? []).map((s) => s.taxRate), ...zeilen];
  const neu = naechsterSatz(gezeigt);
  return (
    <>
      {zeilen.map((satz) => (
        <OhnePositionZeile key={satz} f={f} data={data} satz={satz} andere={zeilen.filter((s) => s !== satz)} />
      ))}
      {!f.readOnly && !f.reverseCharge && neu !== null && (
        <tr className="summen-satz-neu">
          <td colSpan={3}>
            {/* Leiser Knopf wie „Überschrift“ und „Gesamtrabatt“ in Rechnung und Angebot (#355) */}
            <AddButton
              flush
              onClick={() => uebernehmen(f, (stand) => ({ ...stand, zusatz: [...stand.zusatz, neu] }))}
              // Der Fokus geht in die neue Zeile, auf die Auswahl des Satzes (WCAG 2.4.3)
              fokus={() => document.getElementById(`satz-laut-beleg-${neu}`)}
            >
              Steuersatz vom Beleg
            </AddButton>
          </td>
        </tr>
      )}
    </>
  );
}

function OhnePositionZeile({ f, data, satz, andere }: { f: DocumentFormState; data: Detail; satz: BasisPoints; andere: readonly BasisPoints[] }) {
  const rate = formatTaxRate(satz);
  const fehler = f.error(ohnePositionSchluessel(satz));
  const hinweis = ohnePositionFehler(satz, f.steuerLautBeleg[satz]) ? `ohne-position-${satz}` : undefined;
  const ausgelesen = istAusgelesen(data.lautBeleg, f, satz);
  const optionen = [...new Set([...SAETZE_VOM_BELEG, satz])].map((s) => {
    const frei = s === satz || (!andere.includes(s) && zielFrei(f.steuerLautBeleg, s));
    return { value: String(s), label: formatTaxRate(s), ...(frei ? {} : { disabledReason: "Steht schon mit Betrag in den Summen" }) };
  });
  return (
    <tr className="summen-ohne-position">
      <th scope="row">
        <span className="summen-satz">
          <span className="summen-satz-wort">USt</span>
          <Select
            id={`satz-laut-beleg-${satz}`}
            className="summen-satz-wahl"
            label={`Steuersatz laut Beleg, Zeile ${rate}`}
            value={String(satz)}
            options={optionen}
            disabled={f.readOnly}
            onChange={(wert) => uebernehmen(f, (stand) => satzAendern(stand, satz, Number(wert), gelesen(data)))}
          />
        </span>
      </th>
      <td className="num">{betrag(f, 0)}</td>
      <td className="num">
        <span className="summen-feld-mit-aktion">
          <input
            className={ausgelesen ? "zeilen-feld num summen-feld ausgelesen" : "zeilen-feld num summen-feld"}
            inputMode="decimal"
            autoComplete="off"
            aria-label={`Umsatzsteuer ${rate} laut Beleg`}
            value={f.steuerLautBeleg[satz] ?? ""}
            placeholder="–"
            aria-invalid={fehler ? true : undefined}
            aria-describedby={[hinweis, ausgelesen ? "summen-legende" : undefined].filter(Boolean).join(" ") || undefined}
            onChange={(e) => uebernehmen(f, (stand) => ({ ...stand, steuer: { ...stand.steuer, [satz]: e.target.value } }))}
          />
          {!f.readOnly && (
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-danger"
              aria-label={`Steuersatz ${rate} laut Beleg entfernen`}
              onClick={() => {
                // Der Fokus geht auf „Steuersatz vom Beleg“, das jetzt wieder einen Satz anbietet (WCAG 2.4.3)
                flushSync(() => uebernehmen(f, (stand) => satzEntfernen(stand, satz, gelesen(data))));
                document.querySelector<HTMLButtonElement>(".summen-satz-neu button")?.focus();
              }}
            >
              <Icon name="trash" size={16} />
            </button>
          )}
        </span>
      </td>
    </tr>
  );
}

/** Je Satz ohne Position mit Betrag der Hinweis unter den Summen; Buchen hält hier an */
export function OhnePositionHinweise({ f }: { f: DocumentFormState }) {
  return saetzeOhnePosition(f, Boolean(f.reverseCharge))
    .filter((satz) => ohnePositionFehler(satz, f.steuerLautBeleg[satz]))
    .map((satz) => (
      <div key={satz} id={`ohne-position-${satz}`} className="banner">
        <Icon name="alert" size={16} />
        <span>
          <strong>{formatTaxRate(satz)} hat keine Position</strong>
          <br />
          {parseEuro(f.steuerLautBeleg[satz] ?? "") === null ? "Trag die Steuer als Betrag ein, etwa 7,33." : ohnePositionWege(satz)}
        </span>
      </div>
    ));
}
