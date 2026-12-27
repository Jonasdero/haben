import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod/mini";
import { FilterLeiste, FilterSuche, grenzeText, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { MarkenprofilFilter } from "../../../components/MarkenprofilFilter.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { EntwurfLoeschenDialog, useEntwurfLoeschen } from "../../../components/ZeilenAktionen.tsx";
import { ZeitraumPicker } from "../../../components/ZeitraumPicker.tsx";
import { ListeAlsZip } from "../../../components/ListeAlsZip.tsx";
import { zeitraumGesetzt } from "../../../lib/listen-zeitraum.ts";
import { FILTER_NAME, profileMitRechnungen, RECHNUNG_SUCHE_HOECHSTENS, RECHNUNGSFILTER, rechnungenAuswahl } from "../../../lib/rechnungsliste.ts";
import { FreigabeHinweis } from "../../../components/FreigabeHinweis.tsx";
import { AusgangsrechnungEingang } from "../../../components/AusgangsrechnungEingang.tsx";
import { InvoiceTabs } from "../../../components/InvoiceTabs.tsx";
import { useAction } from "../../../lib/use-action.ts";
import { useBereichAktiv } from "../../../lib/use-bereich.ts";
import { copyInvoiceAsDraft, getInvoices, removeInvoiceDraft } from "../../../server/functions/invoices.ts";
import { getMarkenprofilNamen } from "../../../server/functions/markenprofile.ts";
import styles from "../../../styles/dokument-vorschau.css?url";
import aktionenStyles from "../../../styles/zeilen-aktionen.css?url";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { RechnungenTabelle } from "./-rechnungen-tabelle.tsx";
import { type Listenstand, useRechnungsliste } from "./-rechnungsliste-daten.ts";

export const Route = createFileRoute("/_app/rechnungen/")({
  validateSearch: z.extend(rechnungenAuswahl, {
    /** Aus einem Beleg eingelieferte Gutschrift (#2584): Das Formular „Zu übernehmen“ öffnet diesen Eintrag */
    uebernehmen: z.optional(z.uuid()),
  }),
  // Filter und Suche fehlen in den Deps, damit sie allein nicht neu laden: Unter der Grenze hat die Seite alle Rechnungen,
  // darüber lädt `useRechnungsliste` neu (#4128). Anders als bei den Belegen ohne `staleReloadMode: "blocking"`: Zurück zur
  // Liste ginge sonst auch unter der Grenze erst nach der Antwort. Darüber lädt sie dann mit anderer Auswahl zweimal
  loader: async ({ location }) => {
    const [liste, markenprofile] = await Promise.all([getInvoices({ data: rechnungenAuswahl.parse(location.search) }), getMarkenprofilNamen()]);
    return { liste, markenprofile };
  },
  head: () => ({
    meta: [{ title: tabTitel("Rechnungen") }],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "stylesheet", href: aktionenStyles },
    ],
  }),
  component: InvoicesPage,
});

/** Einzahl, Mehrzahl und Dativ für Zähler und Grenze */
const RECHNUNGEN = ["Rechnung", "Rechnungen", "Rechnungen"] as const;

type Markenprofil = Awaited<ReturnType<typeof getMarkenprofilNamen>>[number];

/** Die Stände als Filter, „Überfällig“ mit Anzahl */
function StandFilter({ ueberfaellig }: { ueberfaellig: number }) {
  return (
    <nav aria-label="Filter" className="chip-row">
      {[undefined, ...RECHNUNGSFILTER].map((gruppe) => (
        <Link key={gruppe ?? "alle"} to="/rechnungen" search={(prev) => ({ ...prev, status: gruppe })} activeOptions={{ exact: true }} className="chip">
          {gruppe ? FILTER_NAME[gruppe] : "Alle"}
          {gruppe === "ueberfaellig" && ` · ${ueberfaellig}`}
        </Link>
      ))}
    </nav>
  );
}

/** Suche, Zeitraum, Status und ab zwei Markenprofilen (#245) das Profil, rechts die Zahl der Rechnungen */
function RechnungsFilter({
  stand: { alle, treffer, ueberfaellig, festgeschrieben, zip, veraltet },
  query,
  setQuery,
}: {
  stand: Listenstand;
  query: string;
  setQuery: (query: string) => void;
}) {
  const { liste, markenprofile } = Route.useLoaderData();
  const rolle = Route.useRouteContext().user.role;
  const { von, bis, marke } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <FilterLeiste
      label="Rechnungen filtern"
      zaehler={zaehlerText(treffer, alle, RECHNUNGEN)}
      veraltet={veraltet}
      aktion={
        // „vertrieb“ sieht nur Entwürfe, und die gehören nicht in die ZIP (#4059)
        <ListeAlsZip adresse={zip} anzahl={festgeschrieben} art="Rechnungen" />
      }
    >
      <FilterSuche
        label="Rechnungen durchsuchen"
        placeholder="Suchen: Nummer, Kunde oder Text"
        value={query}
        onChange={setQuery}
        maxLength={RECHNUNG_SUCHE_HOECHSTENS}
      />
      <ZeitraumPicker
        zeitraum={{ von, bis }}
        onChange={(z) => void navigate({ search: (prev) => ({ ...prev, von: z.von, bis: z.bis }), resetScroll: false })}
      />
      {/* „vertrieb“ sieht nur Entwürfe: Die Stände blieben leer (#607) */}
      {rolle !== "vertrieb" && <StandFilter ueberfaellig={ueberfaellig} />}
      {markenprofile.length > 1 && (
        <MarkenprofilFilter
          profile={profileMitRechnungen(markenprofile, liste.marken, marke)}
          gewaehlt={marke}
          onWahl={(id) => void navigate({ search: (prev) => ({ ...prev, marke: id }), resetScroll: false })}
        />
      )}
    </FilterLeiste>
  );
}

