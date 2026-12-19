import { tabTitel } from "../../../lib/tab-titel.ts";
import { formatCurrency } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { z } from "zod/mini";
import { FilterLeiste, FilterSuche, textInAdresse, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { ZeilenAktionen } from "../../../components/ZeilenAktionen.tsx";
import { formatDate } from "../../../lib/format.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { getOrderConfirmations } from "../../../server/functions/order-confirmations.ts";
import aktionenStyles from "../../../styles/zeilen-aktionen.css?url";

export const Route = createFileRoute("/_app/auftragsbestaetigungen/")({
  validateSearch: z.object({
    suche: z.optional(textInAdresse(z.string())),
    seite: z.optional(z.int().check(z.minimum(1), z.maximum(10_000_000))),
  }),
  loaderDeps: ({ search }) => ({ suche: search.suche?.trim().slice(0, 100) || undefined, seite: search.seite }),
  loader: ({ deps }) => getOrderConfirmations({ data: { search: deps.suche, page: deps.seite } }),
  head: () => ({ meta: [{ title: tabTitel("Auftragsbestätigungen") }], links: [{ rel: "stylesheet", href: aktionenStyles }] }),
  component: OrderConfirmationsPage,
});

function OrderConfirmationsPage() {
  const { data, total, alle, limit, offset } = Route.useLoaderData();
  const { suche, seite = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  // Gesucht wird mit dem gekürzten Text, nicht mit dem rohen aus der Adresse
  const { suche: gesucht } = Route.useLoaderDeps();
  // Gesucht wird auf dem Server; die Adresse bekommt den Text nach einer kurzen Pause, eine neue Suche beginnt auf Seite 1
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: { suche }, replace: true, resetScroll: false }), "suche", 100);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auftragsbestaetigungen")}</div>
          <h1>Auftragsbestätigungen</h1>
        </div>
        <div className="actions">
          <Link to="/auftragsbestaetigungen/neu" className="btn btn-primary">
            Neue Auftragsbestätigung
          </Link>
        </div>
      </div>
      {alle > 0 && (
        <FilterLeiste
          label="Auftragsbestätigungen filtern"
          zaehler={zaehlerText(total, alle, ["Auftragsbestätigung", "Auftragsbestätigungen", "Auftragsbestätigungen"])}
        >
          <FilterSuche
            label="Auftragsbestätigungen durchsuchen"
            placeholder="Suchen: Nummer, Kunde oder externe Referenz"
            value={query}
            maxLength={100}
            onChange={setQuery}
          />
        </FilterLeiste>
      )}
      <section className="card" aria-label="Liste der Auftragsbestätigungen">
        {alle === 0 ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Hier stehen die Auftragsbestätigungen, die du an Kunden schreibst, direkt oder zu einem angenommenen Angebot.
            </p>
            <Link to="/auftragsbestaetigungen/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
              Neue Auftragsbestätigung
            </Link>
          </>
        ) : total === 0 && gesucht ? (
          <p className="muted" style={{ margin: 0 }}>
            Keine Auftragsbestätigung passt zu „{gesucht}“.{" "}
            <Link
              to="/auftragsbestaetigungen"
              onClick={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setQuery("");
              }}
            >
              Filter zurücksetzen
            </Link>
          </p>
        ) : (
          <div className="table">
            <div className="table-row head invoice-cols">
              <div>Nummer</div>
              <div>Kunde</div>
              <div>Datum</div>
              <div className="num">Brutto</div>
              <div>Externe Referenz</div>
            </div>
            {data.map((row) => (
              <div key={row.id} className="doc-wrap">
                <Link to="/auftragsbestaetigungen/$id" params={{ id: row.id }} className="table-row invoice-cols">
                  <div className="mono small">{row.number}</div>
                  <div>{row.customer}</div>
                  <div className="muted small">{formatDate(row.issueDate)}</div>
                  <div className="num">{formatCurrency(row.gross, row.currency)}</div>
                  <div className="muted small">{row.externalSource && `${row.externalSource} · ${row.externalId}`}</div>
                </Link>
                <ZeilenAktionen
                  name={`${row.number}, ${row.customer}`}
                  pdfUrl={`/api/auftragsbestaetigung/${row.id}`}
                  items={[{ key: "open", label: "Öffnen", icon: "order-confirmation", href: `/auftragsbestaetigungen/${row.id}` }]}
                />
              </div>
            ))}
          </div>
        )}
        {(offset > 0 || offset + limit < total) && (
          <nav className="actions" aria-label="Seiten der Auftragsbestätigungen">
            {seite > 1 && (
              <Link className="btn" to="/auftragsbestaetigungen" search={{ suche, seite: seite - 1 }}>
                Vorherige Seite
              </Link>
            )}
            {offset + limit < total && (
              <Link className="btn" to="/auftragsbestaetigungen" search={{ suche, seite: seite + 1 }}>
                Nächste Seite
              </Link>
            )}
          </nav>
        )}
      </section>
    </>
  );
}
