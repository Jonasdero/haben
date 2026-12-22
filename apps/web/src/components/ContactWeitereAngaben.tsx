import { formatDecimal, formatHundredths, type SkontoStufe } from "@haben/core";
import { useState } from "react";
import { fehlerFelder } from "../lib/format.ts";
import { FORMAT_LABEL, FORMATS, type InvoiceFormat } from "../lib/invoice.ts";
import type { ContactInput } from "../server/modules/stammdaten/index.ts";
import { type BankverbindungOption, BankverbindungField } from "./BankverbindungField.tsx";
import { ContactSteuerVorgabe, steuerVorgabeKurz, type SteuerVorgabe } from "./ContactSteuerVorgabe.tsx";
import { Field } from "./Field.tsx";
import { parseSkontoRows, SkontoFields, type SkontoRow } from "./SkontoFields.tsx";
import { WeitereAngaben } from "./WeitereAngaben.tsx";

export interface KontaktWeitereWerte {
  debitorNr: string;
  kreditorNr: string;
  hourlyRate: string;
  leitwegId: string;
  unsereLieferantennummer: string;
  defaultFormat: InvoiceFormat | "";
  /** Skonto: false = wie in den Einstellungen, true = eigene Stufen (leer = ohne Skonto) */
  ownSkonto: boolean;
  skonto: readonly SkontoStufe[];
  /** Bezeichnung des bevorzugten Zahlungskontos (#1887); leer = Standard */
  bankverbindung?: string;
  /** Umsatzsteuer-Vorgabe (#2512), wie steuerVorgabeKurz sie nennt; leer = wie in den Einstellungen */
  steuer?: string;
}

