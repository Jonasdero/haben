import { formatEuro, mindestHebesatz, parseEuro, parseWholePercent, type KapgSteuerAngaben, type KapgSteuern as Steuern, type Prozent } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent } from "react";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { bookSteuerrueckstellungenFn, saveKapgAngabenFn } from "../server/functions/abschluss.ts";
import { rueckstellungZuBuchen } from "./abschluss/AbschlussAblauf.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Field } from "./Field.tsx";
import { vorschlagHinweis } from "./kapg-vorschlag.ts";
import { kapgSteuernFehler } from "./kapg-steuern-pruefung.ts";
import { ScrollTable } from "./ScrollTable.tsx";

export interface KapgSteuernData {
  angaben: KapgSteuerAngaben | null;
  gespeichert: boolean;
  /** Hebesatz des Vorjahres, wenn der Vorschlag ihn auf den Mindesthebesatz angehoben hat */
  angehobenVon: Prozent | null;
  steuern: Steuern | null;
  /** Warum sich die Angaben nicht mehr ändern lassen (abgeschlossen, Rückstellung gebucht), sonst null (#2119) */
  sperre: string | null;
}

const euroInput = (cents: number | undefined) => (cents === undefined ? "" : formatEuro(cents).replace(/\s*€$/, ""));

/** Betrag aus einem geprüften Feld (kapgSteuernFehler); leer ist 0 */
const betrag = (text: string) => (text.trim() === "" ? 0 : (parseEuro(text) ?? 0));

/**
 * Körperschaft- und Gewerbesteuer des Jahres: Angaben, Rechnung, Rückstellungen buchen. Nach dem Abschluss bleiben die
 * Angaben änderbar, bis der Server eine Sperre meldet (`data.sperre`); dann sind die Felder gesperrt, der Knopf fehlt und
 * ein Satz nennt den Grund (DESIGN.md, Gesperrte Knöpfe). `stichtag`: letzter Tag des Wirtschaftsjahres als TT.MM.JJJJ (#2881).
 */
