import { formatEuro } from "@haben/core";
import {
  BANK_CSV_FIELDS,
  type BankCsvField,
  type BankCsvFile,
  type BankCsvMapping,
  headerOf,
  parseMappedStatement,
  readBankCsv,
  sameHeader,
  sampleValue,
  unassignedDirection,
} from "@haben/import/bank-zuordnung";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { importBankCsv } from "../server/functions/bank-csv.ts";
import { DublettenHinweis, KENNZEICHEN_ID, VorzeichenFeld } from "./BankCsvVorzeichen.tsx";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import {
  type ZuordnungStart,
  hakenSetzen,
  hakenVomVorigenKonto,
  hinweiseZurZuordnung,
  kontoNachladen,
  richtungenText,
  spalteWaehlen,
  zeigtZurueckgesetzt,
  zuordnungBeginnen,
  zuordnungFuerKonto,
  zuordnungNachladen,
  zurueckgesetztText,
} from "./bank-csv-zuordnung-start.ts";

export type ImportedCsv = Awaited<ReturnType<typeof importBankCsv>>;
export type ZuordnungKonto = { id: string; name: string; purpose: string; csvMapping: BankCsvMapping | null };

function useKontoAuswahl(accounts: ZuordnungKonto[], accountId: string) {
  // Das Konto beim Öffnen: wechselt die Seite dahinter, bleibt das Ziel des Imports
  const [vorgabe] = useState(accountId);
  const [konto, setKonto] = useState(accounts.some((a) => a.id === vorgabe) ? vorgabe : "");
  const [manuellGeaendert, setManuellGeaendert] = useState(false);
  useEffect(() => setKonto((bisher) => kontoNachladen(bisher, vorgabe, accounts, manuellGeaendert)), [vorgabe, accounts, manuellGeaendert]);
  return { konto, setKonto, setManuellGeaendert };
}

function useBankCsv(file: File) {
  const [csv, setCsv] = useState<BankCsvFile | { error: string } | null>(null);
  useEffect(() => {
    void file.arrayBuffer().then((buffer) => setCsv(readBankCsv(new Uint8Array(buffer))));
  }, [file]);
  return { csv, records: csv && !("error" in csv) ? csv.records : null };
}

/** Zuordnung im Dialog: beginnt mit der gespeicherten oder einem Vorschlag und lädt nach, bis die Person etwas ändert */
function useZuordnung(records: BankCsvFile["records"] | null, stored: BankCsvMapping | null) {
  const [start, setStart] = useState<ZuordnungStart | null>(null);
  const [bearbeitet, setBearbeitet] = useState(false);
  useEffect(() => {
    if (records) setStart((bisher) => zuordnungNachladen(bisher, records, stored, bearbeitet));
  }, [records, stored, bearbeitet]);
  const changeMapping = (patch: Partial<BankCsvMapping>) => {
    setBearbeitet(true);
    setStart((bisher) => (bisher ? { ...bisher, mapping: { ...bisher.mapping, ...patch }, saved: false } : bisher));
  };
  const setColumn = (key: BankCsvField, value: string) => {
    setBearbeitet(true);
    setStart((bisher) => bisher && spalteWaehlen(bisher, key, value === "" ? null : Number(value)));
  };
  const setHaken = (invertSign: boolean) => {
    setBearbeitet(true);
    setStart((bisher) => bisher && hakenSetzen(bisher, invertSign));
  };
  return { start, setStart, setBearbeitet, changeMapping, setColumn, setHaken };
}

/** Was die Zuordnung im Dialog ergibt und welche Hinweise dazu stehen */
function useAuswertung(records: BankCsvFile["records"] | null, start: ZuordnungStart | null, stored: BankCsvMapping | null) {
  const result = useMemo(() => (records && start ? parseMappedStatement(records, start.headerRow, start.mapping) : null), [records, start]);
  const offen = useMemo(() => (records && start ? unassignedDirection(records, start.headerRow, start.mapping) : null), [records, start]);
  // Die Datei hat die Kopfzeile der Zuordnung am Konto: „Zuordnung ändern“ statt einer unbekannten Bank
  const bekannt = Boolean(stored && start && sameHeader(stored.header, start.mapping.header));
  const geaendert = start && hinweiseZurZuordnung(stored, start.mapping);
  const vomVorigenKonto = hakenVomVorigenKonto(start, stored);
  const ok = result?.rows.filter((r) => r.transaction).length ?? 0;
  return { result, ok, offen, bekannt, geaendert, vomVorigenKonto };
}

