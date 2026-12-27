import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { z } from "zod/mini";
import { ErrorBanner } from "../../../components/ErrorBanner.tsx";
import { Status } from "../../../components/Status.tsx";
import { DocumentUpload } from "../../../components/DocumentUpload.tsx";
import { BelegFilterChips, BelegeLeer, belegZaehler, filterName } from "../../../components/BelegeFilter.tsx";
import { FilterLeiste, FilterSuche, grenzeText, useTextInAdresse } from "../../../components/ListenFilter.tsx";
import { ListeAlsZip } from "../../../components/ListeAlsZip.tsx";
import { textInAdresse } from "../../../lib/text-in-adresse.ts";
import { ZeitraumPicker } from "../../../components/ZeitraumPicker.tsx";
import { isoDatum, zeitraumGesetzt } from "../../../lib/listen-zeitraum.ts";
import { BELEG_FILTER, BELEG_SPALTEN, BELEG_SUCHE_HOECHSTENS, belegeZipAdresse, RICHTUNGEN, sucheBelege } from "../../../lib/belegliste.ts";
import { formatDateTime } from "../../../lib/format.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { useTextTreffer } from "../../../lib/use-text-treffer.ts";
import { neuParam, useNeuAusAdresse } from "../../../lib/use-neu-aus-adresse.ts";
import { getBelegStandardfilter } from "../../../server/functions/beleg-standardfilter.ts";
import { getDocumentTextHits, getDocuments } from "../../../server/functions/documents.ts";
import belegeStyles from "../../../styles/belege.css?url";
import styles from "../../../styles/dokument-vorschau.css?url";
import { auslesungAktiv } from "./-auslesung-aktiv.ts";
import { AuslesungLeiste, useAuslesung } from "./-belege-auslesung.tsx";
import { BelegTabelle } from "./-belege-tabelle.tsx";

/** Was die Adresse der Belegliste wählt; der Loader liest die Suche selbst daraus, sie fehlt in den Deps */
const adresse = z.object({
  /** Text, auch wenn der Router eine von Hand geschriebene Zahl (`?suche=2026`) als Zahl liest */
  suche: z.optional(textInAdresse(z.string())),
  /** Filter der Liste; ohne Angabe leitet `beforeLoad` auf „Zu prüfen“ oder „Alle“ um (#2872) */
  status: z.optional(z.enum(BELEG_FILTER)),
  /** Spaltenkopf sortiert; der Zustand steht im Link, damit er sich teilen lässt (#1112) */
  sort: z.optional(z.enum(BELEG_SPALTEN)),
  dir: z.optional(z.enum(RICHTUNGEN)),
  /** Zeitraum nach Belegdatum (#2330) */
  von: z.optional(isoDatum),
  bis: z.optional(isoDatum),
  /** „Beleg hochladen“ aus der Schnellsuche (#1052): Fokus auf „Dateien auswählen“ */
  neu: neuParam,
});

export const Route = createFileRoute("/_app/belege/")({
  validateSearch: adresse,
  // Ohne Filter in der Adresse öffnet die Liste mit „Zu prüfen“, solange Belege warten, sonst mit „Alle“ (#2872). Das gilt für
  // jeden Link auf /belege; `replace`, damit „Zurück“ nicht in die Umleitung führt. Suche und Sortierung bleiben. Mit Suche
  // (Link „Alle Treffer“ der Schnellsuche) gilt „Alle“, sonst fehlten gebuchte Treffer
  beforeLoad: async ({ search }) => {
    if (search.status) return;
    const status = search.suche ? "alle" : await getBelegStandardfilter();
    throw redirect({ to: "/belege", search: { ...search, status }, replace: true });
  },
  // Filter, Suche und Sortierung wendet der Server an und schickt höchstens die Grenze an Zeilen (#2118). Die Suche fehlt
  // in den Deps, damit sie allein nicht neu lädt: Passen alle Belege des Filters unter die Grenze, schickt der Server sie
  // ohne Suche, und der Browser sucht darin. Sonst lädt `useBelegSuche` neu, und der Server sucht (#2243)
  loaderDeps: ({ search: { status, sort, dir, von, bis } }) => ({ status, sort, dir, von, bis }),
  loader: {
    handler: ({ deps, location }) => getDocuments({ data: { ...deps, suche: adresse.parse(location.search).suche } }),
    // Über der Grenze kann der Eintrag im Cache die Treffer einer anderen Suche halten: Beim Betreten wartet die Seite auf
    // die neue Liste, statt ihn bis dahin zu zeigen
    staleReloadMode: "blocking",
  },
  head: () => ({
    meta: [{ title: tabTitel("Belege") }],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "stylesheet", href: belegeStyles },
    ],
  }),
  component: DocumentsPage,
});

