import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { type ComponentProps, useEffect, useState } from "react";
import { z } from "zod/mini";
import { useAmazonAbruf } from "../../components/AmazonAbruf.tsx";
import { AmazonAbrufOben, AmazonSpApiCard } from "../../components/AmazonSpApiCard.tsx";
import type { ImportMessage } from "../../components/BankImportMeldungen.tsx";
import { ExcludedAccounts, KontoAusschliessenDialog } from "../../components/BankKontoAusschliessen.tsx";
import { EbayLoeschmeldungen } from "../../components/EbayLoeschmeldungen.tsx";
import { getEbayLoeschmeldungen } from "../../server/functions/ebay-loeschung.ts";
import ebayLoeschStyles from "../../styles/ebay-loeschmeldungen.css?url";
import { EtsyPaymentsCard } from "../../components/EtsyPaymentsCard.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { QuelleFreigebenDialog } from "../../components/ExterneQuelle.tsx";
import { useFintsZustand } from "../../components/FintsAbruf.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Icon } from "../../components/Icon.tsx";
import { StoreReportsCard } from "../../components/StoreReportsCard.tsx";
import { VividAbschnitt } from "../../components/VividCard.tsx";
import type { Notice } from "../../lib/use-action.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { getExternalBankSources } from "../../server/functions/bank-quellen.ts";
import { getBankVerbindungen } from "../../server/functions/bank-verbindungen.ts";
import { getAmazonSpSettings } from "../../server/functions/amazon.ts";
import { getEtsySettings } from "../../server/functions/etsy.ts";
import { getStoreConnections } from "../../server/functions/stores.ts";
import { getVividSettings } from "../../server/functions/vivid.ts";
import bankStyles from "../../styles/bank.css?url";
import { useKontoAbruf } from "./-bank-abruf.tsx";
import { KontoVerbindenKopf, NameUndZweckDialog, useDateiImport } from "./-bank-konto.tsx";
import type { VerbindenDialog } from "./-bank-verbinden.tsx";
import { VerbindungsGruppe, type Zeile, zeilenDerGruppe, zeilenMenue } from "./-verbindungen-zeilen.tsx";

/*
 * Seite Verbindungen (#1951): alle Konten der Banken und Zahlungsdienstleister mit Weg, Stand und Status. Hier liegen
 * Abruf, Zugänge, Trennen, Name und Zweck und der Ausschluss; Store-Berichte, Etsy Payments und der Amazon-Zugang kamen
 * aus den Einstellungen hierher. Die Bankseite zeigt dieselben Konten als Karten über den Umsätzen.
 */

export const Route = createFileRoute("/_app/bank_/verbindungen")({
  validateSearch: z.object({
    /** Ergebnis der Rückleitung von der Bank */
    abruf: z.optional(z.enum(["ok", "fehler"])),
    meldung: z.optional(z.string().check(z.maxLength(500))),
    /** Zustimmung, deren Konten noch zu wählen sind (#2168) */
    wahl: z.optional(z.uuid()),
  }),
  loader: async () => {
    const [seite, quellen, stores, etsy, amazon, vivid, ebayLoeschungen] = await Promise.all([
      getBankVerbindungen(),
      getExternalBankSources(),
      getStoreConnections(),
      getEtsySettings(),
      getAmazonSpSettings(),
      getVividSettings(),
      getEbayLoeschmeldungen(),
    ]);
    return { ...seite, ...quellen, stores, etsy, amazon, vivid, ebayLoeschungen };
  },
  head: () => ({
    meta: [{ title: "Verbindungen · Haben" }],
    links: [
      { rel: "stylesheet", href: bankStyles },
      { rel: "stylesheet", href: ebayLoeschStyles },
    ],
  }),
  component: VerbindungenPage,
});

function VerbindungenPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const anker = useLocation({ select: (l) => l.hash });
  const navigate = useNavigate({ from: "/bank/verbindungen" });
  const [connecting, setConnecting] = useState(false);
  const fintsZustand = useFintsZustand();
  const abruf = useKontoAbruf(data, {
    fintsZustand,
    connecting,
    setConnecting,
    result: search.abruf ? { ok: search.abruf === "ok", message: search.meldung ?? "" } : null,
    wahl: search.wahl ? { id: search.wahl, hinweis: search.meldung ?? null } : null,
    von: "/bank/verbindungen",
  });
  // Meldungen aus der Kontoeinrichtung; Dateien importiert nur die Bank-Übersicht.
  const datei = useDateiImport({ accounts: data.accounts, allAccounts: true, accountId: null });
  const amazonKonten = new Set(data.accounts.filter((a) => a.provider === "amazon").map((a) => a.id));
  // Ohne Zugang und Amazon-Konto fragt die Seite nicht nach dem Stand; Fortschritt und Meldungen oben oder im Abschnitt
  const [amazonMeldungen, setAmazonMeldungen] = useState<ImportMessage[]>([]);
  const amazonAbruf = useAmazonAbruf(setAmazonMeldungen, data.amazon.configured && amazonKonten.size > 0);
  const amazonMeldungenSchliessen = () => {
    setAmazonMeldungen([]);
    amazonAbruf.meldungenSchliessen();
  };
  const [dialog, setDialog] = useState<{ art: "name" | "quelle" | "ausschliessen"; id: string } | null>(null);
  const [hinweis, setHinweis] = useState<Notice>(null);
  const [verbinden, setVerbinden] = useState<VerbindenDialog>(null);
  const konto = data.accounts.find((a) => a.id === dialog?.id);

  const ausschliessen = (id: string) => {
    const blocker = data.excludeBlockedBy[id];
    if (blocker) setHinweis({ tone: "info", text: blocker });
    else setDialog({ art: "ausschliessen", id });
  };
  const menue = (zeile: Zeile) =>
    zeilenMenue(zeile, {
      abruf,
      nameUndZweck: (id) => setDialog({ art: "name", id }),
      quelleFreigeben: (id) => setDialog({ art: "quelle", id }),
      ausschliessen,
      kannQuelle: zeile.kontoId !== null && !data.gebundeneKonten.includes(zeile.kontoId) && !data.quellen.some((q) => q.accountId === zeile.kontoId),
      istBank: data.accounts.some((a) => a.id === zeile.kontoId && a.purpose !== "zahlungsdienstleister"),
      amazon: data.amazon.configured && amazonKonten.size > 0 ? { konten: amazonKonten, starten: amazonAbruf.start, laeuft: amazonAbruf.laeuft } : null,
    });
  // Der Name öffnet, was die Verbindung einrichtet: Zugang und Zeitraum, ohne Verbindung Name und Zweck
  const onName = (zeile: Zeile) => {
    if (zeile.zugang && zeile.zugang.art !== "enablebanking") abruf.zugangAendern(zeile.zugang);
    else if (zeile.kontoId) setDialog({ art: "name", id: zeile.kontoId });
  };
  const gruppe = { data, abruf, menue, onName };
  const bankWeg = (weg: "enablebanking" | "fints") => (weg === "enablebanking" ? setConnecting(true) : fintsZustand.neuVerbinden());
  const vividSichtbar = data.vivid.connections.length > 0 || anker === "vivid";
  const weitereSichtbar = data.stores.connections.length > 0 || data.etsy.configured || data.amazon.configured || ["stores", "etsy", "amazon"].includes(anker);

  return (
    <>
      <VerbindungenKopf
        data={data}
        abruf={abruf}
        fintsZustand={fintsZustand}
        onBankWeg={bankWeg}
        onCreated={(id) => void navigate({ to: "/bank", search: { konto: id } })}
        onMessage={datei.setMessages}
        dialog={verbinden}
        setDialog={setVerbinden}
      />
      <section className="bank-abruf" aria-label="Automatischer Abruf">
        {abruf.bereich}
        <AmazonAbrufOben abruf={amazonAbruf} meldungen={amazonMeldungen} onCloseMeldungen={amazonMeldungenSchliessen} />
        {datei.meldungen}
        <NoticeBanner notice={hinweis} />
      </section>

      <VerbindungsListen gruppe={gruppe} vivid={vividSichtbar ? data.vivid : null} weitereSichtbar={weitereSichtbar} onVerbinden={setVerbinden} />
      <EbayLoeschmeldungen stand={data.ebayLoeschungen} />
      {weitereSichtbar && (
        <StoresUndMarktplaetze
          stores={data.stores}
          etsy={data.etsy}
          amazon={data.amazon}
          abruf={amazonAbruf}
          meldungen={amazonMeldungen}
          onCloseMeldungen={amazonMeldungenSchliessen}
        />
      )}
      <ExcludedAccounts accounts={data.excludedAccounts} />

      {dialog?.art === "name" && konto && (
        <NameUndZweckDialog account={konto} purposes={data.purposes} ledger={data.ledgers[konto.id]} sachkonten={data} onClose={() => setDialog(null)} />
      )}
      {dialog?.art === "quelle" && konto && <QuelleFreigebenDialog account={konto} onClose={() => setDialog(null)} />}
      {dialog?.art === "ausschliessen" && konto && <KontoAusschliessenDialog account={konto} onClose={() => setDialog(null)} />}
    </>
  );
}

