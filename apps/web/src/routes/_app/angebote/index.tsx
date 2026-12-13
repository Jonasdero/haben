import { formatCurrency, inCentRange, parseEuroSearchRange } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";

import { z } from "zod/mini";
import { FilterLeiste, FilterSuche, textInAdresse, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { QuoteStatus } from "../../../components/QuoteStatus.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useTextTreffer } from "../../../lib/use-text-treffer.ts";
import { getQuoteTextHits, getQuotes } from "../../../server/functions/quotes.ts";
import { Icon } from "../../../components/Icon.tsx";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";

export const Route = createFileRoute("/_app/angebote/")({
  validateSearch: z.object({ suche: z.optional(textInAdresse(z.string())) }),
  loader: () => getQuotes(),
  head: () => ({ meta: [{ title: "Angebote · Haben" }] }),
  component: QuotesPage,
});

const ladeTextTreffer = (suche: string) => getQuoteTextHits({ data: { suche } });

function QuotesPage() {
  const quotes = Route.useLoaderData();
  const { suche } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: { suche }, replace: true, resetScroll: false }));
  const needle = query.trim().toLowerCase();
  const range = parseEuroSearchRange(query);
  // Positionen, Einleitung und Hinweis durchsucht der Server (#2075)
  const nachText = useTextTreffer(query, ladeTextTreffer, quotes);
  const shown = needle
    ? quotes.filter(
        (quote) =>
          nachText.has(quote.id) ||
          (range !== null && inCentRange(range, quote.gross)) ||
          [quote.number, quote.customer, quote.contactName].some((v) => v?.toLowerCase().includes(needle)),
      )
    : quotes;
  const offen = quotes.filter((q) => q.listStatus === "offen");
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
            {shown.map((quote) => (
              <Link key={quote.id} to="/angebote/$id" params={{ id: quote.id }} className="table-row invoice-cols">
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
            ))}
          </div>
        )}
      </section>
    </>
  );
}
