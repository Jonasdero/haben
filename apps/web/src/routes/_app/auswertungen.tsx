import { currentYear, formatEuro, isKapitalgesellschaft, vorjahresStand } from "@haben/core";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { formatDate } from "../../lib/format.ts";
import { getKostenstellenBericht, getReports } from "../../server/functions/reports.ts";
import styles from "../../styles/auswertungen.css?url";
import { JahrAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { Gesamtumsatz } from "../../components/Gesamtumsatz.tsx";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../lib/jahre.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { StandHinweis, StandSchalter } from "../../components/StandSchalter.tsx";
import { AdvanceOpenTables, OpenTable } from "./-auswertungen-offen.tsx";
import { ergebnisSatz } from "./-auswertungen-satz.ts";
import { EuerCard, MonatsTabelle, MonthlyChart } from "./-auswertungen-teile.tsx";
import { KostenstellenAnsicht } from "./-auswertungen-kostenstellen.tsx";

export const Route = createFileRoute("/_app/auswertungen")({
  // `stichtag` ist der Schalter „Heute“ / „31.12.“ über den offenen Posten (#1110); er steht in der Adresse,
  // damit ein Link auf den Abschlussstand weitergabefähig ist und die Ansicht ohne JavaScript bedienbar bleibt
  validateSearch: z.object({
    jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
    stichtag: z.optional(z.literal("31.12.")),
    kostenstellen: z.optional(z.literal("ja")),
    monat: z.optional(z.int().check(z.minimum(1), z.maximum(12))),
    kost: z.optional(z.string().check(z.maxLength(36))),
    seite: z.optional(z.int().check(z.minimum(1), z.maximum(100_000))),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const year = deps.jahr ?? currentYear();
    if (deps.kostenstellen) {
      const data = await getKostenstellenBericht({ data: { year, monat: deps.monat, kost: deps.kost, seite: deps.seite ?? 1 } });
      return { kostenstellen: data, bericht: null };
    }
    return { kostenstellen: null, bericht: await getReports({ data: { year, stichtag: deps.stichtag } }) };
  },
  head: () => ({ meta: [{ title: "Auswertungen · Haben" }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ReportsPage,
});

function ReportsPage() {
  const { bericht, kostenstellen } = Route.useLoaderData();
  const { jahr, monat, kost, seite } = Route.useSearch();
  if (kostenstellen) return <KostenstellenAnsicht data={kostenstellen} jahr={jahr ?? currentYear()} monat={monat} kost={kost} seite={seite ?? 1} />;
  return bericht && <BerichtSeite bericht={bericht} />;
}

function BerichtSeite({ bericht }: { bericht: Awaited<ReturnType<typeof getReports>> }) {
  const { euer, open, years, stand, stichtag, versteuerung, gesamtumsatz } = bericht;
  // GmbH und UG bilanzieren (§ 238 HGB): Die Zahlen nach Zahlung sind dort keine EÜR, den Gewinn zeigt der Jahresabschluss
  const { rechtsform, user } = Route.useRouteContext();
  const inhaber = user.role === "inhaber";
  const gesellschaft = isKapitalgesellschaft(rechtsform);
  const year = euer.year;
  const heute = currentYear();
  const navigate = useNavigate();
  // Der Schalter gilt nur für ein vergangenes Jahr: Im laufenden Jahr sind „heute“ und „31.12.“ dasselbe
  const stichtagMoeglich = year < heute;
  // Ein Wechsel des Jahres nimmt den Stichtag mit, damit die Ansicht durchgehend denselben Tag zeigt (#1110)
  const jahrLink = (y: number) => (stichtag && y < heute ? { jahr: y, stichtag } : { jahr: y });
  const netIn = euer.monthly.einnahmen.reduce((s, v) => s + v, 0);
  const netOut = euer.monthly.ausgaben.reduce((s, v) => s + v, 0);
  const receivables = [...open.receivables, ...open.unbilledReceivables].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.number.localeCompare(b.number));
  const overdueCount = receivables.filter((r) => r.daysOverdue > 0).length;
  const yearOptions = [...new Set([...years, year, currentYear()])].sort((a, b) => b - a);
  // Was vor dem gewählten Jahr entstanden und noch offen ist (#1110), für Forderungen und Verbindlichkeiten getrennt
  const vorjahr = { forderungen: vorjahresStand(receivables, year), verbindlichkeiten: vorjahresStand(open.payables, year) };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auswertungen", inhaber)}</div>
          <h1>Auswertungen {year}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl
            label="Jahr wählen"
            zurueck={year > ERSTES_JAHR ? { label: `Vorjahr ${year - 1}`, link: { to: "/auswertungen", search: jahrLink(year - 1) } } : null}
            vor={year < LETZTES_JAHR ? { label: `Folgejahr ${year + 1}`, link: { to: "/auswertungen", search: jahrLink(year + 1) } } : null}
          >
            <JahrAuswahl jahr={year} jahre={yearOptions} onWahl={(y) => void navigate({ to: "/auswertungen", search: jahrLink(y) })} />
          </Zeitraumwahl>
          {stichtagMoeglich && <StandSchalter year={year} stichtag={stichtag} />}
          {/* Die anderen Ansichten der Auswertungen stehen als verbundene Gruppe, nicht gleichrangig neben der Zeitraumgruppe (#2276) */}
          <div className="segmented ansichten" role="group" aria-label="Weitere Auswertungen">
            <Link className="btn" to="/auswertungen/bwa" search={{ jahr: year }}>
              BWA
            </Link>
            <Link className="btn" to="/auswertungen" search={{ jahr: year, kostenstellen: "ja" }}>
              Kostenstellen
            </Link>
            <Link className="btn" to="/auswertungen/kunden" search={{ jahr: year }}>
              Kunden
            </Link>
            <Link className="btn" to="/auswertungen/liquiditaet">
              Liquidität
            </Link>
          </div>
          {!gesellschaft && (
            <a className="btn btn-primary" href={`/api/auswertungen/${year}`} download>
              EÜR als CSV
            </a>
          )}
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        {gesellschaft ? "Einnahmen und Ausgaben nach Zufluss und Abfluss." : "Einnahmen-Überschuss-Rechnung (EÜR) nach Zufluss und Abfluss."}
      </p>

      {stichtag && <StandHinweis year={year} />}

      <p className="ergebnis-satz">
        {ergebnisSatz({
          jahr: year,
          aktuellesJahr: heute,
          gewinn: euer.gewinn,
          totalEinnahmen: euer.totalEinnahmen,
          totalAusgaben: euer.totalAusgaben,
          gesellschaft,
        })}
      </p>

      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Einnahmen {year} (netto)</div>
          <div className="kpi-value">{formatEuro(netIn)}</div>
          <div className="small muted">ohne Umsatzsteuer</div>
        </div>
        <div className="card">
          <div className="kpi-label">Ausgaben {year} (netto)</div>
          <div className="kpi-value">{formatEuro(netOut)}</div>
          <div className="small muted">ohne Vorsteuer und Umsatzsteuer</div>
        </div>
        {/* Der Gewinn rechnet brutto, die Karten daneben zeigen netto: Die Zeile unter dem Gewinn nennt die Summen, aus denen er sich ergibt */}
        <div className="card">
          <div className="kpi-label">
            {gesellschaft ? (euer.gewinn >= 0 ? "Überschuss" : "Fehlbetrag") : euer.gewinn >= 0 ? "Gewinn" : "Verlust"} {year}
          </div>
          <div className="kpi-value">{formatEuro(euer.gewinn)}</div>
          <div className="small muted">
            {gesellschaft ? (
              <>
                Brutto: <span className="amount">{formatEuro(euer.totalEinnahmen)}</span> Einnahmen minus{" "}
                <span className="amount">{formatEuro(euer.totalAusgaben)}</span> Ausgaben; den Gewinn zeigt der{" "}
                {inhaber ? <Link to="/abschluss">Jahresabschluss</Link> : "Jahresabschluss"}
              </>
            ) : (
              <>
                Brutto: <span className="amount">{formatEuro(euer.totalEinnahmen)}</span> Einnahmen minus{" "}
                <span className="amount">{formatEuro(euer.totalAusgaben)}</span> Ausgaben (EÜR)
              </>
            )}
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">Offene Forderungen</div>
          <div className="kpi-value">{formatEuro(open.receivablesTotal)}</div>
          <div className="small" style={{ color: overdueCount ? "var(--warn-ink)" : "var(--muted)" }}>
            {receivables.length} Posten
            {overdueCount ? ` · ${overdueCount} überfällig` : ""} · Stand {formatDate(stand)}
          </div>
        </div>
      </div>

      {gesamtumsatz && <Gesamtumsatz key={gesamtumsatz.year} result={gesamtumsatz} />}

      <section className="card" aria-labelledby="monthly-heading">
        <div className="chart-head">
          <div>
            <h2 id="monthly-heading">Einnahmen und Ausgaben je Monat</h2>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              Netto nach Zahlungsdatum, ohne Umsatzsteuer, Vorsteuer und Zahlungen an das Finanzamt
            </p>
          </div>
          <ul className="chart-legend" aria-label="Legende">
            <li>
              <span className="swatch swatch-in" aria-hidden="true" />
              Einnahmen
            </li>
            <li>
              <span className="swatch swatch-out" aria-hidden="true" />
              Ausgaben
            </li>
          </ul>
        </div>
        <MonthlyChart year={year} einnahmen={euer.monthly.einnahmen} ausgaben={euer.monthly.ausgaben} />
        <MonatsTabelle year={year} monthly={euer.monthly} />
      </section>

      {!gesellschaft && <EuerCard euer={euer} versteuerung={versteuerung} />}

      <OpenTable
        id="receivables"
        title="Offene Forderungen"
        empty="Keine offenen Rechnungen."
        partyLabel="Kunde"
        items={receivables}
        total={open.receivablesTotal}
        overdue={open.receivablesOverdue}
        kind="invoice"
        jahr={year}
        vorjahr={vorjahr.forderungen}
        hint={open.unbilledReceivables.length ? "„Ersatzrechnung offen“: Die Leistung ist erbracht; die Nummer öffnet den bisherigen Schlussbeleg." : undefined}
      />
      <AdvanceOpenTables open={open} />
      <OpenTable
        id="payables"
        title="Offene Verbindlichkeiten"
        empty="Keine offenen Belege."
        partyLabel="Lieferant"
        items={open.payables}
        total={open.payablesTotal}
        overdue={open.payablesOverdue}
        kind="document"
        jahr={year}
        vorjahr={vorjahr.verbindlichkeiten}
      />
      <OpenTable
        id="umsatzsteuer"
        title="Umsatzsteuer gegenüber dem Finanzamt"
        empty="Keine offene Zahllast oder Erstattung aus abgegebenen Voranmeldungen."
        partyLabel="Gegenüber"
        items={open.vat}
        total={open.vatTotal}
        overdue={open.vatOverdue}
        kind="ustva"
      />
    </>
  );
}
