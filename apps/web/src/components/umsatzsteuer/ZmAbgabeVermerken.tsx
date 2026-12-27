import { isZmJahr, periodLabel, type VatPeriod, type ZmZeile, zmEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent } from "react";
import { formatDate } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { vermerkeZmAbgabeFn } from "../../server/functions/zm.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { DatumFeld } from "../DatumFeld.tsx";

type Angaben = { period: VatPeriod; zeilen: readonly ZmZeile[] };

/**
 * Zugeklappt „Schon anders abgegeben?“ wie auf der Voranmeldung; offen, wenn Haben nicht senden kann (Vorprüfung sperrt,
 * etwa bei mehr als 50.000 € Lieferungen, oder keine eigene Hersteller-ID), denn dann ist der Vermerk der nächste Schritt
 */
export function ZmVermerkAbschnitt({ gesperrt, ...angaben }: Angaben & { gesperrt: boolean }) {
  const [offen, setOffen] = useState(gesperrt);
  return (
    <EinklappAbschnitt id="zm-vermerk" titel="Schon anders abgegeben?" kurz="Abgabe außerhalb von Haben vermerken" offen={offen} onOffen={setOffen}>
      <ZmAbgabeVermerken {...angaben} />
    </EinklappAbschnitt>
  );
}

/**
 * Abgabe außerhalb von Haben vermerken (Mein ELSTER oder BZStOnline-Portal, #2727): Tag, Transferticket oder
 * Vorgangsnummer und Protokoll. Als gemeldet gelten die Meldezeilen der Seite; die Rückfrage bestätigt, dass sie dem
 * Protokoll entsprechen. Danach zählt der Vermerk wie eine Übermittlung.
 */
function ZmAbgabeVermerken({ period, zeilen }: Angaben) {
  const today = useHeute();
  const router = useRouter();
  const vermerken = useServerFn(vermerkeZmAbgabeFn);
  const action = useAction();
  const headingId = useId();
  const [filedOn, setFiledOn] = useState(today);
  const [kennung, setKennung] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [confirming, setConfirming] = useState(false);
  const ready = filedOn !== "" && filedOn <= today && kennung.trim() !== "" && file !== null;
  const { form, error, check } = useSubmitCheck({
    filedOn: filedOn === "" ? "Wähle den Tag der Abgabe." : filedOn > today ? `Wähle einen Tag bis ${formatDate(today)}.` : null,
    kennung: kennung.trim() === "" ? "Trag das Transferticket oder die Vorgangsnummer aus dem Protokoll ein." : null,
    file: file ? null : "Wähle das Übermittlungsprotokoll.",
  });
  // Statt einer Jahresmeldung gibt es keine Monatsmeldungen
  const jahr = isZmJahr(period);
  const summe = zeilen.reduce((s, z) => s + zmEuro(z.betrag), 0);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (check() && ready) setConfirming(true);
  };

  const abgabeVermerken = () => {
    if (!ready || !file) return;
    void action.run(async () => {
      const data = new FormData();
      data.append("year", String(period.year));
      data.append("month", String(period.month));
      data.append("filedOn", filedOn);
      data.append("kennung", kennung.trim());
      data.append("zeilen", JSON.stringify(zeilen));
      data.append("protokoll", file);
      const result = await vermerken({ data });
      if (!result.ok) throw new Error(result.message);
      await router.invalidate();
    });
  };

  return (
    <form ref={form} className="card" aria-labelledby={headingId} onSubmit={onSubmit} noValidate>
      <h2 id={headingId}>Außerhalb von Haben abgegeben</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Hast du die Meldung in Mein ELSTER oder im BZStOnline-Portal abgegeben, trägst du hier die Angaben aus dem Übermittlungsprotokoll ein. Die Frist ist
        dann erledigt, und spätere Änderungen gehen als Berichtigung. Vergleiche vorher die Meldezeilen mit dem Protokoll; weichen sie ab, korrigiere erst
        Rechnungen oder Kontakte.
      </p>
      <Field label="Tag der Abgabe" hint={jahr ? undefined : "Bei Monatsmeldungen der Tag der letzten."} error={error("filedOn")}>
        {(control) => <DatumFeld {...control} value={filedOn} max={today} onChange={(wert) => setFiledOn(wert)} required />}
      </Field>
      <Field label="Transferticket oder Vorgangsnummer" error={error("kennung")}>
        {(control) => (
          <input
            {...control}
            value={kennung}
            maxLength={64}
            onChange={(event) => setKennung(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            required
          />
        )}
      </Field>
      <Field label="Übermittlungsprotokoll (PDF)" hint={jahr ? undefined : "Bei Monatsmeldungen die Protokolle der Monate in einer PDF."} error={error("file")}>
        {(control) => <FilePicker {...control} accept="application/pdf,.pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} required />}
      </Field>
      <div className="actions">
        <button type="submit" className="btn" disabled={action.busy}>
          Abgabe vermerken
        </button>
      </div>
      <NoticeBanner notice={action.notice} />
      <ConfirmDialog
        open={confirming}
        title="Meldung als abgegeben vermerken?"
        confirmLabel="Abgabe vermerken"
        // Auch bei geschlossenem Dialog ausgewertet; ein leeres Datum darf formatDate nicht erreichen
        facts={
          ready
            ? [
                { label: "Zeitraum", value: periodLabel(period) },
                { label: "Tag der Abgabe", value: formatDate(filedOn) },
                { label: "Kennung", value: kennung.trim() },
                {
                  label: "Meldezeilen",
                  value: `${zeilen.length} ${zeilen.length === 1 ? "Zeile" : "Zeilen"}, zusammen ${summe.toLocaleString("de-DE")} €`,
                  strong: true,
                },
              ]
            : []
        }
        onConfirm={abgabeVermerken}
        onClose={() => setConfirming(false)}
      >
        <p>
          Du bestätigst, dass die Meldezeilen in Haben dem Protokoll entsprechen. Der Vermerk lässt sich nicht ändern oder zurücknehmen; Korrekturen gehen
          danach nur als Berichtigung.
        </p>
      </ConfirmDialog>
    </form>
  );
}
