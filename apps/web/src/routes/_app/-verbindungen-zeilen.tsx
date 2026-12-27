import { PAYMENT_PROVIDERS } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AUSSCHLUSS_HINWEIS } from "../../components/BankKontoAusschliessen.tsx";
import { quelleText } from "../../components/ExterneQuelle.tsx";
import { stichtagText } from "../../components/ImportKonflikt.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { Status, Trait } from "../../components/Status.tsx";
import { RHYTHMUS_LABELS } from "../../components/ZahlungsdienstleisterFormular.tsx";
import type { KartenStatus, Kontokarte } from "../../lib/kontenkarten.ts";
import { abrufZugang } from "../../lib/kontenkarten-store.ts";
import { ibanKurz, nachDringlichkeit, statusOhneKonto, WAHL_OFFEN } from "../../lib/verbindungen.ts";
import { AbrufSymbol } from "./-abruf-symbol.tsx";
import { type KontoAbruf, LoesungKnopf, type Zugang } from "./-bank-abruf.tsx";
import type { Data } from "./-bank-daten.ts";
import { grundId } from "./-verbindungen-menue.ts";

/*
 * Tabellen der Seite Verbindungen (#1951): je Konto eine Zeile mit Weg und Kennung, Abruf, offenen Umsätzen und
 * Status, danach die Knöpfe: der Knopf zum Status, „Jetzt abrufen“ als Symbol und `⋯` immer zuletzt (DESIGN.md, Tabellen).
 * Verbindungen ohne Konto in der Leiste stehen mit in ihrer Gruppe, sonst ließen sie sich weder sehen noch trennen.
 */

type Seite = Pick<Data, "accounts" | "sync" | "fints" | "zahlungsdienstleister" | "karten"> & {
  quellen: { accountId: string; provider: string; externalAccountId: string; cutoverDate: string | null; checkpoint: string | null; complete: boolean }[];
  gebundeneKonten: string[];
  /** Amazon-Zugang zur SP-API (#1947): mit ihm ruft die Zeile über die API ab statt nur Dateien zu nehmen */
  amazon: { configured: boolean };
  /** Stillgelegte Konten (#2899): Sie haben keine Zeile, ihre Verbindung bleibt zum Trennen stehen */
  closedAccounts: { id: string }[];
};

/** Was eine Zeile über das Konto oder die Verbindung zeigt, gleich ob mit Konto oder ohne */
export type Zeile = {
  key: string;
  name: string;
  kontoId: string | null;
  kennung: string;
  abruf: string;
  offen: number;
  status: KartenStatus | null;
  zugang: Zugang | null;
  fehler: string | null;
  /** Wie bei der Karte des Kontos (lib/kontenkarten.ts, #3940) */
  ohneDatei?: boolean;
  einrichten?: string | null;
  externeQuelle?: boolean;
  /** Holt nur Testdaten (#4175) */
  testdaten?: boolean;
  /** Das Konto, das „Bank“ beim Öffnen zeigt */
  standard?: boolean;
};

/** Zeit aus der leisen Zeile der Karte („FinTS · heute 06:00“ → „heute 06:00“) */
const zeitAus = (quelle: string) => quelle.split(" · ").slice(1).join(" · ");

/** Unterzeile einer Zeile, für alle Wege gleich gebaut: Bank bzw. Anbieter · Weg · Kennung, was davon bekannt ist */
const kennungAus = (...teile: (string | null | undefined | false)[]) => teile.filter(Boolean).join(" · ");