/** Nur eingerichtete Kontogruppen anzeigen; der Leerzustand verweist auf die gemeinsame Auswahl. */
function VerbindungsListen({
  gruppe,
  vivid,
  weitereSichtbar,
  onVerbinden,
}: {
  gruppe: Pick<ComponentProps<typeof VerbindungsGruppe>, "data" | "abruf" | "menue" | "onName">;
  vivid: ComponentProps<typeof VividAbschnitt>["data"] | null;
  weitereSichtbar: boolean;
  onVerbinden: (dialog: VerbindenDialog) => void;
}) {
  const { data } = gruppe;
  const banken = zeilenDerGruppe(data, "banken");
  const dienstleister = zeilenDerGruppe(data, "zahlungsdienstleister");
  return (
    <>
      {banken.length === 0 && dienstleister.length === 0 && !vivid && !weitereSichtbar && (
        <p className="muted">Noch keine Verbindungen. Füge über „Konten hinzufügen“ eine Bank oder einen Dienst hinzu.</p>
      )}
      {(banken.length > 0 || vivid) && (
        <VerbindungsGruppe
          titel="Banken"
          hinzufuegen={
            <button type="button" className="btn btn-sm" onClick={() => onVerbinden("bank")}>
              Bank hinzufügen
            </button>
          }
          leer="Noch keine Bank. Verbinde ein Konto oder importiere einen Kontoauszug."
          zeilen={banken}
          {...gruppe}
        >
          {vivid && <VividAbschnitt data={vivid} />}
        </VerbindungsGruppe>
      )}
      {dienstleister.length > 0 && (
        <VerbindungsGruppe
          titel="Zahlungsdienstleister"
          hinzufuegen={
            <button type="button" className="btn btn-sm" onClick={() => onVerbinden("anbieter")}>
              Zahlungsdienstleister hinzufügen
            </button>
          }
          leer="Noch kein Zahlungsdienstleister."
          zeilen={dienstleister}
          {...gruppe}
        />
      )}
    </>
  );
}

/** Auswahl zum Hinzufügen und gemeinsamer Abruf im Kopf der Verbindungen. */
function VerbindungenKopf({ abruf, ...props }: ComponentProps<typeof KontoVerbindenKopf> & { abruf: ReturnType<typeof useKontoAbruf> }) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">{menueGruppe("/bank/verbindungen")}</div>
        <h1>Verbindungen</h1>
      </div>
      <KontoVerbindenKopf
        {...props}
        text="Konten hinzufügen"
        davor={
          <button
            type="button"
            className="btn btn-icon"
            aria-label="Alle abrufen"
            title="Alle abrufen"
            disabled={abruf.beschaeftigt}
            onClick={() => void abruf.alleAbrufen()}
          >
            <Icon name="refresh" size={18} />
          </button>
        }
      />
    </div>
  );
}

