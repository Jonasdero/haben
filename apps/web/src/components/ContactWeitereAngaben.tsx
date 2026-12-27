import { formatDecimal, formatHundredths, type SkontoStufe, sortSkonto } from "@haben/core";
import { useState } from "react";
import { fehlerFelder } from "../lib/format.ts";
import { FORMAT_LABEL, FORMATS, gueltigesZahlungsziel, type InvoiceFormat } from "../lib/invoice.ts";
import type { ContactInput } from "../server/modules/stammdaten/index.ts";
import { type BankverbindungOption, BankverbindungField, standardIbanFuer } from "./BankverbindungField.tsx";
import { ContactSteuerVorgabe, steuerVorgabeKurz, type SteuerVorgabe } from "./ContactSteuerVorgabe.tsx";
import { ContactERechnung, eRechnungKurz } from "./ContactERechnung.tsx";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";
import { parseSkontoRows, SkontoFields, type SkontoRow } from "./SkontoFields.tsx";
import { ContactPersonenkonten, type PersonenkontenStand, personenkontenKurz, personenkontoEingaben } from "./ContactPersonenkonten.tsx";
import { WeitereAngaben } from "./WeitereAngaben.tsx";

/** Markenprofil zur Auswahl am Kontakt (#245) */
export interface MarkenprofilOption {
  id: string;
  name: string;
  isDefault: boolean;
  /** Zahlungskonto des Profils; „Standard“ im Feld darüber meint dann dieses (standardIbanFuer) */
  bankverbindungId: string | null;
}

export interface KontaktWeitereWerte {
  debitorNr: string;
  kreditorNr: string;
  hourlyRate: string;
  leitwegId: string;
  unsereLieferantennummer: string;
  defaultFormat: InvoiceFormat | "";
  /** Zahlungsziel in Tagen, wie eingegeben (#2585); leer = wie in den Einstellungen */
  zahlungsziel?: string;
  /** Skonto: false = wie in den Einstellungen, true = eigene Stufen (leer = ohne Skonto) */
  ownSkonto: boolean;
  skonto: readonly SkontoStufe[];
  /** Bezeichnung des bevorzugten Zahlungskontos (#1887); leer = Standard */
  bankverbindung?: string;
  /** Name des Markenprofils (#245); leer = Standardprofil */
  markenprofil?: string;
  /** Umsatzsteuer-Vorgabe (#2512), wie steuerVorgabeKurz sie nennt; leer = wie in den Einstellungen */
  steuer?: string;
  /** Vermerk zur E-Rechnung eines Lieferanten (#4058), wie eRechnungKurz ihn nennt; leer = nichts vermerkt, fehlt = kein Lieferant */
  eRechnung?: string;
}

const tage = (n: number) => `${n} ${n === 1 ? "Tag" : "Tage"}`;
/** Nach „von“ */
const tagen = (n: number | string) => `${n} ${String(n) === "1" ? "Tag" : "Tagen"}`;

/**
 * Hinweis auf eigene Skontostufen, die ohne eigenes Zahlungsziel auf neuen Rechnungen entfallen, weil ihre Frist länger ist als
 * das Ziel aus den Einstellungen (#2585); sonst null. Speichern lässt sich der Kontakt trotzdem.
 */
export function skontoZielHinweis(stufen: readonly SkontoStufe[], zahlungsziel: string, firmenZahlungsziel: number | undefined): string | null {
  if (firmenZahlungsziel === undefined || zahlungsziel.trim() !== "") return null;
  const zuLang = sortSkonto(stufen).filter((s) => s.days > firmenZahlungsziel);
  if (zuLang.length === 0) return null;
  const eine = zuLang.length === 1;
  const fristen = zuLang
    .map((s) => s.days)
    .join(", ")
    .replace(/, (\d+)$/, " und $1");
  return (
    `Die ${eine ? "Skontofrist" : "Skontofristen"} von ${tagen(fristen)} ${eine ? "ist" : "sind"} länger als das Zahlungsziel aus den Einstellungen ` +
    `(${tage(firmenZahlungsziel)}) und ${eine ? "entfällt" : "entfallen"} auf neuen Rechnungen. ` +
    `Trage bei diesem Kunden ein Zahlungsziel von mindestens ${tagen(zuLang.at(-1)!.days)} ein, damit sie ${eine ? "gilt" : "gelten"}.`
  );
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
    werte.zahlungsziel && gueltigesZahlungsziel(werte.zahlungsziel) && `Zahlungsziel ${tage(Number(werte.zahlungsziel))}`,
    skonto,
    werte.bankverbindung && `Zahlungskonto ${werte.bankverbindung}`,
    werte.markenprofil && `Markenprofil ${werte.markenprofil}`,
    werte.eRechnung,
  ]
    .filter(Boolean)
    .join(" · ");
  const felder = "optional: DATEV-Konten, Zahlungsziel, Skonto, Stundensatz, Leitweg-ID, Unsere Lieferantennummer, Umsatzsteuer, Rechnungsformat";
  return gesetzt || (werte.eRechnung === undefined ? felder : `${felder}, E-Rechnung`);
}

