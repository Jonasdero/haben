import { formatEuro, periodKey, periodLabel } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import type { UebersichtDaten } from "./UebersichtKennzahlen.tsx";

/** Das Zertifikat ist keine Kennzahl; es gehört zum Senden der Voranmeldungen, Ablauf und Fehlen meldet „Zu erledigen“ */
function ZertifikatZeile({ certificate }: { certificate: UebersichtDaten["certificate"] }) {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      ELSTER-Zertifikat: {certificate ? certificate.filename : "nicht hinterlegt"}
      {certificate && (certificate.validUntil ? ` · gültig bis ${formatDate(certificate.validUntil)}` : " · Ablaufdatum unbekannt")}
    </p>
  );
}

/** Die zuletzt gesendeten Voranmeldungen auf der Übersicht */
export function LetzteVoranmeldungen({ data, elsterHinweise }: { data: UebersichtDaten; elsterHinweise: boolean }) {
  return (
    <section className="card" aria-labelledby="recent-heading">
      <h2 id="recent-heading">Letzte Voranmeldungen</h2>
      {data.recent.length === 0 ? (
        <p className="muted">Noch keine Voranmeldung über Haben gesendet.</p>
      ) : (
        data.recent.map((entry) => (
          <div key={entry.id} className="history-row">
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Link to="/umsatzsteuer/$zeitraum" params={{ zeitraum: periodKey(entry) }}>
                {periodLabel(entry)}
                {entry.berichtigt ? " (berichtigt)" : ""}
              </Link>
              <span className="small muted">gesendet {formatDate(entry.sentAt!)}</span>
            </div>
            <span className="amount">{formatEuro(entry.kz83)}</span>
          </div>
        ))
      )}
      {elsterHinweise && <ZertifikatZeile certificate={data.certificate} />}
    </section>
  );
}
