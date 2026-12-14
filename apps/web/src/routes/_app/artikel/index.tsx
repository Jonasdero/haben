import { formatEuro } from "@haben/core";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { errorMessage } from "../../../lib/format.ts";
import { ArticleForm } from "../../../components/ArticleForm.tsx";
import { FormattedText } from "../../../components/FormattedText.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import type { Notice } from "../../../lib/use-action.ts";
import { archiveArticle, getArticleCustomers, getArticles } from "../../../server/functions/articles.ts";
import { getUnits } from "../../../server/functions/units.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { neuParam, useNeuAusAdresse } from "../../../lib/use-neu-aus-adresse.ts";
import { FilterLeiste, FilterSuche, textInAdresse, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { z } from "zod/mini";

export const Route = createFileRoute("/_app/artikel/")({
  // neu=1: „Neuer Artikel“ aus der Schnellsuche (#1052)
  validateSearch: z.object({ neu: neuParam, bearbeiten: z.optional(z.uuid()), archiv: z.optional(z.boolean()), suche: z.optional(textInAdresse(z.string())) }),
  loader: async () => {
    const [articles, units, customers] = await Promise.all([getArticles(), getUnits(), getArticleCustomers()]);
    return { articles, customers, units: units.filter((unit) => !unit.archivedAt).map((unit) => unit.label) };
  },
  head: () => ({ meta: [{ title: "Artikel · Haben" }] }),
  component: ArticlesPage,
});

type Article = Awaited<ReturnType<typeof getArticles>>[number];

function ArticlesPage() {
  const { articles, customers, units } = Route.useLoaderData();
  const router = useRouter();
  const archive = useServerFn(archiveArticle);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const { archiv: showArchived = false, suche, bearbeiten } = Route.useSearch();
  const editing = articles.find((a) => a.id === bearbeiten) ?? null;
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: (prev) => ({ ...prev, suche }), replace: true, resetScroll: false }));
  const needle = query.trim().toLowerCase();
  const shown = articles.filter(
    (a) =>
      Boolean(a.archivedAt) === showArchived && (!needle || [a.description, a.number, a.detail, a.note].some((text) => text?.toLowerCase().includes(needle))),
  );

  async function toggleArchive(article: Article) {
    try {
      await archive({ data: { id: article.id, archived: !article.archivedAt } });
      await router.invalidate();
      setNotice({ tone: "ok", text: article.archivedAt ? "Artikel wieder aktiv." : "Artikel archiviert." });
    } catch (e) {
      setNotice({ tone: "danger", text: errorMessage(e) });
    }
  }

  const formOpen = creating || editing !== null;
  const neu = () => {
    setCreating(true);
    setNotice(null);
  };
  useNeuAusAdresse(neu, formOpen);
  const newButton = (
    <button type="button" className="btn btn-primary" onClick={neu}>
      Neuer Artikel
    </button>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/artikel")}</div>
          <h1>Artikel und Leistungen</h1>
        </div>
        {!formOpen && (
          <div className="actions">
            <Link to="/csv-import" search={{ art: "artikel" }} className="btn">
              CSV importieren
            </Link>
            {newButton}
          </div>
        )}
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Stundensätze, Tagessätze oder Pauschalen legst du einmal an und suchst sie im Editor in der Beschreibung einer Position oder unter „Aus dem Katalog
        einfügen“. Änderungen wirken nur auf neue Positionen.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        {formOpen && (
          <ArticleForm
            key={editing?.id ?? "neu"}
            units={units}
            article={editing}
            customers={customers}
            onDone={(n) => {
              if (bearbeiten) void navigate({ search: (prev) => ({ ...prev, bearbeiten: undefined }), replace: true });
              setCreating(false);
              setNotice(n);
            }}
          />
        )}
        <NoticeBanner notice={notice} />
        {articles.length > 0 && (
          <FilterLeiste label="Artikel filtern" zaehler={zaehlerText(shown.length, articles.length, ["Artikel", "Artikel", "Artikeln"])}>
            <FilterSuche label="Artikel durchsuchen" placeholder="Suchen: Bezeichnung, Nummer oder Text" value={query} onChange={setQuery} />
            <nav className="chip-row" aria-label="Archivstatus">
              {[false, true].map((archiv) => (
                <Link
                  key={String(archiv)}
                  to="/artikel"
                  search={{ bearbeiten, archiv: archiv || undefined, suche: query || undefined }}
                  activeOptions={{ explicitUndefined: true }}
                  className={archiv === showArchived ? "chip active" : "chip"}
                  aria-current={archiv === showArchived ? "page" : undefined}
                >
                  {archiv ? "Archiviert" : "Aktiv"}
                </Link>
              ))}
            </nav>
          </FilterLeiste>
        )}
        <section className="card" aria-label="Artikelliste">
          {shown.length === 0 ? (
            <>
              <p className="muted" style={{ margin: 0 }}>
                {needle
                  ? "Keine passenden Artikel."
                  : showArchived
                    ? "Keine archivierten Artikel."
                    : "Hier stehen deine Artikel; neue entstehen auch beim Speichern einer Position im Rechnungseditor."}
                {(needle || showArchived) && (
                  <>
                    {" "}
                    <Link
                      to="/artikel"
                      search={{ bearbeiten }}
                      onClick={(event) => {
                        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setQuery("");
                      }}
                    >
                      Filter zurücksetzen
                    </Link>
                  </>
                )}
              </p>
              {!needle && !showArchived && !formOpen && <div style={{ alignSelf: "flex-start" }}>{newButton}</div>}
            </>
          ) : (
            <ArtikelTabelle
              articles={shown}
              onEdit={(a) => {
                setCreating(false);
                void navigate({ search: (prev) => ({ ...prev, bearbeiten: a.id }) });
              }}
              onToggleArchive={toggleArchive}
            />
          )}
        </section>
      </div>
    </>
  );
}

function ArtikelTabelle({
  articles,
  onEdit,
  onToggleArchive,
}: {
  articles: Article[];
  onEdit: (article: Article) => void;
  onToggleArchive: (article: Article) => Promise<void>;
}) {
  return (
    <div className="table">
      <div className="table-row head article-cols">
        <div>Bezeichnung</div>
        <div className="num">Preis</div>
        <div>USt</div>
        <div />
      </div>
      {articles.map((a) => (
        <div key={a.id} className="table-row article-cols">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{a.description}</div>
            {a.detail && (
              <div className="small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                <FormattedText text={a.detail} />
              </div>
            )}
            {(a.number || a.note) && (
              <div className="small muted">
                {a.number && <span className="mono">{a.number}</span>}
                {a.number && a.note ? " · " : ""}
                {a.note}
              </div>
            )}
          </div>
          <div className="num">
            {formatEuro(a.unitPrice)}
            {a.priceIncludesTax ? " brutto" : ""} je {a.unit}
          </div>
          <div className="small muted">{a.taxRate / 100} %</div>
          <div className="actions" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
            {!a.archivedAt && (
              <button type="button" className="btn btn-sm" onClick={() => onEdit(a)} aria-label={`${a.description} bearbeiten`}>
                Bearbeiten
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => void onToggleArchive(a)}>
              {a.archivedAt ? "Wiederherstellen" : "Archivieren"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
