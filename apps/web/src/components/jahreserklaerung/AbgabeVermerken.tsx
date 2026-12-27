import { amountError, formatDecimal, formatEuro, kalenderjahrZeitraum, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useHeute } from "../../lib/heute.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { fileAnnualElsewhere } from "../../server/functions/annual.ts";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { fristHinweis } from "./vermerk-frist.ts";
import { JAHR_LAEUFT_ID } from "./TaxYearStatus.tsx";

/**
 * Erster Tag nach dem Veranlagungszeitraum: Eine Jahreserklärung geht erst nach seinem Ablauf ab, auch bei abweichendem
 * Wirtschaftsjahr, denn der Veranlagungszeitraum ist das Kalenderjahr (§ 25 Abs. 1 EStG, § 7 Abs. 3 KStG; #2880)
 */
const nachJahr = (year: number) => kalenderjahrZeitraum(year + 1).von;

/** Betrieb, für den die Anlage EÜR vermerkt wird, bei eingeschalteten Betrieben (#484); `weitereOffen`: andere Betriebe des Jahres ohne Abgabe */
type Betrieb = { id: string; name: string; weitereOffen?: number | undefined };

/** Im Titel des Dialogs und in der Meldung danach: Sind andere Betriebe noch offen, sagt nur der Name, welcher gemeint ist */
const erklaerung = (art: VermerkArt, year: number, betrieb: Betrieb | undefined) => `${LABEL[art]}${betrieb ? ` „${betrieb.name}“` : ""} ${year}`;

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

/** Ob der Dialog zum Vermerken offen steht, wenn die Seite das hält */
type VermerkDialog = { open: boolean; onOpen: (open: boolean) => void };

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
  betrieb,
  berechnet,
  vermerkt,
  meldung,
  melden,
  gesperrt,
  dialog,
}: {
  art: VermerkArt;
  year: number;
  betrieb?: Betrieb | undefined;
  /** Betrag aus den Buchungen; dient als Vorschlag und zum Vergleich, bei Einkommen-, Körperschaft- und Gewerbesteuer ungenutzt */
  berechnet: number;
  vermerkt: JahresvermerkStand | null;
  /**
   * Vermerkt, mit dem Hinweis aus dem Vergleich mit dem gerechneten Betrag; der Vermerk gilt auch bei Abweichung. Der Abschnitt
   * hält die Meldung, weil die Karte mit dem Vermerk an eine andere Stelle rückt und dabei neu entsteht (#2114)
   */
  meldung: Notice;
  melden: (meldung: Notice) => void;
  /** Warum sich gerade nichts vermerken lässt (Körperschaft- und Gewerbesteuer vor dem Abschluss), sonst leer */
  gesperrt?: string | null;
  /** Siehe VermerkAbschnitt */
  dialog?: VermerkDialog | undefined;
}) {
  const today = useHeute();
  const router = useRouter();
  const vermerken = useServerFn(fileAnnualElsewhere);
  const { busy, notice, run } = useAction();
  const [eigenOffen, setEigenOffen] = useState(false);
  const { open, onOpen: setOpen } = dialog ?? { open: eigenOffen, onOpen: setEigenOffen };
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
    filedOn: datumFehler(filedOn, nachJahr(year), today),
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
      const data = vermerkDaten({ art, year, betriebId: betrieb?.id, filedOn, ticket, betrag: mitBetrag ? cents : null, begruendung, bestaetigt, file });
      const result = await vermerken({ data });
      if (!result.ok) throw new Error(result.message);
      await router.invalidate({ sync: true });
      setOpen(false);
      const text = `${erklaerung(art, year, betrieb)} als abgegeben vermerkt.`;
      melden({ tone: result.hinweis ? "info" : "ok", text: result.hinweis ? `${text}\n${result.hinweis}` : text, fokus: true });
    });
  }

  // Noch kein gültiger Abgabetag; den Grund nennt die Seite oben (TaxYearStatus)
  const laufend = today < nachJahr(year);

  if (vermerkt) return <VermerktKarte art={art} year={year} berechnet={berechnet} vermerkt={vermerkt} meldung={meldung} />;

  const formular = (
    <FormDialog open={open} title={`${erklaerung(art, year, betrieb)} als abgegeben vermerken`} onClose={() => setOpen(false)} gesperrt={busy}>
      <form ref={form} onSubmit={absenden} noValidate>
        {dialog && (
          <p className="small muted" style={{ margin: 0 }}>
            {fristHinweis(betrieb?.weitereOffen)}
          </p>
        )}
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
              Der Betrag weicht um {formatEuro(Math.abs(differenz))} vom in Haben gerechneten Wert ({formatEuro(berechnet)}) ab. Der Betrag laut Protokoll wird
              gespeichert; die Abweichung bleibt am Vermerk stehen.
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
  );
  if (dialog) return formular;
  return (
    <VermerkKarte art={art} year={year} laufend={laufend} gesperrt={gesperrt ?? null} onOpen={() => setOpen(true)}>
      {formular}
    </VermerkKarte>
  );
}

