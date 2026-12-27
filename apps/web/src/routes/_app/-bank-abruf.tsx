import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useFintsAbruf, type FintsZustand } from "../../components/FintsAbruf.tsx";
import { KonfliktKlaeren } from "../../components/ImportKonflikt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { usePspAbruf } from "../../components/ZahlungsdienstleisterAbruf.tsx";
import { quelleZuAnbieter } from "../../lib/import-quelle.ts";
import type { Kontokarte } from "../../lib/kontenkarten.ts";
import { hinweisText, type Loesung, loesungFuer, sammelHinweis, verbindungsAnker } from "../../lib/verbindungen.ts";
import type { Notice } from "../../lib/use-action.ts";
import type { Data } from "./-bank-daten.ts";
import type { VonHandAktion } from "./-bank-kartenleiste.tsx";
import { useEnableBankingAbruf } from "./-bank-verbindung.tsx";

/*
 * Abruf der Konten für Bankseite und Seite Verbindungen (#1951): eine Stelle, die zu einer Karte die Verbindung findet
 * und sie abruft, ihren Zugang ändert oder trennt, gleich ob Enable Banking, FinTS oder ein Zahlungsdienstleister. Formulare,
 * Schritte der Bank und Meldungen stehen im `bereich`, den die Seite unter Kacheln bzw. Kopf stellt.
 */

export type Zugang = NonNullable<Kontokarte["zugang"]>;

/**
 * Wohin der Knopf bei einem Zugang der Art „store“ führt (#2900, #3138): der eingeklappte Abschnitt der Verbindung unter
 * Einstellungen › Bank, bei App Store und Google Play der der Stores, sonst der von Etsy bzw. Amazon
 */
export const verbindungsZiel = (verbindungId: string) => ({ to: "/einstellungen", search: { bereich: "bank" }, hash: verbindungsAnker(verbindungId) }) as const;

type AbrufDaten = Pick<Data, "sync" | "fints" | "zahlungsdienstleister">;

