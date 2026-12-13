import { type FormEvent, useState } from "react";
import { formatDate } from "../lib/format.ts";
import { BankCsvZuordnung, type ImportedCsv, type ZuordnungKonto } from "./BankCsvZuordnung.tsx";
import { Field } from "./Field.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

type AbrufAusgelassen = NonNullable<ImportedCsv["abrufAusgelassen"]>;
export type AbrufAusnahme = { file: File; accountId: string; zuordnungBestaetigung?: string };

/**
 * Meldung nach einem Import. `datei` ist eine Datei, deren Spalten sich zuordnen lassen (#1275): eine unbekannte Bank
 * („Spalten zuordnen“) oder eine, die Haben mit der Zuordnung am Konto gelesen hat („Zuordnung ändern“).
 */
export type ImportMessage = {
  tone: "ok" | "danger" | "info";
  text: string;
  datei?: { file: File; aktion: "Spalten zuordnen" | "Zuordnung ändern" };
  /** Die Datei nennt kein Konto, das Haben findet (#1951): die Meldung fragt danach und importiert noch einmal */
  kontoWaehlen?: File;
  abrufAusnahme?: AbrufAusnahme;
};

type Importiert = Omit<ImportedCsv, "mitZuordnung" | "zuordnungGespeichert"> & Partial<Pick<ImportedCsv, "mitZuordnung" | "zuordnungGespeichert">>;

function datumsspanne({ von, bis }: Pick<AbrufAusgelassen, "von" | "bis">): string {
  return von === bis ? formatDate(von) : `${formatDate(von)} bis ${formatDate(bis)}`;
}

const umsatzAnzahl = (anzahl: number) => (anzahl === 1 ? "1 Umsatz" : `${anzahl} Umsätze`);

/** Zeilen der Datei bis zum letzten Umsatz von Hand übernimmt Haben nicht (#1867) */
function vonHandMeldungen(r: Importiert): ImportMessage[] {
  const hand = r.vonHandAusgelassen;
  if (!hand) return [];
  const text = `${r.filename}: ${umsatzAnzahl(hand.anzahl)} vom ${datumsspanne(hand)} für ${r.accountName} nicht importiert. Bis ${formatDate(hand.letzterEintrag)} hast du die Umsätze von Hand eingetragen.`;
  return [{ tone: "info", text }];
}

function abrufMeldungen(r: Importiert, file: File | undefined): ImportMessage[] {
  const abruf = r.abrufAusgelassen;
  if (!abruf) return [];
  const umsaetze = umsatzAnzahl(abruf.anzahl);
  return [
    {
      tone: "info",
      text: `${r.filename}: ${umsaetze} vom ${datumsspanne(abruf)} für ${r.accountName} nicht importiert. Ab ${formatDate(abruf.stichtag)} liefert der Abruf die Umsätze.`,
      abrufAusnahme: file ? { file, accountId: r.accountId, zuordnungBestaetigung: abruf.zuordnungBestaetigung } : undefined,
    },
  ];
}

export function importMessages(r: Importiert, file?: File): ImportMessage[] {
  const gespeichert = r.zuordnungGespeichert ? ` Spaltenzuordnung für ${r.accountName} gespeichert.` : "";
  return [
    {
      tone: "ok",
      text: `${r.filename}: ${r.added} neue Umsätze für ${r.accountName}${r.skipped ? `, ${r.skipped} schon vorhanden` : ""}.${gespeichert}`,
      datei: r.mitZuordnung && file ? { file, aktion: "Zuordnung ändern" } : undefined,
    },
    ...abrufMeldungen(r, file),
    ...vonHandMeldungen(r),
    ...(r.gap ? [{ tone: "danger" as const, text: r.gap }] : []),
    ...(r.quelle ? [{ tone: "danger" as const, text: r.quelle }] : []),
    ...r.warnings.map((w) => ({ tone: "info" as const, text: `${r.filename}: ${w}` })),
  ];
}