/** Felder nach Gewicht: ohne Pflicht kein Umsatz, die Gegenseite braucht der Abgleich, der Rest ist eingeklappt */
const PFLICHT: readonly BankCsvField[] = ["bookingDate", "amount", "direction", "debit", "credit"];
const GEGENSEITE: readonly BankCsvField[] = ["counterpartyName", "counterpartyIban", "purpose"];
const WEITERE: readonly BankCsvField[] = ["valueDate", "currency", "type", "bankReference"];
/** Welcher Tag bei einer Kreditkarte zählt (docs/bank.md, Kreditkarte): Viele Exporte nennen den Einkauf und seine Buchung */
const KARTENTAG = "Bei Kreditkarten am besten der Tag des Einkaufs, gleich ab dem ersten Import. In der EÜR bestimmt er das Jahr.";
/** So viele fehlerfreie Zeilen zeigt die Vorschau; Fehler stehen alle davor */
const SHOWN_OK = 5;

/**
 * Spalten einer Bank-CSV zuordnen, die Haben nicht kennt (#1275, docs/bank-spaltenzuordnung.md). Die Vorschau rechnet der Browser mit
 * demselben Parser wie der Server; die Datei geht erst beim Import an den Server. Haben speichert die Zuordnung am
 * Konto, der nächste Export mit derselben Kopfzeile geht ohne diesen Dialog durch.
 */
