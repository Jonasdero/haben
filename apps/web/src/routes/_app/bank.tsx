import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { type RefObject, useEffect, useRef, useState } from "react";
import { z } from "zod/mini";
import { TransactionStatus } from "../../components/BankStatus.tsx";
import { UmsatzBetrag, useGebuehrZeilen } from "../../components/BankGebuehr.tsx";
import { formatDate } from "../../lib/format.ts";
import { getBankOverview, getBankTransaction } from "../../server/functions/bank.ts";
import { BANK_WECHSEL_GRUPPE } from "../../lib/tastenkuerzel.ts";
import { useTastenkuerzel } from "../../lib/use-tastenkuerzel.ts";
import { BestaetigenLeiste, useBestaetigen, useLeertasteMarkiert, ZeilenMarkierung } from "../../components/BankBestaetigen.tsx";
import { BankSortierKopf } from "../../components/BankSortierKopf.tsx";
import { type Data, nextOpenAfter, umsatzGrenzeText } from "./-bank-daten.ts";
import { Fortschritt, LeereListe } from "./-bank-fortschritt.tsx";
import { AllocationPanel } from "./-bank-zuordnung.tsx";
import { useFintsZustand } from "../../components/FintsAbruf.tsx";
import type { Kontokarte } from "../../lib/kontenkarten.ts";
import { NameUndZweckDialog, useDateiImport } from "./-bank-konto.tsx";
import { UMSATZ_SUCHE_MAX, UmsatzFilter } from "./-bank-filter.tsx";
import { textInAdresse } from "../../components/ListenFilter.tsx";
import { isoDatum } from "../../lib/listen-zeitraum.ts";
import { AmazonAbrufStatus, useAmazonAbruf } from "../../components/AmazonAbruf.tsx";
import { amazonSpEingerichtetFn } from "../../server/functions/amazon.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { neuParam, useNeuAusAdresse } from "../../lib/use-neu-aus-adresse.ts";
import bankStyles from "../../styles/bank.css?url";
import { AbrufStand, type KontoAbruf, KontoHinweis, useKontoAbruf } from "./-bank-abruf.tsx";
import { Kartenleiste, kartenAktionen, type VonHandAktion } from "./-bank-kartenleiste.tsx";
import { useVonHand } from "./-bank-von-hand.tsx";
import { bankListenSchluessel, umsatzSpeicher } from "./-bank-cache.ts";

const umsatzCache = umsatzSpeicher((data) => getBankTransaction({ data }));

const searchSchema = z.object({
  /** Ein Konto oder „alle“ (#617) */
  konto: z.optional(z.union([z.uuid(), z.literal("alle")])),
  filter: z.optional(z.enum(["offen", "zugeordnet", "alle", "vorschlag"])),
  /** Eine von Hand geschriebene Zahl (`?suche=2026`) gilt als Text */
  suche: z.optional(textInAdresse(z.string())),
  umsatz: z.optional(z.uuid()),
  /** Sortierung der Umsatzliste: Spalte und Richtung (#681) */
  sort: z.optional(z.enum(["datum", "gegenpartei", "betrag", "status"])),
  dir: z.optional(z.enum(["auf", "ab"])),
  /** Zeitraum nach Buchungsdatum (#2330) */
  von: z.optional(isoDatum),
  bis: z.optional(isoDatum),
  /** Nur Zugänge oder nur Abgänge, nur Umsätze mit Duplikatsverdacht (#2589) */
  bewegung: z.optional(z.enum(["zugang", "abgang"])),
  dublette: z.optional(z.literal(true)),
  /** Ergebnis der Rückleitung von der Bank */
  abruf: z.optional(z.enum(["ok", "fehler"])),
  meldung: z.optional(z.string().check(z.maxLength(500))),
  /** Nach der Rückleitung: Zustimmung, deren Konten noch zu wählen sind (#2168) */
  wahl: z.optional(z.uuid()),
  /** „Umsätze importieren“ aus der Schnellsuche: Fokus auf den Import am gewählten Konto */
  neu: neuParam,
  /** „Zahlung von Hand eintragen“ von einer Rechnung oder einem Beleg aus (#1867): Dialog offen und vorbelegt */
  rechnung: z.optional(z.uuid()),
  beleg: z.optional(z.uuid()),
});