export function useKontoAbruf(
  data: AbrufDaten,
  {
    fintsZustand,
    connecting,
    setConnecting,
    result,
    wahl,
    von,
  }: {
    fintsZustand: FintsZustand;
    connecting: boolean;
    setConnecting: (v: boolean) => void;
    result: { ok: boolean; message: string } | null;
    wahl: { id: string; hinweis: string | null } | null;
    von: "/bank" | "/einstellungen";
  },
) {
  const eb = useEnableBankingAbruf({ sync: data.sync, connecting, setConnecting, result, wahl, von });
  const fints = useFintsAbruf(data.fints, fintsZustand);
  const psp = usePspAbruf(data.zahlungsdienstleister);
  /** Ein Konflikt ist geklärt, bis zum nächsten Abruf oder zum Trennen */
  const [geklaert, setGeklaert] = useState<{ kontoId: string; meldung: Notice } | null>(null);
  // Etsy und vivid rufen in ihrem eigenen Abschnitt ab: Bringt das einen neuen Konflikt, stimmt die Meldung nicht mehr
  const wiederOffen = geklaert !== null && konflikteVon(data, geklaert.kontoId).konflikte.length > 0;

  const finde = (z: Zugang) => ({
    eb: z.art === "enablebanking" ? data.sync.connections.find((c) => c.id === z.verbindungId) : undefined,
    fints: z.art === "fints" ? data.fints.connections.find((c) => c.id === z.verbindungId) : undefined,
    psp: z.art === "psp" ? data.zahlungsdienstleister.verbindungen.find((v) => v.id === z.verbindungId) : undefined,
  });

  /** Ob „Jetzt abrufen“ geht; FinTS nennt den Grund, wenn nicht (an einer anderen Zeile läuft etwas) */
  function abrufbar(z: Zugang): { geht: boolean; grund: { id: string; text: string } | null } {
    const v = finde(z);
    if (v.eb) return { geht: v.eb.status === "aktiv" && !eb.gesperrt, grund: null };
    if (v.fints) return { geht: fints.configured && !fints.gesperrt && !fintsZustand.verbinden, grund: fints.grund(v.fints) };
    if (v.psp) return { geht: !psp.gesperrt, grund: null };
    return { geht: false, grund: null };
  }

  async function abrufen(z: Zugang) {
    setGeklaert(null);
    const v = finde(z);
    if (v.eb) await eb.abrufen(v.eb);
    else if (v.fints) await fints.abrufen(v.fints);
    else if (v.psp) await psp.abrufen(v.psp);
  }

  /** Läuft gerade eine Anfrage an diese Verbindung: „Rufe ab …“ statt „Jetzt abrufen“ */
  function laeuft(z: Zugang): boolean {
    const v = finde(z);
    return (v.eb && eb.laeuft(v.eb) === "abruf") || (v.fints && fints.laeuft(v.fints) === "abruf") || (v.psp && psp.laeuft(v.psp) === "abruf") || false;
  }

  /** „Zugang ändern“ bei FinTS wartet überall wie „Jetzt abrufen“ (#3863); den Grund nennt abrufbar */
  const zugangGesperrt = (z: Zugang) => z.art === "fints" && (fints.gesperrt || fints.verbinden);

  /** Zugang ändern: FinTS im Formular, Zahlungsdienstleister im Dialog, Enable Banking mit neuer Anmeldung bei der Bank */
  function zugangAendern(z: Zugang) {
    const v = finde(z);
    if (v.eb) void eb.erneuern(v.eb);
    else if (v.fints) fints.zugangAendern(v.fints);
    else if (v.psp) psp.bearbeiten(v.psp);
  }

  /** „Konten wählen“ bei Enable Banking (#2168), ohne neue Anmeldung bei der Bank */
  function kontenWaehlen(z: Zugang) {
    const v = finde(z);
    if (v.eb) eb.kontenWaehlen(v.eb);
  }

  function trennen(z: Zugang) {
    setGeklaert(null);
    const v = finde(z);
    if (v.eb) eb.trennenFragen(v.eb);
    else if (v.fints) fints.trennenFragen(v.fints);
    else if (v.psp) psp.entfernenFragen(v.psp);
  }

  /**
   * Alle Verbindungen nacheinander abrufen, FinTS zuletzt. Verlangt eine FinTS-Bank einen Schritt, endet der Durchgang:
   * Der Schritt bleibt offen und die übrigen warten auf „Jetzt abrufen“ an ihrer Zeile. Bis dahin startet keine Aktion für
   * FinTS, sonst ersetzte der Schritt ihren (#3863)
   */
  async function alleAbrufen() {
    setGeklaert(null);
    fintsZustand.setAlleLaeuft(true);
    try {
      await eb.alleAbrufen();
      for (const v of data.zahlungsdienstleister.verbindungen) await psp.abrufen(v);
      await fints.alleAbrufen();
    } finally {
      fintsZustand.setAlleLaeuft(false);
    }
  }
  /** Eine Anfrage läuft irgendwo, oder ein Schritt der Bank ist offen */
  const beschaeftigt = eb.gesperrt || fints.gesperrt || psp.gesperrt;

  return {
    eb,
    fints,
    psp,
    finde,
    abrufbar,
    abrufen,
    laeuft,
    zugangGesperrt,
    zugangAendern,
    kontenWaehlen,
    trennen,
    alleAbrufen,
    setGeklaert,
    beschaeftigt,
    /** „Alle abrufen“ wartet auch auf das offene Formular „Über FinTS verbinden“ (#3863) */
    alleGesperrt: beschaeftigt || fints.verbinden,
    alleGrund: fints.alleGrund,
    sichtbar: eb.sichtbar || fints.sichtbar || psp.sichtbar,
    /** Sagt an, welche Banken noch fehlen; steht immer auf der Seite, sonst läse ein Screenreader den Hinweis nicht vor (#3863) */
    ansage: (
      <span className="visually-hidden" role="status">
        {fints.fehlen}
      </span>
    ),
    bereich: (
      <>
        {eb.bereich}
        {fints.bereich}
        {psp.bereich}
        <NoticeBanner notice={wiederOffen ? null : (geklaert?.meldung ?? null)} />
      </>
    ),
  };
}
export type KontoAbruf = ReturnType<typeof useKontoAbruf>;

/** Offene Konflikte eines Kontos aus dem Abruf, mit der Quelle für die Texte im Dialog */
export function konflikteVon(data: Pick<Data, "sync">, kontoId: string) {
  const konflikte = data.sync.konflikte.filter((k) => k.bankAccountId === kontoId);
  return { konflikte, quelle: quelleZuAnbieter(konflikte[0]?.provider ?? "bank") };
}

/**
 * Knopf, der den Status eines Kontos löst; null ohne Status. „Klären“ öffnet den Dialog des Konflikts, „Datei importieren“
 * die Dateiauswahl für dieses Konto, „Zur Store-Verbindung“ bzw. „Zur Verbindung“ die von App Store, Google Play, Etsy oder Amazon (#2900, #3138),
 * „Abruf einrichten“ den Abschnitt des Stores, „Umsatz eintragen …“ den Dialog, wo das Konto Umsätze von Hand nimmt (#3940)
 */