const ladeTextTreffer = (suche: string) => getDocumentTextHits({ data: { suche } });

/**
 * Suchfeld der Liste: Getipptes kommt nach einer kurzen Pause in die Adresse (#2243). Hat die Seite alle Belege des Filters
 * (`geladen` ist null), sucht sie darin sofort im Browser. Sonst ist `geladen` die Suche, nach der der Server die Liste
 * geschickt hat; weicht die Adresse davon ab (nach der Pause, Zurück, Link aus der Schnellsuche), lädt die Seite neu, und
 * der Server sucht über alle Belege (#2118).
 */
function useBelegSuche(suche: string | undefined, geladen: string | null) {
  const navigate = Route.useNavigate();
  const router = useRouter();
  const fuerServer = geladen === null ? null : (suche ?? "").slice(0, BELEG_SUCHE_HOECHSTENS);
  useEffect(() => {
    if (fuerServer !== null && fuerServer !== geladen) void router.invalidate({ filter: (match) => match.routeId === Route.id });
  }, [fuerServer, geladen, router]);
  return useTextInAdresse(
    suche,
    (wert) => void navigate({ search: (prev) => ({ ...prev, suche: wert }), replace: true, resetScroll: false }),
    "suche",
    BELEG_SUCHE_HOECHSTENS,
  );
}

/** Solange die KI liest oder Belege warten, die Liste regelmäßig auffrischen */
function useAuffrischen(aktiv: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!aktiv) return;
    const timer = setInterval(() => void router.invalidate(), 3000);
    return () => clearInterval(timer);
  }, [aktiv, router]);
}

type Postfach = Awaited<ReturnType<typeof getDocuments>>["inbox"];

/** Woher Belege per E-Mail kommen, ein Fehler beim Abruf oder, für den Inhaber ohne Postfach, der Weg dorthin */
function PostfachHinweise({ inbox, inhaber, leer }: { inbox: Postfach; inhaber: boolean; leer: boolean }) {
  return (
    <>
      {inbox ? (
        <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          Belege per E-Mail: Anhänge an {inbox.username}
          {inbox.folder !== "INBOX" ? ` (Ordner ${inbox.folder})` : ""} landen stündlich hier
          {inbox.lastRunAt ? `, zuletzt abgerufen ${formatDateTime(inbox.lastRunAt)}` : ""}.
        </p>
      ) : null}
      {inbox?.lastError && (
        <ErrorBanner title="Belege per E-Mail" detail={inbox.lastError}>
          Prüfe das Postfach in den{" "}
          <Link to="/einstellungen" search={{ bereich: "email" }}>
            Einstellungen
          </Link>
          .
        </ErrorBanner>
      )}
      {/* Ohne Belege nennt die leere Liste den Weg zum Postfach */}
      {inbox || !inhaber || leer ? null : (
        <p className="small muted" style={{ margin: 0 }}>
          Rechnungen per E-Mail? Mit einem{" "}
          <Link to="/einstellungen" search={{ bereich: "email" }}>
            Postfach für Belege
          </Link>{" "}
          holt Haben die Anhänge selbst ab.
        </p>
      )}
    </>
  );
}