export const Route = createFileRoute("/_app/bank")({
  validateSearch: searchSchema,
  // Keine zweite, unbegrenzte Detailablage in den alten Routenmatches neben dem begrenzten Umsatzcache.
  gcTime: 0,
  preloadGcTime: 0,
  beforeLoad: (optionen: object) => {
    // Wie im App-Layout: der vollständige Match-Typ hängt zyklisch am Routenbaum dieser Route.
    const { matches } = optionen as { matches: readonly { routeId: string; invalid: boolean }[] };
    if (matches.some((match) => match.routeId === "/_app/bank" && match.invalid)) umsatzCache.vergessen();
  },
  loaderDeps: ({ search }) => ({
    konto: search.konto,
    filter: search.filter,
    suche: search.suche,
    umsatz: search.umsatz,
    sort: search.sort,
    dir: search.dir,
    von: search.von,
    bis: search.bis,
    bewegung: search.bewegung,
    dublette: search.dublette,
    rechnung: search.rechnung,
    beleg: search.beleg,
  }),
  loader: async ({ deps, context }) => {
    const bekannt = umsatzCache.fuer(bankListenSchluessel(deps, context.user.id), deps.umsatz);
    if (bekannt) return bekannt;
    const [overview, amazonAbruf] = await Promise.all([
      getBankOverview({
        data: {
          konto: deps.konto,
          filter: deps.filter ?? "offen",
          suche: (deps.suche ?? "").slice(0, UMSATZ_SUCHE_MAX),
          umsatz: deps.umsatz,
          sort: deps.sort ?? "datum",
          dir: deps.dir ?? "ab",
          von: deps.von,
          bis: deps.bis,
          bewegung: deps.bewegung,
          dublette: deps.dublette,
          rechnung: deps.rechnung,
          beleg: deps.beleg,
        },
      }),
      // „Amazon Datenabruf“ nur mit eingerichtetem Zugang (#1947)
      amazonSpEingerichtetFn(),
    ]);
    return { ...overview, amazonAbruf };
  },
  head: () => ({ meta: [{ title: "Bank · Haben" }], links: [{ rel: "stylesheet", href: bankStyles }] }),
  component: BankPage,
});

/** J/K springen zum nächsten bzw. vorigen Umsatz */
function useUmsatzTasten(transactions: Data["transactions"], index: number) {
  const navigate = useNavigate({ from: "/bank" });
  const jump = (step: number) => {
    const next = transactions[index + step];
    if (!next) return false;
    void navigate({ search: (prev) => ({ ...prev, umsatz: next.id }), replace: true });
    document.getElementById(`tx-${next.id}`)?.focus();
  };
  useTastenkuerzel(BANK_WECHSEL_GRUPPE, { naechster: () => jump(1), voriger: () => jump(-1) });
}

