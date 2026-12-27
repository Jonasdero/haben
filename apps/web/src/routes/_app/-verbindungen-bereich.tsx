import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ComponentProps, useEffect, useState } from "react";
import { useAmazonAbruf } from "../../components/AmazonAbruf.tsx";
import { AmazonAbrufOben, AmazonSpApiCard } from "../../components/AmazonSpApiCard.tsx";
import type { ImportMessage } from "../../components/BankImportMeldungen.tsx";
import { AUSSCHLUSS_HINWEIS, ExcludedAccounts, KontoAusschliessenDialog } from "../../components/BankKontoAusschliessen.tsx";
import { KontoStilllegenDialog, StillgelegteKonten } from "../../components/BankKontoStilllegen.tsx";
import { EbayLoeschmeldungen } from "../../components/EbayLoeschmeldungen.tsx";
import { EtsyPaymentsCard } from "../../components/EtsyPaymentsCard.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { QuelleFreigebenDialog } from "../../components/ExterneQuelle.tsx";
import { useFintsZustand } from "../../components/FintsAbruf.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Icon } from "../../components/Icon.tsx";
import { StoreReportsCard } from "../../components/StoreReportsCard.tsx";
import { VividAbschnitt } from "../../components/VividCard.tsx";
import { errorMessage } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { setDefaultBankAccount } from "../../server/functions/bank-verbindungen.ts";
import { AbrufprotokollAbschnitt } from "./-abrufprotokoll.tsx";
import { useKontoAbruf, verbindungsZiel } from "./-bank-abruf.tsx";
import { KontoVerbindenKopf, useDateiImport } from "./-bank-konto.tsx";
import { NameUndZweckDialog } from "./-bank-name-zweck.tsx";
import type { VerbindenDialog } from "./-bank-verbinden.tsx";
import { zeilenMenue } from "./-verbindungen-menue.ts";
import type { VerbindungenDaten, VerbindungenSuche } from "./-verbindungen-daten.ts";
import { VerbindungsGruppe, type Zeile, zeilenDerGruppe } from "./-verbindungen-zeilen.tsx";

/*
 * Verbindungen (#1951, seit #2910 unter Einstellungen › Bank): alle Konten der Banken und Zahlungsdienstleister mit Weg, Stand und Status. Hier liegen
 * Abruf, Zugänge, Trennen, Name und Zweck und der Ausschluss; Store-Berichte, Etsy Payments und der Amazon-Zugang kamen
 * aus den Einstellungen hierher. Die Bankseite zeigt dieselben Konten als Karten über den Umsätzen.
 */

type KontoDialog = { art: "name" | "quelle" | "ausschliessen" | "stilllegen"; id: string } | null;

/**
 * Wohin eine Zeile führt. Der Name öffnet, was die Verbindung einrichtet: Zugang und Zeitraum, bei einem Store (#2900, #3940)
 * dessen Abschnitt weiter unten, ohne Verbindung Name und Zweck
 */
function useZeilenZiel(abruf: ReturnType<typeof useKontoAbruf>, setDialog: (dialog: KontoDialog) => void) {
  const navigate = useNavigate({ from: "/einstellungen" });
  const einrichten = (anbieter: string) => void navigate(verbindungsZiel(anbieter));
  const onName = (zeile: Zeile) => {
    if (zeile.einrichten) einrichten(zeile.einrichten);
    else if (zeile.zugang?.art === "store") einrichten(zeile.zugang.verbindungId);
    else if (zeile.zugang && zeile.zugang.art !== "enablebanking") abruf.zugangAendern(zeile.zugang);
    else if (zeile.kontoId) setDialog({ art: "name", id: zeile.kontoId });
  };
  return { onName, einrichten };
}

/**
 * Ob „Stores und Marktplätze“ da steht: mit einer Verbindung oder einmal angesprungen. Ohne Verbindung bleibt die Karte auch
 * stehen, wenn das Zuklappen den Anker entfernt, damit die Eingaben der Ersteinrichtung erhalten bleiben (#3940)
 */
function useWeitereSichtbar(data: VerbindungenDaten, anker: string): boolean {
  const angesprungen = ["stores", "etsy", "amazon"].includes(anker);
  const [war, setWar] = useState(false);
  useEffect(() => {
    if (angesprungen) setWar(true);
  }, [angesprungen]);
  return war || angesprungen || data.stores.connections.length > 0 || data.etsy.configured || data.amazon.configured;
}

