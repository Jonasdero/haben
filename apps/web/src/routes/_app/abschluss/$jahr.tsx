import { tabTitel } from "../../../lib/tab-titel.ts";
import { Gesellschafterbeschluss } from "../../../components/abschluss/Gesellschafterbeschluss.tsx";
import { Link, createFileRoute, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { EinzelabschlussAblauf } from "../../../components/abschluss/EinzelabschlussAblauf.tsx";
import { AbschlussAblauf } from "../../../components/abschluss/AbschlussAblauf.tsx";
import { BilanzGuv } from "../../../components/BilanzGuv.tsx";
import { Ebilanz } from "../../../components/Ebilanz.tsx";
import { EricHinweis } from "../../../components/EricHinweis.tsx";
import { Hinterlegung } from "../../../components/Hinterlegung.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { KapgSteuern } from "../../../components/KapgSteuern.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Restlaufzeiten } from "../../../components/Restlaufzeiten.tsx";
import { formatDateTime } from "../../../lib/format.ts";
import { ABSCHLUSS_NICHT_BESTAETIGT } from "../../../lib/jahresabschluss.ts";
import { useAction } from "../../../lib/use-action.ts";
import { closeYearFn, getJahresabschluss } from "../../../server/functions/abschluss.ts";
import styles from "../../../styles/auswertungen.css?url";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { jahrSchritt, jahrText, laufendesJahr, naheJahre, stichtagText } from "../../../lib/jahre.ts";