export function BankCsvZuordnung({
  file,
  accounts,
  accountId,
  onClose,
  onImported,
}: {
  file: File;
  /** Bankkonten ohne Zahlungsdienstleister: die Datei nennt keine IBAN, das Konto wählt man hier */
  accounts: ZuordnungKonto[];
  accountId: string;
  onClose: () => void;
  onImported: (result: ImportedCsv) => void;
}) {
  const importFn = useServerFn(importBankCsv);
  const { busy, notice, setNotice, run } = useAction();
  const { konto, setKonto, setManuellGeaendert: setKontoBearbeitet } = useKontoAuswahl(accounts, accountId);
  const { csv, records } = useBankCsv(file);
  const { form, error, check } = useSubmitCheck({ konto: konto ? null : "Wähle das Konto, zu dem die Datei gehört." });
  const gewaehlt = accounts.find((a) => a.id === konto);
  const stored = gewaehlt?.csvMapping ?? null;

  const { start, setStart, setBearbeitet, changeMapping, setColumn, setHaken } = useZuordnung(records, stored);

  const { result, ok, offen, bekannt, geaendert, vomVorigenKonto } = useAuswertung(records, start, stored);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || !start || !result) return;
    if (result.problem) {
      setNotice({ tone: "danger", text: result.problem });
      return;
    }
    const data = new FormData();
    data.set("file", file);
    data.set("options", JSON.stringify({ accountId: konto, headerRow: start.headerRow, mapping: start.mapping }));
    void run(async () => onImported(await importFn({ data })));
  };

  const columnSelect = (key: BankCsvField, hint?: string) => {
    const field = BANK_CSV_FIELDS.find((f) => f.key === key)!;
    return (
      start &&
      records && (
        <Field
          label={field.label}
          hint={hint ?? ("hint" in field ? field.hint : undefined)}
          describedBy={key === "direction" && offen ? KENNZEICHEN_ID : undefined}
          announceHint={key === "bookingDate"}
          key={key}
        >
          {(control) => (
            <select {...control} value={start.mapping.columns[key] ?? ""} onChange={(e) => setColumn(key, e.target.value)}>
              <option value="">– nicht übernehmen –</option>
              <SpaltenOptionen records={records} start={start} />
            </select>
          )}
        </Field>
      )
    );
  };

  return (
    <FormDialog open title="Spalten zuordnen" onClose={onClose}>
      <form ref={form} onSubmit={onSubmit} noValidate aria-describedby="csv-zuordnung-intro">
        <p id="csv-zuordnung-intro" className="small muted">
          {bekannt
            ? `„${file.name}“ mit der Zuordnung dieses Kontos. Eine geänderte gilt ab diesem Import.`
            : `Haben kennt das Format von „${file.name}“ nicht. Die Zuordnung merkt sich Haben am Konto.`}
        </p>
        <Field
          label="Konto"
          error={error("konto")}
          hint={zeigtZurueckgesetzt(start, konto, records, stored) ? zurueckgesetztText(start, vomVorigenKonto, offen) : undefined}
          announceHint
        >
          {(control) => (
            <select
              {...control}
              value={konto}
              required
              onChange={(e) => {
                setKonto(e.target.value);
                setKontoBearbeitet(true);
                setBearbeitet(true);
                const next = accounts.find((a) => a.id === e.target.value)?.csvMapping ?? null;
                if (records) setStart((bisher) => bisher && zuordnungFuerKonto(bisher, records, next));
              }}
            >
              <option value="">Konto wählen</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {csv && "error" in csv && (
          <div className="banner banner-danger" role="alert">
            {csv.error}
          </div>
        )}
        {!csv && <p className="small muted">Datei wird gelesen …</p>}
        {result && <Vorschau result={result} ok={ok} />}
        {start?.saved && <p className="small muted">Zuordnung vom letzten Import in dieses Konto.</p>}
        {geaendert?.dubletten && <DublettenHinweis vorzeichen={geaendert.vorzeichen} />}
        {start && records && (
          <>
            <section className="form-section" aria-labelledby="csv-zuordnung-pflicht">
              <h3 id="csv-zuordnung-pflicht">Buchungstag und Betrag</h3>
              <div className="form-grid">
                {PFLICHT.map((key) => columnSelect(key, key === "bookingDate" && gewaehlt?.purpose === "kreditkarte" ? KARTENTAG : undefined))}
              </div>
              <VorzeichenFeld
                mapping={start.mapping}
                geaendert={geaendert?.vorzeichen ?? false}
                entfallen={start.umkehrenEntfallen ?? false}
                vomVorigenKonto={vomVorigenKonto}
                offen={offen}
                onInvertSign={setHaken}
              />
            </section>
            <section className="form-section" aria-labelledby="csv-zuordnung-gegenseite">
              <h3 id="csv-zuordnung-gegenseite">Gegenseite</h3>
              <div className="form-grid">{GEGENSEITE.map((key) => columnSelect(key))}</div>
            </section>
            <details className="form-section" open={Boolean(result?.problem) || undefined}>
              <summary className="small">Weitere Spalten, Kopfzeile und Zahlenformat</summary>
              <div className="form-grid" style={{ marginTop: 12 }}>
                {WEITERE.map((key) => columnSelect(key))}
                <Field label="Kopfzeile" hint="Die Zeile mit den Spaltennamen">
                  {(control) => (
                    <select
                      {...control}
                      value={start.headerRow}
                      onChange={(e) => {
                        setBearbeitet(true);
                        setStart(zuordnungBeginnen(records, stored, Number(e.target.value)));
                      }}
                    >
                      {records.slice(0, 40).map((r, index) => (
                        <option key={r.line} value={index}>
                          Zeile {r.line}: {headerOf(r.cells).join(" · ").slice(0, 80)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field label="Zahlenformat">
                  {(control) => (
                    <select {...control} value={start.mapping.amountFormat} onChange={(e) => changeMapping({ amountFormat: e.target.value as "de" | "en" })}>
                      <option value="de">1.234,56 (deutsch)</option>
                      <option value="en">1,234.56 (englisch)</option>
                    </select>
                  )}
                </Field>
              </div>
            </details>
          </>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Importiere …" : `${ok} ${ok === 1 ? "Umsatz" : "Umsätze"} importieren`}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Je Spalte der Datei ihr Name mit einem Wert daraus */
function SpaltenOptionen({ records, start }: { records: BankCsvFile["records"]; start: ZuordnungStart }) {
  return start.mapping.header.map((name, index) => {
    const sample = sampleValue(records, start.headerRow, index);
    return (
      <option key={index} value={index}>
        {name || `Spalte ${index + 1}`}
        {sample && ` – ${sample.slice(0, 30)}`}
      </option>
    );
  });
}

function Vorschau({ result, ok }: { result: ReturnType<typeof parseMappedStatement>; ok: number }) {
  const fehler = result.rows.filter((r) => r.errors.length > 0);
  const shown = [...fehler, ...result.rows.filter((r) => r.transaction).slice(0, SHOWN_OK)];
  const hidden = ok - Math.min(ok, SHOWN_OK);
  const richtungen = richtungenText(result.rows.flatMap((r) => (r.transaction ? [r.transaction.amount] : [])));
  return (
    <section className="stack" aria-labelledby="csv-zuordnung-vorschau" style={{ gap: 8 }}>
      <h3 id="csv-zuordnung-vorschau" style={{ margin: 0 }}>
        Vorschau
      </h3>
      {result.problem ? (
        <div className="banner banner-danger" role="alert">
          {result.problem}
        </div>
      ) : (
        <p className="small" style={{ margin: 0 }} role="status">
          {ok} {ok === 1 ? "Umsatz" : "Umsätze"}
          {fehler.length > 0 && `, ${fehler.length} ${fehler.length === 1 ? "Zeile" : "Zeilen"} mit Fehlern, die Haben nicht übernimmt`}. {richtungen}. Schon
          vorhandene Umsätze überspringt der Import.
        </p>
      )}
      {shown.length > 0 && (
        <ul className="csv-vorschau">
          {shown.map(({ line, errors, transaction }) => (
            <li key={line}>
              {transaction ? (
                <>
                  <span className="csv-vorschau-kopf">
                    <span>{formatDate(transaction.bookingDate)}</span>
                    <span className="num">{formatEuro(transaction.amount)}</span>
                  </span>
                  <span className="small muted">{[transaction.counterpartyName, transaction.purpose].filter(Boolean).join(" · ") || `Zeile ${line}`}</span>
                </>
              ) : (
                <span className="small" style={{ color: "var(--danger-ink)" }}>
                  Zeile {line}: {errors.join(" ")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          und {hidden} weitere {hidden === 1 ? "Umsatz" : "Umsätze"}
        </p>
      )}
    </section>
  );
}
