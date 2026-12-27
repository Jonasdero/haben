import { useGbrPartnerFeld } from "./GbrPartnerSelect.tsx";
import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../lib/format.ts";
import type { getBankOverview } from "../server/functions/bank.ts";
import { takeOverStorePayoutFn } from "../server/functions/stores.ts";
import { type Auswahl, auswahlFuer, umgeschaltet } from "./store-payout-auswahl.ts";

type StorePayoutView = NonNullable<NonNullable<Awaited<ReturnType<typeof getBankOverview>>["detail"]>["storePayout"]>;

/**
 * Eingang von Google Play oder App Store auf dem Bankkonto: Haben legt die Auszahlung im Konto des Stores an und bucht
 * beide Seiten als Geldtransit, bei Apple mit Kursdifferenz. Auf einem Privatkonto steht an der Stelle der Bank die
 * Privatentnahme (#2461). Gewählt werden die Monatsumsätze, die die Zahlung bezahlt.
 */
export function StorePayoutBox({
  view,
  partners,
  amount,
  transactionId,
  busy,
  run,
}: {
  view: StorePayoutView;
  partners: Awaited<ReturnType<typeof getBankOverview>>["gbrPartners"];
  amount: number;
  transactionId: string;
  busy: boolean;
  run: (work: () => Promise<unknown>) => void;
}) {
  const takeOver = useServerFn(takeOverStorePayoutFn);
  const [auswahl, setAuswahl] = useState<Auswahl | null>(null);
  const partner = useGbrPartnerFeld(partners);
  const chosen = auswahlFuer(view.months, auswahl);
  const selectedMonths = view.months.filter((month) => chosen.has(month.id));
  const sum = selectedMonths.reduce((total, month) => total + month.amount, 0);
  const difference = amount - sum;
  const opening = view.openingBalance;
  const afterCutoff = opening ? selectedMonths.reduce((total, month) => total + (month.bookingDate > opening.cutoff ? month.amount : 0), 0) : 0;
  const coveredByOpening = opening && sum > 0 && difference > 0 && amount - Math.min(sum, afterCutoff) <= opening.amount;
  const cannotBook = busy || chosen.size === 0 || (view.store === "googleplay" && difference !== 0 && !coveredByOpening);

  if (!view.accountName) {
    return (
      <div className="banner banner-info" role="status">
        Eingang von {view.label}: Lege unter Konto verbinden › Zahlungsdienstleister hinzufügen das Konto für {view.label} an, dann übernimmt Haben die
        Monatsberichte und diese Auszahlung.
      </div>
    );
  }
  if (view.months.length === 0) {
    return (
      <div className="banner banner-info" role="status">
        Eingang von {view.label}: Im Konto {view.accountName} steht kein Monat, der noch nicht ausgezahlt ist. Fehlt der Bericht noch, unter Einstellungen ›
        Bank abrufen.
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 10 }} role="group" aria-labelledby="store-payout-heading">
      <div className="section-label" id="store-payout-heading">
        Auszahlung von {view.label}
      </div>
      <form
        ref={partner.form}
        noValidate
        className="match-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (cannotBook) return;
          if (!partner.check()) return;
          run(() => takeOver({ data: { transactionId, monthIds: [...chosen], partnerNumber: partner.partnerNumber } }));
        }}
      >
        <p className="small muted" style={{ margin: 0 }}>
          Welche Monate bezahlt dieser Eingang? Haben legt die Auszahlung in {view.accountName} an und bucht{" "}
          {view.privat ? "den Eingang auf dem Privatkonto als Privatentnahme, im Konto des Stores den Geldtransit" : "beide Seiten als Geldtransit"}
          {view.store === "appstore" ? "; die Abweichung zu den umgerechneten Monatsbeträgen als Kursdifferenz" : ""}.
        </p>
        {view.months.map((month) => (
          <label key={month.id} className="checkbox">
            <input
              type="checkbox"
              checked={chosen.has(month.id)}
              onChange={() => setAuswahl((current) => umgeschaltet(view.months, current, month.id))}
              disabled={busy}
            />
            <span>
              {formatDate(month.bookingDate)} · <span className="amount">{formatEuro(month.amount)}</span>
              <span className="small muted" style={{ display: "block" }}>
                {month.purpose}
              </span>
            </span>
          </label>
        ))}
        <p className="small" style={{ margin: 0 }}>
          Gewählt <span className="amount">{formatEuro(sum)}</span>, Eingang <span className="amount">{formatEuro(amount)}</span>
          {difference !== 0 && (
            <>
              {view.store === "appstore" ? " · Kursdifferenz " : coveredByOpening ? " · Differenz aus Anfangsbestand " : " · Abweichung "}
              <span className="amount">{formatEuro(difference)}</span>
            </>
          )}
        </p>
        {partner.feld}
        <div className="actions">
          <button type="submit" className="btn btn-sm btn-primary" disabled={cannotBook}>
            Als Auszahlung buchen
          </button>
        </div>
      </form>
    </div>
  );
}