/** Der Weg zum Vermerk, wenn die Seite keinen eigenen Knopf dafür hat (Körperschaft- und Gewerbesteuer) */
function VermerkKarte({
  art,
  year,
  laufend,
  gesperrt,
  onOpen,
  children,
}: {
  art: VermerkArt;
  year: number;
  laufend: boolean;
  gesperrt: string | null;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <section className="card" aria-label={`Abgabe außerhalb von Haben: ${LABEL[art]} ${year}`}>
      <h2 style={{ margin: 0 }}>Außerhalb von Haben abgegeben</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Hat die Steuerberatung die {LABEL[art]} {year} abgegeben, etwa über DATEV, oder du im ELSTER-Portal, hältst du das hier mit Tag und Transferticket fest.
        Die Frist ist damit erledigt, und der Vorgang erscheint im Verlauf.
      </p>
      {gesperrt && !laufend ? (
        <p className="small" style={{ margin: 0 }}>
          {gesperrt}
        </p>
      ) : (
        <div className="actions">
          <button type="button" className="btn" onClick={onOpen} disabled={laufend} aria-describedby={laufend ? JAHR_LAEUFT_ID : undefined}>
            Abgabe vermerken
          </button>
        </div>
      )}
      {children}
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
  betrieb,
  berechnet,
  vermerkt,
  gesperrt,
  dialog,
}: {
  art: VermerkArt;
  year: number;
  betrieb?: Betrieb | undefined;
  berechnet: number;
  vermerkt: JahresvermerkStand | null;
  gesperrt?: string | null;
  /** Die Seite hat selbst einen Knopf dafür und öffnet nur den Dialog */
  dialog?: VermerkDialog | undefined;
}) {
  const [offen, setOffen] = useState(false);
  // Hier statt in der Karte: Mit dem Vermerk verlässt sie den Abschnitt, entsteht neu und verlöre die Meldung
  const [meldung, melden] = useState<Notice>(null);
  const karte = (
    <AbgabeVermerken
      art={art}
      year={year}
      betrieb={betrieb}
      berechnet={berechnet}
      vermerkt={vermerkt}
      meldung={meldung}
      melden={melden}
      gesperrt={gesperrt}
      dialog={dialog}
    />
  );
  if (vermerkt || dialog) return karte;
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

/** Schon vermerkte Abgabe: Ticket, Begründung und Protokoll; Stand, Tag und Betrag nennt die Erklärung selbst (TaxReturnCard) */
function VermerktKarte({
  art,
  year,
  berechnet,
  vermerkt,
  meldung,
}: {
  art: VermerkArt;
  year: number;
  berechnet: number;
  vermerkt: JahresvermerkStand;
  meldung: Notice;
}) {
  const kopf = ["Außerhalb von Haben"];
  if (!vermerkt.filedOn) kopf.push("Tag der Abgabe nicht vermerkt");
  // Den Betrag nennt die Erklärung schon als Ergebnis; das Protokoll der Körperschaft- und Gewerbesteuer hat keinen (#1073)
  if (art === "ust" || art === "euer") {
    if (vermerkt.amount === null) kopf.push("Betrag nicht vermerkt");
    else if (vermerkt.amount !== berechnet) kopf.push(`Haben rechnet ${formatEuro(berechnet)}`);
  }
  return (
    <section className="card" aria-label={`Abgabe außerhalb von Haben: ${LABEL[art]} ${year}`}>
      <p className="small muted" style={{ margin: 0 }}>
        {kopf.join(" · ")}
        {vermerkt.transferTicket && (
          <>
            {" "}
            · Ticket <span className="mono">{vermerkt.transferTicket}</span>
          </>
        )}
      </p>
      {/* Offen, nicht eingeklappt (#355): höchstens zwei kurze Zeilen */}
      {vermerkt.note && (
        <p className="small" style={{ margin: 0 }}>
          {vermerkt.note}
        </p>
      )}
      {vermerkt.hasPdf && (
        <p className="small" style={{ margin: 0 }}>
          <NewTabLink href={`/api/protokoll/${vermerkt.id}`}>Übermittlungsprotokoll (PDF)</NewTabLink>
        </p>
      )}
      <NoticeBanner notice={meldung} />
    </section>
  );
}

/** Formulardaten für den Vermerk; ohne Betrag (Einkommen-, Körperschaft-, Gewerbesteuer) fehlt das Feld */
function vermerkDaten(v: {
  art: VermerkArt;
  year: number;
  betriebId: string | undefined;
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
  if (v.betriebId) data.append("betriebId", v.betriebId);
  data.append("filedOn", v.filedOn);
  data.append("transferTicket", v.ticket.trim());
  if (v.betrag !== null) data.append("amount", String(v.betrag));
  data.append("note", v.begruendung.trim());
  if (v.bestaetigt) data.append("abweichungBestaetigt", "1");
  if (v.file) data.append("protokoll", v.file);
  return data;
}