export function KapgSteuern({ year, data, closed, stichtag }: { year: number; data: KapgSteuernData; closed: boolean; stichtag: string }) {
  const router = useRouter();
  const sperreId = useId();
  const save = useServerFn(saveKapgAngabenFn);
  const { busy, notice, run } = useAction();
  const [hebesatz, setHebesatz] = useState(data.angaben ? String(data.angaben.hebesatz) : "");
  const [vortragKst, setVortragKst] = useState(euroInput(data.angaben?.verlustvortragKst));
  const [vortragGewst, setVortragGewst] = useState(euroInput(data.angaben?.verlustvortragGewst));
  const [ruecktrag, setRuecktrag] = useState(euroInput(data.angaben?.verlustruecktrag || undefined));
  const s = data.steuern;
  // Prüfung beim Absenden, Fehler am Feld (DESIGN.md, Gesperrte Knöpfe; #1277)
  const { form, error, check } = useSubmitCheck(kapgSteuernFehler({ year, hebesatz, vortragKst, vortragGewst, ruecktrag }));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    const angaben = {
      hebesatz: parseWholePercent(hebesatz) ?? 0,
      verlustvortragKst: betrag(vortragKst),
      verlustvortragGewst: betrag(vortragGewst),
      verlustruecktrag: betrag(ruecktrag),
    };
    void run(async () => {
      await save({ data: { year, angaben } });
      await router.invalidate();
    }, "Angaben gespeichert.");
  }

  return (
    <section className="card" aria-labelledby="steuern-heading">
      <h2 id="steuern-heading" style={{ marginTop: 0 }}>
        Körperschaft- und Gewerbesteuer {year}
      </h2>
      <p className="small muted" style={{ marginTop: 0, maxWidth: 760 }}>
        Berechnet aus dem Jahresergebnis: gebuchte Steuern vom Einkommen und Ertrag, nicht abziehbare Bewirtung und Geschenke zurück, Verlustvortrag mit
        Mindestbesteuerung, Hinzurechnung nach § 8 Nr. 1 GewStG. Steuerfreie Erträge, Spenden, verdeckte Gewinnausschüttungen und Kürzungen rechnet Haben nicht;
        die klärt die Steuerberatung.
      </p>
      <form ref={form} noValidate onSubmit={submit} aria-label="Angaben zur Körperschaft- und Gewerbesteuer" style={{ maxWidth: 520 }}>
        <fieldset className="fieldset-plain stack" style={{ gap: 12 }} disabled={data.sperre !== null} aria-describedby={data.sperre ? sperreId : undefined}>
          <Field label="Hebesatz der Gemeinde (%)" hint={`In ganzen Prozent, ${year} mindestens ${mindestHebesatz(year)} %.`} error={error("hebesatz")}>
            {(control) => <input {...control} inputMode="numeric" value={hebesatz} onChange={(e) => setHebesatz(e.target.value)} required />}
          </Field>
          {/* Verlustvorträge stehen zum Schluss des Veranlagungszeitraums, also zum 31.12. auch bei abweichendem Wirtschaftsjahr
              (§ 10d Abs. 4 EStG, § 10a GewStG; der Gewinn des Wirtschaftsjahres zählt zum Kalenderjahr seines Endes, § 7 Abs. 4 Satz 2 KStG, § 10 Abs. 2 GewStG) */}
          <Field label={<>Verlustvortrag Körperschaftsteuer zum 31.12.{year - 1}</>} error={error("vortragKst")}>
            {(control) => <input {...control} inputMode="decimal" value={vortragKst} onChange={(e) => setVortragKst(e.target.value)} placeholder="0,00" />}
          </Field>
          <Field label={<>Gewerbeverlust zum 31.12.{year - 1}</>} error={error("vortragGewst")}>
            {(control) => <input {...control} inputMode="decimal" value={vortragGewst} onChange={(e) => setVortragGewst(e.target.value)} placeholder="0,00" />}
          </Field>
          <Field label="Verlustrücktrag in die Vorjahre" hint="Nur bei Verlust; leer heißt Verzicht auf den Rücktrag." error={error("ruecktrag")}>
            {(control) => <input {...control} inputMode="decimal" value={ruecktrag} onChange={(e) => setRuecktrag(e.target.value)} placeholder="0,00" />}
          </Field>
          {data.angaben && !data.gespeichert && (
            <p className="small muted" style={{ margin: 0 }}>
              {vorschlagHinweis(year, data.angaben.hebesatz, data.angehobenVon)}
            </p>
          )}
          {data.sperre ? (
            <p id={sperreId} className="small" style={{ margin: 0 }}>
              {data.sperre}
            </p>
          ) : (
            <div className="actions">
              <button type="submit" className="btn" disabled={busy}>
                Angaben speichern
              </button>
            </div>
          )}
        </fieldset>
      </form>

      {s && <SteuerRechnung year={year} s={s} hebesatz={data.angaben?.hebesatz} />}
      {s && !closed && rueckstellungZuBuchen(s) && (
        <RueckstellungenBuchen year={year} stichtag={stichtag} s={s} disabled={busy || !data.gespeichert} run={run} />
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}

/** Rechnung zur Körperschaft- und Gewerbesteuer aus Jahresergebnis und Angaben, bis zu den Rückstellungen und Vorträgen */
function SteuerRechnung({ year, s, hebesatz }: { year: number; s: Steuern; hebesatz: Prozent | undefined }) {
  const row = (label: string, betrag: number, strong = false) => (
    <tr key={label}>
      <th scope="row" style={strong ? { fontWeight: 600 } : undefined}>
        {label}
      </th>
      <td className="num" style={strong ? { fontWeight: 600 } : undefined}>
        {formatEuro(betrag)}
      </td>
    </tr>
  );

  return (
    <>
      <ScrollTable className="report-table" style={{ marginTop: 16 }}>
        <tbody>
          {row("Jahresergebnis", s.jahresergebnis)}
          {s.hinzurechnungen.map((z) => row(`+ ${z.text}`, z.betrag))}
          {row("Einkommen vor Verlustabzug", s.einkommen, true)}
          {s.verlustabzugKst > 0 && row("− Verlustabzug (§ 10d EStG)", -s.verlustabzugKst)}
          {row("Zu versteuerndes Einkommen", s.zvE, true)}
          {row("Körperschaftsteuer 15 %", s.kst)}
          {row("Solidaritätszuschlag 5,5 %", s.soli)}
          {s.hinzurechnungGewst !== 0 &&
            row(s.hinzurechnungGewst < 0 ? "Negative Hinzurechnung nach § 8 Nr. 1 GewStG" : "+ Hinzurechnung nach § 8 Nr. 1 GewStG", s.hinzurechnungGewst)}
          {s.verlustabzugGewst > 0 && row("− Gewerbeverlust (§ 10a GewStG)", -s.verlustabzugGewst)}
          {row("Gewerbeertrag, auf volle 100 € abgerundet", s.gewerbeertrag, true)}
          {row("Steuermessbetrag 3,5 %", s.messbetrag)}
          {row(`Gewerbesteuer (Hebesatz ${hebesatz ?? ""} %)`, s.gewst)}
          {row("Schon gebucht (Vorauszahlungen, Rückstellungen)", -(s.gebucht.kst + s.gebucht.soli + s.gebucht.gewst))}
          {row("Rückstellung Körperschaftsteuer und Soli", s.rueckstellung.kst, true)}
          {row("Rückstellung Gewerbesteuer", s.rueckstellung.gewst, true)}
          {row(`Verlustvortrag Körperschaftsteuer zum 31.12.${year}`, s.verlustvortragKst)}
          {row(`Gewerbeverlust zum 31.12.${year}`, s.verlustvortragGewst)}
        </tbody>
      </ScrollTable>
      {(s.rueckstellung.kst < 0 || s.rueckstellung.gewst < 0) && (
        <p className="small" style={{ marginBottom: 0 }}>
          Die Vorauszahlungen übersteigen die Steuer: Die Erstattung bucht ihr als Forderung gegen das Finanzamt mit der Steuerberatung.
        </p>
      )}
    </>
  );
}

/** Bucht, was zur Steuer des Jahres noch fehlt, nach einer Rückfrage mit Stichtag und Beträgen */
function RueckstellungenBuchen({
  year,
  stichtag,
  s,
  disabled,
  run,
}: {
  year: number;
  stichtag: string;
  s: Steuern;
  disabled: boolean;
  run: ReturnType<typeof useAction>["run"];
}) {
  const router = useRouter();
  const book = useServerFn(bookSteuerrueckstellungenFn);
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="actions" style={{ marginTop: 12 }}>
      <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => setConfirming(true)}>
        Rückstellungen zum {stichtag} buchen
      </button>
      <ConfirmDialog
        open={confirming}
        title={`Steuerrückstellungen ${year} buchen?`}
        confirmLabel="Rückstellungen buchen"
        facts={[
          { label: "Stichtag", value: stichtag },
          ...(s.rueckstellung.kst > 0 ? [{ label: "Körperschaftsteuer und Soli", value: formatEuro(s.rueckstellung.kst) }] : []),
          ...(s.rueckstellung.gewst > 0 ? [{ label: "Gewerbesteuer", value: formatEuro(s.rueckstellung.gewst) }] : []),
        ]}
        onConfirm={() =>
          void run(async () => {
            await book({ data: { year } });
            await router.invalidate();
          }, `Steuerrückstellungen zum ${stichtag} gebucht.`)
        }
        onClose={() => setConfirming(false)}
      >
        <p>Die Buchung wird festgeschrieben. Korrigieren lässt sie sich danach nur mit einer Gegenbuchung.</p>
      </ConfirmDialog>
    </div>
  );
}
