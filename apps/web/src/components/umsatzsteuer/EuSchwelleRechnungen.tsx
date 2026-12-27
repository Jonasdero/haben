import { type EuRechnung, formatEuro, landName } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import type { EuSchwellenStandMitRechnungen } from "../../server/modules/rechnungen/index.ts";
import { FormDialog } from "../FormDialog.tsx";
import { ScrollTable } from "../ScrollTable.tsx";
import { LEADING, shownAtFirst, trimMode } from "../TrimmedList.tsx";

const EINORDNUNG: Record<EuRechnung["einordnung"], string> = {
  schwelle: "Zählt zur Schwelle",
  ohne_schwelle: "Ohne Schwelle",
  ungeklaert: "Ungeklärt",
  zaehlt_nicht: "Zählt nicht",
};

/** Kennzeichnet ungeklärte Rechnungen, bei denen eine Ersatzrechnung nicht hilft; den Grund erklärt der Satz darüber */
const OHNE_ERSATZ: Record<NonNullable<EuRechnung["ohneErsatz"]>, string> = {
  kleinunternehmer: "nach §\u00a019 UStG",
  korrektur: "mit Rechnungskorrektur",
  abschlag: "Abschlags- oder Schlussrechnung",
};

/**
 * Die Rechnungen hinter den Summen je Land, neueste zuerst (#3656), gekürzt mit den Grenzen von TrimmedList (DESIGN.md,
 * Aufklappen): bis 6 alle, bis 20 die ersten 5 und „n weitere“ als Zeile der Tabelle, darüber alle im Dialog.
 */
export function EuSchwelleRechnungen({ stand }: { stand: EuSchwellenStandMitRechnungen }) {
  const [offen, setOffen] = useState(false);
  const { rechnungen } = stand;
  const modus = trimMode(rechnungen.length);
  const vorn = shownAtFirst(rechnungen.length);
  return (
    <>
      <Tabelle stand={stand}>
        <Zeilen rechnungen={rechnungen.slice(0, vorn)} />
        {/* Vor dem Rest wie in der Fristentabelle: Der Knopf bleibt beim Aufklappen stehen, Tab führt in die neuen Zeilen */}
        {modus === "inline" && (
          <tr>
            <td colSpan={5} style={{ padding: 0 }}>
              <button type="button" className="trimmed-more" aria-expanded={offen} onClick={() => setOffen(!offen)}>
                {rechnungen.length - LEADING} weitere
              </button>
            </td>
          </tr>
        )}
        {modus === "inline" && offen && <Zeilen rechnungen={rechnungen.slice(vorn)} />}
      </Tabelle>
      {modus === "dialog" && (
        <>
          <button type="button" className="link-button trimmed-all" aria-haspopup="dialog" onClick={() => setOffen(true)}>
            Alle {rechnungen.length} Rechnungen
          </button>
          <FormDialog open={offen} title="Rechnungen an Kunden in anderen EU-Ländern" onClose={() => setOffen(false)}>
            <form method="dialog" noValidate>
              <Tabelle stand={stand}>
                <Zeilen rechnungen={rechnungen} />
              </Tabelle>
              <div className="actions">
                <button type="submit" className="btn">
                  Schließen
                </button>
              </div>
            </form>
          </FormDialog>
        </>
      )}
    </>
  );
}

function Tabelle({ stand: { jahr }, children }: { stand: EuSchwellenStandMitRechnungen; children: ReactNode }) {
  return (
    <ScrollTable className="report-table stack-table">
      <caption className="small muted" style={{ textAlign: "left", captionSide: "top", paddingBottom: 4, whiteSpace: "nowrap" }}>
        Rechnungen aus {jahr - 1} und {jahr}
      </caption>
      <thead>
        <tr>
          <th scope="col">Rechnung</th>
          <th scope="col">Kunde</th>
          <th scope="col">Leistung</th>
          <th scope="col">Einordnung</th>
          <th scope="col" className="num">
            Netto
          </th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </ScrollTable>
  );
}

const Zeilen = ({ rechnungen }: { rechnungen: readonly EuRechnung[] }) =>
  rechnungen.map((r) => (
    <tr key={r.id}>
      <td data-label="Rechnung">
        <Link to="/rechnungen/$id" params={{ id: r.id }}>
          {r.nummer}
        </Link>
      </td>
      <td data-label="Kunde" style={{ overflowWrap: "anywhere" }}>
        {r.kunde}
        <div className="small muted">{landName(r.land)}</div>
      </td>
      <td data-label="Leistung">{formatDate(r.leistungstag)}</td>
      <td data-label="Einordnung">
        {EINORDNUNG[r.einordnung]}
        {r.einordnung === "ungeklaert" && r.ohneErsatz && <div className="small muted">{OHNE_ERSATZ[r.ohneErsatz]}</div>}
      </td>
      <td className="num" data-label="Netto">
        {formatEuro(r.netto)}
      </td>
    </tr>
  ));
