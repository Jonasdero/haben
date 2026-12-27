import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { meldungMitFokus } from "../lib/fokus-woanders.ts";
import { formatDate } from "../lib/format.ts";
import { type Notice, useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../lib/use-submit-check.ts";
import { closeBankAccount, reopenBankAccount } from "../server/functions/bank-verbindungen.ts";
import { DatumFeld } from "./DatumFeld.tsx";
import { EinklappKarte } from "./EinklappKarte.tsx";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

/**
 * Bankkonto stilllegen (#2899): ein Konto, das bei der Bank aufgelöst ist, etwa nach einem Bankwechsel. Es wird nicht mehr
 * abgerufen und zeigt keinen Status mehr; seine Umsätze bleiben in Liste, Journal und Auswertungen. Geht, sobald kein Umsatz
 * mehr offen ist; den Grund davor meldet die Seite, bevor der Dialog öffnet.
 */

const iban = (value: string | null) => (value ? value.replace(/(.{4})/g, "$1 ").trim() : "");

/** Dialog mit dem letzten Tag des Kontos, aus `⋯` an der Zeile des Kontos unter Einstellungen › Bank */
export function KontoStilllegenDialog({
  account,
  letzterUmsatz,
  heute,
  melden,
  onClose,
}: {
  account: { id: string; name: string; iban: string | null };
  /** Frühester Tag: der letzte Umsatz des Kontos; null ohne Umsätze */
  letzterUmsatz: string | null;
  heute: string;
  /** Die Zeile mit dem Auslöser verschwindet, die Meldung zeigt die Seite */
  melden: (meldung: Notice) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const closeFn = useServerFn(closeBankAccount);
  const [closedOn, setClosedOn] = useState(letzterUmsatz ?? heute);
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({ closedOn: datumFehler(closedOn, letzterUmsatz ?? "", heute) });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await closeFn({ data: { id: account.id, closedOn } });
      await router.invalidate({ sync: true });
      onClose();
      melden({ tone: "ok", text: `„${account.name}“ ist stillgelegt und steht jetzt unter „Stillgelegte Konten“.`, fokus: true });
    });
  }

  return (
    <FormDialog open title="Konto stilllegen" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} aria-label={`${account.name} stilllegen`} noValidate>
        <p style={{ margin: 0 }}>
          {account.name}
          {account.iban ? ` (${iban(account.iban)})` : ""} ist bei der Bank aufgelöst. Haben ruft es nicht mehr ab und meldet dazu keinen Status mehr. Die
          Umsätze bleiben in Umsatzliste, Journal, Auswertungen und Jahresarchiv.
        </p>
        <Field
          label="Letzter Tag des Kontos"
          hint={
            letzterUmsatz
              ? `Frühestens der ${formatDate(letzterUmsatz)}, der Tag des letzten Umsatzes. Spätere Umsätze nimmt das Konto nicht mehr an.`
              : "Spätere Umsätze nimmt das Konto nicht mehr an."
          }
          error={error("closedOn")}
        >
          {(control) => <DatumFeld {...control} required min={letzterUmsatz ?? undefined} max={heute} value={closedOn} onChange={setClosedOn} />}
        </Field>
        <span className="small muted">
          Gelöscht wird nichts: Der Schritt steht im Änderungsprotokoll, und unter „Stillgelegte Konten“ nimmst du das Konto wieder auf.
        </span>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Konto stilllegen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

export type ClosedAccount = { id: string; name: string; iban: string | null; closedOn: string; transactionCount: number };

/** Eingeklappte Liste der stillgelegten Konten zum Wiederaufnehmen; ohne stillgelegte Konten gibt es sie nicht */
export function StillgelegteKonten({
  accounts,
  melden,
}: {
  accounts: ClosedAccount[];
  /** Der Eintrag mit dem Knopf verschwindet, die Meldung zeigt die Seite; sie ersetzt auch die zum Stilllegen */
  melden: (meldung: Notice) => void;
}) {
  const router = useRouter();
  const reopenFn = useServerFn(reopenBankAccount);
  const { busy, notice, run } = useAction();
  useFokusNachSperre(busy);
  if (accounts.length === 0) return null;
  return (
    <section className="card" aria-labelledby="stillgelegte-konten">
      <EinklappKarte
        id="stillgelegte-konten"
        titel="Stillgelegte Konten"
        kurz={accounts.length === 1 ? "1 Konto" : `${accounts.length} Konten`}
        hilfeName="Was sind stillgelegte Konten?"
        hilfe="Diese Konten sind bei der Bank aufgelöst. Haben ruft sie nicht mehr ab; ihre Umsätze bleiben in Umsatzliste, Journal, Auswertungen und Jahresarchiv."
      >
        <NoticeBanner notice={notice} />
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {accounts.map((account) => (
            <li
              key={account.id}
              className="table-row"
              style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}
            >
              <span>
                {account.name}
                <span className="small muted">
                  {" "}
                  · {[iban(account.iban), `${account.transactionCount} ${account.transactionCount === 1 ? "Umsatz" : "Umsätze"}`].filter(Boolean).join(" · ")} ·
                  stillgelegt seit {formatDate(account.closedOn)}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={({ currentTarget: knopf }) =>
                  void run(async () => {
                    await reopenFn({ data: { id: account.id } });
                    await router.invalidate({ sync: true });
                    melden(meldungMitFokus(`„${account.name}“ ist wieder aufgenommen.`, knopf));
                  })
                }
              >
                {`${account.name} wieder aufnehmen`}
              </button>
            </li>
          ))}
        </ul>
      </EinklappKarte>
    </section>
  );
}
