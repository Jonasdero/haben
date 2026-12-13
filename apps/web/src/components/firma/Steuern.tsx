import { RECHTSFORM_KEYS, RECHTSFORMEN, isKapitalgesellschaft, isEinzelunternehmen, rechtsformBuchungsgleich, type Rechtsform } from "@haben/core";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { datumFehler } from "../../lib/use-submit-check.ts";
import type { getCompany } from "../../server/functions/company.ts";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { elsterHinweis } from "./ElsterLuecken.tsx";

type Firma = Awaited<ReturnType<typeof loadCompany>>;
type Sperren = Awaited<ReturnType<typeof getCompany>>["locks"];
type Angaben = Awaited<ReturnType<typeof getCompany>>["regelbesteuerung"];
type Fehler = (name: "regelbesteuerungAb") => string | undefined;

/**
 * Klartext unter den Feldern Versteuerung und Kontenrahmen; ist das Feld gesperrt, folgt der genaue Grund aus settings-guard.ts.
 * Quelle: Ist-Versteuerung gestattet das Finanzamt auf Antrag (§ 20 UStG, docs/einrichtung.md: Versteuerung).
 */
const VERSTEUERUNG_HINT = "Ist: Die Umsatzsteuer zählt, wenn der Kunde zahlt. Soll: schon mit der Rechnung. Ist gestattet das Finanzamt auf Antrag.";
const KONTENRAHMEN_HINT =
  "Legt fest, auf welche Kontonummern Haben bucht (SKR03 oder SKR04). Nimm denselben wie bisher in Lexoffice oder bei deiner Steuerberatung.";

/** Steuernummer und Finanzamt: Was die Firma eingibt und was Haben daraus erkennt (erkenneSteuernummer) */
interface SteuernummerFelder {
  steuernummer: string;
  /** `formatieren`: die Trennzeichen setzen; `verlassen`: Das Feld hat den Fokus verloren */
  onSteuernummer: (eingabe: string, wie: { formatieren: boolean; verlassen: boolean }) => void;
  /** Das Finanzamt aus der Steuernummer; dann ist das Feld gesperrt */
  erkannt: string | null;
  finanzamt: string;
  onFinanzamt: (wert: string) => void;
  fehler: string | undefined;
}

