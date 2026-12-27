import { DUNNING_LEVELS, formatEuro, type DunningLevel } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { MahnsperreDialog } from "../../../components/MahnsperreDialog.tsx";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { SendMailForm } from "../../../components/SendMail.tsx";
import { TeilenKnopf } from "../../../components/Teilen.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { liftDunningHoldFn } from "../../../server/functions/dunning.ts";
import type { Detail } from "./-rechnung-daten.ts";

/** Mahnungen der Rechnung, der Weg zur nächsten Stufe und „Nicht mahnen bis …“ (#4051) */
export function Mahnverlauf({
  data,
  inhaber,
  mahnwesen,
  primaer,
  mailingId,
  onMail,
  onMailDone,
}: {
  data: Detail;
  inhaber: boolean;
  mahnwesen: boolean;
  /** Mahnen ist der nächste Schritt: der Knopf ist die Hauptaktion */
  primaer: boolean;
  mailingId: string | undefined;
  onMail: (id: string) => void;
  onMailDone: (message: string) => void;
}) {
  const [holding, setHolding] = useState(false);
  const router = useRouter();
  const lift = useServerFn(liftDunningHoldFn);
  // Ausnehmen und Aufheben tauschen den Auslöser aus: Die Meldung steht in der Karte und bekommt den Fokus
  const { busy, notice, setNotice, run } = useAction();
  const melden = (text: string) => setNotice({ tone: "ok", text, fokus: true });

  async function aufheben() {
    const ok = await run(async () => {
      await lift({ data: data.invoice.id });
      await router.invalidate();
    });
    if (ok) melden("Die Ausnahme ist aufgehoben.");
  }
  // Bezahlt oder storniert ist nichts mehr auszunehmen; eine frühere Mahnung bleibt trotzdem gesperrt, solange die Ausnahme gilt
  const hold = data.overdue ? data.dunningHold : null;
  if (data.dunnings.length === 0 && !hold && !(mahnwesen && data.overdue)) return null;
  const mahnbar = inhaber && mahnwesen && data.overdue && !data.invoice.factoring && !hold;
  return (
    <section className="card" aria-labelledby="dunning-heading">
      <h2 id="dunning-heading">Mahnungen</h2>
      {data.dunnings.map((d) => (
        <div key={d.id} className="history-row">
          <NewTabLink href={`/api/mahnung/${d.id}`}>
            {DUNNING_LEVELS[d.level as DunningLevel].label} vom {formatDate(d.date)}
          </NewTabLink>
          <span className="small muted">
            {formatEuro(d.total)} bis {formatDate(d.dueDate)} {/* Wie der Versand ruht das Teilen, solange die Rechnung vom Mahnen ausgenommen ist */}
            {!data.dunningHold && (
              <span style={{ display: "inline-flex", gap: 12 }}>
                {inhaber && mahnwesen && (
                  <button type="button" className="link-button" onClick={() => onMail(d.id)}>
                    per E-Mail
                  </button>
                )}
                <TeilenKnopf
                  pfade={[`/api/mahnung/${d.id}`]}
                  className="link-button"
                  name={`${DUNNING_LEVELS[d.level as DunningLevel].label} vom ${formatDate(d.date)}`}
                />
              </span>
            )}
          </span>
        </div>
      ))}
      {mahnwesen && !data.dunningHold && mailingId && <SendMailForm key={mailingId} kind="mahnung" id={mailingId} onDone={onMailDone} />}
      <NoticeBanner notice={notice} />
      {hold && (
        <>
          <p style={{ margin: 0, overflowWrap: "anywhere" }}>
            Nicht mahnen bis {formatDate(hold.until)}: {hold.reason}
          </p>
          {inhaber && mahnwesen && (
            <div className="actions">
              <button type="button" className="btn" disabled={busy} onClick={() => void aufheben()}>
                Aufheben
              </button>
            </div>
          )}
        </>
      )}
      {inhaber && mahnwesen && data.overdue && data.invoice.factoring && (
        <p className="small muted">Die Forderung ist abgetreten. Kläre die Mahnung mit dem Zahlungsempfänger.</p>
      )}
      {mahnbar && (
        <div className="actions">
          <Link to="/rechnungen/mahnwesen/$id" params={{ id: data.invoice.id }} className={primaer ? "btn btn-primary" : "btn"}>
            {data.dunnings.length === 0 ? "Zahlungserinnerung erstellen" : "Nächste Mahnstufe"}
          </Link>
          <button type="button" className="btn" onClick={() => setHolding(true)}>
            Nicht mahnen bis …
          </button>
        </div>
      )}
      {holding && <MahnsperreDialog invoice={data.invoice} onClose={() => setHolding(false)} onDone={melden} />}
    </section>
  );
}
