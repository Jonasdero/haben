import { formatEuro, germanDay } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Notice, useAction } from "../lib/use-action.ts";
import { useErstesFeld } from "../lib/use-erstes-feld.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../lib/use-submit-check.ts";
import { getDocumentSettlements, reverseSettlementFn } from "../server/functions/documents.ts";
import { BelegVerrechnenFormular, tag, type Verrechnungen, worte } from "./BelegVerrechnenFormular.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

type Zeile = Verrechnungen["settlements"][number];

/**
 * Verrechnung eines Eingangsbelegs ohne Zahlung: Eine Gutschrift des Lieferanten gleicht eine oder mehrere Rechnungen aus
 * (#274), oder die Rechnung verbraucht das Guthaben einer Aufladung (#1908). Es entsteht kein Bankumsatz. Der Betrag
 * darf den offenen Rest keiner der beiden Seiten überschreiten; bei Teilverrechnung bleibt der Rest offen.
 */
export function BelegVerrechnung({ documentId, supplier, readOnly }: { documentId: string; supplier: string | null; readOnly: boolean }) {
  const laden = useServerFn(getDocumentSettlements);
  const router = useRouter();
  const [daten, setDaten] = useState<Verrechnungen | null>(null);
  const [ladefehler, setLadefehler] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  // Höchstens ein Formular ist offen: das für eine neue Verrechnung oder das zum Aufheben einer Zeile (deren id)
  const [offen, setOffen] = useState<string | null>(null);
  const knopf = useRef<HTMLButtonElement>(null);

  const holen = useCallback(async () => {
    try {
      setDaten(await laden({ data: documentId }));
      setLadefehler(null);
    } catch (error) {
      setLadefehler((error as Error).message);
    }
  }, [laden, documentId]);
  useEffect(() => {
    void holen();
  }, [holen]);

  if (ladefehler) return <p className="banner banner-danger">{ladefehler}</p>;
  if (!daten) return null;
  // Eine aufgehobene Verrechnung steht als Gegenzeile in der Liste; die Originalzeile selbst hat reversesId null und
  // bliebe sonst mit einem zweiten "Aufheben"-Knopf stehen. Beide Seiten ausblenden, wie in document-allocations.ts
  const aufgehoben = new Set(daten.settlements.map((s) => s.reversesId).filter((id): id is string => id !== null));
  const sichtbar = daten.settlements.filter((s) => !s.reversesId && !aufgehoben.has(s.id));
  const kannVerrechnen = !readOnly && daten.open !== 0 && daten.candidates.length + daten.topUps.length > 0;
  if (!kannVerrechnen && sichtbar.length === 0) return null;

  const zuSehen = worte(
    daten.candidates.length > 0 || sichtbar.some((s) => s.counterDocumentId),
    daten.topUps.length > 0 || sichtbar.some((s) => s.counterAllocationId),
  );
  const oeffnen = (formular: string) => {
    setNotice(null);
    setOffen(formular);
  };
  /** Nach dem Speichern: auch die Seite neu laden, sonst verlangte ihr GiroCode weiter den verrechneten Betrag */
  const fertig = (text: string) => {
    setOffen(null);
    setNotice({ tone: "ok", text, fokus: true });
    void holen();
    void router.invalidate();
  };

  return (
    <section className="card" aria-labelledby="verrechnung-titel">
      <h2 id="verrechnung-titel">Verrechnung</h2>
      <p className="small muted" style={{ margin: 0 }}>
        {zuSehen.satz} Offen: <span className="amount">{formatEuro(daten.open)}</span>
      </p>
      {sichtbar.length > 0 && (
        <ul className="plain-list">
          {sichtbar.map((s) => (
            <VerrechnungZeile
              key={s.id}
              s={s}
              supplier={supplier}
              readOnly={readOnly}
              offen={offen === s.id}
              oeffnen={() => oeffnen(s.id)}
              schliessen={() => setOffen(null)}
              fertig={fertig}
            />
          ))}
        </ul>
      )}
      {kannVerrechnen && offen !== "neu" && (
        <div className="actions">
          <button ref={knopf} type="button" className="btn" onClick={() => oeffnen("neu")}>
            {worte(daten.candidates.length > 0, daten.topUps.length > 0).knopf}
          </button>
        </div>
      )}
      {offen === "neu" && (
        <BelegVerrechnenFormular
          documentId={documentId}
          daten={daten}
          fertig={fertig}
          abbrechen={() => {
            flushSync(() => setOffen(null));
            knopf.current?.focus();
          }}
        />
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}

/** Womit verrechnet ist, etwa „30,00 € mit der Aufladung über 90,00 € vom 10.11.2026 · Funknetz Mobil“ */
function gegenseite(s: Zeile, supplier: string | null): string {
  const [was, betrag, datum, wer] = s.counterAllocationId
    ? ["der Aufladung", Math.abs(s.topUpAmount ?? 0), s.topUpDate, s.topUpCounterparty || s.topUpPurpose]
    : ["dem Beleg", s.counterGross ?? 0, s.counterDate, s.counterSupplier ?? supplier];
  return [`mit ${was} über ${formatEuro(betrag)} vom ${tag(datum)}`, wer].filter(Boolean).join(" · ");
}

/** Eine Verrechnung in der Liste, mit „Aufheben“ und dem Formular dafür */
function VerrechnungZeile({
  s,
  supplier,
  readOnly,
  offen,
  oeffnen,
  schliessen,
  fertig,
}: {
  s: Zeile;
  supplier: string | null;
  readOnly: boolean;
  offen: boolean;
  oeffnen: () => void;
  schliessen: () => void;
  fertig: (text: string) => void;
}) {
  const text = useId();
  const knopf = useRef<HTMLButtonElement>(null);
  return (
    <li style={{ display: "flex", gap: "8px 12px", alignItems: "center", flexWrap: "wrap" }}>
      <span id={text} style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {tag(s.date)}: <span className="amount">{formatEuro(Math.abs(s.amount))}</span> {gegenseite(s, supplier)}
      </span>
      {s.note && <span className="small muted">{s.note}</span>}
      {!readOnly && !offen && (
        <button ref={knopf} type="button" className="btn btn-sm" aria-describedby={text} onClick={oeffnen}>
          Aufheben
        </button>
      )}
      {offen && (
        <AufhebenFormular
          s={s}
          fertig={fertig}
          abbrechen={() => {
            flushSync(schliessen);
            knopf.current?.focus();
          }}
        />
      )}
    </li>
  );
}

/** Aufheben einer Verrechnung; es wirkt am Tag der Aufhebung, deshalb fragt es ein eigenes Datum ab (heute vorbelegt) */
function AufhebenFormular({ s, fertig, abbrechen }: { s: Zeile; fertig: (text: string) => void; abbrechen: () => void }) {
  const aufheben = useServerFn(reverseSettlementFn);
  const action = useAction();
  useFokusNachSperre(action.busy);
  const felder = useErstesFeld<HTMLDivElement>();
  const [datum, setDatum] = useState(germanDay);
  const [grund, setGrund] = useState("");
  // Die Aufhebung wirkt frühestens am Tag der Verrechnung
  const pruefung = useSubmitCheck({ datum: datumFehler(datum, s.date, germanDay()) });
  const speichern = () =>
    action.run(async () => {
      await aufheben({ data: { id: s.id, date: datum, ...(grund.trim() ? { note: grund.trim() } : {}) } });
      fertig("Verrechnung aufgehoben");
    });
  return (
    <form
      ref={pruefung.form}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (pruefung.check()) void speichern();
      }}
      style={{ flexBasis: "100%", minWidth: 0 }}
    >
      <div ref={felder} className="stack">
        <div className="form-row cols-2">
          <Field label="Tag der Aufhebung" hint="Wirkt an diesem Tag, nicht rückwirkend." error={pruefung.error("datum")}>
            {(control) => <DatumFeld {...control} required min={s.date} max={germanDay()} value={datum} onChange={setDatum} />}
          </Field>
          <Field label="Grund (optional)">{(control) => <input {...control} value={grund} onChange={(e) => setGrund(e.target.value)} />}</Field>
        </div>
        <NoticeBanner notice={action.notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={abbrechen} disabled={action.busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={action.busy}>
            Aufheben
          </button>
        </div>
      </div>
    </form>
  );
}