/** Unterzeile und Stand des Abrufs je Weg: Enable Banking und FinTS mit der Bank, Zahlungsdienstleister mit dem Anbieter */
function weg(data: Seite, karte: Kontokarte, iban: string | null, provider: string | null): { kennung: string; abruf: string } {
  const z = karte.zugang;
  const eb = z?.art === "enablebanking" ? data.sync.connections.find((c) => c.id === z.verbindungId) : undefined;
  const fints = z?.art === "fints" ? data.fints.connections.find((c) => c.id === z.verbindungId) : undefined;
  const psp = z?.art === "psp" ? data.zahlungsdienstleister.verbindungen.find((v) => v.id === z.verbindungId) : undefined;
  const quelle = data.quellen.find((q) => q.accountId === karte.id);
  const kurz = ibanKurz(iban);
  if (psp) {
    const anbieter = data.zahlungsdienstleister.anbieter.find((a) => a.provider === psp.provider)?.name ?? psp.provider;
    return {
      kennung: kennungAus(anbieter, "API", psp.accountId),
      abruf: [RHYTHMUS_LABELS[psp.rhythmus], zeitAus(karte.quelle) || "noch kein Abruf"].join(" · "),
    };
  }
  if (quelle) return { kennung: kennungAus(quelle.provider, "Externe Quelle"), abruf: quelleText(quelle) };
  // Seit wann der Bankabruf das Konto füllt, davor Dateien oder FinTS (#306)
  if (eb) return { kennung: kennungAus(eb.aspspName, "Abruf", kurz), abruf: `${karte.quelle}${stichtagText(data.sync.stichtage, karte.id)}` };
  if (fints) return { kennung: kennungAus(fints.bankName, "FinTS", kurz), abruf: karte.quelle };
  const anbieter = provider ? (PAYMENT_PROVIDERS[provider as keyof typeof PAYMENT_PROVIDERS]?.label ?? provider) : null;
  // Amazon ruft seit #1947 über die SP-API ab; die Dateien bleiben für Zeiträume davor
  if (provider === "amazon" && data.amazon.configured) return { kennung: kennungAus(anbieter, "API", kurz), abruf: karte.quelle };
  // App Store, Google Play und Etsy holen ihre Berichte selbst; die Verbindung steht unter „Stores und Marktplätze“ (#2900, #3138)
  if (z?.art === "store") return { kennung: kennungAus(anbieter, "Abruf"), abruf: karte.quelle };
  // „Datei“ nur, wo Haben eine annimmt (#3940)
  const ohneAbruf = karte.einrichten ? "Abruf nicht eingerichtet" : karte.ohneDatei ? null : "Datei";
  return { kennung: kennungAus(anbieter, ohneAbruf, kurz), abruf: karte.quelle };
}

function zeileDesKontos(data: Seite, k: Kontokarte): Zeile {
  const konto = data.accounts.find((a) => a.id === k.id);
  const { kennung, abruf } = weg(data, k, konto?.iban ?? null, konto?.provider ?? null);
  return {
    key: k.id,
    name: k.name,
    kontoId: k.id,
    // Ein Privatkonto zeigt keinen Saldo; hier steht, warum (#2864)
    kennung: kennungAus(kennung, konto?.purpose === "privat" && "Privatkonto"),
    abruf,
    offen: k.offen,
    status: k.status,
    zugang: k.zugang,
    fehler: k.fehler,
    ohneDatei: k.ohneDatei,
    einrichten: k.einrichten,
    externeQuelle: k.externeQuelle,
    testdaten: k.testdaten,
    standard: konto?.openByDefault ?? false,
  };
}

