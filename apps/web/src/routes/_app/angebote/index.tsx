import { tabTitel } from "../../../lib/tab-titel.ts";
import { formatCurrency, inCentRange } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { z } from "zod/mini";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { textInAdresse } from "../../../lib/text-in-adresse.ts";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { QuoteStatus } from "../../../components/QuoteStatus.tsx";
import { Status } from "../../../components/Status.tsx";
import type { ActionMenuItem } from "../../../components/MoreActionsMenu.tsx";
import { EntwurfLoeschenDialog, entwurfLoeschenPunkt, useEntwurfLoeschen, ZeilenAktionen } from "../../../components/ZeilenAktionen.tsx";
import { ORDER_STATUSES } from "../../../lib/auftraege.ts";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useTextTreffer } from "../../../lib/use-text-treffer.ts";
import { parseSuchbetrag, suchbetragPasst } from "../../../lib/suchbetrag.ts";
import { copyQuoteFn, getQuoteTextHits, getQuotes, removeQuoteDraft } from "../../../server/functions/quotes.ts";
import aktionenStyles from "../../../styles/zeilen-aktionen.css?url";
import { Icon } from "../../../components/Icon.tsx";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";

export const Route = createFileRoute("/_app/angebote/")({
  validateSearch: z.object({ suche: z.optional(textInAdresse(z.string())) }),
  loader: () => getQuotes(),
  head: () => ({ meta: [{ title: tabTitel("Angebote") }], links: [{ rel: "stylesheet", href: aktionenStyles }] }),
  component: QuotesPage,
});

const ladeTextTreffer = (suche: string) => getQuoteTextHits({ data: { suche } });

/** Menü ⋯ eines eigenen Angebots: Öffnen, Kopieren und beim Entwurf „Entwurf löschen“ */
function angebotMenue(quote: { id: string; number: string | null }, duplizieren: () => void, loeschen: () => void): ActionMenuItem[] {
  return [
    { key: "open", label: quote.number ? "Öffnen" : "Entwurf öffnen", icon: "quote", href: `/angebote/${quote.id}` },
    { key: "duplicate", label: "Kopieren", icon: "plus", onSelect: duplizieren },
    ...(quote.number ? [] : [entwurfLoeschenPunkt(loeschen)]),
  ];
}

