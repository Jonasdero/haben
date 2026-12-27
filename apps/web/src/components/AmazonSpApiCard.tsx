import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { ImportMeldungen, type ImportMessage } from "./BankImportMeldungen.tsx";
import { AmazonAbrufStatus, type AmazonAbruf, AmazonDatenabrufKnopf } from "./AmazonAbruf.tsx";
import { formatDate, formatDateTime } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Select } from "./Select.tsx";
import { type getAmazonSpSettings, removeAmazonSpConnectionFn, saveAmazonSpConnectionFn, saveAmazonZeitplanFn } from "../server/functions/amazon.ts";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { NewTabLink } from "./NewTabLink.tsx";

type Data = Awaited<ReturnType<typeof getAmazonSpSettings>>;

const INTERVALLE: { value: Data["pruefIntervall"]; label: string }[] = [
  { value: "taeglich", label: "Täglich" },
  { value: "woechentlich", label: "Wöchentlich" },
  { value: "vierzehntaegig", label: "Alle 14 Tage" },
];

const STUNDEN = Array.from({ length: 24 }, (_, stunde) => `${String(stunde).padStart(2, "0")}:00`);

const stundeText = (stunde: number) => `${String(stunde).padStart(2, "0")}:00`;

/** Statuszeile des automatischen Abrufs; die Zeit ist ein Richtwert, weil der Scheduler stündlich läuft */
function zeitplanZeilen(data: Data): string[] {
  const zeilen = [data.lastCheckAt ? `Letzter Abruf: ${formatDateTime(data.lastCheckAt)}.` : "Noch kein Abruf."];
  // Den nicht lesbaren Zugang (#4189) nennt der Hinweis der Karte; bis er neu eingetragen ist, gibt es keinen nächsten Abruf
  if (data.unlesbar) return zeilen;
  if (data.lastError) {
    zeilen.push(`Letzter Abruf fehlgeschlagen: ${data.lastError}`);
    // Ein Zeitlimit setzt unvollstaendig; bei aktivem Zeitplan macht der nächste stündliche Lauf weiter, auch nach einem Fehler dabei
    if (data.unvollstaendig && data.aktiv) zeilen.push("Der Abruf wird beim nächsten Lauf fortgesetzt.");
    else if (data.aktiv) zeilen.push("Der nächste Versuch erfolgt automatisch nach etwa einem Tag.");
    else {
      zeilen.push("Solange der Zeitplan aus ist, versucht es Haben nicht von selbst.");
      if (data.unvollstaendig) zeilen.push("Ein unterbrochener Abruf wird nach dem Fortsetzen weitergeführt.");
    }
  } else if (!data.aktiv) {
    zeilen.push("Solange der Zeitplan aus ist, ruft Haben nicht von selbst ab.");
    if (data.unvollstaendig) zeilen.push("Ein unterbrochener Abruf wird nach dem Fortsetzen weitergeführt.");
  } else if (data.unvollstaendig) zeilen.push("Der Abruf wird beim nächsten Lauf fortgesetzt.");
  else if (data.naechstePruefung) zeilen.push(`Nächster Abruf: ${formatDate(data.naechstePruefung.tag)} ab ${stundeText(data.naechstePruefung.stunde)}.`);
  else zeilen.push("Der nächste Abruf erfolgt beim nächsten Lauf.");
  if (data.konten === 0) zeilen.push("Kein aktives Amazon-Konto: Der Zeitplan überspringt den Abruf, bis ein Konto angelegt ist.");
  return zeilen;
}

/**
 * Zugang zur Selling Partner API von Amazon (#1947): Client-ID, Client-Secret und Refresh-Token einer selbst
 * autorisierten privaten App. Steht auf der Seite Verbindungen unter „Stores und Marktplätze“; abgerufen wird hier im
 * Abschnitt, an den Zeilen unter Verbindungen und an der Karte auf der Bankseite.
 *
 * Fortschritt und Meldungen kommen von der Seite (`abruf`, `meldungen`), damit es je Seite nur eine Anzeige gibt: Der
 * Abschnitt und „Automatischer Abruf“ zeigten sonst zwei Statuszeilen und dieselben Meldungen doppelt.
 */
