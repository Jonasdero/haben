import { formatEuro } from "@haben/core";
import { Link, useRouterState } from "@tanstack/react-router";
import { useLayoutEffect, useRef } from "react";
import { amazonMenuePunkt } from "../../components/AmazonAbruf.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { Status, Trait } from "../../components/Status.tsx";
import type { Kontokarte } from "../../lib/kontenkarten.ts";
import { abrufZugang } from "../../lib/kontenkarten-store.ts";
import type { KontoAbruf } from "./-bank-abruf.tsx";
import type { Data } from "./-bank-daten.ts";

/*
 * Konten der Bankseite (#1951) als Kacheln in einer Zeile, bei vielen seitlich rollbar: oben leise Name und Zeitpunkt der
 * letzten Aktualisierung oder ein Status, darunter groß der Saldo und die Zahl offener Umsätze. Aktionen des gewählten Kontos stehen im Seitenkopf (`KontoAktionen`).
 */

type Filter = "offen" | "zugeordnet" | "alle" | "vorschlag";
type Props = { data: Pick<Data, "karten" | "accountId" | "allAccounts">; filter: Filter };

const anzahl = (n: number, eins: string, mehr: string) => `${n} ${n === 1 ? eins : mehr}`;

/**
 * Gewählte Karte: das Konto aus der Adresse, ohne eins das, welches die Daten zeigen. Nicht allein aus den Daten: Nach
 * einem Klick ist die Adresse schon weiter, während die Daten des neuen Kontos noch laden, und der Router markiert den
 * Link der Adresse von sich aus; mit den alten Daten wären zwei Karten gewählt. Hat die Adresse keine Karte („alle“ bei
 * nur einem Konto, ein gelöschtes Konto), zeigt der Server ein anderes Konto; dann gilt das der Daten.
 */
function useGewaehlt(data: Props["data"]): string | null {
  // Die Adresse, zu der es geht (state.location), nicht die der geladenen Treffer wie bei useSearch; nach ihr markiert der Router
  const konto = useRouterState({ select: (s) => (s.location.search as { konto?: string }).konto });
  const { karten } = data.karten;
  const hatKarte = konto === "alle" ? karten.length > 1 : karten.some((k) => k.id === konto);
  return hatKarte && konto ? konto : data.allAccounts ? "alle" : data.accountId;
}

function Kachel({
  konto,
  filter,
  aktiv,
  name,
  saldo = null,
  offen,
  status,
  aktualisiert = null,
  vorbehalt = null,
  testdaten = false,
  leise,
}: {
  konto: string;
  filter: Filter;
  aktiv: boolean;
  name: string;
  saldo?: number | null;
  offen: number;
  status: Kontokarte["status"];
  /** Zeitpunkt der letzten Aktualisierung, kurz */
  aktualisiert?: string | null;
  vorbehalt?: string | null;
  testdaten?: boolean;
  /** Statt des Saldos, wenn keiner bekannt ist: Weg und Zeit */
  leise: string;
}) {
  return (
    <Link to="/bank" search={{ konto, filter }} aria-current={aktiv ? "page" : undefined} className="konto-kachel">
      <span className="konto-kachel-zeile">
        <span className="ellipsis">{name}</span>
        {testdaten && <Trait>Testdaten</Trait>}
        {status ? (
          <Status tone={status.tone} emphasis={status.emphasis} detail={status.detail ?? undefined} inline>
            {status.text}
          </Status>
        ) : (
          saldo !== null &&
          (vorbehalt ? (
            <span className="konto-vorbehalt">{vorbehalt}</span>
          ) : (
            aktualisiert && (
              <span title={`Aktualisiert: ${leise}`}>
                <span className="visually-hidden">aktualisiert </span>
                {aktualisiert}
              </span>
            )
          ))
        )}
      </span>
      <span className="konto-kachel-zeile">
        {/* Ein negativer Saldo steht in der Farbe für Gefahr (DESIGN.md, Beträge) */}
        {saldo !== null ? (
          <span className={`amount konto-saldo${saldo < 0 ? " betrag-negativ" : ""}`}>{formatEuro(saldo)}</span>
        ) : (
          <span className="ellipsis">{leise}</span>
        )}
        {offen > 0 && <span>{offen} offen</span>}
      </span>
    </Link>
  );
}

