import { tabTitel } from "../../../lib/tab-titel.ts";
import { formatEuro, isZmJahr, parseZmKey, periodKey, periodLabel, type VatPeriod, ZM_ART_LABEL, zmEuro } from "@haben/core";
import { Link, createFileRoute, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ElsterSubmit } from "../../../components/ElsterSubmit.tsx";
import { ERST_KLAEREN, UebermittlungKlaeren } from "../../../components/UebermittlungKlaeren.tsx";
import { type HistoryEntry, HistoryList, outcomeError, outcomeStatus, outcomeTicket } from "../../../components/HistoryList.tsx";
import { Trait } from "../../../components/Status.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { EricHinweis } from "../../../components/EricHinweis.tsx";
import { ELSTER_KIND_LABEL, elsterNotice, type ElsterKind } from "../../../lib/elster.ts";
import { formatDate, formatLongDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getZm, submitZmMeldung } from "../../../server/functions/zm.ts";
import { ZmVermerkAbschnitt } from "../../../components/umsatzsteuer/ZmAbgabeVermerken.tsx";
import { ZmBestaetigung } from "../../../components/umsatzsteuer/ZmBestaetigung.tsx";
import { ZeitraumAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../../lib/jahre.ts";
import { useElsterAuftrag } from "../../../lib/use-elster-auftrag.ts";

export const Route = createFileRoute("/_app/umsatzsteuer/zm/$quartal")({
  loader: ({ params }) => {
    const period = parseZmKey(params.quartal);
    if (!period) throw notFound();
    return getZm({ data: period });
  },
  head: ({ loaderData }) => ({ meta: [{ title: tabTitel(`Zusammenfassende Meldung ${loaderData ? periodLabel(loaderData.period) : ""}`) }] }),
  component: ZmPage,
});

type Data = Awaited<ReturnType<typeof getZm>>;
type Zeile = Data["zeilen"][number];

/**
 * Pfeil zum Meldezeitraum daneben, etwa „Vorquartal 4. Quartal 2025“ oder „Vorjahr 2025“; null jenseits der gültigen Jahre.
 * Von einem Quartal, das nicht einzeln gemeldet wird, führt er zu dessen eigenem „Kalenderjahr 2025“.
 */
function nachbarPfeil(gezeigt: VatPeriod, ziel: VatPeriod, richtung: "Vor" | "Folge") {
  if (ziel.year < ERSTES_JAHR || ziel.year > LETZTES_JAHR) return null;
  const label = !isZmJahr(ziel) ? `${richtung}quartal ${periodLabel(ziel)}` : ziel.year === gezeigt.year ? periodLabel(ziel) : `${richtung}jahr ${ziel.year}`;
  return { label, link: { to: "/umsatzsteuer/zm/$quartal" as const, params: { quartal: periodKey(ziel) } } };
}

/**
 * Quartal oder, bei jährlicher Meldung, Kalenderjahr im Seitenkopf; die Pfeile blättern um einen Meldezeitraum, die Seite entsteht
 * beim Wechsel neu, Auswahl und Pfeil behalten den Fokus
 */
function ZeitraumImKopf({ data, zeitraeume }: { data: Data; zeitraeume: VatPeriod[] }) {
  const navigate = useNavigate();
  return (
    <Zeitraumwahl
      label="Zeitraum wählen"
      fokus="zm-quartal"
      zurueck={nachbarPfeil(data.period, data.zurueck, "Vor")}
      vor={nachbarPfeil(data.period, data.vor, "Folge")}
    >
      <ZeitraumAuswahl
        // Ein Name für Quartal und Jahr: Unter ihm behält die Auswahl den Fokus, wenn die Seite dazwischen wechselt
        label="Zeitraum"
        wert={periodKey(data.period)}
        optionen={zeitraeume.map((option) => ({ value: periodKey(option), label: periodLabel(option) }))}
        onWahl={(quartal) => void navigate({ to: "/umsatzsteuer/zm/$quartal", params: { quartal } })}
      />
    </Zeitraumwahl>
  );
}

/** Zusammenfassende Meldung eines Quartals oder Kalenderjahres (§ 18a UStG): Zeilen aus den Rechnungen, Vorprüfung, Übermittlung und Verlauf */
function ZmPage() {
  const data = Route.useLoaderData();
  const key = periodKey(data.period);
  const options = data.zeitraeume.some((z) => periodKey(z) === key) ? data.zeitraeume : [...data.zeitraeume, data.period];

  const jahr = isZmJahr(data.period);
  const falscherZeitraum = data.issues.some((issue) => issue.zeitraum);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Umsatzsteuer › Zusammenfassende Meldung</div>
          <h1>{periodLabel(data.period)}</h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf data={data} zeitraeume={options} />
        </div>
      </div>

      {data.mode === "simuliert" && <EricHinweis empfaenger="Bundeszentralamt für Steuern" />}
      {data.issues.map((issue) => (
        <div key={issue.text} className={`banner ${issue.tone === "info" ? "banner-info" : ""}`} role="status">
          <Icon name={issue.tone === "info" ? "info" : "alert"} />
          <span>
            {issue.text}
            {issue.tone === "error" && issue.text.includes("Firmendaten") && (
              <>
                {" "}
                <Link to="/einstellungen" search={{ bereich: "firma" }}>
                  In den Einstellungen ergänzen
                </Link>
              </>
            )}
            {issue.zeitraum && (
              <>
                {" "}
                <Link to="/umsatzsteuer/zm/$quartal" params={{ quartal: periodKey(issue.zeitraum) }}>
                  Zur Meldung {periodLabel(issue.zeitraum)}
                </Link>
              </>
            )}
          </span>
        </div>
      ))}

      <div className="grid-main">
        <section className="card" aria-labelledby="zm-zeilen-heading">
          <h2 id="zm-zeilen-heading">Meldezeilen</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Sonstige Leistungen an Unternehmer im EU-Ausland (Reverse Charge, § 3a Abs. 2 UStG) und innergemeinschaftliche Lieferungen, je USt-IdNr. des Kunden
            und Umsatzart in vollen Euro.{!falscherZeitraum && ` Fällig am ${formatLongDate(data.frist)}.`}
            {data.kz21 !== null &&
              ` ${jahr ? "Sonstige Leistungen in der gesendeten Umsatzsteuererklärung" : "Kz 21 der gesendeten Voranmeldungen"}: ${formatEuro(data.kz21)}.`}
            {data.kz41 !== null && data.kz41 !== 0 && ` ${jahr ? "Lieferungen" : "Kz 41"}: ${formatEuro(data.kz41)}.`}
          </p>
          {data.zeilen.length === 0 ? (
            <p style={{ margin: 0 }}>Keine Umsätze im {jahr ? "Kalenderjahr" : "Quartal"}; ohne Umsätze ist keine Meldung abzugeben.</p>
          ) : (
            <ZeilenTable zeilen={data.zeilen} caption={`Meldezeilen ${periodLabel(data.period)}`} />
          )}
          {data.quellen.length > 0 && (
            // Offen, nicht eingeklappt (#355): Die Rechnungen braucht der Abgleich mit den Meldezeilen
            <>
              <h3 id="zm-rechnungen-heading" className="zm-rechnungen-titel">
                Rechnungen dazu <span className="small muted">({data.quellen.length})</span>
              </h3>
              <table aria-labelledby="zm-rechnungen-heading">
                <thead>
                  <tr>
                    <th>Datum</th>
                    <th>Rechnung</th>
                    <th>USt-IdNr.</th>
                    <th className="num">Netto</th>
                  </tr>
                </thead>
                <tbody>
                  {data.quellen.map((q, i) => (
                    <tr key={`${q.invoiceId}-${i}`}>
                      <td className="date">{formatDate(q.date)}</td>
                      <td>
                        <Link to="/rechnungen/$id" params={{ id: q.invoiceId }}>
                          {q.type === "ausbuchung" ? "Ausbuchung zu " : ""}
                          {q.number} · {q.customer}
                        </Link>
                      </td>
                      <td>{q.ustId || "fehlt"}</td>
                      <td className="num">{formatEuro(q.base)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {data.bestaetigung.moeglich && data.zeilen.length > 0 && <ZmBestaetigung period={data.period} offen={data.bestaetigung.offen} />}
        </section>
        <ZmSenden data={data} />
      </div>
    </>
  );
}

function ZeilenTable({ zeilen, caption }: { zeilen: readonly Zeile[]; caption: string }) {
  return (
    <table>
      <caption className="visually-hidden">{caption}</caption>
      <thead>
        <tr>
          <th>USt-IdNr.</th>
          <th>Art</th>
          <th className="num">Betrag</th>
        </tr>
      </thead>
      <tbody>
        {zeilen.map((z) => (
          <tr key={`${z.art}-${z.ustId}`}>
            <td>{z.ustId}</td>
            <td>{ZM_ART_LABEL[z.art]}</td>
            <td className="num">{zmEuro(z.betrag).toLocaleString("de-DE")} €</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ZmSenden({ data }: { data: Data }) {
  const router = useRouter();
  const submit = useServerFn(submitZmMeldung);
  const abwarten = useElsterAuftrag();
  const action = useAction();
  const { naechste } = data;
  const fehler = data.issues.some((i) => i.tone === "error");
  const nichtsZuSenden = naechste.zeilen.length === 0;
  // Gemeldet wird ein anderer Zeitraum; der Hinweis oben führt hin, hier gibt es nichts zu senden oder zu vermerken
  const falscherZeitraum = data.issues.some((issue) => issue.zeitraum);

  const onSubmit = (kind: ElsterKind, pin?: string) =>
    action.run(async () => {
      const result = await abwarten(submit({ data: { period: data.period, kind, pin } }));
      await router.invalidate();
      action.setNotice(elsterNotice(kind, result, naechste.berichtigt ? "Berichtigung an das BZSt übermittelt." : "Meldung an das BZSt übermittelt."));
    });

  return (
    <div className="stack">
      <UebermittlungKlaeren unklar={data.unklar} beim="beim Bundeszentralamt für Steuern" />
      {data.sent && (
        <section className="card" aria-labelledby="zm-status-heading">
          <h2 id="zm-status-heading">{data.vermerk && data.submissions.every((s) => s.kind !== "send" || !s.ok) ? "Abgegeben" : "Übermittelt"}</h2>
          <p className="small" style={{ margin: 0 }}>
            {nichtsZuSenden
              ? "Die Meldung ist beim BZSt und stimmt mit den Rechnungen überein. Ändert sich etwas, sendest du hier eine Berichtigung."
              : `Seit der Abgabe haben sich Zeilen geändert. Berichtige die Meldung innerhalb eines Monats (§ 18a Abs. 10 UStG); gesendet werden nur diese Zeilen, eine entfallene mit 0 €.${data.vermerk && !isZmJahr(data.period) ? " Hast du monatlich gemeldet, berichtige die Monatsmeldung dort, wo du sie abgegeben hast: Haben berichtigt nur das Quartal." : ""}`}
          </p>
          {!nichtsZuSenden && <ZeilenTable zeilen={naechste.zeilen} caption="Zeilen der Berichtigung" />}
        </section>
      )}
      {!falscherZeitraum && !(data.sent && nichtsZuSenden) && data.zeilen.length + naechste.zeilen.length > 0 && (
        <ElsterSubmit
          setup={data}
          title={naechste.berichtigt ? "Berichtigung an das BZSt" : "Meldung an das BZSt"}
          ready={!fehler && !nichtsZuSenden}
          busy={action.busy}
          notice={action.notice}
          lockedHint={data.unklar ? ERST_KLAEREN : undefined}
          bestaetigung={{
            titel: `${naechste.berichtigt ? "Berichtigung" : "Meldung"} an das BZSt verbindlich senden?`,
            text: `Die ${naechste.berichtigt ? "Berichtigung" : "Meldung"} geht an das Bundeszentralamt für Steuern und lässt sich danach nur noch berichtigen.`,
            fakten: [
              { label: "Meldung", value: "Zusammenfassende Meldung" },
              { label: "Zeitraum", value: periodLabel(data.period) },
            ],
          }}
          footer="Zusammenfassende Meldung (Datenart ZMDO) über ERiC. Das Übertragungsprotokoll wird als PDF abgelegt."
          onSubmit={onSubmit}
        />
      )}
      {!falscherZeitraum && !data.sent && !data.unklar && data.zeilen.length > 0 && (
        <ZmVermerkAbschnitt period={data.period} zeilen={data.zeilen} gesperrt={fehler || !data.herstellerIdConfigured} />
      )}
      {(data.submissions.length > 0 || data.vermerk) && (
        <section className="card" aria-labelledby="zm-verlauf-heading">
          <h2 id="zm-verlauf-heading">Verlauf</h2>
          <HistoryList entries={zmHistory(data)} />
        </section>
      )}
    </div>
  );
}

const zeilenZahl = (n: number) => `${n} ${n === 1 ? "Zeile" : "Zeilen"}`;

/** Ein Vermerk der Abgabe außerhalb von Haben zuerst (wie in der Voranmeldung, bleibt beim Kürzen sichtbar), danach jeder Versuch über ERiC */
function zmHistory(data: Data): HistoryEntry[] {
  const submissions = data.submissions.map(
    (entry): HistoryEntry => ({
      id: entry.id,
      title: `${ELSTER_KIND_LABEL[entry.kind]}${entry.berichtigt ? " (Berichtigung)" : ""}`,
      facts: [zeilenZahl(entry.zeilen.length), outcomeTicket(entry)],
      error: outcomeError(entry),
      protocolHref: entry.hasPdf ? `/api/protokoll/${entry.id}` : undefined,
      status: outcomeStatus(entry.ok, entry.createdAt),
    }),
  );
  if (!data.vermerk) return submissions;
  const vermerk: HistoryEntry = {
    id: data.vermerk.id,
    title: (
      <>
        Abgabe vermerkt <Trait>außerhalb von Haben</Trait>
      </>
    ),
    facts: [zeilenZahl(data.vermerk.zeilen.length), `Kennung ${data.vermerk.kennung}`],
    protocolHref: `/api/protokoll/${data.vermerk.id}`,
    status: { label: "Abgegeben", tone: "ok", detail: formatDate(data.vermerk.filedOn) },
  };
  return [vermerk, ...submissions];
}