function BankPage() {
  const data = Route.useLoaderData();
  const deps = Route.useLoaderDeps();
  const { user } = Route.useRouteContext();
  const cacheKey = bankListenSchluessel(deps, user.id);
  useEffect(() => {
    umsatzCache.merken(cacheKey, data);
    umsatzCache.vorladen(data.detail?.transaction.id);
  }, [cacheKey, data]);
  useEffect(() => umsatzCache.vergessen, []);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/bank" });
  const filter = search.filter ?? "offen";
  const { zeilen, sichtbar, index } = useGebuehrZeilen(data.transactions, data.accounts, data.detail?.transaction.id);
  const karte = data.allAccounts ? null : (data.karten.karten.find((k) => k.id === data.accountId) ?? null);

  // Formulare zum Verbinden (Enable Banking, FinTS) öffnen unter der Leiste im Bereich „Automatischer Abruf“
  const [connecting, setConnecting] = useState(false);
  const fintsZustand = useFintsZustand();
  const abruf = useKontoAbruf(data, {
    fintsZustand,
    connecting,
    setConnecting,
    result: search.abruf ? { ok: search.abruf === "ok", message: search.meldung ?? "" } : null,
    wahl: search.wahl ? { id: search.wahl, hinweis: search.meldung ?? null } : null,
    von: "/bank",
  });
  // Die Meldungen des Amazon-Abrufs stehen bei denen des Dateiimports; schließen schließt sie auch auf dem Server (#2209)
  const datei = useDateiImport(data, () => amazon.meldungenSchliessen());
  useNeuAusAdresse(() => document.getElementById("bank-datei-import")?.focus());
  // Ohne Zugang und Amazon-Konto fragt die Seite nicht nach dem Stand (#2042)
  const amazon = useAmazonAbruf(datei.setMessages, Boolean(data.amazonAbruf && data.accounts.some((a) => a.provider === "amazon")));
  const hatAmazonKonto = data.accounts.some((a) => a.provider === "amazon");
  const amazonKonten = new Set(data.accounts.filter((a) => a.provider === "amazon").map((a) => a.id));
  const [nameFuer, setNameFuer] = useState<string | null>(null);
  const nameKonto = data.accounts.find((a) => a.id === nameFuer);
  const { vonHand, eintragenDialog } = useVonHand(data);
  const zuVerbindungen = () => void navigate({ to: "/einstellungen", search: { bereich: "bank" } });
  const hatVerbindungen = data.karten.karten.some((k) => k.zugang);
  const aktionen = (k: Kontokarte | "alle") =>
    kartenAktionen(k, {
      abruf,
      dateiFuer: datei.oeffnenFuer,
      nameUndZweck: setNameFuer,
      vonHand,
      zuVerbindungen,
      hatVerbindungen,
      amazon: data.amazonAbruf && hatAmazonKonto ? { konten: amazonKonten, starten: amazon.start, laeuft: amazon.laeuft } : null,
    });

  const bestaetigen = useBestaetigen(sichtbar);
  useLeertasteMarkiert(bestaetigen);
  useUmsatzTasten(sichtbar, index);

  // Derselbe Bereich in beiden Zweigen unten: Mit dem ersten Konto, etwa nach dem Verbinden über FinTS, bleibt er stehen,
  // samt seiner Meldungen
  const bereich = (
    <section key="abruf" className="bank-abruf" aria-label="Automatischer Abruf">
      {abruf.bereich}
      <AmazonAbrufStatus abruf={amazon} mitAbbrechen />
      {datei.meldungen}
    </section>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/bank")}</div>
          <h1>Bank</h1>
        </div>
      </div>
      {datei.zielFeld}

      {data.accounts.length === 0 ? (
        <>
          {bereich}
          <section className="card">
            <h2>Noch kein Konto</h2>
            <p className="muted" style={{ margin: 0 }}>
              Füge dein Bankkonto unter{" "}
              <Link id="bank-datei-import" to="/einstellungen" search={{ bereich: "bank" }}>
                Einstellungen › Bank
              </Link>{" "}
              hinzu. Wähle dort den automatischen Abruf oder Kontoauszüge als Datei. Dateien importierst du anschließend beim jeweiligen Konto.
            </p>
          </section>
        </>
      ) : (
        <>
          <Kartenleiste data={data} filter={filter} aktionen={aktionen} />
          <KontoHinweis
            karte={karte}
            alle={data.allAccounts ? data.karten.karten : null}
            data={data}
            abruf={abruf}
            dateiFuer={datei.oeffnenFuer}
            zuVerbindungen={zuVerbindungen}
          />
          {bereich}

          <UmsatzListe
            data={data}
            search={search}
            abruf={abruf}
            dateiFuer={datei.oeffnenFuer}
            vonHand={vonHand}
            karte={karte}
            hatVerbindungen={hatVerbindungen}
            gebuehrZeilen={{ zeilen, sichtbar }}
            bestaetigen={bestaetigen}
          />
        </>
      )}

      {nameKonto && (
        <NameUndZweckDialog
          account={nameKonto}
          purposes={data.purposes}
          ledger={data.ledgers[nameKonto.id]}
          sachkonten={data}
          onClose={() => setNameFuer(null)}
        />
      )}
      {eintragenDialog}
    </>
  );
}

/**
 * Breit füllen Liste und Zuordnung den Rest des Fensters unter Kontenleiste und Hinweisen, damit die Seite nicht rollt,
 * sondern nur die Liste und die Zuordnung, je für sich (bank.css, `.bank-grid`). Die Höhe darüber ändert sich mit
 * Hinweisen und Fenstergröße, deshalb gemessen statt fest; ohne Messung (Server, erstes Zeichnen) gilt die volle Fensterhöhe.
 */
function useRestHoehe(ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const messen = () => {
      const unten = Number.parseFloat(getComputedStyle(el.closest(".main") ?? el).paddingBottom) || 0;
      const oben = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty("--bank-rest", `${Math.max(320, Math.floor(window.innerHeight - oben - unten))}px`);
    };
    messen();
    const beobachter = new ResizeObserver(messen);
    beobachter.observe(document.body);
    window.addEventListener("resize", messen);
    return () => {
      beobachter.disconnect();
      window.removeEventListener("resize", messen);
    };
  }, [ref]);
}

