import type { RefObject } from "react";
import { formatEuro } from "@haben/core";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import type { Geprueft, Uebernahme } from "./use-eindeutige-uebernahme.ts";

/**
 * Rückfrage von „Alle eindeutigen übernehmen“ (#2628): wie beim Festschreiben mit dem, was gebucht wird (Anzahl, Summe und je
 * Rechnung Nummer, Kunde, Steuerbehandlung und Betrag), und den Einträgen, die danach im Formular öffnen, mit ihrem Grund.
 */
export function EindeutigeRueckfrage({
  geprueft,
  fokusDanach,
  onConfirm,
  onClose,
}: {
  geprueft: readonly Geprueft[] | null;
  /** „Alle eindeutigen übernehmen“, siehe ConfirmDialog */
  fokusDanach: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const eindeutig = (geprueft ?? []).flatMap((g) => (g.eindeutig ? [g] : []));
  const uebrige = (geprueft ?? []).length - eindeutig.length;
  const summe = eindeutig.reduce((n, g) => n + g.brutto, 0);
  return (
    <ConfirmDialog
      open={geprueft !== null}
      title={eindeutig.length === 1 ? "Eine Ausgangsrechnung übernehmen?" : `${eindeutig.length} Ausgangsrechnungen übernehmen?`}
      confirmLabel="Übernehmen"
      facts={[
        { label: "Rechnungen", value: String(eindeutig.length) },
        { label: "Zusammen", value: formatEuro(summe), strong: true },
      ]}
      fokusDanach={fokusDanach}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>Haben schreibt fest und bucht wie mit „Übernehmen“ im Formular; Nummer und PDF bleiben die aus dem Fremdsystem.</p>
      <ul className="banner-list">
        {eindeutig.map((g) => (
          <li key={g.id}>
            <span className="mono">{g.nummer}</span> · {g.kunde} · {[g.steuer, ...g.kostenstellen].join(" · ")} ·{" "}
            <span className="num">{formatEuro(g.brutto)}</span>
          </li>
        ))}
      </ul>
      {uebrige > 0 && <p>{uebrige === 1 ? "Eine weitere braucht" : `${uebrige} weitere brauchen`} das Formular; es öffnet danach für jede nacheinander.</p>}
    </ConfirmDialog>
  );
}

/** Ergebnis über der Tabelle: wie viele übernommen sind und warum die übrigen ins Formular gehen */
export function UebernahmeHinweis({ uebernahme }: { uebernahme: Uebernahme }) {
  const { uebernommen, offen } = uebernahme;
  return (
    <div className="banner banner-info" role="status">
      <p style={{ margin: 0 }}>
        {uebernommen === 0
          ? "Keine Ausgangsrechnung ist eindeutig; übernimm sie im Formular."
          : uebernommen === 1
            ? "Eine Ausgangsrechnung übernommen."
            : `${uebernommen} Ausgangsrechnungen übernommen.`}
        {uebernommen > 0 && offen.length > 0 && " Im Formular:"}
      </p>
      {offen.length > 0 && (
        <ul className="banner-list">
          {offen.map((e) => (
            <li key={e.id}>
              <span className="mono">{e.nummer}</span>: {e.grund}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