function DocumentsPage() {
  const { documents, anzahl, suche: geladeneSuche, aiAvailable, inbox, queue } = Route.useLoaderData();
  const { user, kontenrahmen } = Route.useRouteContext();
  const inhaber = user.role === "inhaber";
  const { suche, status, sort, dir, von, bis } = Route.useSearch();
  // „Alle“ ist kein Filter: Die Sätze der Liste nennen nur einen gewählten
  const filter = status === "alle" ? undefined : status;
  const navigate = Route.useNavigate();
  const hochladen = useRef<HTMLButtonElement>(null);
  useNeuAusAdresse(() => hochladen.current?.focus());
  // Alle Treffer des Filters sind da: Die Suche filtert sie sofort im Browser, mit derselben Funktion wie der Server
  const imBrowser = !geladeneSuche.trim() && documents.length === anzahl.treffer;
  const [query, setQuery] = useBelegSuche(suche, imBrowser ? null : geladeneSuche);
  // Positionsbeschreibung und Notiz kennt nur der Server (#2075); sucht er selbst, sind sie in seinen Treffern
  const nachText = useTextTreffer(imBrowser ? query : "", ladeTextTreffer, documents);
  const shown = imBrowser ? sucheBelege(documents, query, nachText) : documents;
  const treffer = imBrowser ? shown.length : anzahl.treffer;
  // Neu auslesen in der Reihenfolge, die die Liste gerade zeigt (#1735)
  const auslesung = useAuslesung(shown);
  const markieren = inhaber && aiAvailable;
  useAuffrischen(auslesungAktiv(queue, documents));
  // Sortierung ist kein Filter und bleibt; was im Feld steht und noch nicht in der Adresse, leert der Klick
  const zuruecksetzen = (
    <Link to="/belege" search={{ status: "alle", sort, dir }} onClick={() => setQuery("")}>
      Filter zurücksetzen
    </Link>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/belege", inhaber)}</div>
          <h1>Belege</h1>
        </div>
        {anzahl.offen > 0 && (
          <Status tone="warn" emphasis="notice">
            {anzahl.offen} zu prüfen
          </Status>
        )}
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Hier stehen Eingangsrechnungen und Quittungen, von der Prüfung bis zur Buchung.
      </p>
      {inhaber && <DocumentUpload aiAvailable={aiAvailable} kompakt={anzahl.alle > 0} knopfRef={hochladen} />}
      <PostfachHinweise inbox={inbox} inhaber={inhaber} leer={anzahl.alle === 0} />
      {anzahl.alle > 0 && (
        <FilterLeiste
          label="Belege filtern"
          zaehler={belegZaehler(treffer, anzahl.alle, Boolean(sort))}
          aktion={
            <ListeAlsZip adresse={belegeZipAdresse({ suche: imBrowser ? query : geladeneSuche, status, sort, dir, von, bis })} anzahl={treffer} art="Belege" />
          }
        >
          <FilterSuche
            label="Belege durchsuchen"
            placeholder="Suchen: Lieferant, Nummer, Text oder Betrag"
            value={query}
            onChange={setQuery}
            maxLength={BELEG_SUCHE_HOECHSTENS}
          />
          <ZeitraumPicker
            zeitraum={{ von, bis }}
            onChange={(z) => void navigate({ search: (prev) => ({ ...prev, von: z.von, bis: z.bis }), resetScroll: false })}
          />
          <BelegFilterChips
            openCount={anzahl.offen}
            keinBelegCount={anzahl.keinBeleg}
            inVorlageCount={anzahl.inVorlage}
            abgelegtCount={anzahl.abgelegt}
            filter={status}
          />
        </FilterLeiste>
      )}
      {markieren && <AuslesungLeiste queue={queue} a={auslesung} />}
      <section className="card" aria-label="Belegliste">
        {anzahl.alle === 0 ? (
          <BelegeLeer filter={undefined} inhaber={inhaber} hatPostfach={Boolean(inbox)} />
        ) : anzahl.gefiltert === 0 && zeitraumGesetzt({ von, bis }) ? (
          <p className="muted" style={{ margin: 0 }}>
            Kein Beleg in diesem Zeitraum{filter ? ` unter „${filterName(filter)}“` : ""}. {zuruecksetzen}
          </p>
        ) : anzahl.gefiltert === 0 ? (
          <BelegeLeer filter={filter} inhaber={inhaber} hatPostfach={Boolean(inbox)} zuruecksetzen={zuruecksetzen} />
        ) : shown.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Kein Beleg passt zu „{imBrowser ? query : geladeneSuche}“{filter ? ` unter „${filterName(filter)}“` : ""}. {zuruecksetzen}
          </p>
        ) : (
          <BelegTabelle belege={shown} sort={sort} dir={dir ?? "ab"} kontenrahmen={kontenrahmen} auslesung={markieren ? auslesung : null} rolle={user.role} />
        )}
        {shown.length > 0 && documents.length < anzahl.treffer && (
          <p className="muted small" style={{ margin: "12px 0 0" }}>
            {grenzeText(documents.length, anzahl.treffer, ["Beleg", "Belege", "Belegen"])}
          </p>
        )}
      </section>
    </>
  );
}
