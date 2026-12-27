import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import type { CompanyField } from "../lib/company-fields.ts";
import { ELSTER_KIND_LABEL, elsterNotice } from "../lib/elster.ts";
import { useAction } from "../lib/use-action.ts";
import { submitEbilanzFn } from "../server/functions/abschluss.ts";
import type { UnklareUebermittlung } from "../server/modules/elster/index.ts";
import { ElsterSubmit, type ElsterSetup } from "./ElsterSubmit.tsx";
import { ERST_KLAEREN, UebermittlungKlaeren } from "./UebermittlungKlaeren.tsx";
import { HistoryList, outcomeError, outcomeStatus, outcomeTicket } from "./HistoryList.tsx";
import { AbschlussVermerk, type AbschlussVermerkStand } from "./abschluss/AbschlussVermerk.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { useElsterAuftrag } from "../lib/use-elster-auftrag.ts";

interface EbilanzEntry {
  id: string;
  /** Art des Versuchs mit dem Etikett aus ELSTER_KIND_LABEL; der Verlauf der E-Bilanz zeigt Prüfung, Test und Sendung */
  kind: keyof typeof ELSTER_KIND_LABEL;
  ok: boolean;
  code: number;
  message: string;
  transferTicket: string | null;
  hasPdf: boolean;
  createdAt: Date;
}

export interface EbilanzData {
  /** HGB-Taxonomie des Wirtschaftsjahres, 6.9 oder 6.10 */
  taxonomie: string;
  issues: { tone: "fehler" | "hinweis"; text: string; companyData?: true; feld?: CompanyField }[];
  history: EbilanzEntry[];
  sent: EbilanzEntry | null;
  iabBerichtigung?: boolean;
  /** Außerhalb von Haben übermittelt (#2174), sonst null */
  vermerk: AbschlussVermerkStand | null;
}

/**
 * E-Bilanz (§ 5b EStG) auf der Abschluss-Seite: offene Punkte, Prüfen und Senden über ERiC, Verlauf. Daneben „Schon anders
 * übermittelt?“ für die E-Bilanz der Steuerberatung (#2174); ist sie vermerkt, fehlt das Senden.
 */