/** Zeilen einer Gruppe: die Konten, dazu die Verbindungen ohne Karte; die mit Problem oben */
export function zeilenDerGruppe(data: Seite, gruppe: Kontokarte["gruppe"]): Zeile[] {
  const mitKarte = new Set(data.karten.karten.map((k) => k.id));
  const zeilen: Zeile[] = data.karten.karten.filter((k) => k.gruppe === gruppe).map((k) => zeileDesKontos(data, k));
  const ohne = (ids: (string | null)[]) => !ids.some((id) => id !== null && mitKarte.has(id));
  // Eine Verbindung, deren Konten stillgelegt sind (#2899), bleibt zum Trennen stehen, meldet aber nichts mehr
  const stillgelegt = new Set(data.closedAccounts.map((a) => a.id));
  const ruht = (ids: (string | null)[], weg: string) =>
    ids.some((id) => id !== null && stillgelegt.has(id)) ? { kennung: `${weg} · Konto stillgelegt`, status: null, fehler: null } : {};
  const fehlgeschlagen = (fehler: string | null): KartenStatus | null =>
    fehler ? { text: "Fehlgeschlagen", tone: "danger", emphasis: "urgent", detail: null } : null;
  if (gruppe === "banken") {
    // Wartet die Zustimmung auf die Wahl der Konten (#2168), steht sie hier, bis die Person gewählt hat
    for (const c of data.sync.connections.filter((c) => ohne(c.accounts.map((a) => a.bankAccountId))))
      zeilen.push({
        key: c.id,
        name: c.aspspName,
        kontoId: null,
        kennung: c.status === "wahl" ? "Abruf · Konten noch nicht gewählt" : "Abruf · kein Konto in Haben",
        abruf: "",
        offen: 0,
        status: statusOhneKonto(c.status),
        zugang: { art: "enablebanking", verbindungId: c.id },
        fehler: c.status === "fehler" ? c.lastError : null,
        ...ruht(
          c.accounts.map((a) => a.bankAccountId),
          "Abruf",
        ),
      });
    for (const c of data.fints.connections.filter((c) => ohne(c.accounts.map((a) => a.bankAccountId))))
      zeilen.push({
        key: c.id,
        name: c.bankName,
        kontoId: null,
        kennung: "FinTS · kein Konto in Haben",
        abruf: "",
        offen: 0,
        status: c.status === "fehler" ? fehlgeschlagen(c.lastError ?? "Fehler") : null,
        zugang: { art: "fints", verbindungId: c.id },
        fehler: c.status === "fehler" ? c.lastError : null,
        ...ruht(
          c.accounts.map((a) => a.bankAccountId),
          "FinTS",
        ),
      });
  } else {
    for (const v of data.zahlungsdienstleister.verbindungen.filter((v) => ohne([v.bankAccountId])))
      zeilen.push({
        key: v.id,
        name: v.name,
        kontoId: null,
        kennung: kennungAus(data.zahlungsdienstleister.anbieter.find((a) => a.provider === v.provider)?.name ?? v.provider, "API", "kein Konto in Haben"),
        abruf: RHYTHMUS_LABELS[v.rhythmus],
        offen: 0,
        status: fehlgeschlagen(v.lastError),
        zugang: { art: "psp", verbindungId: v.id },
        fehler: v.lastError,
        testdaten: v.testdaten,
        ...ruht([v.bankAccountId], kennungAus(data.zahlungsdienstleister.anbieter.find((a) => a.provider === v.provider)?.name ?? v.provider, "API")),
      });
  }
  return nachDringlichkeit(zeilen);
}

function ZeilenName({ zeile, onName, zugang }: { zeile: Zeile; onName: () => void; zugang: { disabled?: boolean; "aria-describedby"?: string } }) {
  return (
    <div className="verbindung-name">
      <span className="verbindung-kachel" aria-hidden="true">
        {zeile.name.slice(0, 1).toUpperCase()}
      </span>
      <div style={{ minWidth: 0 }}>
        <button type="button" className="link-button verbindung-link" onClick={onName} {...zugang}>
          {zeile.name}
        </button>
        {zeile.testdaten && (
          <>
            {" "}
            <Trait>Testdaten</Trait>
          </>
        )}
        <div className="verbindung-kennung">{zeile.kennung}</div>
        {zeile.standard && <div className="verbindung-kennung">Wird beim Öffnen von Bank gezeigt</div>}
      </div>
    </div>
  );
}

function ZeilenStatus({ zeile: { status, fehler, zugang } }: { zeile: Zeile }) {
  if (!status) return zugang ? <Status tone="ok">Aktiv</Status> : null;
  return (
    <Status tone={status.tone} emphasis={status.emphasis} detail={(status.text === "Fehlgeschlagen" ? fehler : status.detail) ?? undefined}>
      {status.text}
    </Status>
  );
}