/** Was in „Weitere Angaben“ gesetzt ist, für die Überschrift des zugeklappten Bereichs: „Leitweg-ID gesetzt · Skonto 2 % in 10 Tagen“ */
export function kontaktWeitereKurz(werte: KontaktWeitereWerte): string {
  const skonto = werte.ownSkonto
    ? werte.skonto.length > 0
      ? `Skonto ${werte.skonto.map((s) => `${formatHundredths(s.percent).replace(/,00$/, "")} % in ${s.days} ${s.days === 1 ? "Tag" : "Tagen"}`).join(", ")}`
      : "ohne Skonto"
    : "";
  const gesetzt = [
    werte.debitorNr.trim() && `DATEV-Debitor ${werte.debitorNr.trim()}`,
    werte.kreditorNr.trim() && `DATEV-Kreditor ${werte.kreditorNr.trim()}`,
    werte.hourlyRate.trim() && `Stundensatz ${werte.hourlyRate.trim()} €`,
    werte.leitwegId.trim() && "Leitweg-ID gesetzt",
    werte.unsereLieferantennummer.trim() && `Unsere Lieferantennummer ${werte.unsereLieferantennummer.trim()}`,
    werte.steuer,
    werte.defaultFormat && `Format ${FORMAT_LABEL[werte.defaultFormat].split(" · ")[0]}`,
    skonto,
    werte.bankverbindung && `Zahlungskonto ${werte.bankverbindung}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return gesetzt || "optional: DATEV-Konten, Skonto, Stundensatz, Leitweg-ID, Unsere Lieferantennummer, Umsatzsteuer, Rechnungsformat";
}

/** Die Felder im Bereich, benannt wie im Formular und in `contactSchema`; ein Fehler nennt sie in `felder` (UserError, Pfad der Zod-Prüfung) */
const WEITERE_FELDER = [
  "debitorNr",
  "kreditorNr",
  "hourlyRateCents",
  "leitwegId",
  "unsereLieferantennummer",
  "defaultFormat",
  "skonto",
  "bankverbindungId",
  "taxTreatment",
  "taxExemption",
] as const;

/** Das erste Feld im Bereich, an dem ein Fehler liegt; die Seite klappt ihn dann auf und setzt den Fokus dorthin */
export const weitereAngabenFeld = (error: unknown) => fehlerFelder(error).find((feld) => (WEITERE_FELDER as readonly string[]).includes(feld));

/** Fehler der Prüfung im Browser an einem Feld im Bereich, mit denselben `felder` wie vom Server */
export const feldFehler = (feld: (typeof WEITERE_FELDER)[number], message: string) => Object.assign(new Error(message), { felder: [feld] });

/**
 * Das Seltene am Kontakt eingeklappt (#1253): DATEV-Konten, Stundensatz, Leitweg-ID, Lieferantennummer beim Kunden, Umsatzsteuer, Rechnungsformat und Skonto. Die Felder
 * bleiben im Formular, auch zugeklappt, und gehen wie zuvor mit dem Speichern an den Server. Den Skonto-Zustand hält die
 * Seite, weil sie ihn beim Speichern prüft; `offen` auch, damit sie den Bereich bei einem Fehler darin aufklappen kann.
 */
/** Setter, der eine Änderung zusätzlich meldet: Die Auswahl ist ein Knopf und löst am Formular kein `input` aus (#2550) */
function gemeldet<T>(setzen: (wert: T) => void, melden: (() => void) | undefined) {
  return (wert: T) => {
    setzen(wert);
    melden?.();
  };
}

export function ContactWeitereAngaben({
  initial,
  ownSkonto,
  onOwnSkonto,
  skontoRows,
  onSkontoRows,
  offen,
  onOffen,
  bankverbindungen = { liste: [], standardIban: "" },
  kleinunternehmer,
  onGeaendert: melden,
}: {
  initial: ContactInput;
  ownSkonto: boolean;
  onOwnSkonto: (own: boolean) => void;
  skontoRows: SkontoRow[];
  onSkontoRows: (rows: SkontoRow[]) => void;
  offen: boolean;
  onOffen: (offen: boolean) => void;
  /** Weitere Zahlungskonten (#1887); ohne keine Auswahl */
  bankverbindungen?: { liste: readonly BankverbindungOption[]; standardIban: string };
  /** Kleinunternehmerregelung der Firma für die Auswahl „Umsatzsteuer“ (#2512); ohne steht sie nicht da, die Vorgabe bleibt */
  kleinunternehmer?: boolean | undefined;
  /** Eine Änderung ohne `input`-Ereignis, etwa an der Auswahl „Umsatzsteuer“: zählt für „Ohne Speichern verlassen?“ (#2550) */
  onGeaendert?: (() => void) | undefined;
}) {
  const [debitorNr, setDebitorNr] = useState(String(initial.debitorNr ?? ""));
  const [kreditorNr, setKreditorNr] = useState(String(initial.kreditorNr ?? ""));
  const [hourlyRate, setHourlyRate] = useState(initial.hourlyRateCents == null ? "" : formatDecimal(initial.hourlyRateCents));
  const [leitwegId, setLeitwegId] = useState(initial.leitwegId);
  const [unsereLieferantennummer, setUnsereLieferantennummer] = useState(initial.unsereLieferantennummer ?? "");
  const [defaultFormat, setDefaultFormat] = useState<InvoiceFormat | "">(initial.defaultFormat ?? "");
  const [bankverbindungId, setBankverbindungId] = useState(initial.bankverbindungId ?? "");
  const bankverbindung = bankverbindungen.liste.find((b) => b.id === bankverbindungId)?.bezeichnung ?? "";
  const [steuer, setSteuer] = useState<SteuerVorgabe>({ taxTreatment: initial.taxTreatment ?? "", taxExemption: initial.taxExemption ?? null });
  const kurz = kontaktWeitereKurz({
    debitorNr,
    kreditorNr,
    hourlyRate,
    leitwegId,
    unsereLieferantennummer,
    defaultFormat,
    ownSkonto,
    skonto: parseSkontoRows(skontoRows).stufen,
    bankverbindung,
    steuer: steuerVorgabeKurz(steuer.taxTreatment, kleinunternehmer),
  });
  return (
    <div className="form-section">
      <WeitereAngaben kurz={kurz} offen={offen} onOffen={onOffen}>
        <Field label="DATEV-Debitor" describedBy="personenkonten-hint">
          {(control) => (
            <input
              {...control}
              name="debitorNr"
              value={debitorNr}
              onChange={(e) => setDebitorNr(e.target.value)}
              inputMode="numeric"
              placeholder="optional, 10000 bis 69999"
              className="mono"
            />
          )}
        </Field>
        <Field label="DATEV-Kreditor" describedBy="personenkonten-hint">
          {(control) => (
            <input
              {...control}
              name="kreditorNr"
              value={kreditorNr}
              onChange={(e) => setKreditorNr(e.target.value)}
              inputMode="numeric"
              placeholder="optional, 70000 bis 99999"
              className="mono"
            />
          )}
        </Field>
        <p id="personenkonten-hint" className="field-hint" style={{ gridColumn: "1 / -1", margin: 0 }}>
          Personenkonten für den DATEV-Export an die Steuerberatung, getrennt von Kunden- und Lieferantennummer.
        </p>
        <Field label="Stundensatz (€, optional)" hint="Vorgabe für neue Leistungseinträge dieses Kunden; jeder Eintrag behält den Satz vom Anlegen.">
          {(control) => (
            <input
              {...control}
              name="hourlyRateCents"
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
              inputMode="decimal"
              placeholder="95,00"
            />
          )}
        </Field>
        <LeitwegIdFeld value={leitwegId} onChange={setLeitwegId} />
        <UnsereLieferantennummerFeld value={unsereLieferantennummer} onChange={setUnsereLieferantennummer} />
        {kleinunternehmer !== undefined && <ContactSteuerVorgabe value={steuer} onChange={gemeldet(setSteuer, melden)} kleinunternehmer={kleinunternehmer} />}
        <Field label="Standardformat für Rechnungen">
          {(control) => (
            <select {...control} name="defaultFormat" value={defaultFormat} onChange={(e) => setDefaultFormat(e.target.value as InvoiceFormat | "")}>
              <option value="">wie in den Einstellungen</option>
              {FORMATS.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Skonto">
          {(control) => (
            <select {...control} name="skonto" value={ownSkonto ? "eigen" : "vorgabe"} onChange={(e) => onOwnSkonto(e.target.value === "eigen")}>
              <option value="vorgabe">wie in den Einstellungen</option>
              <option value="eigen">eigenes für diesen Kunden</option>
            </select>
          )}
        </Field>
        {ownSkonto && (
          <SkontoFields
            id="contact-skonto"
            rows={skontoRows}
            onChange={onSkontoRows}
            hint="Ohne Stufe bekommt dieser Kunde kein Skonto. Eine Frist, die länger ist als das Zahlungsziel der Rechnung, entfällt dort."
          />
        )}
        <BankverbindungField
          label="Bevorzugtes Zahlungskonto"
          name="bankverbindungId"
          bankverbindungen={bankverbindungen.liste}
          standardIban={bankverbindungen.standardIban}
          value={bankverbindungId}
          disabled={false}
          hint="Dein Konto, das neue Rechnungen und Angebote an diesen Kunden vorschlagen; im Beleg lässt es sich ändern. Die IBAN des Kunden steht oben."
          onChange={setBankverbindungId}
        />
      </WeitereAngaben>
    </div>
  );
}

/** Leitweg-ID für Rechnungen an öffentliche Auftraggeber, eine Kennung: ohne Autokorrektur (DESIGN.md, Felder) */
function LeitwegIdFeld({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Leitweg-ID" hint="Nur bei Rechnungen an Behörden und andere öffentliche Auftraggeber nötig; steht in deren Auftrag.">
      {(control) => (
        <input
          {...control}
          name="leitwegId"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mono"
          spellCheck={false}
          autoCapitalize="off"
        />
      )}
    </Field>
  );
}

/** Die Nummer, unter der uns der Kunde führt (#711); nicht die Lieferantennummer unter „Allgemein“, die meint die Gegenrichtung */
function UnsereLieferantennummerFeld({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field
      label="Unsere Lieferantennummer bei diesem Kunden"
      hint="Vom Kunden vergeben. Steht im Kopf der Rechnung und in der E-Rechnung als Verkäuferkennung (BT-29)."
    >
      {(control) => <input {...control} name="unsereLieferantennummer" value={value} onChange={(e) => onChange(e.target.value)} placeholder="optional" />}
    </Field>
  );
}
