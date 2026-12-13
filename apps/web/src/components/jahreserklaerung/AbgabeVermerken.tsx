import { amountError, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { fileAnnualElsewhere } from "../../server/functions/annual.ts";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status } from "../Status.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { DatumFeld } from "../DatumFeld.tsx";

/** Ein Vermerk, wie ihn annualOverview je Formular liefert */
export interface JahresvermerkStand {
  id: string;
  filedOn: string | null;
  transferTicket: string | null;
  note: string | null;
  amount: number | null;
  hasPdf: boolean;
}

const LABEL = {
  ust: "Umsatzsteuererklärung",
  euer: "Anlage EÜR",
  kst: "Körperschaftsteuererklärung",
  gewst: "Gewerbesteuererklärung",
} as const;

type VermerkArt = keyof typeof LABEL;

/**
 * Abgabe außerhalb von Haben vermerken: Tag, Transferticket, Betrag, Begründung und optional das Protokoll. Ist die
 * Erklärung schon vermerkt, zeigt die Karte die Angaben und bietet keinen zweiten Vermerk an.
 *
 * Weicht der eingegebene Betrag vom in Haben gerechneten Wert ab, zeigt der Dialog beide Beträge und die Differenz und
 * verlangt einen Haken. Der Server prüft dasselbe noch einmal; hier ist es nur die Vorabprüfung.
 */