/** Die Felder im Bereich, benannt wie im Formular und in `contactSchema`; ein Fehler nennt sie in `felder` (UserError, Pfad der Zod-Prüfung) */
const WEITERE_FELDER = [
  "debitorNr",
  "kreditorNr",
  "hourlyRateCents",
  "leitwegId",
  "unsereLieferantennummer",
  "defaultFormat",
  "paymentTermDays",
  "skonto",
  "bankverbindungId",
  "letterheadProfileId",
  "taxTreatment",
  "taxExemption",
  "eInvoiceExemption",
] as const;

/** Das erste Feld im Bereich, an dem ein Fehler liegt; die Seite klappt ihn dann auf und setzt den Fokus dorthin */
export const weitereAngabenFeld = (error: unknown) => fehlerFelder(error).find((feld) => (WEITERE_FELDER as readonly string[]).includes(feld));

/** Fehler der Prüfung im Browser an einem Feld im Bereich, mit denselben `felder` wie vom Server */
export const feldFehler = (feld: (typeof WEITERE_FELDER)[number], message: string) => Object.assign(new Error(message), { felder: [feld] });

/** Setter, der eine Änderung zusätzlich meldet: Die Auswahl ist ein Knopf und löst am Formular kein `input` aus (#2550) */
function gemeldet<T>(setzen: (wert: T) => void, melden: (() => void) | undefined) {
  return (wert: T) => {
    setzen(wert);
    melden?.();
  };
}

/**
 * Das Seltene am Kontakt eingeklappt (#1253), von den DATEV-Konten bis zum Vermerk zur E-Rechnung. Die Felder bleiben im
 * Formular, auch zugeklappt, und gehen mit dem Speichern an den Server. Den Skonto-Zustand hält die Seite, weil sie ihn
 * beim Speichern prüft; `offen` auch, damit sie den Bereich bei einem Fehler darin aufklappen kann.
 */