export function LoesungKnopf({
  karte,
  data,
  abruf,
  dateiFuer,
  vonHand,
  klein = false,
  beschreibung,
}: {
  karte: Pick<Kontokarte, "id" | "name" | "status" | "zugang" | "ohneDatei" | "einrichten" | "externeQuelle">;
  data: AbrufDaten;
  abruf: KontoAbruf;
  dateiFuer?: (kontoId: string) => void;
  vonHand?: VonHandAktion;
  klein?: boolean;
  /** ID des Grundes, wenn der Knopf gesperrt ist und die Seite den Grund zeigt */
  beschreibung?: string;
}) {
  const navigate = useNavigate();
  const loesung: Loesung | null = loesungFuer(karte);
  if (!loesung || (loesung.art === "datei" && !dateiFuer) || (loesung.art === "von-hand" && !vonHand?.konten.has(karte.id))) return null;
  // Neutral, auch bei einem Fehlschlag: Die Dringlichkeit zeigt der Status bzw. die Fläche des Hinweises, und die
  // Hauptaktion der Seite steht im Kopf (DESIGN.md, Knöpfe in Zeilen und Hinweisen)
  const klasse = `btn${klein ? " btn-sm" : ""}`;
  if (loesung.art === "klaeren") {
    const { konflikte, quelle } = konflikteVon(data, karte.id);
    return (
      <KonfliktKlaeren
        konflikte={konflikte}
        disabled={abruf.beschaeftigt}
        quelle={quelle}
        onGeklaert={(meldung) => abruf.setGeklaert({ kontoId: karte.id, meldung: { ...meldung, text: `${karte.name}: ${meldung.text}` } })}
        label={loesung.label}
        className={klasse}
      />
    );
  }
  const z = karte.zugang;
  const onClick = () => {
    if (loesung.art === "einrichten" && karte.einrichten) void navigate(verbindungsZiel(karte.einrichten));
    else if (loesung.art === "von-hand") vonHand?.eintragen(karte.id);
    else if (loesung.art === "store" && z) void navigate(verbindungsZiel(z.verbindungId));
    else if (loesung.art === "datei" || !z) dateiFuer?.(karte.id);
    else if (loesung.art === "abrufen") void abruf.abrufen(z);
    else if (loesung.art === "waehlen") abruf.kontenWaehlen(z);
    else abruf.zugangAendern(z);
  };
  const gesperrt = z !== null && (loesung.art === "abrufen" ? !abruf.abrufbar(z).geht : abruf.zugangGesperrt(z));
  return (
    <button type="button" className={klasse} onClick={onClick} disabled={gesperrt} aria-describedby={gesperrt ? beschreibung : undefined}>
      {z && loesung.art === "abrufen" && abruf.laeuft(z) ? "Rufe ab …" : loesung.label}
    </button>
  );
}

/**
 * Hinweis unter den Kacheln der Konten, nur wenn das gewählte Konto einen Status hat: der Satz links, der Knopf, der ihn löst,
 * rechts (DESIGN.md, Hinweis mit Aktion). Bei „Alle Konten“ ein Satz für alle mit dem Weg zu den Verbindungen.
 */
export function KontoHinweis({
  karte,
  alle,
  data,
  abruf,
  dateiFuer,
  vonHand,
  zuVerbindungen,
}: {
  karte: Kontokarte | null;
  alle: readonly Kontokarte[] | null;
  data: AbrufDaten;
  abruf: KontoAbruf;
  dateiFuer: (kontoId: string) => void;
  vonHand: VonHandAktion;
  zuVerbindungen: () => void;
}) {
  if (alle) {
    const satz = sammelHinweis(alle);
    if (!satz) return null;
    return (
      <div className="banner banner-warn banner-aktion konto-hinweis" role="status">
        <span>{satz}</span>
        <button type="button" className="btn btn-sm" onClick={zuVerbindungen}>
          Zu den Verbindungen
        </button>
      </div>
    );
  }
  if (!karte?.status) return null;
  // Der Grund steht im Seitenkopf neben den Aktionen des Kontos
  const grund = karte.zugang && abruf.abrufbar(karte.zugang).grund;
  return (
    <div className={`banner banner-${karte.status.tone === "danger" ? "danger" : "warn"} banner-aktion konto-hinweis`} role="status">
      <span>
        <strong>{karte.name}:</strong> {hinweisText(karte)}
      </span>
      <LoesungKnopf karte={karte} data={data} abruf={abruf} dateiFuer={dateiFuer} vonHand={vonHand} klein beschreibung={grund?.id} />
    </div>
  );
}
