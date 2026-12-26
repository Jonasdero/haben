import { tabTitel } from "../../lib/tab-titel.ts";
import { formatDuration } from "@haben/core";
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { textfilterWechsel } from "../../components/ListenFilter.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Abrechnen } from "../../components/ServiceBillingOverview.tsx";
import { AlleWaehlen, LeistungsFilter, LeistungsKopf, LeistungsSumme, LeistungsZeile, useAbrechnenAuswahl } from "../../components/ServiceEntryList.tsx";
import { ServiceEntryForm, type ServiceEntryRow } from "../../components/ServiceEntryForm.tsx";
import { serviceEntryDay } from "../../lib/zeiteintrag.ts";
import { errorMessage } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import type { Notice } from "../../lib/use-action.ts";
import { useBereichAktiv } from "../../lib/use-bereich.ts";
import { getServiceEntries, removeServiceEntry } from "../../server/functions/leistungen.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { neuParam, useNeuAusAdresse } from "../../lib/use-neu-aus-adresse.ts";
import { useVertrieb } from "../../lib/use-rolle.tsx";

const searchSchema = z.object({
  kunde: z.uuid().optional(),
  artikel: z.uuid().optional(),
  von: z.iso.date().optional(),
  bis: z.iso.date().optional(),
  stand: z.enum(["offen", "abgerechnet", "nicht-abrechenbar"]).optional(),
  projekt: z.union([z.string(), z.number()]).transform(String).pipe(z.string().max(200)).optional(),
  taetigkeit: z.union([z.string(), z.number()]).transform(String).pipe(z.string().max(200)).optional(),
  /** „Neuer Zeiteintrag“ aus der Schnellsuche (#1052) */
  neu: neuParam,
});

type Search = z.infer<typeof searchSchema>;

export const Route = createFileRoute("/_app/leistungen")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({
    kunde: search.kunde,
    artikel: search.artikel,
    von: search.von,
    bis: search.bis,
    stand: search.stand,
    projekt: search.projekt,
    taetigkeit: search.taetigkeit,
  }),
  loader: ({ deps }) =>
    getServiceEntries({
      data: {
        contactId: deps.kunde,
        articleId: deps.artikel,
        from: deps.von,
        to: deps.bis,
        status: deps.stand,
        project: deps.projekt,
        description: deps.taetigkeit,
      },
    }),
  head: () => ({ meta: [{ title: tabTitel("Zeiteinträge") }] }),
  component: ServiceEntriesPage,
});

function ServiceEntriesPage() {
  const { entries, customers, articles } = Route.useLoaderData();
  const heute = useHeute();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [editing, setEditing] = useState<ServiceEntryRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [billing, setBilling] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirm, setConfirm] = useState<ServiceEntryRow | null>(null);
  const names = new Map(customers.map((c) => [c.id, c.name]));
  const formOpen = creating || editing !== null || billing;
  const schreiben = useBereichAktiv("rechnungserstellung");
  /** Öffnet das Formular zum Anlegen oder das zum Abrechnen und schließt das andere */
  const openForm = (form: "creating" | "billing") => {
    setEditing(null);
    setCreating(form === "creating");
    setBilling(form === "billing");
    setNotice(null);
  };
  useNeuAusAdresse(() => openForm("creating"), formOpen);
  const vertrieb = useVertrieb();
  const newButton = vertrieb ? null : (
    <button type="button" className="btn btn-primary" onClick={() => openForm("creating")}>
      Neuer Eintrag
    </button>
  );

  const filtered = Boolean(search.kunde || search.artikel || search.von || search.bis || search.stand || search.projekt || search.taetigkeit);
  const auswahl = useAbrechnenAuswahl(
    billing,
    search.stand,
    customers.find((c) => c.id === search.kunde),
    entries,
  );
  const filter = (patch: Partial<Search>, texteingabe = false) => {
    auswahl.zuruecksetzen();
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: texteingabe, resetScroll: false, state: texteingabe ? textfilterWechsel : undefined });
  };

  return (
    <>
      <Kopf
        knoepfe={!formOpen}
        abrechnen={
          schreiben
            ? () => {
                openForm("billing");
                filter({ stand: "offen" });
              }
            : null
        }
        neu={newButton}
      />
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Zeiteinträge je Kunde, von Hand oder aus einem Zeiterfassungsprogramm wie Kimai über die REST-API. Jeder Eintrag behält den Stundensatz vom Anlegen; mit
        Artikel gilt dessen Preis beim Abrechnen.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        <Formulare
          abrechnen={billing ? { auswahl, search, entries, customers, articles, filter, schliessen: () => setBilling(false) } : null}
          eintrag={
            creating || editing !== null
              ? {
                  entry: editing,
                  customers,
                  articles,
                  today: heute,
                  defaultContactId: search.kunde,
                  onDone: (n) => {
                    setEditing(null);
                    setCreating(false);
                    setNotice(n);
                  },
                }
              : null
          }
        />
        <NoticeBanner notice={notice} />
        <EintragLoeschen entry={confirm} names={names} melden={setNotice} schliessen={() => setConfirm(null)} />
        <LeistungsFilter search={search} customers={customers} articles={articles} filter={filter} standFest={billing} gezeigt={entries.length} />
        <section className="card" aria-label="Leistungsliste">
          {entries.length === 0 ? (
            <LeistungslisteLeer
              filtered={filtered}
              neu={formOpen ? null : newButton}
              zuruecksetzen={() => {
                setBilling(false);
                auswahl.zuruecksetzen();
              }}
            />
          ) : (
            <EintragsTabelle
              entries={entries}
              names={names}
              auswahl={auswahl}
              bearbeiten={(entry) => {
                setCreating(false);
                setEditing(entry);
              }}
              loeschen={setConfirm}
            />
          )}
        </section>
      </div>
    </>
  );
}

