import { amountError, formatDecimal, formatEuro, germanDay, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { useErstesFeld } from "../lib/use-erstes-feld.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../lib/use-submit-check.ts";
import { type getDocumentSettlements, settleDocumentsFn, settleWithTopUpFn } from "../server/functions/documents.ts";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

export type Verrechnungen = Awaited<ReturnType<typeof getDocumentSettlements>>;

/** Datum als Text; Belegdaten sind optional, ein leerer Wert bleibt leer statt „Invalid Date“ */
export const tag = (wert: string | null | undefined) => (wert ? formatDate(wert) : "ohne Datum");

/** Womit die Karte verrechnet, je nachdem, was es für den Beleg gibt */
const WORTE = {
  beleg: {
    satz: "Gutschrift und Rechnung desselben Lieferanten gleichen sich ohne Zahlung aus.",
    knopf: "Mit einem Beleg verrechnen",
    feld: "Gegenbeleg",
    hinweis: "Offene Belege desselben Lieferanten mit umgekehrtem Vorzeichen",
    fehlt: "Wähle den Gegenbeleg.",
  },
  aufladung: {
    satz: "Aufgeladenes Guthaben gleicht den Beleg ohne weitere Zahlung aus.",
    knopf: "Mit einer Aufladung verrechnen",
    feld: "Aufladung",
    hinweis: "Aufladungen mit übrigem Guthaben",
    fehlt: "Wähle die Aufladung.",
  },
  beides: {
    satz: "Eine Gutschrift desselben Lieferanten oder aufgeladenes Guthaben gleicht den Beleg ohne weitere Zahlung aus.",
    knopf: "Mit Beleg oder Aufladung verrechnen",
    feld: "Verrechnen mit",
    hinweis: "Offene Belege desselben Lieferanten mit umgekehrtem Vorzeichen oder Aufladungen mit übrigem Guthaben",
    fehlt: "Wähle den Gegenbeleg oder die Aufladung.",
  },
} as const;
export const worte = (belege: boolean, aufladungen: boolean) => WORTE[!aufladungen ? "beleg" : belege ? "beides" : "aufladung"];

/** Eingaben und Prüfung einer neuen Verrechnung; `fertig` bekommt nach dem Speichern die Meldung */
function useVerrechnen(documentId: string, daten: Verrechnungen, fertig: (text: string) => void) {
  const mitBeleg = useServerFn(settleDocumentsFn);
  const mitAufladung = useServerFn(settleWithTopUpFn);
  const action = useAction();
  useFokusNachSperre(action.busy);
  // Die einzige Aufladung desselben Lieferanten ist vorgewählt; eine fremde wählt man bewusst
  const eigene = daten.topUps.filter((a) => a.sameSupplier);
  const vorwahl = daten.candidates.length === 0 && eigene.length === 1 ? eigene[0] : undefined;
  const hoechstens = (rest: number) => Math.min(Math.abs(daten.open), Math.abs(rest));
  const [counterId, setCounterId] = useState(vorwahl?.id ?? "");
  const [betrag, setBetrag] = useState(vorwahl ? formatDecimal(hoechstens(vorwahl.rest)) : "");
  const [grund, setGrund] = useState("");
  const [datum, setDatumWert] = useState(vorwahl?.suggested ?? germanDay());
  const [datumVonHand, setDatumVonHand] = useState(false);
  const aufladung = daten.topUps.find((a) => a.id === counterId);
  const gegenseite = aufladung ?? daten.candidates.find((c) => c.id === counterId);
  const moeglich = gegenseite ? hoechstens(gegenseite.rest) : 0;
  const cents = parseEuro(betrag);
  // Was eine Aufladung verbraucht, sagt schon der Beleg; bei einer Gutschrift nennt der Grund die Rechnung
  const grundNoetig = !aufladung && daten.candidates.length > 0;
  const zuViel = gegenseite && cents !== null && cents > moeglich ? `Trag höchstens ${formatEuro(moeglich)} ein.` : null;
  const pruefung = useSubmitCheck({
    counter: gegenseite ? null : worte(daten.candidates.length > 0, daten.topUps.length > 0).fehlt,
    betrag: cents !== null && cents > 0 ? zuViel : amountError("einen Betrag über 0", 4_990),
    datum: datumFehler(datum, aufladung?.earliest ?? "", germanDay()),
    grund: grundNoetig && !grund.trim() ? "Trag den Grund der Verrechnung ein, etwa „Gutschrift Rechnung 12345“." : null,
  });

  /** Belegt Betrag und Tag vor: das Mögliche, bei einer Aufladung am Tag, an dem Rechnung und Guthaben da sind. Ein selbst gewählter Tag bleibt */
  const waehlen = (id: string) => {
    setCounterId(id);
    const topUp = daten.topUps.find((a) => a.id === id);
    const gewaehlt = topUp ?? daten.candidates.find((c) => c.id === id);
    setBetrag(gewaehlt ? formatDecimal(hoechstens(gewaehlt.rest)) : "");
    if (!datumVonHand || (topUp && datum < topUp.earliest)) setDatumWert(topUp?.suggested ?? germanDay());
  };
  const setDatum = (wert: string) => {
    setDatumWert(wert);
    setDatumVonHand(true);
  };

  const speichern = () =>
    action.run(async () => {
      if (cents === null) return;
      const angaben = { documentId, amount: cents, date: datum, note: grund.trim() };
      if (aufladung) await mitAufladung({ data: { ...angaben, allocationId: aufladung.id } });
      else await mitBeleg({ data: { ...angaben, counterDocumentId: counterId } });
      fertig(`Verrechnet: ${formatEuro(cents)}`);
    });

  return { counterId, waehlen, aufladung, betrag, setBetrag, grund, setGrund, grundNoetig, datum, setDatum, moeglich, pruefung, speichern, action };
}

/** Auswahl der Gegenseite. Aufladungen anderer Anbieter stehen immer in ihrer eigenen Gruppe, damit keine aus Versehen verbraucht wird */
function Gegenseiten({ daten }: { daten: Verrechnungen }) {
  const aufladung = (a: Verrechnungen["topUps"][number]) => (
    <option key={a.id} value={a.id}>
      {tag(a.date)} · übrig {formatEuro(a.rest)} · {a.counterparty || a.purpose}
    </option>
  );
  const belege = daten.candidates.map((c) => (
    <option key={c.id} value={c.id}>
      {tag(c.date)} · {formatEuro(c.gross)} · offen {formatEuro(c.rest)}
    </option>
  ));
  const eigene = daten.topUps.filter((a) => a.sameSupplier).map(aufladung);
  const andere = daten.topUps.filter((a) => !a.sameSupplier).map(aufladung);
  if (andere.length === 0 && (belege.length === 0 || eigene.length === 0)) return [...belege, ...eigene];
  return (
    <>
      {belege.length > 0 && <optgroup label="Belege">{belege}</optgroup>}
      {eigene.length > 0 && <optgroup label="Aufladungen desselben Lieferanten">{eigene}</optgroup>}
      {andere.length > 0 && <optgroup label="Aufladungen anderer Anbieter">{andere}</optgroup>}
    </>
  );
}

/** Was der Tag bedeutet, passend zur Wahl */
function tagHinweis(daten: Verrechnungen, aufladung: Verrechnungen["topUps"][number] | undefined): string {
  if (aufladung) return `Frühestens am ${tag(aufladung.earliest)}, vorher waren Rechnung oder Guthaben noch nicht frei.`;
  if (daten.candidates.length === 0) return "Frühestens der Tag, an dem Rechnung und Guthaben da sind.";
  return "Verrechnet wird an diesem Tag, nicht rückwirkend.";
}

/** Formular einer neuen Verrechnung: Gegenbeleg oder Aufladung, Betrag (vorbelegt mit dem Möglichen), Tag und Grund */
export function BelegVerrechnenFormular({
  documentId,
  daten,
  fertig,
  abbrechen,
}: {
  documentId: string;
  daten: Verrechnungen;
  fertig: (text: string) => void;
  abbrechen: () => void;
}) {
  const v = useVerrechnen(documentId, daten, fertig);
  const felder = useErstesFeld<HTMLDivElement>();
  const texte = worte(daten.candidates.length > 0, daten.topUps.length > 0);
  return (
    <form
      ref={v.pruefung.form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (v.pruefung.check()) void v.speichern();
      }}
    >
      <div ref={felder} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
        <Field label={texte.feld} hint={texte.hinweis} error={v.pruefung.error("counter")}>
          {(control) => (
            <select {...control} required value={v.counterId} onChange={(e) => v.waehlen(e.target.value)}>
              <option value="">bitte wählen</option>
              <Gegenseiten daten={daten} />
            </select>
          )}
        </Field>
        <Field label="Betrag" hint={v.moeglich > 0 ? `Höchstens ${formatEuro(v.moeglich)}` : undefined} error={v.pruefung.error("betrag")}>
          {(control) => (
            <input
              {...control}
              required
              className="amount"
              inputMode="decimal"
              value={v.betrag}
              onChange={(e) => v.setBetrag(e.target.value)}
              placeholder="0,00"
            />
          )}
        </Field>
        <Field label="Tag der Aufrechnung" hint={tagHinweis(daten, v.aufladung)} announceHint error={v.pruefung.error("datum")}>
          {(control) => <DatumFeld {...control} required min={v.aufladung?.earliest} max={germanDay()} value={v.datum} onChange={v.setDatum} />}
        </Field>
        <Field
          label={v.grundNoetig ? "Grund" : "Grund (optional)"}
          hint={v.grundNoetig ? "Etwa „Gutschrift Rechnung 12345“" : undefined}
          error={v.pruefung.error("grund")}
        >
          {(control) => <input {...control} required={v.grundNoetig} value={v.grund} onChange={(e) => v.setGrund(e.target.value)} />}
        </Field>
        <NoticeBanner notice={v.action.notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={abbrechen} disabled={v.action.busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={v.action.busy}>
            Verrechnen
          </button>
        </div>
      </div>
    </form>
  );
}
