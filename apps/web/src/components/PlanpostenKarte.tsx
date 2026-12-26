import { NEUER_PLANPOSTEN, SICHERHEITEN, formatEuro, planpostenAbgelaufenText, planpostenRhythmusText, wirkung, type Planposten } from "@haben/core";
import { useEffect, useState } from "react";
import { formatDate } from "../lib/format.ts";
import type { Notice } from "../lib/use-action.ts";
import type { PlanpostenStand } from "../server/modules/liquiditaet/index.ts";
import { AddButton } from "./AddButton.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { PlanpostenDialog } from "./PlanpostenDialog.tsx";
import { ScrollTable } from "./ScrollTable.tsx";
import { Status, Trait } from "./Status.tsx";

/*
 * Planposten der Liquiditätsvorschau (#2760): Karte unter dem Verlauf und der Hinweis auf abgelaufene oben auf der Seite. Der
 * Inhaber pflegt sie, die Steuerberatung sieht sie. Welcher Dialog offen ist, steht in der Adresse, damit ein Posten im
 * Verlauf und das MCP-Werkzeug darauf verlinken können.
 */

/** Suche ohne den Dialog dieses Planpostens; ist inzwischen ein anderer offen, bleibt der */
export const suchePlanpostenZu = <S extends { planposten?: string | undefined }>(suche: S, id: string): S =>
  suche.planposten === id ? { ...suche, planposten: undefined } : suche;

/** „einmalig am 01.12.2026“, „monatlich ab 01.12.2026 bis 30.06.2027“ */
export function planpostenTermine({ ersterTermin, rhythmus, ende }: Pick<Planposten, "ersterTermin" | "rhythmus" | "ende">): string {
  const text = `${planpostenRhythmusText(rhythmus)} ${rhythmus ? "ab" : "am"} ${formatDate(ersterTermin)}`;
  return ende ? `${text} bis ${formatDate(ende)}` : text;
}

