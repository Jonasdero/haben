import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Icon } from "../../../components/Icon.tsx";
import { ELSTER_KIND_LABEL } from "../../../lib/elster.ts";
import { formatDate } from "../../../lib/format.ts";
import { ScrollTable } from "../../../components/ScrollTable.tsx";
import { HistoryList, outcomeError, outcomeStatus } from "../../../components/HistoryList.tsx";
import { ErklaerteZeilen } from "../../../components/jahreserklaerung/ErklaerteZeilen.tsx";
import { EuerTabelle } from "../../../components/jahreserklaerung/EuerTabelle.tsx";
import { SentPill } from "../../../components/jahreserklaerung/Reihenfolge.tsx";
import type { Data } from "../../../components/jahreserklaerung/typen.ts";
import { UstTabelle } from "../../../components/jahreserklaerung/UstTabelle.tsx";
import { FORM_LABEL, SubmitPanel } from "./-jahr-senden.tsx";

export type Issue = Data["ust"]["issues"][number];

export const LINK_LABEL = {
  "/einstellungen": "Zu den Einstellungen",
  "/anlagen": "Zu den Anlagen",
  "/umsatzsteuer": "Zur Umsatzsteuer",
  "/bank": "Zur Bank",
  "/pauschalen": "Zu den Pauschalen",
} as const;

/**
 * Die Hinweise eines Teils als Banner. Was die Abgabe sperrt, trägt Warnung (`alert`), für Screenreader mit dem Wort davor;
 * die erste Warnung ist das Ziel des Links aus der Karte daneben (`warnungId`, siehe `sperrgrund`).
 */
export function Issues({ issues, warnungId }: { issues: Issue[]; warnungId: string }) {
  const ersteWarnung = issues.find((issue) => issue.tone === "fehler");
  return (
    <>
      {issues.map((issue) => {
        const warnung = issue.tone === "fehler";
        const ziel = issue === ersteWarnung;
        return (
          <div
            key={issue.text}
            id={ziel ? warnungId : undefined}
            tabIndex={ziel ? -1 : undefined}
            className={`banner ${warnung ? "" : "banner-info"}`}
            role="status"
          >
            <Icon name={warnung ? "alert" : "info"} />
            <span>
              {warnung && <span className="visually-hidden">Warnung: </span>}
              {issue.text} <IssueLink issue={issue} />
            </span>
          </div>
        );
      })}
    </>
  );
}

/** Der Link eines Hinweises dorthin, wo er sich beheben lässt; ein Zeitraum führt auf den betroffenen statt auf den laufenden (#869) */
function IssueLink({ issue }: { issue: Issue }) {
  if (!issue.link) return null;
  if (issue.zeitraum) {
    return (
      <Link to="/umsatzsteuer/$zeitraum" params={{ zeitraum: issue.zeitraum }}>
        {LINK_LABEL[issue.link]}
      </Link>
    );
  }
  if (issue.link === "/einstellungen") {
    return (
      <Link to="/einstellungen" search={{ ...(issue.bereich && { bereich: issue.bereich }), ...(issue.feld && { feld: issue.feld }) }}>
        {issue.bereich === "firma" ? "Zu den Firmendaten" : LINK_LABEL[issue.link]}
      </Link>
    );
  }
  return <Link to={issue.link}>{LINK_LABEL[issue.link]}</Link>;
}

/**
 * Der Satz über dem gesperrten Knopf der Karte daneben (DESIGN.md › Gesperrte Knöpfe): Die Warnungen selbst stehen schon
 * als Banner im Teil, hier nur ihre Zahl und ein Link zur ersten, weil die Karte am Handy weit darunter steht. Ohne „bis …
 * geklärt“: Manche Warnung hebt sich in Haben nie auf, etwa die Nullerklärung, die nur über das ELSTER-Portal geht. Null,
 * wenn nichts sperrt.
 */
export function sperrgrund(issues: Issue[], warnungId: string): ReactNode {
  const anzahl = issues.filter((issue) => issue.tone === "fehler").length;
  if (anzahl === 0) return null;
  return (
    <>
      {anzahl === 1 ? "Gesperrt wegen einer Warnung." : `Gesperrt wegen ${anzahl} Warnungen.`}{" "}
      <a href={`#${warnungId}`}>{anzahl === 1 ? "Zur Warnung" : "Zu den Warnungen"}</a>
    </>
  );
}