export function AmazonSpApiCard({
  data,
  abruf,
  meldungen,
  onCloseMeldungen,
}: {
  data: Data;
  abruf: AmazonAbruf;
  meldungen: ImportMessage[];
  onCloseMeldungen: () => void;
}) {
  const router = useRouter();
  const save = useServerFn(saveAmazonSpConnectionFn);
  const remove = useServerFn(removeAmazonSpConnectionFn);
  const saveZeitplan = useServerFn(saveAmazonZeitplanFn);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const { busy, notice, run } = useAction();
  const zeitplan = useAction();
  const [intervall, setIntervall] = useState<Data["pruefIntervall"]>(data.pruefIntervall);
  const [stunde, setStunde] = useState(data.pruefStunde);
  const [aktiv, setAktiv] = useState(data.aktiv);
  // Nach dem ersten Speichern des Zugangs entsteht der Zeitplan erst; der Zustand oben wurde beim Aufbau der Seite
  // noch ohne Zugang gesetzt. Nur wenn sich die gespeicherten Werte ändern, setzt der Effekt die Felder zurück, damit
  // ein laufender Abruf oder eine Änderung der Zugangsdaten ungespeicherte Eingaben nicht verwirft.
  useEffect(() => {
    setIntervall(data.pruefIntervall);
    setStunde(data.pruefStunde);
    setAktiv(data.aktiv);
  }, [data.pruefIntervall, data.pruefStunde, data.aktiv]);
  const noetig = !data.configured || data.unlesbar;
  const behalten = noetig ? "" : " (leer lassen zum Behalten)";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const f = new FormData(form);
    const wert = (name: string) => String(f.get(name) ?? "");
    void run(async () => {
      await save({ data: { clientId: wert("clientId"), clientSecret: wert("clientSecret"), refreshToken: wert("refreshToken") } });
      form.reset();
      await router.invalidate();
    }, "Zugang geprüft und gespeichert.");
  }

  function onZeitplanSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void zeitplan.run(async () => {
      await saveZeitplan({ data: { intervall, stunde, aktiv } });
      await router.invalidate();
    }, "Zeitplan gespeichert.");
  }

  return (
    <div className="stack">
      <p className="small muted" style={{ margin: 0 }}>
        Haben holt die Abrechnungen (Settlement Reports) aller Marktplätze über die Selling Partner API und legt jede im Amazon-Konto ihres Marktplatzes ab;{" "}
        <strong>Amazon Datenabruf</strong> startet den Abruf hier im Abschnitt. Dafür braucht es im{" "}
        <NewTabLink href="https://solutionproviderportal.amazon.com">Solution Provider Portal</NewTabLink> eine selbst autorisierte private App mit der Rolle
        „Finance and Accounting“. Amazon erzeugt die Reports selbst; Haben sieht nach Zeitplan nach, ob fertige Reports bereitliegen. Amazon hält sie 90 Tage ab
        Erzeugung bereit; ältere importierst du als Datei.
      </p>
      {data.unlesbar && (
        <div className="banner banner-danger" role="status">
          {data.lastError}
        </div>
      )}
      {data.zeitplanUpdatedAt && (
        <p className="small muted" style={{ margin: 0 }}>
          Zeitplan zuletzt geändert: {formatDateTime(data.zeitplanUpdatedAt)}.
        </p>
      )}
      {data.configured && (
        <>
          <div className="small muted" style={{ display: "grid", gap: 4 }}>
            {zeitplanZeilen(data).map((zeile) => (
              <p key={zeile} style={{ margin: 0 }}>
                {zeile}
              </p>
            ))}
          </div>
          <form noValidate className="stack" onSubmit={nachPruefung(onZeitplanSubmit)} aria-label="Automatischer Abruf">
            <label className="checkbox">
              <input type="checkbox" checked={aktiv} onChange={(event) => setAktiv(event.target.checked)} />
              Zeitplan aktiv
            </label>
            <Field label="Intervall" hint="Amazon erzeugt die Abrechnungen selbst; Haben sieht nur nach, ob fertige Reports bereitliegen.">
              {(control) => <Select {...control} value={intervall} options={INTERVALLE} onChange={(wert) => setIntervall(wert as Data["pruefIntervall"])} />}
            </Field>
            <Field
              label="Uhrzeit (deutsche Zeit)"
              hint="Volle Stunden. Der stündliche Hintergrundlauf prüft beim ersten Lauf ab dieser Stunde; die Minute hängt vom Serverstart ab."
            >
              {(control) => (
                <Select
                  {...control}
                  value={String(stunde)}
                  options={STUNDEN.map((wert, wertStunde) => ({ value: String(wertStunde), label: wert }))}
                  onChange={(wert) => setStunde(Number(wert))}
                />
              )}
            </Field>
            <div className="actions">
              <button type="submit" className="btn" disabled={zeitplan.busy}>
                {zeitplan.busy ? "Speichere …" : "Zeitplan speichern"}
              </button>
            </div>
            <NoticeBanner notice={zeitplan.notice} />
          </form>
        </>
      )}
      {data.configured && data.konten > 0 && (
        <>
          <div className="actions">
            <AmazonDatenabrufKnopf abruf={abruf} />
          </div>
          {/* Statuszeile und Meldungen nur hier, wenn hier gestartet; sonst stehen sie oben (AmazonAbrufOben) */}
          {abruf.quelle === "abschnitt" && (
            <>
              <AmazonAbrufStatus abruf={abruf} />
              <ImportMeldungen messages={meldungen} accounts={[]} accountId="" onImported={() => {}} onClose={onCloseMeldungen} />
            </>
          )}
        </>
      )}
      {data.configured && data.konten === 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Lege je Marktplatz ein Amazon-Konto an (Konto verbinden › Zahlungsdienstleister hinzufügen › Amazon); dann holt der Abruf die Abrechnungen.
        </p>
      )}
      <form noValidate className="stack" onSubmit={nachPruefung(onSubmit)}>
        <Field label={`Client-ID${behalten}`} hint="Aus der App im Solution Provider Portal; alle drei Werte liegen verschlüsselt in der Datenbank.">
          {(control) => <input {...control} name="clientId" type="text" autoComplete="off" required={noetig} />}
        </Field>
        <Field label={`Client-Secret${behalten}`}>
          {(control) => <input {...control} name="clientSecret" type="password" autoComplete="off" required={noetig} />}
        </Field>
        <Field
          label={`Refresh-Token${behalten}`}
          hint="Erscheint beim Autorisieren der App. Amazon schaltet eine länger als 365 Tage ungenutzte Autorisierung ab; dann neu autorisieren und den neuen Wert eintragen."
        >
          {(control) => <input {...control} name="refreshToken" type="password" autoComplete="off" required={noetig} />}
        </Field>
        <div className="actions">
          <button type="button" className="btn btn-danger" disabled={busy || !data.configured} onClick={() => setConfirmingRemove(true)}>
            Zugang entfernen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Prüfe …" : "Speichern"}
          </button>
        </div>
        <NoticeBanner notice={notice} />
        <ConfirmDialog
          open={confirmingRemove}
          title="Amazon-Zugang entfernen?"
          confirmLabel="Entfernen"
          danger
          onConfirm={() => {
            setConfirmingRemove(false);
            void run(async () => {
              await remove();
              await router.invalidate();
            }, "Zugang entfernt. Übernommene Umsätze bleiben in den Konten stehen.");
          }}
          onClose={() => setConfirmingRemove(false)}
        >
          <p>Client-ID, Client-Secret und Refresh-Token werden gelöscht. Übernommene Umsätze und das Protokoll der Abrechnungen bleiben.</p>
        </ConfirmDialog>
      </form>
    </div>
  );
}

/**
 * Statuszeile mit Abbrechen und Meldungen des Abrufs oben auf der Seite Verbindungen: gestartet an einer Zeile oder
 * unbekannt wo, etwa nach dem Neuladen während eines Laufs. Dann ist der Abschnitt eingeklappt; nur was im Abschnitt
 * gestartet wurde, zeigt er selbst.
 */
export function AmazonAbrufOben({ abruf, meldungen, onCloseMeldungen }: { abruf: AmazonAbruf; meldungen: ImportMessage[]; onCloseMeldungen: () => void }) {
  if (abruf.quelle === "abschnitt") return null;
  return (
    <>
      <AmazonAbrufStatus abruf={abruf} mitAbbrechen />
      <ImportMeldungen messages={meldungen} accounts={[]} accountId="" onImported={() => {}} onClose={onCloseMeldungen} />
    </>
  );
}
