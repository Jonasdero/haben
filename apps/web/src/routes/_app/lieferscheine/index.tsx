import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod/mini";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { textInAdresse } from "../../../lib/text-in-adresse.ts";
import { BillingStatus } from "../../../components/QuoteStatus.tsx";
import { EntwurfLoeschenDialog, entwurfLoeschenPunkt, useEntwurfLoeschen, ZeilenAktionen } from "../../../components/ZeilenAktionen.tsx";
import { LieferscheineAbrechnenKnopf } from "../../../components/LieferscheineAbrechnen.tsx";
import { formatDate } from "../../../lib/format.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getDeliveryNoteList, newFreeDeliveryNote, removeDeliveryNote } from "../../../server/functions/delivery-notes.ts";
import aktionenStyles from "../../../styles/zeilen-aktionen.css?url";

export const Route = createFileRoute("/_app/lieferscheine/")({
  validateSearch: z.object({
    suche: z.optional(textInAdresse(z.string())),
    seite: z.optional(z.int().check(z.minimum(1), z.maximum(10_000_000))),
  }),
  loaderDeps: ({ search }) => ({ suche: search.suche?.trim().slice(0, 100) || undefined, seite: search.seite }),
  loader: ({ deps }) => getDeliveryNoteList({ data: { search: deps.suche, page: deps.seite } }),
  head: () => ({ meta: [{ title: tabTitel("Lieferscheine") }], links: [{ rel: "stylesheet", href: aktionenStyles }] }),
  component: DeliveryNotesPage,
});

/** Alle Lieferscheine (#2927); „Neuer Lieferschein“ legt einen freien Entwurf ohne Auftragsbestätigung an (#390) */
function DeliveryNotesPage() {
  const { data, total, unfilteredTotal: alle, limit, offset } = Route.useLoaderData();
  const { suche, seite = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  // Gesucht wird mit dem gekürzten Text, nicht mit dem rohen aus der Adresse
  const { suche: gesucht } = Route.useLoaderDeps();
  // Gesucht wird auf dem Server; die Adresse bekommt den Text nach einer kurzen Pause, eine neue Suche beginnt auf Seite 1
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: { suche }, replace: true, resetScroll: false }), "suche", 100);
  const neu = useServerFn(newFreeDeliveryNote);
  const deleteNote = useServerFn(removeDeliveryNote);
  const { busy, notice, run } = useAction();
  const onNeu = () =>
    run(async () => {
      const draft = await neu();
      await navigate({ to: "/lieferscheine/$id", params: { id: draft.id } });
    });
  const loeschen = useEntwurfLoeschen((id) => deleteNote({ data: id }), run);
  const neuKnopf = (
    <button type="button" className="btn btn-primary" onClick={() => void onNeu()} disabled={busy}>
      Neuer Lieferschein
    </button>
  );
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/lieferscheine")}</div>
          <h1>Lieferscheine</h1>
        </div>
        <div className="actions">
          {alle > 0 && <LieferscheineAbrechnenKnopf />}
          {neuKnopf}
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {alle > 0 && (
        <FilterLeiste label="Lieferscheine filtern" zaehler={zaehlerText(total, alle, ["Lieferschein", "Lieferscheine", "Lieferscheinen"])}>
          <FilterSuche label="Lieferscheine durchsuchen" placeholder="Suchen: Nummer, Kunde oder Bezug" value={query} maxLength={100} onChange={setQuery} />
        </FilterLeiste>
      )}
      <section className="card" aria-label="Liste der Lieferscheine">
        {alle === 0 ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Hier stehen deine Lieferscheine. Einen Lieferschein zu einer Auftragsbestätigung oder Rechnung legst du dort an, einen ohne Bezug hier, etwa für
              ein Leihgerät.
            </p>
            <div style={{ alignSelf: "flex-start" }}>{neuKnopf}</div>
          </>
        ) : total === 0 && gesucht ? (
          <p className="muted" style={{ margin: 0 }}>
            Kein Lieferschein passt zu „{gesucht}“.{" "}
            <Link
              to="/lieferscheine"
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
              <div>Lieferdatum</div>
              <div>Bezug</div>
              <div>Status</div>
            </div>
            {data.map((row) => (
              <div key={row.id} className="doc-wrap">
                <Link to="/lieferscheine/$id" params={{ id: row.id }} className="table-row invoice-cols">
                  <div className="mono small">{row.number ?? "–"}</div>
                  <div>
                    {row.customer || <span className="muted">Ohne Empfänger</span>}
                    {!row.number && row.replacesNumber && (
                      <span className="small muted" style={{ display: "block" }}>
                        Korrektur zu {row.replacesNumber}
                      </span>
                    )}
                  </div>
                  <div className="muted small">{formatDate(row.deliveryDate)}</div>
                  <div className="mono small muted">{row.confirmationNumber ?? row.invoiceNumber ?? "–"}</div>
                  <div>
                    <BillingStatus cancelled={row.cancelled !== null} replaced={row.replacedBy !== null} final={row.status === "final"} />
                  </div>
                </Link>
                <ZeilenAktionen
                  name={`${row.number ?? "Entwurf"}, ${row.customer || "Ohne Empfänger"}`}
                  pdfUrl={row.status === "final" ? `/api/dokument/lieferschein/${row.id}` : undefined}
                  teilen={row.status === "final" ? [`/api/dokument/lieferschein/${row.id}`] : undefined}
                  items={[
                    {
                      key: "open",
                      label: row.status === "final" ? "Öffnen" : "Entwurf öffnen",
                      icon: "delivery-note",
                      href: `/lieferscheine/${row.id}`,
                    },
                    ...(row.status === "draft" ? [entwurfLoeschenPunkt(() => loeschen.fragen({ id: row.id }))] : []),
                  ]}
                />
              </div>
            ))}
          </div>
        )}
        {(offset > 0 || offset + limit < total) && (
          <nav className="actions" aria-label="Seiten der Lieferscheine">
            {seite > 1 && (
              <Link className="btn" to="/lieferscheine" search={{ suche, seite: seite - 1 }}>
                Vorherige Seite
              </Link>
            )}
            {offset + limit < total && (
              <Link className="btn" to="/lieferscheine" search={{ suche, seite: seite + 1 }}>
                Nächste Seite
              </Link>
            )}
          </nav>
        )}
      </section>
      <EntwurfLoeschenDialog loeschen={loeschen}>Der Entwurf verschwindet, eine Nummer ist noch nicht vergeben.</EntwurfLoeschenDialog>
    </>
  );
}