/** Hinweis je abgelaufenem Planposten; der Dialog bietet beides an, einen neuen Termin und das Löschen. Ein einzelner nach DESIGN.md, Hinweis mit Aktion */
export function PlanpostenAbgelaufen({ planposten, onOeffnen }: { planposten: readonly PlanpostenStand[]; onOeffnen: (id: string) => void }) {
  const abgelaufen = planposten.filter((p) => p.abgelaufenAm !== null);
  if (abgelaufen.length === 0) return null;
  const knopf = (p: PlanpostenStand, className: string) => (
    <button type="button" className={className} aria-label={`Ändern: ${p.text}`} onClick={() => onOeffnen(p.id)}>
      Ändern
    </button>
  );
  const [einer, ...weitere] = abgelaufen.map((p) => ({ p, text: planpostenAbgelaufenText(p.text, p.abgelaufenAm!) }));
  if (weitere.length === 0) {
    return (
      <div className="banner banner-info banner-aktion" role="note">
        <span className="liq-abgelaufen">{einer!.text} Verschieb oder lösch ihn.</span>
        {knopf(einer!.p, "btn btn-sm")}
      </div>
    );
  }
  return (
    <div className="banner banner-info" role="note">
      <ul className="liq-abgelaufen">
        {[einer!, ...weitere].map(({ p, text }) => (
          <li key={p.id}>
            {text} {knopf(p, "link-button")}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlanpostenKarte({
  planposten,
  bis,
  offen,
  onOeffnen,
  onSchliessen,
  aendern,
}: {
  planposten: readonly PlanpostenStand[];
  /** Letzter Tag der Vorschau */
  bis: string;
  /** ID des Planpostens im Dialog, `NEUER_PLANPOSTEN` oder nichts */
  offen: string | undefined;
  onOeffnen: (id: string) => Promise<void>;
  /** Schließt nur diesen: Mit „Zurück“ im Browser verlassen, speichert der Dialog zu Ende, und inzwischen kann ein anderer offen sein */
  onSchliessen: (id: string) => Promise<void>;
  aendern: boolean;
}) {
  const [notice, setNotice] = useState<Notice>(null);
  const gewaehlt = planposten.find((p) => p.id === offen);
  const dialog = aendern && (gewaehlt || offen === NEUER_PLANPOSTEN) ? offen! : null;
  // Gilt für jeden Weg in den Dialog, auch den Link im Verlauf: Nach „Abbrechen“ stünde sonst die Meldung vom letzten Speichern da
  useEffect(() => {
    if (dialog !== null) setNotice(null);
  }, [dialog]);
  const oeffnen = (id: string) => void onOeffnen(id);
  return (
    <section className="card" aria-labelledby="liq-planposten-titel">
      <h2 id="liq-planposten-titel">Planposten</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Zahlungen, die du erwartest, zu denen es aber noch keine Rechnung und keinen Beleg gibt, etwa Privatentnahmen, eine Anschaffung oder eine Förderung. Sie
        zählen in der Vorschau, buchen nichts und ändern die Umsatzsteuer nicht. Kommt später eine Rechnung oder ein Beleg dazu, lösch den Planposten, sonst
        zählt er doppelt.
      </p>
      {planposten.length > 0 ? (
        <PlanpostenTabelle planposten={planposten} onOeffnen={aendern ? oeffnen : undefined} />
      ) : (
        !aendern && <p style={{ margin: 0 }}>Keine Planposten eingetragen.</p>
      )}
      {aendern && (
        <AddButton flush onClick={() => oeffnen(NEUER_PLANPOSTEN)}>
          Planposten hinzufügen
        </AddButton>
      )}
      {dialog === null ? (
        <NoticeBanner notice={notice} />
      ) : (
        <PlanpostenDialog
          key={dialog}
          planposten={gewaehlt ?? null}
          bis={bis}
          onClose={() => void onSchliessen(dialog)}
          // Erst schließen: Hinter dem offenen Dialog nimmt die Meldung keinen Fokus an, und der Auslöser kann jetzt fehlen
          onDone={(text) => void onSchliessen(dialog).then(() => setNotice({ tone: "ok", text, fokus: true }))}
        />
      )}
    </section>
  );
}

function PlanpostenTabelle({ planposten, onOeffnen }: { planposten: readonly PlanpostenStand[]; onOeffnen: ((id: string) => void) | undefined }) {
  const mitStatus = planposten.some((p) => p.abgelaufenAm !== null);
  return (
    <ScrollTable className="report-table stack-table liq-planposten">
      <caption className="visually-hidden">Planposten</caption>
      <thead>
        <tr>
          <th scope="col">Posten</th>
          <th scope="col">Termine</th>
          <th scope="col">Sicherheit</th>
          <th scope="col" className="num">
            Betrag
          </th>
          {mitStatus && <th scope="col">Status</th>}
          {onOeffnen && (
            <th scope="col">
              <span className="visually-hidden">Aktionen</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {planposten.map((p) => (
          <tr key={p.id}>
            <th scope="row" className="liq-text">
              {p.text}
            </th>
            <td data-label="Termine">{planpostenTermine(p)}</td>
            <td data-label="Sicherheit">
              <Trait>{SICHERHEITEN[p.sicherheit]}</Trait>
            </td>
            <td className="num" data-label="Betrag">
              {formatEuro(wirkung(p))}
            </td>
            {mitStatus && (
              <td>
                {p.abgelaufenAm && (
                  <Status tone="neutral" detail={`letzter Termin ${formatDate(p.abgelaufenAm)}`}>
                    Abgelaufen
                  </Status>
                )}
              </td>
            )}
            {onOeffnen && (
              <td>
                <button type="button" className="btn btn-sm" aria-label={`Ändern: ${p.text}`} onClick={() => onOeffnen(p.id)}>
                  Ändern
                </button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}