/** Umsätze links mit Filter, Suche und Stand des Abrufs, Zuordnung rechts */
function UmsatzListe({
  data,
  search,
  abruf,
  dateiFuer,
  vonHand,
  karte,
  hatVerbindungen,
  gebuehrZeilen: { zeilen, sichtbar },
  bestaetigen,
}: {
  data: Data;
  search: ReturnType<typeof Route.useSearch>;
  abruf: KontoAbruf;
  dateiFuer: (id: string) => void;
  vonHand: VonHandAktion;
  karte: Kontokarte | null;
  hatVerbindungen: boolean;
  gebuehrZeilen: Pick<ReturnType<typeof useGebuehrZeilen<Data["transactions"][number]>>, "zeilen" | "sichtbar">;
  bestaetigen: ReturnType<typeof useBestaetigen>;
}) {
  // Spaltenkopf sortiert: erster Klick absteigend, derselbe Kopf nochmal dreht die Richtung (#681)
  const sortierung = search.sort ?? "datum";
  const richtung = search.dir ?? "ab";
  const selectedId = data.detail?.transaction.id;
  const liste = useRef<HTMLDivElement>(null);
  const [detailsFuer, setDetailsFuer] = useState<string | null>(null);
  const navigate = useNavigate({ from: "/bank" });
  useEffect(() => {
    if (!detailsFuer || detailsFuer !== selectedId) return;
    liste.current?.querySelector<HTMLElement>('[aria-label="Umsatzdetails"]')?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    setDetailsFuer(null);
  }, [detailsFuer, selectedId]);
  useRestHoehe(liste);
  const accountName = new Map(data.accounts.map((a) => [a.id, a.name]));
  return (
    <div className="grid-main bank-grid" ref={liste}>
      <section className="card" style={{ padding: "8px 0 12px" }} aria-label="Umsätze">
        <AbrufStand karte={karte} alle={data.allAccounts} hatVerbindungen={hatVerbindungen} abruf={abruf} dateiFuer={dateiFuer} vonHand={vonHand} />
        <UmsatzFilter data={data} zeilen={zeilen.length} />
        <Fortschritt data={data} sichtbar={sichtbar} selectedId={selectedId} />
        <BestaetigenLeiste b={bestaetigen} />
        <BankSortierKopf sort={sortierung} dir={richtung} />
        <LeereListe data={data} />
        {zeilen.map(({ umsatz: tx, gebuehr }) => (
          <div key={tx.id} className="tx-wrap">
            {bestaetigen.markierbar.length > 0 && <ZeilenMarkierung id={tx.id} b={bestaetigen} label={tx.counterpartyName || "Umsatz"} />}
            <Link
              id={`tx-${tx.id}`}
              to="/bank"
              search={{ ...search, umsatz: tx.id }}
              replace
              onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !window.matchMedia("(max-width: 1100px)").matches)
                  return;
                event.preventDefault();
                setDetailsFuer(tx.id);
                void navigate({ search: { ...search, umsatz: tx.id }, replace: true, resetScroll: false });
              }}
              className={`table-row tx-cols tx-row${tx.id === selectedId ? " selected" : ""}`}
              aria-current={tx.id === selectedId ? "true" : undefined}
            >
              <div className="muted small">{formatDate(tx.bookingDate)}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <span className="ellipsis" style={{ fontWeight: 500 }}>
                  {tx.counterpartyName || "–"}
                </span>
                <span className="small muted ellipsis">
                  {[data.allAccounts && accountName.get(tx.bankAccountId), tx.vonHand && "von Hand", tx.purpose].filter(Boolean).join(" · ")}
                </span>
                {tx.bestaetigung && (
                  <span className="small" style={{ color: "var(--accent-ink)" }}>
                    Vorschlag: {tx.bestaetigung.text}
                  </span>
                )}
              </div>
              <UmsatzBetrag betrag={tx.amount} gebuehr={gebuehr?.amount ?? null} />
              <div>
                <TransactionStatus tx={tx} />
              </div>
            </Link>
          </div>
        ))}
        {data.grenze && (
          <p className="muted small" style={{ margin: 0, padding: "12px 20px 0" }}>
            {umsatzGrenzeText(data.transactions.length, data.grenze)}
          </p>
        )}
      </section>
      {data.detail ? (
        <AllocationPanel
          key={`${data.detail.transaction.id}-${data.detail.transaction.open}`}
          detail={data.detail}
          directKinds={data.directKinds}
          steuerOptionen={{ steuerarten: data.steuerarten, steuerPosten: data.steuerPosten }}
          darlehenOptionen={{ loans: data.loans, loanParts: data.loanParts }}
          kategorieOptionen={{ kategorien: data.kategorien, kleinunternehmer: data.kleinunternehmer, ownAccounts: data.ownAccounts }}
          nextOpenId={nextOpenAfter(sichtbar, data.detail.transaction.id)}
          gebuehr={zeilen.find((z) => z.umsatz.id === selectedId)?.gebuehr ?? null}
        />
      ) : (
        <aside className="card" aria-label="Zuordnung">
          <p className="muted" style={{ margin: 0 }}>
            Umsatz links auswählen.
          </p>
        </aside>
      )}
    </div>
  );
}