/** Rollt die Leiste, bis die Kachel ganz zu sehen ist und die davor noch hereinragt; die Seite bleibt stehen */
function zeigeKachel(kachel: Element | null | undefined) {
  const leiste = kachel?.parentElement;
  if (!kachel || !leiste) return;
  const [k, l] = [kachel.getBoundingClientRect(), leiste.getBoundingClientRect()];
  if (k.right > l.right || k.left < l.left) leiste.scrollLeft += k.left - l.left - 48;
}

export function KontenKacheln({ data, filter }: Props) {
  const gewaehlt = useGewaehlt(data);
  const ref = useRef<HTMLElement>(null);
  // Die gewählte Kachel ist auch bei vielen Konten zu sehen, ohne dass die Seite rollt
  useLayoutEffect(() => {
    if (gewaehlt) zeigeKachel(ref.current?.querySelector("[aria-current='page']"));
  }, [gewaehlt]);
  const { karten, alle } = data.karten;
  return (
    // Per Tastatur rollt der Browser eine angeschnittene Kachel nicht von selbst herein; beim Klick bliebe sie sonst nicht unter dem Zeiger
    <nav ref={ref} className="konten-kacheln" aria-label="Konten" onFocus={(e) => e.target.matches(":focus-visible") && zeigeKachel(e.target)}>
      {karten.length > 1 && (
        <Kachel
          konto="alle"
          filter={filter}
          aktiv={gewaehlt === "alle"}
          name="Alle Konten"
          saldo={alle.saldo}
          offen={alle.offen}
          status={alle.mitStatus > 0 ? { text: "Prüfen", tone: "warn", emphasis: "notice", detail: anzahl(alle.mitStatus, "Konto", "Konten") } : null}
          leise={anzahl(alle.konten, "Konto", "Konten")}
        />
      )}
      {karten.map((k) => (
        <Kachel
          key={k.id}
          konto={k.id}
          filter={filter}
          aktiv={k.id === gewaehlt}
          name={k.name}
          saldo={k.saldo}
          offen={k.offen}
          status={k.status}
          aktualisiert={k.aktualisiert}
          vorbehalt={k.vorbehalt}
          testdaten={k.testdaten}
          leise={k.quelle}
        />
      ))}
    </nav>
  );
}

const NUR_IM_MENUE = ["auszuege", "name", "verbindungen"];
const SYMBOLE: Record<string, IconName> = { datei: "upload", einrichten: "link", zugang: "link", "von-hand": "plus" };

/** Im Seitenkopf: Weg und Stand des gewählten Kontos, seine erste Aktion als Knopf, die übrigen hinter `⋯` */
export function KontoAktionen({ karte, abruf, punkte }: { karte: Kontokarte | null; abruf: KontoAbruf; punkte: ActionMenuItem[] }) {
  // Nachschlagen und Umbenennen sind nie der Knopf, ebenso „Alle Verbindungen“: Dann bleibt nur das Menü
  const erste = NUR_IM_MENUE.includes(punkte[0]?.key ?? "") ? undefined : punkte[0];
  const weitere = erste ? punkte.slice(1) : punkte;
  const z = karte ? abrufZugang(karte.zugang) : null;
  const grund = z ? abruf.abrufbar(z).grund : erste?.key === "abrufen" ? abruf.alleGrund : null;
  // Die Kachel nennt nur den Zeitpunkt, hier steht der Weg dazu; ohne Saldo steht beides schon in der Kachel
  const stand = karte && (karte.saldo !== null || karte.status) ? [karte.saldoSeit && karte.vorbehalt, karte.quelle].filter(Boolean).join(" · ") : "";
  return (
    <div className="actions konto-aktionen">
      {(stand || grund) && (
        <span className="small muted">
          {stand}
          {stand && grund && " · "}
          {grund && <span id={grund.id}>{grund.text}</span>}
        </span>
      )}
      {erste && (
        <button
          id={erste.key === "datei" ? "bank-datei-import" : undefined}
          type="button"
          className="btn"
          disabled={erste.disabled}
          aria-describedby={grund?.id}
          onClick={erste.onSelect}
        >
          <Icon name={SYMBOLE[erste.key] ?? "refresh"} size={16} />
          {z && erste.key === "abrufen" && abruf.laeuft(z) ? "Rufe ab …" : erste.label}
        </button>
      )}
      {weitere.length > 0 && (
        <MoreActionsMenu
          // Ziel der Schnellsuche, wenn der Import im Menü steht (Amazon mit Datenabruf)
          id={weitere.some((p) => p.key === "datei") ? "bank-datei-import" : undefined}
          label={`Aktionen für ${karte?.name ?? "alle Konten"}`}
          items={weitere}
        />
      )}
    </div>
  );
}