export function VerbindungenBereich({ data, search }: { data: VerbindungenDaten; search: VerbindungenSuche }) {
  const anker = useLocation({ select: (l) => l.hash });
  const navigate = useNavigate({ from: "/einstellungen" });
  const [connecting, setConnecting] = useState(false);
  const fintsZustand = useFintsZustand();
  const abruf = useKontoAbruf(data, {
    fintsZustand,
    connecting,
    setConnecting,
    result: search.abruf ? { ok: search.abruf === "ok", message: search.meldung ?? "" } : null,
    wahl: search.wahl ? { id: search.wahl, hinweis: search.meldung ?? null } : null,
    von: "/einstellungen",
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
  const [dialog, setDialog] = useState<KontoDialog>(null);
  const { busy: ausschlussLaeuft, notice: hinweis, setNotice: setHinweis, run } = useAction();
  const [verbinden, setVerbinden] = useState<VerbindenDialog>(null);
  const konto = data.accounts.find((a) => a.id === dialog?.id);

  const kontoAktionen = useKontoAktionen(data, setDialog, setHinweis);
  const { onName, einrichten } = useZeilenZiel(abruf, setDialog);
  const menue = (zeile: Zeile) =>
    zeilenMenue(zeile, {
      abruf,
      nameUndZweck: (id) => setDialog({ art: "name", id }),
      einrichten,
      quelleFreigeben: (id) => setDialog({ art: "quelle", id }),
      ...kontoAktionen,
      ausschliessen: ausschlussLaeuft ? null : kontoAktionen.ausschliessen,
      kannQuelle: zeile.kontoId !== null && !data.gebundeneKonten.includes(zeile.kontoId) && !data.quellen.some((q) => q.accountId === zeile.kontoId),
      amazon: data.amazon.configured && amazonKonten.size > 0 ? { konten: amazonKonten, starten: amazonAbruf.start, laeuft: amazonAbruf.laeuft } : null,
    });
  const gruppe = { data, abruf, menue, onName };
  const bankWeg = (weg: "enablebanking" | "fints") => (weg === "enablebanking" ? setConnecting(true) : fintsZustand.neuVerbinden());
  const vividSichtbar = data.vivid.connections.length > 0 || anker === "vivid";
  const weitereSichtbar = useWeitereSichtbar(data, anker);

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

      {abruf.ansage}
      <span className="visually-hidden" role="status">
        {ausschlussLaeuft ? AUSSCHLUSS_HINWEIS : ""}
      </span>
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
      <AbrufprotokollAbschnitt
        protokoll={data.protokoll}
        filter={{ anbieter: search.anbieter, ergebnis: search.ergebnis, von: search.von, bis: search.bis }}
        onFilter={(aenderung) => void navigate({ search: (prev) => ({ ...prev, ...aenderung }), resetScroll: false })}
      />
      <StillgelegteKonten accounts={data.closedAccounts} melden={setHinweis} />
      <ExcludedAccounts accounts={data.excludedAccounts} />

      {dialog?.art === "name" && konto && (
        <NameUndZweckDialog account={konto} purposes={data.purposes} ledger={data.ledgers[konto.id]} sachkonten={data} onClose={() => setDialog(null)} />
      )}
      {dialog?.art === "quelle" && konto && <QuelleFreigebenDialog account={konto} onClose={() => setDialog(null)} />}
      {dialog?.art === "ausschliessen" && konto && <KontoAusschliessenDialog account={konto} run={run} onClose={() => setDialog(null)} />}
      {dialog?.art === "stilllegen" && konto && (
        <KontoStilllegenDialog
          account={konto}
          letzterUmsatz={data.closeStates[konto.id]?.lastBookingDate ?? null}
          heute={data.heute}
          melden={setHinweis}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

/** Die Aktionen im Zeilenmenü, vor denen die Seite erst prüft oder die sie gleich speichert */
function useKontoAktionen(data: VerbindungenDaten, setDialog: (dialog: KontoDialog) => void, setHinweis: (notice: Notice) => void) {
  const router = useRouter();
  const speichern = useServerFn(setDefaultBankAccount);
  // Was dagegen spricht, steht auf der Seite, statt einen Dialog zu öffnen, der nichts tun kann
  const nachPruefung = (art: "ausschliessen" | "stilllegen", id: string, blocker: string | null | undefined) => {
    if (blocker) setHinweis({ tone: "info", text: blocker });
    else setDialog({ art, id });
  };
  const standard = (id: string, openByDefault: boolean) => {
    setHinweis(null);
    void speichern({ data: { id, openByDefault } }).then(
      () => router.invalidate(),
      (error: unknown) => setHinweis({ tone: "danger", text: errorMessage(error) }),
    );
  };
  return {
    ausschliessen: (id: string) => nachPruefung("ausschliessen", id, data.excludeBlockedBy[id]),
    stilllegen: (id: string) => nachPruefung("stilllegen", id, data.closeStates[id]?.blocker),
    // Erst ab zwei Konten gibt es etwas zu wählen; stillgelegte stehen auch auf der Bankseite
    standard: data.accounts.length + data.closedAccounts.length > 1 ? standard : null,
  };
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

/** Überschrift des Abschnitts mit der Auswahl zum Hinzufügen und dem gemeinsamen Abruf, darunter der Grund, solange er wartet */
function VerbindungenKopf({ abruf, ...props }: ComponentProps<typeof KontoVerbindenKopf> & { abruf: ReturnType<typeof useKontoAbruf> }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="verbindungen-kopf verbindungen-bereich-kopf">
        <h2 id="verbindungen-heading">Verbindungen</h2>
        <KontoVerbindenKopf
          {...props}
          text="Konten hinzufügen"
          davor={
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Alle abrufen"
              title="Alle abrufen"
              disabled={abruf.alleGesperrt}
              aria-describedby={abruf.alleGrund?.id}
              onClick={() => void abruf.alleAbrufen()}
            >
              <Icon name="refresh" size={18} />
            </button>
          }
        />
      </div>
      {abruf.alleGrund && (
        <span id={abruf.alleGrund.id} className="small muted">
          {abruf.alleGrund.text}
        </span>
      )}
    </div>
  );
}

/** Stand in der Überschrift des Abschnitts; „Zugang nicht lesbar“ nach einem neuen HABEN_ENCRYPTION_KEY (#4189) */
const UNLESBAR = "Zugang nicht lesbar";
const storeStand = (store: VerbindungenDaten["stores"]["connections"][number] | undefined) =>
  !store ? "nicht verbunden" : store.unlesbar ? `(${UNLESBAR})` : "verbunden";
const etsyStand = (etsy: VerbindungenDaten["etsy"]) =>
  !etsy.connected ? "nicht verbunden" : etsy.zugangFehlt ? UNLESBAR : `verbunden mit ${etsy.shopName || "dem Shop"}`;
const amazonStand = (amazon: VerbindungenDaten["amazon"]) =>
  !amazon.configured ? "nicht verbunden" : amazon.unlesbar ? UNLESBAR : `verbunden (Client-ID …${amazon.keyHint})`;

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
  stores: VerbindungenDaten["stores"];
  etsy: VerbindungenDaten["etsy"];
  amazon: VerbindungenDaten["amazon"];
  abruf: ReturnType<typeof useAmazonAbruf>;
  meldungen: ImportMessage[];
  onCloseMeldungen: () => void;
}) {
  const store = (art: "googleplay" | "appstore") => stores.connections.find((c) => c.store === art);
  const navigate = useNavigate();
  const storeFehler = stores.connections.some((c) => c.lastError);
  const [offen, setOffen] = useState({ stores: storeFehler, etsy: Boolean(etsy.lastError), amazon: amazon.unlesbar });
  // Die Rückleitung von Etsy und Links mit Anker (`#etsy`, `#stores`, `#amazon`) klappen ihren Abschnitt auf; erst im Browser, der Server kennt den Anker nicht
  const anker = useLocation({ select: (l) => l.hash });
  // Ohne Verbindung bleibt ein einmal angesprungener Abschnitt stehen, damit die Eingaben der Ersteinrichtung erhalten bleiben
  const [angesprungen, setAngesprungen] = useState<readonly string[]>([]);
  useEffect(() => {
    if (anker !== "etsy" && anker !== "stores" && anker !== "amazon") return;
    setOffen((o) => ({ ...o, [anker]: true }));
    setAngesprungen((a) => [...a, anker]);
  }, [anker]);
  // Beim Zuklappen entfernt Haben den Anker des Abschnitts: Beim nächsten Klick auf „Zur Store-Verbindung“, „Zur Verbindung“ bzw.
  // „Abruf einrichten“ muss er sich wieder ändern, sonst bliebe der Abschnitt zu (#3940)
  const zuklappen = (id: "stores" | "etsy" | "amazon") => (neu: boolean) => {
    setOffen((o) => ({ ...o, [id]: neu }));
    if (!neu && anker === id) void navigate({ to: ".", search: true, hash: "", replace: true, resetScroll: false });
  };
  const sichtbar = (id: "stores" | "etsy" | "amazon", verbunden: boolean) => verbunden || anker === id || angesprungen.includes(id);
  const storesKurz = `Google Play ${storeStand(store("googleplay"))} · App Store ${storeStand(store("appstore"))}`;
  return (
    <section className="card verbindungen-weitere" aria-labelledby="weitere-heading">
      <h2 id="weitere-heading">Stores und Marktplätze</h2>
      {sichtbar("stores", stores.connections.length > 0) && (
        <EinklappAbschnitt id="stores" titel="Google Play und App Store" kurz={storesKurz} offen={offen.stores} onOffen={zuklappen("stores")}>
          <StoreReportsCard connections={stores.connections} contacts={stores.contacts} />
        </EinklappAbschnitt>
      )}
      {sichtbar("etsy", etsy.configured) && (
        <EinklappAbschnitt id="etsy" titel="Etsy Payments" kurz={etsyStand(etsy)} offen={offen.etsy} onOffen={zuklappen("etsy")}>
          <EtsyPaymentsCard data={etsy} />
        </EinklappAbschnitt>
      )}
      {sichtbar("amazon", amazon.configured) && (
        <EinklappAbschnitt id="amazon" titel="Amazon-Abrechnungen" kurz={amazonStand(amazon)} offen={offen.amazon} onOffen={zuklappen("amazon")}>
          <AmazonSpApiCard data={amazon} abruf={abruf} meldungen={meldungen} onCloseMeldungen={onCloseMeldungen} />
        </EinklappAbschnitt>
      )}
    </section>
  );
}
