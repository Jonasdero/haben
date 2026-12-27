import { type Cents, formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { formatDate } from "../lib/format.ts";
import type { ContactTopUp } from "../server/modules/bank/index.ts";
import { Accordion } from "./Accordion.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";

const summe = (betraege: readonly Cents[]) => betraege.reduce((s, b) => s + b, 0);

/**
 * Restguthaben beim Anbieter (#4124): je Aufladung ihr Betrag, die Rechnungen, die sie verbraucht haben, und der Rest. Verbrauchte
 * Aufladungen stehen eingeklappt darunter: Wer monatlich auflädt, sucht den Rest, nicht die alten Zeilen.
 */
export function ContactTopUps({ topUps }: { topUps: readonly ContactTopUp[] }) {
  const [offen, setOffen] = useState(false);
  const mitRest = topUps.filter((a) => a.rest > 0);
  const verbraucht = topUps.filter((a) => a.rest <= 0);
  const aufgeladen = summe(topUps.map((a) => a.amount));
  const rest = summe(topUps.map((a) => a.rest));
  return (
    <section className="card stack" id="guthaben" aria-labelledby="guthaben-heading">
      <h2 id="guthaben-heading">Restguthaben</h2>
      <p style={{ margin: 0 }}>
        <strong className="amount">{formatEuro(rest)}</strong> übrig: <span className="amount">{formatEuro(aufgeladen)}</span> aufgeladen,{" "}
        <span className="amount">{formatEuro(aufgeladen - rest)}</span> mit Rechnungen verrechnet.
      </p>
      <p className="small muted" style={{ margin: 0 }}>
        Aufladungen über die Bank und die Rechnungen, die du am Beleg damit verrechnet hast. Ein Guthaben aus der Zeit vor Haben fehlt hier, eine Rückzahlung
        des Anbieters ist nicht abgezogen.
      </p>
      {mitRest.length > 0 && <TopUpTable topUps={mitRest} label="Aufladungen mit Rest" />}
      {verbraucht.length > 0 && (
        <Accordion inKarte>
          <EinklappAbschnitt
            id="guthaben-verbraucht"
            titel="Verbrauchte Aufladungen"
            kurz={`${verbraucht.length} ${verbraucht.length === 1 ? "Aufladung" : "Aufladungen"}, ${formatEuro(summe(verbraucht.map((a) => a.amount)))}`}
            offen={offen}
            onOffen={setOffen}
          >
            <TopUpTable topUps={verbraucht} label="Verbrauchte Aufladungen" />
          </EinklappAbschnitt>
        </Accordion>
      )}
    </section>
  );
}

function TopUpTable({ topUps, label }: { topUps: readonly ContactTopUp[]; label: string }) {
  return (
    <div className="table" role="group" aria-label={label}>
      <div className="table-row head contact-topup-cols">
        <div>Datum</div>
        <div>Vorgang</div>
        <div className="num">Betrag</div>
        <div className="num">Rest</div>
      </div>
      {topUps.map((topUp) => (
        <TopUpRows key={topUp.id} topUp={topUp} />
      ))}
    </div>
  );
}

/** Die Aufladung führt auf ihren Umsatz, jede Rechnung auf ihren Beleg */
function TopUpRows({ topUp }: { topUp: ContactTopUp }) {
  return (
    <>
      <Link to="/bank" search={{ umsatz: topUp.transactionId, konto: "alle", filter: "alle" }} className="table-row contact-topup-cols">
        <div className="small">{formatDate(topUp.date)}</div>
        <div className="ellipsis">{["Aufladung", topUp.counterparty || topUp.purpose].filter(Boolean).join(" · ")}</div>
        <div className="num">{formatEuro(topUp.amount)}</div>
        <div className="num">
          <span className="contact-topup-rest muted">Rest </span>
          <strong>{formatEuro(topUp.rest)}</strong>
        </div>
      </Link>
      {topUp.settlements.map((s) => (
        <Link key={s.id} to="/belege/$id" params={{ id: s.documentId }} className="table-row contact-topup-cols verbraucht">
          <div className="small">{formatDate(s.date)}</div>
          <div className="small contact-topup-nummer">
            Rechnung <span className="mono">{s.number}</span>
            <span className="visually-hidden">, verrechnet mit der Aufladung vom {formatDate(topUp.date)}</span>
          </div>
          <div className="num">{formatEuro(-s.amount)}</div>
          <div />
        </Link>
      ))}
    </>
  );
}