/** Meldungen des Dateiimports im Bankabgleich, mit dem Knopf zur Spaltenzuordnung */
export function ImportMeldungen({
  messages,
  accounts,
  accountId,
  onImported,
  alleKonten = [],
  onKontoGewaehlt,
  onTrotzAbruf,
  busy = false,
  onClose,
}: {
  messages: ImportMessage[];
  accounts: ZuordnungKonto[];
  accountId: string;
  onImported: (result: ImportedCsv, file: File) => void;
  /** Alle Konten, auch die der Zahlungsdienstleister, für die Nachfrage nach dem Konto */
  alleKonten?: { id: string; name: string }[];
  onKontoGewaehlt?: (file: File, accountId: string) => void;
  onTrotzAbruf?: (ausnahme: AbrufAusnahme) => void;
  busy?: boolean;
  /** Schließt die Meldungen von Hand; ohne Angabe bleiben sie stehen */
  onClose?: () => void;
}) {
  const [zuordnen, setZuordnen] = useState<File | null>(null);
  return (
    <>
      {messages.length > 0 && (
        <div role="status">
          <ul className="upload-messages" style={{ maxWidth: 560 }}>
            {messages.map(({ abrufAusnahme, ...m }, i) => (
              <li key={i} className={`banner banner-${m.tone}${abrufAusnahme && onTrotzAbruf ? " bank-abruf-ausnahme" : ""}`}>
                {abrufAusnahme && onTrotzAbruf ? <span>{m.text} Wenn du diese Umsätze trotzdem importierst, können sie doppelt im Konto stehen.</span> : m.text}
                {m.datei && (
                  <>
                    {" "}
                    <button type="button" className="btn btn-sm" style={{ whiteSpace: "nowrap" }} onClick={() => setZuordnen(m.datei?.file ?? null)}>
                      {m.datei.aktion}
                    </button>
                  </>
                )}
                {m.kontoWaehlen && onKontoGewaehlt && (
                  <KontoNachfrage
                    key={`${m.kontoWaehlen.name}:${m.kontoWaehlen.lastModified}:${m.kontoWaehlen.size}`}
                    file={m.kontoWaehlen}
                    konten={alleKonten}
                    onWahl={onKontoGewaehlt}
                    busy={busy}
                  />
                )}
                {abrufAusnahme && onTrotzAbruf && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => onTrotzAbruf(abrufAusnahme)}>
                    Trotzdem übernehmen
                  </button>
                )}
              </li>
            ))}
          </ul>
          {onClose && (
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8, maxWidth: 560 }}>
              <button type="button" className="btn btn-sm" onClick={onClose}>
                Meldungen schließen
              </button>
            </div>
          )}
        </div>
      )}
      {zuordnen && (
        <BankCsvZuordnung
          file={zuordnen}
          accounts={accounts}
          accountId={accountId}
          onClose={() => setZuordnen(null)}
          onImported={(result) => {
            setZuordnen(null);
            onImported(result, zuordnen);
          }}
        />
      )}
    </>
  );
}

/** Nachfrage in der Meldung: Konto wählen und dieselbe Datei noch einmal importieren */
function KontoNachfrage({
  file,
  konten,
  onWahl,
  busy,
}: {
  file: File;
  konten: { id: string; name: string }[];
  onWahl: (file: File, accountId: string) => void;
  busy: boolean;
}) {
  const [konto, setKonto] = useState(konten[0]?.id ?? "");
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (konto && !busy) onWahl(file, konto);
  }
  return (
    <form noValidate onSubmit={nachPruefung(onSubmit)} className="konto-nachfrage" aria-label={`Konto für ${file.name}`}>
      <Field label="Konto">
        {(control) => (
          <select {...control} value={konto} onChange={(e) => setKonto(e.target.value)} required>
            {konten.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <button type="submit" className="btn btn-sm" disabled={!konto || busy}>
        Importieren
      </button>
    </form>
  );
}