export function Steuern({
  company,
  locks,
  rechtsform,
  onRechtsform,
  nummer,
  ustId,
  regel,
  error,
  elsterLeer,
}: {
  company: Firma;
  locks: Sperren;
  rechtsform: Rechtsform;
  onRechtsform: (rechtsform: Rechtsform) => void;
  nummer: SteuernummerFelder;
  ustId: { wert: string; onWert: SteuernummerFelder["onSteuernummer"]; fehler: string | undefined };
  regel: Regelbesteuerung;
  error: Fehler;
  /** Das Feld braucht ELSTER und ist leer (useLeereElsterFelder) */
  elsterLeer: (name: string) => boolean;
}) {
  const gesellschaft = isKapitalgesellschaft(rechtsform);
  const { erkannt } = nummer;
  return (
    <section className="form-section" aria-labelledby="company-tax">
      <h3 id="company-tax">Steuern</h3>
      <div className="form-row cols-2">
        <Field
          label="Steuernummer"
          hint={elsterHinweis(elsterLeer("steuernummer"), "Wie auf dem Bescheid oder 13-stellig wie in ELSTER")}
          error={nummer.fehler}
        >
          {(control) => (
            <input
              {...control}
              name="steuernummer"
              value={nummer.steuernummer}
              // Trennzeichen nur beim Tippen am Ende setzen, sonst spränge die Einfügemarke; beim Verlassen immer
              onChange={(e) => nummer.onSteuernummer(e.target.value, { formatieren: e.target.selectionStart === e.target.value.length, verlassen: false })}
              onBlur={(e) => nummer.onSteuernummer(e.target.value, { formatieren: true, verlassen: true })}
              placeholder="z. B. 21/815/08150"
              className="mono"
              inputMode="numeric"
              spellCheck={false}
              autoCapitalize="off"
            />
          )}
        </Field>
        <Field label="Finanzamt" hint={erkannt ? "Aus der Steuernummer" : undefined}>
          {(control) => (
            <>
              {erkannt && <input type="hidden" name="finanzamt" value={erkannt} />}
              <input
                {...control}
                name={erkannt ? undefined : "finanzamt"}
                value={erkannt ?? nummer.finanzamt}
                onChange={(e) => nummer.onFinanzamt(e.target.value)}
                disabled={Boolean(erkannt)}
              />
            </>
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="USt-IdNr." error={ustId.fehler}>
          {(control) => (
            <input
              {...control}
              name="ustId"
              value={ustId.wert}
              // Wie bei der Steuernummer: formatieren beim Tippen am Ende und beim Verlassen
              onChange={(e) => ustId.onWert(e.target.value, { formatieren: e.target.selectionStart === e.target.value.length, verlassen: false })}
              onBlur={(e) => ustId.onWert(e.target.value, { formatieren: true, verlassen: true })}
              placeholder="DE123456789"
              className="mono"
              spellCheck={false}
              autoCapitalize="off"
            />
          )}
        </Field>
        <Field
          label="Rechtsform"
          hint={
            (locks.rechtsform && isEinzelunternehmen(company.rechtsform)
              ? "Einzelunternehmen und e.K. sind derselbe Rechtsträger. Nur dieser Statuswechsel ist bei bestehenden Buchungen möglich."
              : locks.rechtsform) ??
            (gesellschaft
              ? "Ohne EÜR, Einkommensteuer, Pauschalen und Privatanteile; Geld vom und an den Gesellschafter geht auf das Verrechnungskonto."
              : rechtsform === "gbr"
                ? "Anlage EÜR und Umsatzsteuer für die GbR. Die Gewinnanteile stehen unter Jahreserklärung › Feststellung."
                : "Mit Privatkonten, Anlage EÜR und Einkommensteuer.")
          }
        >
          {(control) => (
            <select
              {...control}
              value={rechtsform}
              onChange={(e) => onRechtsform(e.target.value as Rechtsform)}
              disabled={Boolean(locks.rechtsform) && !isEinzelunternehmen(company.rechtsform)}
            >
              {RECHTSFORM_KEYS.map((key) => (
                <option key={key} value={key} disabled={Boolean(locks.rechtsform) && !rechtsformBuchungsgleich(company.rechtsform, key)}>
                  {RECHTSFORMEN[key]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {rechtsform === "ek" && (
        <p className="field-hint">
          Haben führt e.K. derzeit mit EÜR und Privatkonten. Wenn du bilanzieren musst oder möchtest, unterstützt Haben dieses Verfahren für e.K. noch nicht.
        </p>
      )}
      {!gesellschaft && (
        <div className="form-row cols-2">
          <Field label="Einkunftsart" hint={elsterHinweis(elsterLeer("einkunftsart"), "Für die Anlage EÜR")}>
            {(control) => (
              <select
                key={rechtsform === "ek" ? "ek" : "normal"}
                {...control}
                name="einkunftsart"
                defaultValue={rechtsform === "ek" ? "gewerbe" : (company.einkunftsart ?? "")}
              >
                <option value="">Bitte wählen</option>
                <option value="selbstaendig" disabled={rechtsform === "ek"}>
                  Selbständige Arbeit (freier Beruf, z. B. Entwickler, Berater)
                </option>
                <option value="gewerbe">Gewerbebetrieb</option>
              </select>
            )}
          </Field>
        </div>
      )}
      <Versteuerung company={company} locks={locks} />
      <Umsatzsteuer company={company} locks={locks} regel={regel} error={error} />
    </section>
  );
}

function Versteuerung({ company, locks }: { company: Firma; locks: Sperren }) {
  return (
    <div className="form-row cols-2">
      <Field label="Versteuerung" hint={locks.versteuerung ? `${VERSTEUERUNG_HINT} ${locks.versteuerung}` : VERSTEUERUNG_HINT}>
        {(control) => (
          <>
            {locks.versteuerung && <input type="hidden" name="versteuerung" value={company.versteuerung} />}
            <select
              {...control}
              name={locks.versteuerung ? undefined : "versteuerung"}
              defaultValue={company.versteuerung}
              disabled={Boolean(locks.versteuerung)}
            >
              <option value="ist">Ist (nach vereinnahmten Entgelten)</option>
              <option value="soll">Soll (nach vereinbarten Entgelten)</option>
            </select>
          </>
        )}
      </Field>
      <Field label="Kontenrahmen" hint={locks.kontenrahmen ? `${KONTENRAHMEN_HINT} ${locks.kontenrahmen}` : KONTENRAHMEN_HINT}>
        {(control) => (
          <>
            {/* Gesperrte Felder werden nicht mitgeschickt; der Wert kommt dann aus dem versteckten Feld */}
            {locks.kontenrahmen && <input type="hidden" name="kontenrahmen" value={company.kontenrahmen} />}
            <select
              {...control}
              name={locks.kontenrahmen ? undefined : "kontenrahmen"}
              defaultValue={company.kontenrahmen}
              disabled={Boolean(locks.kontenrahmen)}
            >
              <option value="SKR03">SKR03</option>
              <option value="SKR04">SKR04</option>
            </select>
          </>
        )}
      </Field>
    </div>
  );
}

/**
 * Haken „Kleinunternehmer“ und „Regelbesteuerung ab“ (#2772). Das Feld steht ohne Haken da, wenn es den Kleinunternehmer
 * gibt oder gab: beim Ausschalten mit dem Vorschlag 1. Januar, sonst mit dem gespeicherten Tag oder leer zum Nachtragen.
 * Ein gespeicherter Tag lässt sich verschieben, nicht leeren (regelbesteuerungAbNach in @haben/core).
 */
export function useRegelbesteuerung(company: Firma, angaben: Angaben) {
  const [kleinunternehmer, setKleinunternehmer] = useState(company.kleinunternehmer);
  const [ab, setAb] = useState(company.regelbesteuerungAb ?? "");
  const pflicht = company.regelbesteuerungAb !== null;
  const feld = !kleinunternehmer && (company.kleinunternehmer || pflicht || angaben.warKleinunternehmer);
  function umschalten(neu: boolean) {
    setKleinunternehmer(neu);
    if (!neu && company.kleinunternehmer && ab === "") setAb(angaben.vorschlag);
  }
  const problem = !feld || (ab === "" && !pflicht) ? null : datumFehler(ab, "0001-01-01", angaben.heute);
  return { kleinunternehmer, umschalten, ab, setAb, feld, pflicht, heute: angaben.heute, fehler: { regelbesteuerungAb: problem } };
}
type Regelbesteuerung = ReturnType<typeof useRegelbesteuerung>;

function Umsatzsteuer({ company, locks, regel, error }: { company: Firma; locks: Sperren; regel: Regelbesteuerung; error: Fehler }) {
  return (
    <>
      <div className="checkbox-hinted">
        <label className="checkbox">
          {/* Einschalten mitten im Jahr gesperrt; Ausschalten geht immer (Umsatzgrenze überschritten) */}
          <input
            type="checkbox"
            name="kleinunternehmer"
            checked={regel.kleinunternehmer}
            onChange={(event) => regel.umschalten(event.target.checked)}
            disabled={Boolean(locks.kleinunternehmer) && !company.kleinunternehmer}
            aria-describedby="kleinunternehmer-hint"
          />
          <span>Kleinunternehmer nach § 19 UStG</span>
        </label>
        <span id="kleinunternehmer-hint" className="field-hint">
          Rechnungen ohne Umsatzsteuer, keine Voranmeldung, Belege ohne Vorsteuerabzug.{" "}
          {locks.kleinunternehmer && !company.kleinunternehmer
            ? locks.kleinunternehmer
            : company.kleinunternehmer
              ? "Ausschalten, sobald die Regelbesteuerung gilt, etwa nach mehr als 25.000 € Umsatz im Vorjahr."
              : ""}
        </span>
      </div>
      {regel.feld && (
        <div className="form-row cols-2">
          <Field
            label="Regelbesteuerung ab"
            hint={
              company.kleinunternehmer
                ? "Bis zum Vortag bleibt es beim Kleinunternehmer. Lag der Umsatz im Vorjahr über 25.000 €, gilt die Regelbesteuerung ab 1. Januar (§ 19 Abs. 1 UStG). Leer: ab heute."
                : `Bis zum Vortag galt der Kleinunternehmer. Verschieben geht, solange ab dem früheren Tag nichts gebucht, festgeschrieben oder gemeldet ist; spätestens ${formatDate(regel.heute)}.`
            }
            error={error("regelbesteuerungAb")}
          >
            {(control) => (
              <DatumFeld {...control} name="regelbesteuerungAb" value={regel.ab} onChange={regel.setAb} max={regel.heute} required={regel.pflicht} />
            )}
          </Field>
        </div>
      )}
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input type="checkbox" name="ohneVorsteuerabzug" defaultChecked={company.ohneVorsteuerabzug} aria-describedby="ohne-vorsteuerabzug-hint" />
          <span>Ohne Vorsteuerabzug (steuerfreie Umsätze nach § 4 UStG)</span>
        </label>
        <span id="ohne-vorsteuerabzug-hint" className="field-hint">
          Etwa bei Heilbehandlung oder Unterricht (§ 4 Nr. 14 und 21 UStG): Belege werden ohne Vorsteuer gebucht, die Steuer wird Teil der Ausgabe (§ 15 Abs. 2
          UStG). Am einzelnen Beleg änderbar; Rechnungen bleiben, wie sie sind.
        </span>
      </div>
    </>
  );
}