/** Statt der Liste, wenn die Filter nichts übrig lassen: wonach gefiltert ist und der Weg zurück */
function KeineTreffer({ query, profil, onReset }: { query: string; profil: Markenprofil | undefined; onReset: () => void }) {
  const { status, von, bis } = Route.useSearch();
  return (
    <p className="muted" style={{ margin: 0 }}>
      Keine Rechnung{query.trim() && ` passt zu „${query}“`}
      {zeitraumGesetzt({ von, bis }) && " in diesem Zeitraum"}
      {status && ` unter „${FILTER_NAME[status]}“`}
      {profil && ` mit dem Markenprofil „${profil.name}“`}.{" "}
      <Link
        to="/rechnungen"
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onReset();
        }}
      >
        Filter zurücksetzen
      </Link>
    </p>
  );
}

function InvoicesPage() {
  const { liste: geladen, markenprofile } = Route.useLoaderData();
  const rolle = Route.useRouteContext().user.role;
  const inhaber = rolle === "inhaber";
  // „vertrieb“ legt Entwürfe an und löscht sie; Import, Postfach, Wiederkehrend und Mahnwesen bleiben beim Inhaber (#607)
  const eigenesMenue = rolle !== "steuerberatung";
  const { suche, status, von, bis, marke, uebernehmen } = Route.useSearch();
  const profil = markenprofile.find((p) => p.id === marke);
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(
    suche,
    (suche) => void navigate({ search: { suche, status, von, bis, marke }, replace: true, resetScroll: false }),
    "suche",
    RECHNUNG_SUCHE_HOECHSTENS,
  );
  const [importing, setImporting] = useState(false);
  const schreiben = useBereichAktiv("rechnungserstellung");
  const copyInvoice = useServerFn(copyInvoiceAsDraft);
  const deleteInvoice = useServerFn(removeInvoiceDraft);
  const { busy, notice, run } = useAction();
  const onDuplicate = (id: string) =>
    void run(async () => {
      const draft = await copyInvoice({ data: id });
      await navigate({ to: "/rechnungen/$id", params: { id: draft.id } });
    });
  const loeschen = useEntwurfLoeschen((id) => deleteInvoice({ data: id }), run);
  const liste = useRechnungsliste(query);
  const { gezeigt } = liste;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/rechnungen", eigenesMenue)}</div>
          <h1>Rechnungen</h1>
        </div>
        {eigenesMenue && (
          <div className="actions">
            {inhaber && (
              <button type="button" className="btn" onClick={() => setImporting(true)}>
                Ausgangsrechnung hochladen
              </button>
            )}
            {schreiben && (
              <Link to="/rechnungen/neu" className="btn btn-primary">
                Neue Rechnung
              </Link>
            )}
          </div>
        )}
      </div>
      {/* Wiederkehrend und Mahnwesen sind Arbeit des Inhabers */}
      {inhaber && <InvoiceTabs />}
      {inhaber && <AusgangsrechnungEingang importing={importing} onClose={() => setImporting(false)} eingehend={uebernehmen} />}
      <NoticeBanner notice={notice} />
      {inhaber && <FreigabeHinweis weg={geladen.freigabe} />}
      {liste.alle > 0 && <RechnungsFilter stand={liste} query={query} setQuery={setQuery} />}
      <section className="card" aria-label="Rechnungsliste">
        {liste.alle === 0 ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              {eigenesMenue && schreiben ? "Hier stehen die Rechnungen, die du an Kunden schreibst." : "Hier stehen die Rechnungen an Kunden."}
            </p>
            {eigenesMenue && schreiben && (
              <Link to="/rechnungen/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
                Neue Rechnung
              </Link>
            )}
          </>
        ) : gezeigt.length === 0 && liste.veraltet ? (
          <p className="muted" style={{ margin: 0 }}>
            Lädt …
          </p>
        ) : gezeigt.length === 0 ? (
          <KeineTreffer query={liste.gesucht} profil={profil} onReset={() => setQuery("")} />
        ) : (
          <RechnungenTabelle
            rechnungen={gezeigt}
            veraltet={liste.veraltet}
            busy={busy}
            onKopieren={inhaber && schreiben ? onDuplicate : null}
            onLoeschen={eigenesMenue ? ({ id, customer }) => loeschen.fragen({ id, kunde: customer }) : null}
          />
        )}
        {gezeigt.length < liste.treffer && !liste.veraltet && (
          <p className="muted small" style={{ margin: "12px 0 0" }}>
            {grenzeText(gezeigt.length, liste.treffer, RECHNUNGEN)}
          </p>
        )}
      </section>
      <EntwurfLoeschenDialog loeschen={loeschen}>
        Der Entwurf{loeschen.entwurf?.kunde ? ` für ${loeschen.entwurf.kunde}` : ""} wird endgültig entfernt. Das lässt sich nicht rückgängig machen.
      </EntwurfLoeschenDialog>
    </>
  );
}
