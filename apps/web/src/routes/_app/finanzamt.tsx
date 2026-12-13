import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { EricHinweis } from "../../components/EricHinweis.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { getFinanzamt } from "../../server/functions/finanzamt.ts";
import { today } from "../../server/today.ts";
import styles from "../../styles/auswertungen.css?url";
import { type Topic, vorauszahlungHinweis } from "./-finanzamt-daten.ts";
import { Postfach } from "./-finanzamt-postfach.tsx";
import { History } from "./-finanzamt-verlauf.tsx";
import { BankChangeForm, MessageForm } from "./-finanzamt-nachrichten.tsx";
import { PrepaymentForm } from "./-finanzamt-vorauszahlung.tsx";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { FirmendatenFehlen } from "../../components/FirmendatenFehlen.tsx";

export const Route = createFileRoute("/_app/finanzamt")({
  // Datum in Deutschland, nicht UTC; kommt beim ersten Aufruf mit den Loader-Daten vom Server
  loader: async () => ({ ...(await getFinanzamt()), today: today() }),
  head: () => ({ meta: [{ title: "Finanzamt · Haben" }], links: [{ rel: "stylesheet", href: styles }] }),
  component: FinanzamtPage,
});

type Tab = Topic | "bankverbindung";
const TAB_LABEL = { vorauszahlung: "Vorauszahlungen herabsetzen", nachricht: "Freie Nachricht", bankverbindung: "Bankverbindung ändern" } as const;
function FinanzamtPage() {
  const data = Route.useLoaderData();
  const basis = data.basis;
  const tabs = basis ? (["vorauszahlung", "nachricht", "bankverbindung"] as const) : (["nachricht", "bankverbindung"] as const);
  const [tab, setTab] = useState<Tab>(tabs[0]);
  const hinweis = vorauszahlungHinweis(data.keineVorauszahlungen);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/finanzamt")}</div>
          <h1>Finanzamt</h1>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Hier schreibst du dem Finanzamt über ELSTER und holst Bescheide aus dem Postfach.
      </p>

      {data.mode === "simuliert" && <EricHinweis />}
      {/* Die Bankverbindung braucht andere Angaben (keine Anschrift); ihr Reiter nennt sie selbst */}
      {data.issues.length > 0 && tab !== "bankverbindung" && (
        <div className="banner" role="status">
          <Icon name="alert" />
          <span>
            <FirmendatenFehlen saetze={data.issues} />
          </span>
        </div>
      )}

      <Postfach data={data} />

      <h2 style={{ margin: "24px 0 12px" }}>An das Finanzamt schreiben</h2>
      <Optionsfelder label="Art der Nachricht" options={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))} value={tab} onChange={setTab} />

      {tab === "vorauszahlung" && basis && (
        <>
          {hinweis && (
            <div className="banner" role="status">
              <Icon name="alert" />
              <span>{hinweis}</span>
            </div>
          )}
          <PrepaymentForm key="v" data={data} basis={basis} />
        </>
      )}
      {tab === "nachricht" && <MessageForm key="n" data={data} />}
      {tab === "bankverbindung" && <BankChangeForm data={data} />}

      <History data={data} />
    </>
  );
}
