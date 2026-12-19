import { tabTitel } from "../../lib/tab-titel.ts";
import { isKapitalgesellschaft } from "@haben/core";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { getAusschuettungen } from "../../server/functions/ausschuettung.ts";
import styles from "../../styles/auswertungen.css?url";
import { EricHinweis } from "../../components/EricHinweis.tsx";
import { JahrAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { jahrSchritt, jahrText, laufendesJahr, naheJahre } from "../../lib/jahre.ts";
import { NeueAusschuettung } from "./-ausschuettungen-neu.tsx";
import { AusschuettungCard } from "./-ausschuettungen-teile.tsx";
import { menueGruppe } from "../../lib/menue-gruppe.ts";

export const Route = createFileRoute("/_app/ausschuettungen")({
  validateSearch: z.object({ jahr: z.number().int().min(2000).max(2100).optional() }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr }),
  loader: ({ deps, context }) => getAusschuettungen({ data: deps.jahr ?? laufendesJahr(context.wirtschaftsjahrBeginn) }),
  head: () => ({ meta: [{ title: tabTitel("Ausschüttungen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: AusschuettungenPage,
});

function AusschuettungenPage() {
  const data = Route.useLoaderData();
  const { wirtschaftsjahrBeginn } = Route.useRouteContext();
  const navigate = useNavigate();
  const zurueck = jahrSchritt(data.year, -1, wirtschaftsjahrBeginn);
  const vor = jahrSchritt(data.year, 1, wirtschaftsjahrBeginn);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/ausschuettungen")}</div>
          <h1>Ausschüttungen {jahrText(data.year, wirtschaftsjahrBeginn)}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl
            label="Jahr wählen"
            zurueck={zurueck ? { label: zurueck.label, link: { to: "/ausschuettungen", search: { jahr: zurueck.jahr } } } : null}
            vor={vor ? { label: vor.label, link: { to: "/ausschuettungen", search: { jahr: vor.jahr } } } : null}
          >
            <JahrAuswahl
              jahr={data.year}
              jahre={naheJahre(data.year, laufendesJahr(wirtschaftsjahrBeginn))}
              beginnMonat={wirtschaftsjahrBeginn}
              onWahl={(jahr) => void navigate({ to: "/ausschuettungen", search: { jahr } })}
            />
          </Zeitraumwahl>
        </div>
      </div>
      {isKapitalgesellschaft(data.rechtsform) ? (
        <div className="stack" style={{ gap: 24 }}>
          {data.mode === "simuliert" && <EricHinweis />}
          <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
            Eine GmbH oder UG schüttet ihren Gewinn mit einem Gewinnverwendungsbeschluss aus. Haben bucht ihn, behält Kapitalertragsteuer, Soli und
            Kirchensteuer je Gesellschafter ein und meldet sie über ELSTER an. Gesellschafter, Anteile und Kirchensteuerabzugsmerkmale stehen unter{" "}
            <Link to="/jahreserklaerung">Jahreserklärung › Angaben zu den Erklärungen</Link>.
          </p>
          <NeueAusschuettung />
          {data.ausschuettungen.length === 0 ? (
            <p className="muted" style={{ maxWidth: 760 }}>
              Noch keine Ausschüttung, die in {jahrText(data.year, wirtschaftsjahrBeginn)} bei den Gesellschaftern ankommt (steuerlich: Zufluss); erfasse sie
              oben unter „Gewinnverwendungsbeschluss buchen“. Beispiel: Beschluss am 30.06.{data.year} über 20.000 € aus dem Gewinn{" "}
              {jahrText(data.year - 1, wirtschaftsjahrBeginn)}; ohne Auszahlungstag im Beschluss gilt steuerlich der 01.07.{data.year} als Zufluss (§ 44 Abs. 2
              Satz 2 EStG).
            </p>
          ) : (
            data.ausschuettungen.map((a) => <AusschuettungCard key={a.id} data={data} a={a} />)
          )}
        </div>
      ) : (
        <p className="muted" style={{ maxWidth: 760 }}>
          Gewinnausschüttungen gibt es für GmbH und UG. Im Einzelunternehmen entnimmst du Gewinn als Privatentnahme.
        </p>
      )}
    </>
  );
}