export function UstSection({ data }: { data: Data }) {
  const { ust } = data;
  return (
    <section className="grid-main jump-target" id="ust" aria-labelledby="ust-heading">
      <div className="card" style={{ gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 id="ust-heading" style={{ margin: 0 }}>
            Umsatzsteuererklärung
          </h2>
          <SentPill teil={ust} />
        </div>
        <Issues issues={ust.issues} warnungId="ust-warnung" />
        <ErklaerteZeilen form="ust" year={data.year} zeilen={ust.erklaert} vermerkt={ust.submitted !== null} />
        <UstTabelle data={data} />
      </div>
      <SubmitPanel form="ust" data={data} sperrgrund={sperrgrund(ust.issues, "ust-warnung")} sent={Boolean(ust.sent)} submitted={ust.submitted} />
    </section>
  );
}

export function EuerSection({ data }: { data: Data }) {
  const { euer } = data;
  return (
    <section className="grid-main jump-target" id="euer" aria-labelledby="euer-heading">
      <div className="card" style={{ gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 id="euer-heading" style={{ margin: 0 }}>
            Anlage EÜR
          </h2>
          <SentPill teil={euer} />
        </div>
        <Issues issues={euer.issues} warnungId="euer-warnung" />
        <ErklaerteZeilen form="euer" year={data.year} zeilen={euer.erklaert} vermerkt={euer.submitted !== null} />
        <EuerTabelle data={data} />
        {euer.anlagen.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="section-label">Anlagenverzeichnis (Anlage AVEÜR)</div>
            <div style={{ overflowX: "auto" }}>
              <ScrollTable className="report-table">
                <thead>
                  <tr>
                    <th>Anlage</th>
                    <th className="num">Gruppe</th>
                    <th className="num">Buchwert Beginn</th>
                    <th className="num">AfA</th>
                    <th className="num">Sonder-AfA</th>
                    <th className="num">Abgang</th>
                    <th className="num">Buchwert Ende</th>
                  </tr>
                </thead>
                <tbody>
                  {euer.anlagen.map((a) => (
                    <tr key={`${a.bezeichnung}-${a.anschaffung}`}>
                      <td>
                        {a.bezeichnung}
                        <div className="small muted">
                          {formatDate(a.anschaffung)} · {formatEuro(a.anschaffungskosten)}
                        </div>
                      </td>
                      <td className="num small muted">
                        {a.gruppe === "kfz" ? "Kfz" : a.gruppe === "buero" ? "Büro" : a.gruppe === "sammelposten" ? "Sammelposten" : "Andere"}
                      </td>
                      <td className="num">{formatEuro(a.buchwertBeginn)}</td>
                      <td className="num">{formatEuro(a.afa)}</td>
                      <td className="num">{formatEuro(a.sonderAfa ?? 0)}</td>
                      <td className="num">{a.abgang ? formatEuro(a.abgang) : "–"}</td>
                      <td className="num">{formatEuro(a.buchwertEnde)}</td>
                    </tr>
                  ))}
                </tbody>
              </ScrollTable>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Anlagen, die im Jahr angeschafft wurden, stehen mit den Anschaffungskosten im Buchwert zu Beginn. Geringwertige Wirtschaftsgüter gehören nicht ins
              Verzeichnis.
            </p>
          </div>
        )}
      </div>
      <SubmitPanel form="euer" data={data} sperrgrund={sperrgrund(euer.issues, "euer-warnung")} sent={Boolean(euer.sent)} submitted={euer.submitted} />
    </section>
  );
}

export function History({ data }: { data: Data }) {
  return (
    <section className="card jump-target" id="verlauf" aria-labelledby="history-heading">
      <h2 id="history-heading">Verlauf {data.year}</h2>
      {data.history.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch nichts geprüft oder gesendet.
        </p>
      ) : (
        <HistoryList
          entries={data.history.map((entry) => ({
            id: entry.id,
            title: FORM_LABEL[entry.form],
            facts: [`${ELSTER_KIND_LABEL[entry.kind]}${entry.correctsId ? " (Berichtigung)" : ""}`, entry.transferTicket && `Ticket ${entry.transferTicket}`],
            error: outcomeError(entry),
            protocolHref: entry.hasPdf ? `/api/protokoll/${entry.id}` : undefined,
            status: outcomeStatus(entry.ok, entry.createdAt),
          }))}
        />
      )}
    </section>
  );
}