export function ContactWeitereAngaben({
  initial,
  ownSkonto,
  onOwnSkonto,
  skontoRows,
  onSkontoRows,
  offen,
  onOffen,
  bankverbindungen = { liste: [], standardIban: "" },
  markenprofile = [],
  kleinunternehmer,
  firmenZahlungsziel,
  onGeaendert: melden,
  personenkonten = { rollen: { debitor: initial.isCustomer ?? true, kreditor: initial.isSupplier ?? false }, naechste: null, fehler: null },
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
  /** Markenprofile (#245); die Auswahl erst ab dem zweiten */
  markenprofile?: readonly MarkenprofilOption[];
  /** Kleinunternehmerregelung der Firma für die Auswahl „Umsatzsteuer“ (#2512); ohne steht sie nicht da, die Vorgabe bleibt */
  kleinunternehmer?: boolean | undefined;
  /** Zahlungsziel aus den Einstellungen (#2585) für den Text am Feld und den Hinweis zum Skonto; ohne nennt das Feld keine Zahl */
  firmenZahlungsziel?: number | undefined;
  /** Eine Änderung ohne `input`-Ereignis, etwa an der Auswahl „Umsatzsteuer“: zählt für „Ohne Speichern verlassen?“ (#2550) */
  onGeaendert?: (() => void) | undefined;
  /** Rollen, nächste freie Nummern und Fehler der DATEV-Personenkonten (#1439, usePersonenkonten) */
  personenkonten?: PersonenkontenStand;
}) {
  const [nummern, setNummern] = useState(() => personenkontoEingaben(initial));
  const [hourlyRate, setHourlyRate] = useState(initial.hourlyRateCents == null ? "" : formatDecimal(initial.hourlyRateCents));
  const [leitwegId, setLeitwegId] = useState(initial.leitwegId);
  const [unsereLieferantennummer, setUnsereLieferantennummer] = useState(initial.unsereLieferantennummer ?? "");
  const [defaultFormat, setDefaultFormat] = useState<InvoiceFormat | "">(initial.defaultFormat ?? "");
  const [zahlungsziel, setZahlungsziel] = useState(String(initial.paymentTermDays ?? ""));
  const stufen = parseSkontoRows(skontoRows).stufen;
  const skontoHinweis = ownSkonto ? skontoZielHinweis(stufen, zahlungsziel, firmenZahlungsziel) : null;
  const [bankverbindungId, setBankverbindungId] = useState(initial.bankverbindungId ?? "");
  const bankverbindung = bankverbindungen.liste.find((b) => b.id === bankverbindungId)?.bezeichnung ?? "";
  // Das Standardprofil steht als leere Wahl da: null am Kontakt folgt dem Standard, auch wenn er wechselt
  const [letterheadProfileId, setLetterheadProfileId] = useState(
    markenprofile.some((p) => p.id === initial.letterheadProfileId && !p.isDefault) ? initial.letterheadProfileId! : "",
  );
  const markenprofil = markenprofile.find((p) => p.id === letterheadProfileId && !p.isDefault)?.name ?? "";
  const [steuer, setSteuer] = useState<SteuerVorgabe>({ taxTreatment: initial.taxTreatment ?? "", taxExemption: initial.taxExemption ?? null });
  const [vermerk, setVermerk] = useState(initial.eInvoiceExemption ?? null);
  const istLieferant = personenkonten.rollen.kreditor;
  const kurz = kontaktWeitereKurz({
    ...personenkontenKurz(initial, nummern, personenkonten),
    hourlyRate,
    leitwegId,
    unsereLieferantennummer,
    defaultFormat,
    zahlungsziel,
    ownSkonto,
    skonto: stufen,
    bankverbindung,
    markenprofil,
    steuer: steuerVorgabeKurz(steuer.taxTreatment, kleinunternehmer),
    ...(istLieferant ? { eRechnung: eRechnungKurz(vermerk) } : {}),
  });
  return (
    <div className="form-section">
      <WeitereAngaben kurz={kurz} offen={offen} onOffen={onOffen}>
        <ContactPersonenkonten gespeichert={initial} werte={nummern} onWerte={setNummern} onVergeben={melden} {...personenkonten} />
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
        <ZahlungszielFeld value={zahlungsziel} onChange={setZahlungsziel} firmenZahlungsziel={firmenZahlungsziel} />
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
          standardIban={standardIbanFuer(bankverbindungen.standardIban, bankverbindungen.liste, markenprofile, letterheadProfileId)}
          value={bankverbindungId}
          disabled={false}
          hint="Dein Konto, das neue Rechnungen und Angebote an diesen Kunden vorschlagen; im Beleg lässt es sich ändern. Die IBAN des Kunden steht oben."
          onChange={setBankverbindungId}
        />
        <MarkenprofilVorgabeFeld markenprofile={markenprofile} value={letterheadProfileId} onChange={gemeldet(setLetterheadProfileId, melden)} />
        {istLieferant && <ContactERechnung value={vermerk} onChange={setVermerk} />}
      </WeitereAngaben>
      {/* Außerhalb des Bereichs, damit der Hinweis nach dem Speichern auch zugeklappt da steht */}
      {skontoHinweis && (
        <div className="banner banner-warn" role="status">
          {skontoHinweis}
        </div>
      )}
    </div>
  );
}

/** Eigenes Zahlungsziel des Kunden (#2585); leer gilt das aus den Einstellungen */
function ZahlungszielFeld({
  value,
  onChange,
  firmenZahlungsziel,
}: {
  value: string;
  onChange: (value: string) => void;
  firmenZahlungsziel: number | undefined;
}) {
  return (
    <Field
      label="Zahlungsziel in Tagen"
      hint={`Für neue Rechnungen an diesen Kunden, 0 bis 120 ab Rechnungsdatum. Leer gilt das Ziel aus den Einstellungen${firmenZahlungsziel === undefined ? "" : `, ${tage(firmenZahlungsziel)}`}.`}
    >
      {(control) => (
        <input {...control} name="paymentTermDays" value={value} onChange={(e) => onChange(e.target.value)} inputMode="numeric" placeholder="optional" />
      )}
    </Field>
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

/**
 * Markenprofil, das neue Belege an den Kunden vorschlagen (#245), erst ab dem zweiten Profil. Das Standardprofil ist die
 * leere Wahl; die Auswahl schickt keinen Formularwert, daher das versteckte Feld.
 */
function MarkenprofilVorgabeFeld({
  markenprofile,
  value,
  onChange,
}: {
  markenprofile: readonly MarkenprofilOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (markenprofile.length < 2) return null;
  return (
    <>
      <Field
        label="Markenprofil"
        hint="Gestaltung, Logo, Kontaktangaben, Zahlungskonto, Texte und E-Mail-Absender, die neue Rechnungen, Angebote und Serienrechnungen an diesen Kunden vorschlagen; im Beleg lässt es sich ändern."
      >
        {(control) => (
          <Select
            {...control}
            value={value}
            options={markenprofile.map((p) => ({ value: p.isDefault ? "" : p.id, label: p.isDefault ? `${p.name} (Standard)` : p.name }))}
            onChange={onChange}
          />
        )}
      </Field>
      <input type="hidden" name="letterheadProfileId" value={value} />
    </>
  );
}