export const Route = createFileRoute("/_app/abschluss/$jahr")({
  loader: ({ params }) => {
    const year = Number(params.jahr);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw notFound();
    return getJahresabschluss({ data: year });
  },
  head: ({ loaderData, match }) => ({
    meta: [{ title: tabTitel(`Jahresabschluss ${loaderData ? jahrText(loaderData.year, match.context.wirtschaftsjahrBeginn) : ""}`) }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: AbschlussPage,
});

type Data = Awaited<ReturnType<typeof getJahresabschluss>>;
type Kapitalgesellschaft = Extract<Data, { bilanzierend: true }>;

function AbschlussPage() {
  const data = Route.useLoaderData();
  const { wirtschaftsjahrBeginn } = Route.useRouteContext();
  const navigate = useNavigate();
  const zurueck = jahrSchritt(data.year, -1, wirtschaftsjahrBeginn);
  const vor = jahrSchritt(data.year, 1, wirtschaftsjahrBeginn);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Jahresabschluss</div>
          <h1>Geschäftsjahr {jahrText(data.year, wirtschaftsjahrBeginn)}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl
            label="Jahr wählen"
            fokus="abschluss-jahr"
            zurueck={zurueck ? { label: zurueck.label, link: { to: "/abschluss/$jahr", params: { jahr: String(zurueck.jahr) } } } : null}
            vor={vor ? { label: vor.label, link: { to: "/abschluss/$jahr", params: { jahr: String(vor.jahr) } } } : null}
          >
            <JahrAuswahl
              jahr={data.year}
              jahre={naheJahre(data.year, laufendesJahr(wirtschaftsjahrBeginn))}
              beginnMonat={wirtschaftsjahrBeginn}
              onWahl={(jahr) => void navigate({ to: "/abschluss/$jahr", params: { jahr: String(jahr) } })}
            />
          </Zeitraumwahl>
        </div>
      </div>
      {data.bilanzierend ? (
        <Report data={data} />
      ) : (
        <p className="muted" style={{ maxWidth: 760 }}>
          Für dieses Jahr gilt die EÜR. Du findest sie unter <Link to="/jahreserklaerung">Jahreserklärung</Link>.
        </p>
      )}
    </>
  );
}

function Report({ data }: { data: Kapitalgesellschaft }) {
  const { wirtschaftsjahrBeginn } = Route.useRouteContext();
  const { report } = data;
  const blocking = data.issues.filter((i) => i.tone === "fehler");

  return (
    <div className="stack" style={{ gap: 24 }}>
      {data.kapitalgesellschaft ? <AbschlussAblauf data={data} /> : <EinzelabschlussAblauf data={data} />}
      <div className="banner banner-info" role="note">
        <Icon name="info" />
        <span>
          {data.kapitalgesellschaft
            ? "Entwurf für die Steuerberatung: Bilanz und GuV einer Kleinstkapitalgesellschaft (§ 267a HGB)"
            : "Entwurf für die Steuerberatung: Bilanz und GuV des Einzelunternehmens"}{" "}
          aus den Buchungen, die Posten nach dem DATEV-Kontenrahmen. Rückstellungen, Abgrenzungen und Steuern bucht ihr vorher als manuelle Buchung; die
          Bewertung bleibt Sache der Steuerberatung.
        </span>
      </div>

      {data.issues.length > 0 && (
        <section className="card" aria-labelledby="issues-heading">
          <h2 id="issues-heading" style={{ marginTop: 0 }}>
            Offene Punkte
          </h2>
          <ul className="stack" style={{ margin: 0, gap: 4 }}>
            {data.issues.map((i) => (
              <li key={i.text}>
                {i.tone === "fehler" ? "Vor dem Abschluss: " : ""}
                {i.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      <BilanzGuv
        year={data.year}
        report={report}
        names={data.names}
        kontoLinks
        vermerke={data.vermerke}
        stichtag={stichtagText(data.year, wirtschaftsjahrBeginn)}
        jahrName={jahrText(data.year, wirtschaftsjahrBeginn)}
      />

      {data.restlaufzeiten && <Restlaufzeiten year={data.year} jahrName={jahrText(data.year, wirtschaftsjahrBeginn)} data={data.restlaufzeiten} />}

      {data.steuern && (
        <KapgSteuern year={data.year} data={data.steuern} closed={Boolean(data.status)} stichtag={stichtagText(data.year, wirtschaftsjahrBeginn)} />
      )}

      <JahrAbschliessen data={data} />

      {data.beschluss && (
        <Gesellschafterbeschluss
          key={data.year}
          year={data.year}
          stichtag={data.stichtag}
          stand={data.beschluss}
          report={report}
          kontenrahmen={data.kontenrahmen}
          blockiert={
            !data.status
              ? "Schließe das Jahr nach der fachlichen Prüfung zuerst ab. Danach lässt sich die Beschlussvorlage erstellen."
              : !data.status.intact
                ? ABSCHLUSS_NICHT_BESTAETIGT
                : blocking.length
                  ? "Die offenen Abschlussfehler sind zuerst zu klären."
                  : null
          }
        />
      )}

      {data.ebilanz && data.elster.mode === "simuliert" && <EricHinweis />}
      {data.ebilanz && <Ebilanz year={data.year} stichtag={data.stichtag} ebilanz={data.ebilanz} setup={data.elster} closed={Boolean(data.status)} />}

      {data.hinterlegung && <Hinterlegung year={data.year} stichtag={data.stichtag} stand={data.hinterlegung} closed={Boolean(data.status)} />}
    </div>
  );
}

function JahrAbschliessen({ data }: { data: Kapitalgesellschaft }) {
  const router = useRouter();
  const close = useServerFn(closeYearFn);
  const { busy, notice, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const blocking = data.issues.filter((i) => i.tone === "fehler");
  const { wirtschaftsjahrBeginn } = Route.useRouteContext();
  const jahrName = jahrText(data.year, wirtschaftsjahrBeginn);
  return (
    <section className="card" aria-labelledby="close-heading">
      <h2 id="close-heading" style={{ marginTop: 0 }}>
        Jahr abschließen
      </h2>
      {data.status ? (
        <p style={{ margin: 0 }}>
          Abgeschlossen am {formatDateTime(data.status.closedAt)} mit {data.status.entries} Buchungen.{" "}
          {data.status.intact ? "Die Buchungen sind seitdem unverändert." : <strong>{ABSCHLUSS_NICHT_BESTAETIGT} Prüfe das Änderungsprotokoll.</strong>}
        </p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0, maxWidth: 760 }}>
            Danach nimmt das Jahr keine Buchung mehr an, auch keine Korrektur; das lässt sich nicht rückgängig machen. Haben hält Zahl und Prüfwert der
            Buchungen fest und zeigt hier, ob sie unverändert sind. Schließe erst ab, wenn die Steuerberatung den Abschluss freigegeben hat.
          </p>
          <button type="button" className="btn btn-primary" disabled={busy || blocking.length > 0} onClick={() => setConfirming(true)}>
            {jahrName} abschließen
          </button>
          <ConfirmDialog
            open={confirming}
            title={`Jahr ${jahrName} endgültig abschließen?`}
            confirmLabel={`${jahrName} abschließen`}
            danger
            acknowledge="Mir ist klar, dass das Jahr danach nicht mehr änderbar ist."
            onConfirm={() =>
              void run(async () => {
                await close({ data: { year: data.year } });
                await router.invalidate();
              }, `Das Jahr ${jahrName} ist abgeschlossen.`)
            }
            onClose={() => setConfirming(false)}
          >
            <p>Danach nimmt das Jahr keine Buchung mehr an, auch keine Korrektur; das lässt sich nicht rückgängig machen.</p>
          </ConfirmDialog>
        </>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}