/**
 * Store-Berichte, Etsy Payments und Amazon (#1951, #1947, aus den Einstellungen hierher): je ein eingeklappter Abschnitt
 * mit dem Stand in der Überschrift, weil ihre Formulare lang sind und die meisten Firmen keins davon nutzen. Offen steht
 * ein Abschnitt, solange sein Abruf fehlschlägt oder ein Anker ihn anspringt.
 */
function StoresUndMarktplaetze({
  stores,
  etsy,
  amazon,
  abruf,
  meldungen,
  onCloseMeldungen,
}: {
  stores: Awaited<ReturnType<typeof getStoreConnections>>;
  etsy: Awaited<ReturnType<typeof getEtsySettings>>;
  amazon: Awaited<ReturnType<typeof getAmazonSpSettings>>;
  abruf: ReturnType<typeof useAmazonAbruf>;
  meldungen: ImportMessage[];
  onCloseMeldungen: () => void;
}) {
  const store = (art: "googleplay" | "appstore") => stores.connections.find((c) => c.store === art);
  const storeFehler = stores.connections.some((c) => c.lastError);
  const [offen, setOffen] = useState({ stores: storeFehler, etsy: Boolean(etsy.lastError), amazon: false });
  // Die Rückleitung von Etsy und Links mit Anker (`#etsy`, `#stores`, `#amazon`) klappen ihren Abschnitt auf; erst im Browser, der Server kennt den Anker nicht
  const anker = useLocation({ select: (l) => l.hash });
  useEffect(() => {
    if (anker === "etsy" || anker === "stores" || anker === "amazon") setOffen((o) => ({ ...o, [anker]: true }));
  }, [anker]);
  const storesKurz = [
    `Google Play ${store("googleplay") ? "verbunden" : "nicht verbunden"}`,
    `App Store ${store("appstore") ? "verbunden" : "nicht verbunden"}`,
  ].join(" · ");
  return (
    <section className="card verbindungen-weitere" aria-labelledby="weitere-heading">
      <h2 id="weitere-heading">Stores und Marktplätze</h2>
      {(stores.connections.length > 0 || anker === "stores") && (
        <EinklappAbschnitt
          id="stores"
          titel="Google Play und App Store"
          kurz={storesKurz}
          offen={offen.stores}
          onOffen={(neu) => setOffen((o) => ({ ...o, stores: neu }))}
        >
          <StoreReportsCard connections={stores.connections} contacts={stores.contacts} />
        </EinklappAbschnitt>
      )}
      {(etsy.configured || anker === "etsy") && (
        <EinklappAbschnitt
          id="etsy"
          titel="Etsy Payments"
          kurz={etsy.connected ? `verbunden mit ${etsy.shopName || "dem Shop"}` : "nicht verbunden"}
          offen={offen.etsy}
          onOffen={(neu) => setOffen((o) => ({ ...o, etsy: neu }))}
        >
          <EtsyPaymentsCard data={etsy} />
        </EinklappAbschnitt>
      )}
      {(amazon.configured || anker === "amazon") && (
        <EinklappAbschnitt
          id="amazon"
          titel="Amazon-Abrechnungen"
          kurz={amazon.configured ? `verbunden (Client-ID …${amazon.keyHint})` : "nicht verbunden"}
          offen={offen.amazon}
          onOffen={(neu) => setOffen((o) => ({ ...o, amazon: neu }))}
        >
          <AmazonSpApiCard data={amazon} abruf={abruf} meldungen={meldungen} onCloseMeldungen={onCloseMeldungen} />
        </EinklappAbschnitt>
      )}
    </section>
  );
}