/** Eine Zeile; der Knopf zum Status, „Jetzt abrufen“ und `⋯` stehen am Ende */
function VerbindungsZeile({
  zeile,
  data,
  abruf,
  menue,
  onName,
}: {
  zeile: Zeile;
  data: Seite;
  abruf: KontoAbruf;
  menue: ActionMenuItem[];
  onName: () => void;
}) {
  const z = zeile.zugang;
  // Einen Abruf am Konto gibt es nicht für die Stores (#2900): „Jetzt abrufen“ fehlt, der Status verweist auf den Store
  const abrufbar = abrufZugang(z);
  const geht = abrufbar ? abruf.abrufbar(abrufbar) : null;
  const f = z?.art === "fints" ? abruf.finde(z).fints : undefined;
  // Der Grund nennt auch „Trennen“, wenn es gesperrt ist; ihn liest jeder gesperrte Knopf der Zeile
  const grund = f ? (abruf.fints.grund(f, true) ?? abruf.fints.grund(f)) : null;
  const beschreibung = f && grund ? grundId(f, zeile, abruf) : undefined;
  const zugang = z && abruf.zugangGesperrt(z) ? { disabled: true, "aria-describedby": beschreibung } : {};
  const ausschlussGrund = menue.find((item) => item.key === "ausschliessen")?.beschreibung;
  return (
    <tr>
      <td className="spalte-konto">
        <ZeilenName zeile={zeile} onName={onName} zugang={zugang} />
      </td>
      <td className="spalte-abruf">
        <span className="nw">{zeile.abruf}</span>
        {grund && (
          <span id={beschreibung} className="verbindung-grund">
            {grund.text}
          </span>
        )}
        {ausschlussGrund && (
          <span id={ausschlussGrund} className="verbindung-grund">
            {AUSSCHLUSS_HINWEIS}
          </span>
        )}
      </td>
      <td className="num spalte-offen">
        {zeile.kontoId && zeile.offen > 0 ? (
          <Link to="/bank" search={{ konto: zeile.kontoId }} aria-label={`${zeile.offen} offene Umsätze von ${zeile.name}`}>
            {zeile.offen}
          </Link>
        ) : (
          <span className="muted">–</span>
        )}
      </td>
      <td className="spalte-status">
        <ZeilenStatus zeile={zeile} />
      </td>
      <td className="spalte-aktionen">
        <div className="verbindung-aktionen">
          {zeile.kontoId && (
            <LoesungKnopf
              karte={{
                id: zeile.kontoId,
                name: zeile.name,
                status: zeile.status,
                zugang: z,
                ohneDatei: zeile.ohneDatei ?? false,
                einrichten: zeile.einrichten ?? null,
                externeQuelle: zeile.externeQuelle ?? false,
              }}
              data={data}
              abruf={abruf}
              klein
              beschreibung={beschreibung}
            />
          )}
          {!zeile.kontoId && zeile.status && z && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => (zeile.status?.text === WAHL_OFFEN ? abruf.kontenWaehlen(z) : abruf.zugangAendern(z))}
              {...zugang}
            >
              {zeile.status.text === WAHL_OFFEN ? "Konten wählen" : z.art === "enablebanking" ? "Neu anmelden" : "Zugang ändern"}
            </button>
          )}
          {/* Abruf und `⋯` zusammen: am Handy rechts neben dem Namen, der Knopf zum Status unten (bank.css) */}
          <span className="verbindung-symbole">
            {abrufbar && (
              <AbrufSymbol
                name={zeile.name}
                laeuft={abruf.laeuft(abrufbar)}
                gesperrt={!geht?.geht}
                grundId={geht?.grund ? beschreibung : undefined}
                onClick={() => void abruf.abrufen(abrufbar)}
              />
            )}
            {menue.length > 0 && <MoreActionsMenu label={`Weitere Aktionen für ${zeile.name}`} items={menue} ghost schwebend />}
          </span>
        </div>
      </td>
    </tr>
  );
}

/** Karte einer Gruppe mit Überschrift, Knopf zum Hinzufügen und der Tabelle; ohne Zeilen ein Satz statt der Tabelle */
export function VerbindungsGruppe({
  titel,
  hinzufuegen,
  leer,
  zeilen,
  data,
  abruf,
  menue,
  onName,
  children,
}: {
  titel: string;
  hinzufuegen: ReactNode;
  leer: string;
  zeilen: Zeile[];
  data: Seite;
  abruf: KontoAbruf;
  menue: (zeile: Zeile) => ActionMenuItem[];
  onName: (zeile: Zeile) => void;
  children?: ReactNode;
}) {
  const id = `gruppe-${titel.toLowerCase()}`;
  return (
    <section className="card verbindungen-gruppe" aria-labelledby={id}>
      <div className="verbindungen-kopf">
        <h2 id={id}>{titel}</h2>
        {hinzufuegen}
      </div>
      {zeilen.length === 0 ? (
        <p className="muted small" style={{ margin: "0 var(--card-pad) 16px" }}>
          {leer}
        </p>
      ) : (
        <table className="verbindungen-tabelle">
          <thead>
            <tr>
              <th className="spalte-konto">Konto</th>
              <th className="spalte-abruf">Abruf</th>
              <th className="num spalte-offen">Offen</th>
              <th className="spalte-status">Status</th>
              <th className="spalte-aktionen">
                <span className="visually-hidden">Aktionen</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {zeilen.map((z) => (
              <VerbindungsZeile key={z.key} zeile={z} data={data} abruf={abruf} menue={menue(z)} onName={() => onName(z)} />
            ))}
          </tbody>
        </table>
      )}
      {children}
    </section>
  );
}