function QuotesPage() {
  const quotes = Route.useLoaderData();
  const { suche } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: { suche }, replace: true, resetScroll: false }));
  const copyQuote = useServerFn(copyQuoteFn);
  const deleteQuote = useServerFn(removeQuoteDraft);
  const { busy, notice, run } = useAction();
  const onDuplicate = (id: string) =>
    void run(async () => {
      const draft = await copyQuote({ data: id });
      await navigate({ to: "/angebote/$id", params: { id: draft.id } });
    });
  const loeschen = useEntwurfLoeschen((id) => deleteQuote({ data: id }), run);
  const needle = query.trim().toLowerCase();
  const range = parseSuchbetrag(query);
  // Positionen, Einleitung und Hinweis durchsucht der Server (#2075)
  const nachText = useTextTreffer(query, ladeTextTreffer, quotes);
  const shown = needle
    ? quotes.filter(
        (quote) =>
          nachText.has(quote.id) ||
          (range !== null && (quote.imported ? quote.currency === "EUR" && inCentRange(range, quote.gross) : suchbetragPasst(range, quote))) ||
          [quote.number, quote.customer, quote.imported ? null : quote.contactName].some((v) => v?.toLowerCase().includes(needle)),
      )
    : quotes;
  const offen = quotes.flatMap((q) => (!q.imported && q.listStatus === "offen" ? [q] : []));
  // Je Währung eine Summe, ohne Umrechnung: Ein Angebot in CHF zählt nicht in die Euro-Summe (#2063)
  const offenSummen = [...new Set(offen.map((q) => q.currency))].sort().map((currency) =>
    formatCurrency(
      offen.filter((q) => q.currency === currency).reduce((summe, q) => summe + q.net, 0),
      currency,
    ),
  );
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/angebote")}</div>
          <h1>Angebote</h1>
        </div>
        <div className="actions">
          <Link to="/angebote/neu" className="btn btn-primary">
            Neues Angebot
          </Link>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Angebote schreibst du vor der Rechnung; nimmt der Kunde an, wird daraus mit einem Klick eine Rechnung.
      </p>
      {offen.length > 0 && (
        <p className="muted" style={{ marginTop: 0 }}>
          {offen.length} {offen.length === 1 ? "Angebot wartet" : "Angebote warten"} auf Antwort, zusammen {offenSummen.join(" und ")} netto.
        </p>
      )}
      {quotes.length > 0 && (
        <FilterLeiste label="Angebote filtern" zaehler={zaehlerText(shown.length, quotes.length, ["Angebot", "Angebote", "Angeboten"])}>
          <FilterSuche label="Angebote durchsuchen" placeholder="Suchen: Nummer, Kunde oder Text" value={query} onChange={setQuery} />
        </FilterLeiste>
      )}
      <NoticeBanner notice={notice} />
      <section className="card" aria-label="Angebotsliste">
        {quotes.length === 0 && !query ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Hier stehen die Angebote, die du an Kunden schreibst.
            </p>
            <Link to="/angebote/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
              Neues Angebot
            </Link>
          </>
        ) : shown.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Kein Angebot passt zu „{query}“.{" "}
            <Link
              to="/angebote"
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
              <div>Gültig bis</div>
              <div className="num">Brutto</div>
              <div>Status</div>
            </div>
            {shown.map((quote) =>
              quote.imported ? (
                <Link key={`import:${quote.id}`} to="/archiv/auftrag/$id" params={{ id: quote.id }} className="table-row invoice-cols">
                  <div className="small">
                    <div className="mono">{quote.number || "–"}</div>
                    <div className="muted">{formatDate(quote.issueDate)}</div>
                  </div>
                  <div>{quote.customer || "–"}</div>
                  <div className="muted small">{quote.validUntil ? formatDate(quote.validUntil) : "–"}</div>
                  <div className="num">{quote.gross === null ? "–" : formatCurrency(quote.gross, quote.currency)}</div>
                  <div>
                    <Status detail="Importiert">{ORDER_STATUSES[quote.status] ?? quote.status}</Status>
                  </div>
                </Link>
              ) : (
                <div key={quote.id} className="doc-wrap">
                  <Link to="/angebote/$id" params={{ id: quote.id }} className="table-row invoice-cols">
                    <div className="mono small">{quote.number ?? "–"}</div>
                    <div>{quote.customer}</div>
                    <div className="muted small">{formatDate(quote.validUntil)}</div>
                    <div className="num">{formatCurrency(quote.gross, quote.currency)}</div>
                    <div>
                      <QuoteStatus quote={quote} />
                      {quote.mailed && (
                        <span className="small muted mail-mark" title="per E-Mail versendet">
                          <Icon name="mail" size={14} />
                          <span className="visually-hidden"> per E-Mail versendet</span>
                        </span>
                      )}
                    </div>
                  </Link>
                  <ZeilenAktionen
                    name={`${quote.number ?? "Entwurf"}, ${quote.customer}`}
                    pdfUrl={quote.number ? `/api/angebot/${quote.id}` : `/api/entwurf/angebot/${quote.id}`}
                    teilen={quote.number ? [`/api/angebot/${quote.id}`] : undefined}
                    busy={busy}
                    items={angebotMenue(
                      quote,
                      () => onDuplicate(quote.id),
                      () => loeschen.fragen({ id: quote.id, kunde: quote.customer }),
                    )}
                  />
                </div>
              ),
            )}
          </div>
        )}
      </section>
      <EntwurfLoeschenDialog loeschen={loeschen}>
        Der Entwurf{loeschen.entwurf?.kunde ? ` für ${loeschen.entwurf.kunde}` : ""} wird endgültig entfernt. Das lässt sich nicht rückgängig machen.
      </EntwurfLoeschenDialog>
    </>
  );
}