/** Konten, an denen sich Umsätze von Hand eintragen lassen, und das Öffnen des Dialogs (#1867) */
export type VonHandAktion = { konten: Set<string>; eintragen: (id: string) => void };

/**
 * Punkte im Menü `⋯` einer Karte (#1951): Abruf oder Datei, Name und Zweck, die Verbindung, zuletzt alle Verbindungen. Wo
 * Haben keine Datei annimmt (#3940), steht vorn die Einrichtung bzw. die Verbindung des Stores, sonst das Eintragen von Hand
 */
export function kartenAktionen(
  karte: Kontokarte | "alle",
  {
    abruf,
    dateiFuer,
    dateiAlle,
    nameUndZweck,
    vonHand,
    zuAuszuegen,
    zuVerbindungen,
    zuStore,
    hatVerbindungen,
    amazon,
  }: {
    abruf: KontoAbruf;
    dateiFuer: (id: string) => void;
    /** „Datei importieren“ unter „Alle Konten“ mit Kontowahl; null, wenn kein Konto Dateien annimmt */
    dateiAlle: (() => void) | null;
    nameUndZweck: (id: string) => void;
    vonHand: VonHandAktion;
    /** Zu den Kontoauszügen als Datei (#2546) */
    zuAuszuegen: (id: string) => void;
    zuVerbindungen: () => void;
    /** Zur Verbindung von App Store, Google Play, Etsy oder Amazon (#2900, #3138) */
    zuStore: (verbindungId: string) => void;
    hatVerbindungen: boolean;
    /** „Amazon Datenabruf“ an den Amazon-Karten, sobald der Zugang eingerichtet ist (#1947) */
    amazon: { konten: Set<string>; starten: (wo: "abschnitt" | "seite") => void; laeuft: boolean } | null;
  },
): ActionMenuItem[] {
  const alle: ActionMenuItem = { key: "verbindungen", label: "Alle Verbindungen", trenner: true, onSelect: zuVerbindungen };
  if (karte === "alle")
    return [
      ...(hatVerbindungen ? [{ key: "abrufen", label: "Alle abrufen", disabled: abruf.alleGesperrt, onSelect: () => void abruf.alleAbrufen() }] : []),
      ...(dateiAlle ? [{ key: "datei", label: "Datei importieren …", onSelect: dateiAlle }] : []),
      { ...alle, trenner: hatVerbindungen || dateiAlle !== null },
    ];
  // Ein Store, Etsy und Amazon rufen selbst ab: am Konto kein Abruf, die Verbindung steht in den Einstellungen
  const z = abrufZugang(karte.zugang);
  const store = karte.zugang?.art === "store" ? karte.zugang : null;
  const amazonKarte = amazon?.konten.has(karte.id) ?? false;
  const verbindung: ActionMenuItem | null = store ? { key: "zugang", label: "Verbindung bearbeiten", onSelect: () => zuStore(store.verbindungId) } : null;
  const einrichten = karte.einrichten;
  const zuerst: ActionMenuItem | null = z
    ? { key: "abrufen", label: "Jetzt abrufen", disabled: !abruf.abrufbar(z).geht, onSelect: () => void abruf.abrufen(z) }
    : !karte.ohneDatei
      ? { key: "datei", label: "Datei importieren", onSelect: () => dateiFuer(karte.id) }
      : einrichten
        ? { key: "einrichten", label: "Abruf einrichten", onSelect: () => zuStore(einrichten) }
        : verbindung;
  return [
    ...(amazonKarte && amazon ? [amazonMenuePunkt(amazon)] : []),
    ...(zuerst ? [zuerst] : []),
    ...(vonHand.konten.has(karte.id) ? [{ key: "von-hand", label: "Umsatz eintragen …", onSelect: () => vonHand.eintragen(karte.id) }] : []),
    { key: "auszuege", label: "Kontoauszüge", onSelect: () => zuAuszuegen(karte.id) },
    { key: "name", label: "Name und Zweck …", onSelect: () => nameUndZweck(karte.id) },
    ...(z
      ? [
          {
            key: "zugang",
            label: "Verbindung bearbeiten",
            disabled: abruf.zugangGesperrt(z),
            beschreibung: abruf.abrufbar(z).grund?.id,
            onSelect: () => (z.art === "enablebanking" ? zuVerbindungen() : abruf.zugangAendern(z)),
          },
        ]
      : []),
    ...(verbindung && verbindung !== zuerst ? [verbindung] : []),
    alle,
  ];
}