export function AbgabeVermerken({
  art,
  year,
  today,
  berechnet,
  vermerkt,
  abweichung,
  onAbweichung: setAbweichung,
  gesperrt,
}: {
  art: VermerkArt;
  year: number;
  today: string;
  /** Betrag aus den Buchungen; dient als Vorschlag und zum Vergleich, bei Einkommen-, Körperschaft- und Gewerbesteuer ungenutzt */
  berechnet: number;
  vermerkt: JahresvermerkStand | null;
  /**
   * Hinweis aus dem Vergleich mit dem gerechneten Betrag; der Vermerk gilt auch bei Abweichung. Die Seite hält ihn, weil die
   * Karte mit dem Vermerk an eine andere Stelle rückt und dabei neu entsteht (#2114)
   */
  abweichung: string | null;
  onAbweichung: (hinweis: string | null) => void;
  /** Warum sich gerade nichts vermerken lässt (Körperschaft- und Gewerbesteuer vor dem Abschluss), sonst leer */
  gesperrt?: string | null;
}) {
  const router = useRouter();
  const vermerken = useServerFn(fileAnnualElsewhere);
  const { busy, notice, run } = useAction();
  const [open, setOpen] = useState(false);
  const [filedOn, setFiledOn] = useState(today);
  const [ticket, setTicket] = useState("");
  const [betrag, setBetrag] = useState(() => formatDecimal(berechnet));
  const [begruendung, setBegruendung] = useState("");
  const [file, setFile] = useState<File | null>(null);
  // Pflicht-Haken, sobald der eingegebene Betrag vom gerechneten Wert abweicht
  const [bestaetigt, setBestaetigt] = useState(false);
  // Das Übermittlungsprotokoll der Einkommen-, Körperschaft- und Gewerbesteuer nennt keinen Steuerbetrag: kein Feld, kein
  // Vergleich (#1073)
  const mitBetrag = art === "ust" || art === "euer";
  const cents = parseEuro(betrag);
  const differenz = cents === null ? 0 : cents - berechnet;
  const weichtAb = mitBetrag && cents !== null && differenz !== 0;
  const { form, error, check } = useSubmitCheck({
    // Frühestens am 1. Januar des Folgejahres, wie der Server prüft (server/modules/jahreserklaerung/vermerk.ts)
    filedOn: datumFehler(filedOn, `${year + 1}-01-01`, today),
    ticket: ticket.trim().length >= 10 ? null : "Trag das Transferticket aus dem Übermittlungsprotokoll ein, mindestens 10 Zeichen.",
    betrag: mitBetrag && cents === null ? amountError("den Betrag laut Protokoll") : null,
    bestaetigt: weichtAb && !bestaetigt ? "Bestätige die Abweichung oder gleiche den Betrag an." : null,
    begruendung: begruendung.trim().length >= 10 ? null : "Trag eine Begründung mit mindestens 10 Zeichen ein.",
  });
  const bestaetigtFehlerId = useId();

  async function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check() || (mitBetrag && cents === null)) return;
    await run(async () => {
      const data = vermerkDaten({ art, year, filedOn, ticket, betrag: mitBetrag ? cents : null, begruendung, bestaetigt, file });
      const result = await vermerken({ data });
      if (!result.ok) throw new Error(result.message);
      setAbweichung(result.hinweis);
      setOpen(false);
      await router.invalidate();
    });
  }

  if (vermerkt) return <VermerktKarte art={art} year={year} vermerkt={vermerkt} abweichung={abweichung} />;

  return (
    <section className="card" aria-label={`Abgabe außerhalb von Haben: ${LABEL[art]} ${year}`}>
      <h2 style={{ margin: 0 }}>Außerhalb von Haben abgegeben</h2>
      <p className="small muted" style={{ margin: 0 }}>
        {art === "kst" || art === "gewst"
          ? `Hat die Steuerberatung die ${LABEL[art]} ${year} abgegeben, etwa über DATEV, oder du im ELSTER-Portal, hältst du das hier mit Tag und Transferticket fest.`
          : `Hast du ${LABEL[art]} ${year} in WISO, Accountable oder im ELSTER-Portal abgegeben, hältst du das hier mit Tag, Transferticket${mitBetrag ? " und Betrag" : ""} fest.`}{" "}
        Die Frist ist damit erledigt, und der Vorgang erscheint im Verlauf.
      </p>
      {/* Im laufenden Jahr gibt es noch keinen gültigen Abgabetag: kein Knopf, der Grund steht da (DESIGN.md, Gesperrte Knöpfe) */}
      {today < `${year + 1}-01-01` || gesperrt ? (
        <p className="small" style={{ margin: 0 }}>
          {gesperrt && today >= `${year + 1}-01-01` ? gesperrt : `Vermerken geht erst nach Ablauf des Jahres ${year}.`}
        </p>
      ) : (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Abgabe vermerken
          </button>
        </div>
      )}
      <FormDialog open={open} title={`${LABEL[art]} ${year} als abgegeben vermerken`} onClose={() => !busy && setOpen(false)}>
        <form ref={form} onSubmit={absenden} noValidate>
          <Field label="Tag der Abgabe" error={error("filedOn")}>
            {(control) => <DatumFeld {...control} value={filedOn} max={today} onChange={(wert) => setFiledOn(wert)} required />}
          </Field>
          <Field label="Transferticket" hint="Steht im Übermittlungsprotokoll; mindestens 10 Zeichen." error={error("ticket")}>
            {(control) => (
              <input
                {...control}
                value={ticket}
                onChange={(event) => setTicket(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                minLength={10}
                required
              />
            )}
          </Field>
          {mitBetrag && (
            <Field label="Betrag" hint={`Aus den Buchungen gerechnet: ${formatEuro(berechnet)}.`} error={error("betrag")}>
              {(control) => (
                <input
                  {...control}
                  inputMode="decimal"
                  className="amount"
                  value={betrag}
                  onChange={(event) => {
                    setBetrag(event.target.value);
                    // Ein neuer Betrag ist eine neue Abweichung; der alte Haken darf nicht weiter gelten
                    setBestaetigt(false);
                  }}
                  required
                />
              )}
            </Field>
          )}
          {weichtAb && cents !== null && (
            <>
              <p className="banner banner-warn" role="status">
                Der Betrag weicht um {formatEuro(Math.abs(differenz))} vom in Haben gerechneten Wert ({formatEuro(berechnet)}) ab. Der Betrag laut Protokoll
                wird gespeichert; die Abweichung bleibt am Vermerk stehen.
              </p>
              <div className="checkbox-hinted">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={bestaetigt}
                    onChange={(event) => setBestaetigt(event.target.checked)}
                    required
                    aria-invalid={error("bestaetigt") ? true : undefined}
                    aria-describedby={error("bestaetigt") ? bestaetigtFehlerId : undefined}
                  />
                  Abweichung geprüft und bewusst übernommen
                </label>
                {error("bestaetigt") && (
                  <span id={bestaetigtFehlerId} className="field-error">
                    {error("bestaetigt")}
                  </span>
                )}
              </div>
            </>
          )}
          <Field label="Begründung" hint="Warum außerhalb von Haben, mindestens 10 Zeichen." error={error("begruendung")}>
            {(control) => (
              <textarea {...control} value={begruendung} onChange={(event) => setBegruendung(event.target.value)} rows={3} maxLength={2000} required />
            )}
          </Field>
          <Field label="Übermittlungsprotokoll (PDF, optional)">
            {(control) => <FilePicker {...control} accept="application/pdf,.pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />}
          </Field>
          <NoticeBanner notice={notice} />
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Vermerken
            </button>
          </div>
        </form>
      </FormDialog>
    </section>
  );
}

/**
 * Abgabe außerhalb von Haben: vermerkt als Karte, sonst zugeklappt „Schon anders abgegeben?“ wie auf der Voranmeldung,
 * damit je Erklärung nur der eine Weg offen steht, der geht (#2114)
 */
export function VermerkAbschnitt({
  art,
  year,
  today,
  berechnet,
  vermerkt,
  gesperrt,
}: {
  art: VermerkArt;
  year: number;
  today: string;
  berechnet: number;
  vermerkt: JahresvermerkStand | null;
  gesperrt?: string | null;
}) {
  const [offen, setOffen] = useState(false);
  // Hier statt in der Karte: Mit dem Vermerk verlässt sie den Abschnitt, entsteht neu und verlöre den Hinweis des Servers
  const [abweichung, setAbweichung] = useState<string | null>(null);
  const karte = (
    <AbgabeVermerken
      art={art}
      year={year}
      today={today}
      berechnet={berechnet}
      vermerkt={vermerkt}
      abweichung={abweichung}
      onAbweichung={setAbweichung}
      gesperrt={gesperrt}
    />
  );
  if (vermerkt) return karte;
  return (
    <EinklappAbschnitt
      id={`jahr-${art}-vermerk`}
      titel="Schon anders abgegeben?"
      kurz="Abgabe außerhalb von Haben vermerken"
      name={`Schon anders abgegeben: ${LABEL[art]}`}
      offen={offen}
      onOffen={setOffen}
    >
      {karte}
    </EinklappAbschnitt>
  );
}

/** Schon vermerkte Abgabe: Tag, Betrag und Ticket im Kopf, Begründung und Protokoll zum Aufklappen */
function VermerktKarte({ art, year, vermerkt, abweichung }: { art: VermerkArt; year: number; vermerkt: JahresvermerkStand; abweichung: string | null }) {
  // Der Kopf trägt, was man beim Nachschauen braucht; Begründung und Protokoll klappen darunter auf
  const kopf = [vermerkt.filedOn ? `Abgegeben am ${formatDate(vermerkt.filedOn)}` : "Tag der Abgabe nicht vermerkt"];
  kopf.push(vermerkt.amount === null ? "Betrag nicht vermerkt" : formatEuro(vermerkt.amount));
  return (
    <section className="card" aria-label={`Abgabe außerhalb von Haben: ${LABEL[art]} ${year}`}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0 }}>Außerhalb von Haben abgegeben</h2>
          <p className="small muted" style={{ margin: "2px 0 0" }}>
            {kopf.join(" · ")}
            {vermerkt.transferTicket && (
              <>
                {" "}
                · Ticket <span className="mono">{vermerkt.transferTicket}</span>
              </>
            )}
          </p>
        </div>
        <Status tone="ok" inline>
          Abgegeben
        </Status>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Ein zweiter Vermerk ist nicht möglich.
      </p>
      {abweichung && (
        <p className="banner banner-info" role="status">
          {abweichung}
        </p>
      )}
      {/* Offen, nicht eingeklappt (#355): zwei kurze Zeilen. Tabelle wie in #876: Die Begründung ist ein Satz, kein Wert, und
          bricht hier in ihrer Spalte um. Tag, Ticket und Betrag stehen schon im Kopf, deshalb nur die zwei Zeilen. */}
      <table className="report-table stack-table">
        <tbody>
          <tr>
            <th scope="row">Begründung</th>
            <td>{vermerkt.note ?? "–"}</td>
          </tr>
          {vermerkt.hasPdf && (
            <tr>
              <th scope="row">Protokoll</th>
              <td>
                <a href={`/api/protokoll/${vermerkt.id}`} target="_blank" rel="noreferrer">
                  Übermittlungsprotokoll (PDF)
                </a>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

/** Formulardaten für den Vermerk; ohne Betrag (Einkommen-, Körperschaft-, Gewerbesteuer) fehlt das Feld */
function vermerkDaten(v: {
  art: VermerkArt;
  year: number;
  filedOn: string;
  ticket: string;
  betrag: number | null;
  begruendung: string;
  bestaetigt: boolean;
  file: File | null;
}): FormData {
  const data = new FormData();
  data.append("form", v.art);
  data.append("year", String(v.year));
  data.append("filedOn", v.filedOn);
  data.append("transferTicket", v.ticket.trim());
  if (v.betrag !== null) data.append("amount", String(v.betrag));
  data.append("note", v.begruendung.trim());
  if (v.bestaetigt) data.append("abweichungBestaetigt", "1");
  if (v.file) data.append("protokoll", v.file);
  return data;
}
