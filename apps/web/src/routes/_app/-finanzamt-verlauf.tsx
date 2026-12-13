import { useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { type HistoryEntry, HistoryList, type HistoryStatus } from "../../components/HistoryList.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { type Data, STATUS_LABEL } from "./-finanzamt-daten.ts";

type Nachricht = Data["messages"][number];

/**
 * Verlauf der Abrufe und Sendungen: eine Zeile je Nachricht mit Betreff, Status und Datum (HistoryList), der volle Text im
 * Dialog (#355: statt jede Zeile zum Aufklappen)
 */
export function History({ data }: { data: Data }) {
  return (
    <section className="card" aria-labelledby="history-heading" style={{ marginTop: 24 }}>
      <h2 id="history-heading">Verlauf</h2>
      {data.messages.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch keine Nachricht geprüft oder gesendet.
        </p>
      ) : (
        <HistoryList entries={data.messages.map(eintrag)} noun="Nachrichten" />
      )}
    </section>
  );
}

function eintrag(m: Nachricht): HistoryEntry {
  return {
    id: m.id,
    title: <Betreff nachricht={m} />,
    facts: [m.transferTicket && `Ticket ${m.transferTicket}`],
    status: nachrichtStatus(m),
  };
}

/**
 * Abruf und Sendung ruhig mit ihrem Wort, ein Fehler dringend. Das Wort bleibt kurz, den Fehlercode nennt der Dialog
 * (DESIGN.md, Verlauf).
 */
function nachrichtStatus(m: Nachricht): HistoryStatus {
  const detail = formatDateTime(m.createdAt);
  return m.ok
    ? { label: STATUS_LABEL[m.kind], tone: m.kind === "send" ? "ok" : "info", detail }
    : { label: "Fehler", tone: "danger", emphasis: "urgent", detail };
}

/** Der Betreff öffnet die Nachricht im Dialog, die ganze Zeile ist seine Tippfläche (styles.css, Verlauf) */
function Betreff({ nachricht: m }: { nachricht: Nachricht }) {
  const [offen, setOffen] = useState(false);
  const status = nachrichtStatus(m);
  return (
    <>
      <button type="button" className="link-button" aria-haspopup="dialog" onClick={() => setOffen(true)}>
        {m.betreff}
      </button>
      <FormDialog open={offen} title={m.betreff} onClose={() => setOffen(false)}>
        <form method="dialog" noValidate className="stack">
          {/* Oben hält der Abstand des Dialogs (.form-dialog > form > :first-child) die Zeile von der Linie fern */}
          <p className="small muted verlauf-dialog-kopf">
            <Status tone={status.tone} emphasis={status.emphasis} detail={status.detail} inline>
              {status.label}
            </Status>
            {m.transferTicket ? `, Ticket ${m.transferTicket}` : ""}
          </p>
          {!m.ok && (
            // Klartext zuerst, der Code dahinter (DESIGN.md, Klartext zuerst); „Fehler“ sagt schon der Status darüber
            <p className="small verlauf-dialog-fehler">
              {m.message} <span className="muted">Code {m.code}</span>
            </p>
          )}
          <pre className="small verlauf-dialog-text">{m.text}</pre>
          <div className="actions">
            <button type="submit" className="btn">
              Schließen
            </button>
          </div>
        </form>
      </FormDialog>
    </>
  );
}