export function Ebilanz({
  year,
  stichtag,
  ebilanz,
  setup,
  closed,
}: {
  year: number;
  stichtag: string;
  ebilanz: EbilanzData;
  setup: ElsterSetup & { unklar: UnklareUebermittlung | null };
  closed: boolean;
}) {
  const router = useRouter();
  const submit = useServerFn(submitEbilanzFn);
  const abwarten = useElsterAuftrag();
  const { busy, notice, setNotice, run } = useAction();
  const blocking = ebilanz.issues.some((i) => i.tone === "fehler");
  const lockedHint = setup.unklar
    ? ERST_KLAEREN
    : ebilanz.sent && !ebilanz.iabBerichtigung
      ? "Schon übermittelt. Eine berichtigte E-Bilanz geht über die Steuerberatung oder das ELSTER-Portal."
      : closed
        ? undefined
        : `Echt senden lässt sich die E-Bilanz erst, wenn ${year} abgeschlossen ist.`;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 24, alignItems: "start" }}>
      <section className="card" aria-labelledby="ebilanz-heading">
        <h2 id="ebilanz-heading" style={{ marginTop: 0 }}>
          E-Bilanz {year}
        </h2>
        <p className="small muted" style={{ marginTop: 0, maxWidth: 760 }}>
          Bilanz und GuV als Steuerbilanz in der HGB-Taxonomie {ebilanz.taxonomie} an das Finanzamt (§ 5b EStG), mit Anlagenspiegel, Betriebsvermögensvergleich
          und dem Kontennachweis: jedes Konto mit Saldo auf seiner Position. Die Positionen kommen aus den Konten; was Haben nicht zuordnen kann, steht unten.
          Eine Überleitung von der Handels- zur Steuerbilanz rechnet Haben nicht: Gesendet wird, was gebucht ist. Nur die Anlagen gehen mit ihren steuerlichen
          Werten hinein, also mit Investitionsabzugsbetrag und Sonder-AfA nach § 7g EStG aus dem steuerlichen Abschreibungsplan.
        </p>
        {ebilanz.issues.length > 0 && (
          <ul className="stack" style={{ gap: 4 }} aria-label="Offene Punkte der E-Bilanz">
            {ebilanz.issues.map((i) => (
              <li key={i.text}>
                {i.text}
                {i.companyData && (
                  <>
                    {" "}
                    <Link to="/einstellungen" search={{ bereich: "firma", ...(i.feld && { feld: i.feld }) }}>
                      Zu den Firmendaten
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {ebilanz.history.length > 0 && <Verlauf history={ebilanz.history} />}
      </section>
      <div className="stack">
        <UebermittlungKlaeren unklar={setup.unklar} />
        {!ebilanz.vermerk && (
          <ElsterSubmit
            setup={setup}
            title={ebilanz.iabBerichtigung ? "E-Bilanz berichtigen" : "E-Bilanz übermitteln"}
            ready={!blocking}
            busy={busy}
            notice={notice}
            lockedHint={lockedHint}
            bestaetigung={{
              titel: ebilanz.iabBerichtigung ? `Berichtigte E-Bilanz ${year} verbindlich senden?` : `E-Bilanz ${year} verbindlich senden?`,
              text: `Die E-Bilanz ${year} geht verbindlich an das Finanzamt.`,
              fakten: [
                { label: "Meldung", value: "E-Bilanz" },
                { label: "Zeitraum", value: String(year) },
              ],
            }}
            footer="„Nur prüfen“ lässt ERiC die E-Bilanz gegen die Taxonomie und die Plausibilitätsregeln prüfen, ohne zu senden. Die PIN wird nicht gespeichert."
            onSubmit={(kind, pin) =>
              run(async () => {
                const result = await abwarten(submit({ data: { year, kind, pin, berichtigung: ebilanz.iabBerichtigung } }));
                setNotice(elsterNotice(kind, result, "Übermittelt."));
                await router.invalidate();
              })
            }
          />
        )}
        {!ebilanz.sent && !setup.unklar && (
          <EbilanzVermerk year={year} stichtag={stichtag} vermerk={ebilanz.vermerk} closed={closed} offenAnfangs={!setup.herstellerIdConfigured} />
        )}
      </div>
    </div>
  );
}

/**
 * Außerhalb von Haben übermittelt: vermerkt als Karte, sonst zugeklappt „Schon anders übermittelt?“ wie der Abgabevermerk der
 * Jahreserklärungen. Ohne eigene Hersteller-ID kann Haben nicht senden; dann steht der Abschnitt anfangs offen (DESIGN.md).
 */
function EbilanzVermerk({
  year,
  stichtag,
  vermerk,
  closed,
  offenAnfangs,
}: {
  year: number;
  stichtag: string;
  vermerk: AbschlussVermerkStand | null;
  closed: boolean;
  offenAnfangs: boolean;
}) {
  // Nach dem Zurücknehmen steht die Meldung im Abschnitt, zugeklappt sähe sie niemand: Mit Vermerk ist er schon offen
  const [offen, setOffen] = useState(offenAnfangs || vermerk !== null);
  const aktion = useAction();
  const karte = (
    // Benannt nach der Überschrift: Ein Name mit „E-Bilanz <Jahr>“ träfe auch die Suche nach dem Abschnitt der E-Bilanz
    <section className="card" aria-labelledby="ebilanz-vermerk-heading">
      <h3 id="ebilanz-vermerk-heading" style={{ margin: 0 }}>
        Außerhalb von Haben übermittelt
      </h3>
      {!vermerk && (
        <p className="small muted" style={{ margin: 0 }}>
          Hat die Steuerberatung die E-Bilanz {year} übermittelt, etwa über DATEV, hältst du das hier mit dem Tag fest. Die Frist ist damit erledigt, und der
          Ablauf geht weiter zum Hinterlegen.
        </p>
      )}
      {closed || vermerk ? (
        <AbschlussVermerk art="ebilanz" year={year} stichtag={stichtag} vermerk={vermerk} aktion={aktion} />
      ) : (
        <p className="small" style={{ margin: 0 }}>
          Vermerken geht erst, wenn {year} abgeschlossen ist.
        </p>
      )}
    </section>
  );
  if (vermerk) return karte;
  return (
    <EinklappAbschnitt
      id="ebilanz-vermerk"
      titel="Schon anders übermittelt?"
      kurz="Übermittlung außerhalb von Haben vermerken"
      offen={offen}
      onOffen={setOffen}
    >
      {karte}
    </EinklappAbschnitt>
  );
}

/** Jeder Versuch mit Art, Ergebnis, Zeit und Ticket, das Protokoll unter der Art */
function Verlauf({ history }: { history: EbilanzEntry[] }) {
  return (
    <HistoryList
      label="Verlauf der E-Bilanz"
      entries={history.map((entry) => ({
        id: entry.id,
        title: ELSTER_KIND_LABEL[entry.kind],
        facts: [outcomeTicket(entry)],
        error: outcomeError(entry),
        protocolHref: entry.hasPdf ? `/api/protokoll/${entry.id}` : undefined,
        status: outcomeStatus(entry.ok, entry.createdAt),
      }))}
    />
  );
}
