import { formatEuro, recurrenceLabel } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { dismissDauerbelegVorschlag } from "../server/functions/dauerbelege.ts";
import type { Abbuchungsreihe } from "../server/modules/bank/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { ibanAnzeige } from "./IbanInput.tsx";
import { MatchSummary } from "./MatchSummary.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

/*
 * Regelmäßige Abbuchung ohne Dauerbeleg (#4063): der Vorschlag am Umsatz und unter Auswertungen › Verträge. Angelegt wird der
 * Dauerbeleg erst im Formular, das sich ausgefüllt öffnet. Beide Teile bleiben nach „Nicht mehr vorschlagen“ stehen, bis die
 * Meldung gelesen ist: Der Knopf, auf dem der Fokus stand, ist dann weg.
 */

/** Manche Abbuchung nennt nur die IBAN */
const gegenpartei = (reihe: Abbuchungsreihe) => reihe.counterpartyName || ibanAnzeige(reihe.counterpartyIban ?? "");

function useAblehnen() {
  const router = useRouter();
  const dismiss = useServerFn(dismissDauerbelegVorschlag);
  const { busy, notice, setNotice, run } = useAction();
  const ablehnen = async (reihe: Abbuchungsreihe) => {
    const gelungen = await run(async () => {
      await dismiss({ data: { transactionId: reihe.transactionIds[0]! } });
      await router.invalidate();
    });
    if (gelungen) setNotice({ tone: "ok", text: `Für „${gegenpartei(reihe)}“ kommt kein Vorschlag mehr.`, fokus: true });
  };
  return { busy, notice, ablehnen };
}

interface KnoepfeProps {
  reihe: Abbuchungsreihe;
  /** In der Liste kleiner als im Panel der Bank */
  className: "btn" | "btn btn-sm";
  busy: boolean;
  onAblehnen: (reihe: Abbuchungsreihe) => void;
}

/** Die Namen der Knöpfe nennen die Gegenpartei: Unter „Verträge“ stehen sie je Zeile da */
function Knoepfe({ reihe, className, busy, onAblehnen }: KnoepfeProps) {
  const [frage, setFrage] = useState(false);
  const name = gegenpartei(reihe);
  return (
    <div className="actions">
      <Link to="/dauerbelege/neu" search={{ umsatz: reihe.transactionIds[0] }} className={className} aria-label={`Als Dauerbeleg anlegen: ${name}`}>
        Als Dauerbeleg anlegen
      </Link>
      <button type="button" className={className} disabled={busy} aria-label={`Nicht mehr vorschlagen: ${name}`} onClick={() => setFrage(true)}>
        Nicht mehr vorschlagen
      </button>
      <ConfirmDialog
        open={frage}
        title={`Für „${name}“ keinen Dauerbeleg mehr vorschlagen?`}
        confirmLabel="Nicht mehr vorschlagen"
        danger
        onConfirm={() => onAblehnen(reihe)}
        onClose={() => setFrage(false)}
      >
        <p>
          Das gilt für alle Abbuchungen dieser Gegenpartei, auch mit anderem Betrag, und lässt sich nicht zurücknehmen. Einen Dauerbeleg kannst du weiterhin
          selbst anlegen.
        </p>
      </ConfirmDialog>
    </div>
  );
}

/** Am Umsatz, in denselben Zeilen wie die übrigen Vorschläge; `reihe` ist null, wenn es keinen gibt */
export function AbbuchungsreiheAmUmsatz({ reihe }: { reihe: Abbuchungsreihe | null }) {
  const { busy, notice, ablehnen } = useAblehnen();
  if (!reihe && !notice) return null;
  return (
    <section aria-label="Regelmäßige Abbuchung" className="tx-reihe">
      <NoticeBanner notice={notice} />
      {reihe && (
        <>
          <MatchSummary
            label="Regelmäßige Abbuchung"
            title={recurrenceLabel(reihe.recurrence)}
            rows={[["Nächste Abbuchung", `etwa ${formatDate(reihe.nextDate)}`]]}
            reasons={[`${reihe.transactionIds.length} Abbuchungen über ${formatEuro(reihe.amount)} im gleichen Abstand`, "noch kein Dauerbeleg dafür"]}
            note="Mit einem Dauerbeleg legt Haben den Beleg zu jedem Termin selbst an. Das Formular öffnet sich ausgefüllt, gespeichert wird erst dort."
          />
          <Knoepfe reihe={reihe} className="btn" busy={busy} onAblehnen={(r) => void ablehnen(r)} />
        </>
      )}
    </section>
  );
}

/** Alle Vorschläge unter Auswertungen › Verträge; ohne Vorschlag steht dort nichts */
export function AbbuchungsreihenKarte({ reihen }: { reihen: readonly Abbuchungsreihe[] }) {
  const { busy, notice, ablehnen } = useAblehnen();
  if (reihen.length === 0 && !notice) return null;
  return (
    <section className="card" aria-labelledby="abbuchungsreihen">
      <h2 id="abbuchungsreihen">Regelmäßige Abbuchungen ohne Dauerbeleg</h2>
      {reihen.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          In den Zahlen oben zählen sie erst mit, wenn du einen Dauerbeleg anlegst.
        </p>
      )}
      <NoticeBanner notice={notice} />
      {reihen.map((reihe) => (
        <div key={reihe.transactionIds[0]} className="history-row">
          <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <div>{gegenpartei(reihe)}</div>
            <span className="small muted">
              {formatEuro(reihe.amount)} {recurrenceLabel(reihe.recurrence)} · nächste Abbuchung etwa {formatDate(reihe.nextDate)}
            </span>
          </div>
          <Knoepfe reihe={reihe} className="btn btn-sm" busy={busy} onAblehnen={(r) => void ablehnen(r)} />
        </div>
      ))}
    </section>
  );
}