/** Über der Liste: „Abrechnen“ und das Formular zum Anlegen oder Ändern, je nachdem, was offen ist */
function Formulare({
  abrechnen,
  eintrag,
}: {
  abrechnen: React.ComponentProps<typeof Abrechnen> | null;
  eintrag: React.ComponentProps<typeof ServiceEntryForm> | null;
}) {
  return (
    <>
      {abrechnen && <Abrechnen {...abrechnen} />}
      {eintrag && <ServiceEntryForm key={eintrag.entry?.id ?? "neu"} {...eintrag} />}
    </>
  );
}

function EintragsTabelle({
  entries,
  names,
  auswahl,
  bearbeiten,
  loeschen,
}: {
  entries: ServiceEntryRow[];
  names: Map<string, string>;
  auswahl: ReturnType<typeof useAbrechnenAuswahl>;
  bearbeiten: (entry: ServiceEntryRow) => void;
  loeschen: (entry: ServiceEntryRow) => void;
}) {
  const { waehlbar, kandidaten, gewaehlt } = auswahl;
  return (
    <>
      {waehlbar && <AlleWaehlen gewaehlt={gewaehlt.length} gesamt={kandidaten.length} onChange={auswahl.alle} />}
      <div className="table">
        <LeistungsKopf wahl={waehlbar} />
        {entries.map((e) => (
          <LeistungsZeile
            key={e.id}
            e={e}
            kunde={names.get(e.contactId) ?? "Kunde"}
            bearbeiten={() => bearbeiten(e)}
            loeschen={() => loeschen(e)}
            {...(waehlbar && { wahl: { gewaehlt: !auswahl.abgewaehlt.has(e.id), onChange: () => auswahl.umschalten(e.id) } })}
          />
        ))}
      </div>
      <LeistungsSumme entries={entries} />
    </>
  );
}

function LeistungslisteLeer({ filtered, neu, zuruecksetzen }: { filtered: boolean; neu: React.ReactNode; zuruecksetzen: () => void }) {
  if (filtered)
    return (
      <p className="muted" style={{ margin: 0 }}>
        Keine Einträge für diesen Filter.{" "}
        <Link
          to="/leistungen"
          onClick={(event) => {
            if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) zuruecksetzen();
          }}
        >
          Filter zurücksetzen
        </Link>
      </p>
    );
  return (
    <>
      <p className="muted" style={{ margin: 0 }}>
        Hier stehen deine Zeiteinträge je Kunde.
      </p>
      {neu && <div style={{ alignSelf: "flex-start" }}>{neu}</div>}
    </>
  );
}

/** Seitenkopf mit „Abrechnen“ (nur mit eingeschaltetem Rechnungsschreiben) und „Neuer Eintrag“, solange kein Formular offen ist */
function Kopf({ knoepfe, abrechnen, neu }: { knoepfe: boolean; abrechnen: (() => void) | null; neu: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">{menueGruppe("/leistungen")}</div>
        <h1>Zeiteinträge</h1>
      </div>
      {knoepfe && (
        <div className="actions">
          {abrechnen && (
            <button type="button" className="btn" onClick={abrechnen}>
              Abrechnen
            </button>
          )}
          {neu}
        </div>
      )}
    </div>
  );
}

/** Rückfrage vor dem Löschen eines Eintrags, mit Tag, Kunde und Dauer */
function EintragLoeschen({
  entry,
  names,
  melden,
  schliessen,
}: {
  entry: ServiceEntryRow | null;
  names: Map<string, string>;
  melden: (notice: Notice) => void;
  schliessen: () => void;
}) {
  const router = useRouter();
  const remove = useServerFn(removeServiceEntry);
  async function onDelete(entry: ServiceEntryRow) {
    try {
      await remove({ data: { id: entry.id } });
      await router.invalidate();
      melden({ tone: "ok", text: "Eintrag gelöscht." });
    } catch (e) {
      melden({ tone: "danger", text: errorMessage(e) });
    }
  }

  return (
    <ConfirmDialog
      open={entry !== null}
      title="Eintrag löschen?"
      facts={
        entry
          ? [
              { label: "Tag", value: serviceEntryDay(entry) },
              { label: "Kunde", value: names.get(entry.contactId) ?? "Kunde" },
              { label: "Dauer", value: `${formatDuration(entry.minutes)} Std.`, strong: true },
            ]
          : undefined
      }
      confirmLabel="Löschen"
      danger
      onConfirm={() => entry && onDelete(entry)}
      onClose={schliessen}
    >
      <p>Der Eintrag wird gelöscht. Das steht im Änderungsprotokoll.</p>
    </ConfirmDialog>
  );
}
