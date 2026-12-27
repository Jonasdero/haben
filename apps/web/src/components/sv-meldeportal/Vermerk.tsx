import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useRef, useState } from "react";
import { formatDate, formatSize } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { vermerkenFn, zuruecknehmenFn } from "../../server/functions/sv-meldungen.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { Status } from "../Status.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { NewTabLink } from "../NewTabLink.tsx";

export interface VermerkStandDaten {
  vermerke: { id: string; datum: string; notiz: string; protokollDateiname: string | null; protokollGroesse: number | null; geaendert: boolean }[];
  zurueckgenommen: { id: string; datum: string; grund: string; abgegebenAm: string }[];
  abgegeben: boolean;
  geaendert: boolean;
}

/**
 * Vermerk „im Portal abgegeben“ zu einem Beitragsnachweis oder einer Meldung: Tag, optional das Protokoll des Portals
 * und eine Notiz. Ein Vermerk lässt sich nur zurücknehmen, nicht löschen.
 */
export function Vermerk({ gegenstand, titel, stand, heute }: { gegenstand: string; titel: string; stand: VermerkStandDaten; heute: string }) {
  const router = useRouter();
  const vermerken = useServerFn(vermerkenFn);
  const { busy, notice, setNotice, run } = useAction();
  const [datum, setDatum] = useState(heute);
  const [notiz, setNotiz] = useState("");
  const datei = useRef<HTMLInputElement>(null);
  // Ein neuer key leert das Feld samt angezeigtem Dateinamen
  const [vermerkt, setVermerkt] = useState(0);

  function absenden(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const form = new FormData();
      form.append("gegenstand", gegenstand);
      form.append("datum", datum);
      form.append("notiz", notiz);
      const file = datei.current?.files?.[0];
      if (file) form.append("protokoll", file);
      await vermerken({ data: form });
      setNotiz("");
      setVermerkt((n) => n + 1);
      await router.invalidate();
    }, "Vermerkt: im Portal abgegeben.");
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      {stand.vermerke.map((v) => (
        <VermerkZeile key={v.id} v={v} titel={titel} melden={setNotice} />
      ))}
      {stand.zurueckgenommen.map((z) => (
        <p key={z.id} className="small muted" style={{ margin: 0 }}>
          Vermerk vom {formatDate(z.abgegebenAm)} am {formatDate(z.datum)} zurückgenommen: {z.grund}
        </p>
      ))}
      {stand.geaendert && (
        <div className="banner banner-danger" role="note">
          Die Liste hat sich seit dem Vermerk geändert, etwa durch ein Storno. Im Portal korrigieren und danach neu vermerken.
        </div>
      )}
      <form
        noValidate
        className="actions"
        style={{ alignItems: "end", flexWrap: "wrap" }}
        onSubmit={nachPruefung(absenden)}
        aria-label={`Abgabe vermerken: ${titel}`}
      >
        <Field label="Abgegeben am">{(control) => <DatumFeld {...control} value={datum} max={heute} onChange={(wert) => setDatum(wert)} required />}</Field>
        <Field label="Protokoll (PDF oder Bild, optional)">
          {(control) => <FilePicker key={vermerkt} {...control} inputRef={datei} accept="application/pdf,image/png,image/jpeg" />}
        </Field>
        <Field label="Notiz (optional)">
          {(control) => <input {...control} type="text" value={notiz} maxLength={500} onChange={(e) => setNotiz(e.target.value)} />}
        </Field>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {stand.abgegeben ? "Erneut abgegeben" : "Im Portal abgegeben"}
        </button>
      </form>
      <NoticeBanner notice={notice} />
    </div>
  );
}

function VermerkZeile({
  v,
  titel,
  melden,
}: {
  v: VermerkStandDaten["vermerke"][number];
  titel: string;
  /** Mit dem Vermerk verschwindet die Zeile, die Meldung steht unter dem Formular */
  melden: (meldung: Notice) => void;
}) {
  const router = useRouter();
  const zuruecknehmen = useServerFn(zuruecknehmenFn);
  const { busy, notice, run } = useAction();
  const [grund, setGrund] = useState("");
  const [fragen, setFragen] = useState(false);

  function absenden(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await zuruecknehmen({ data: { id: v.id, grund } });
      // Erst neu laden, dann schließen: Scheitert das Laden, steht die Meldung im noch offenen Dialog
      await router.invalidate({ sync: true });
      setFragen(false);
      melden({ tone: "ok", text: "Vermerk zurückgenommen.", fokus: true });
    });
  }

  return (
    <div className="stack" style={{ gap: 4 }}>
      <p style={{ margin: 0 }}>
        <Status tone="ok" inline detail={`am ${formatDate(v.datum)}`}>
          Im Portal abgegeben
        </Status>
        {v.notiz && <span className="muted"> · {v.notiz}</span>}
        {v.protokollDateiname && (
          <>
            {" · "}
            <NewTabLink href={`/api/sv-protokoll/${v.id}`}>Protokoll {v.protokollDateiname}</NewTabLink>
            {v.protokollGroesse !== null && <span className="small muted"> ({formatSize(v.protokollGroesse)})</span>}
          </>
        )}
      </p>
      {/* Knopf und Dialog statt eines Formulars zum Aufklappen (#355), rot wie die Rücknahme in AbschlussVermerk */}
      <div className="actions">
        <button type="button" className="btn btn-danger" onClick={() => setFragen(true)}>
          Vermerk zurücknehmen
        </button>
      </div>
      <FormDialog open={fragen} title={`Vermerk zurücknehmen: ${titel}`} onClose={() => setFragen(false)} gesperrt={busy}>
        <form noValidate onSubmit={nachPruefung(absenden)}>
          <p style={{ margin: 0 }}>Der Vermerk bleibt mit dem Grund im Verlauf stehen; gelöscht wird nichts.</p>
          <Field label="Grund">
            {(control) => <input {...control} type="text" value={grund} maxLength={500} onChange={(e) => setGrund(e.target.value)} required />}
          </Field>
          <NoticeBanner notice={notice} />
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setFragen(false)}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-danger" disabled={busy}>
              Vermerk zurücknehmen
            </button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}
