import { addDays } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, type FormEvent } from "react";
import { meldungMitFokus } from "../../lib/fokus-woanders.ts";
import { formatDate } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { nimmAbschlussVermerkZurueckFn, vermerkeAbschlussFn } from "../../server/functions/abschluss.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Status } from "../Status.tsx";
import { DatumFeld } from "../DatumFeld.tsx";

export type AbschlussVermerkArt = "ebilanz" | "hinterlegung";

/** Ein Vermerk, wie ihn die Seite lädt */
export interface AbschlussVermerkStand {
  datum: string;
  note: string | null;
}

const TEXT = {
  ebilanz: {
    knopf: "Übermittlung vermerken",
    dialog: (year: number) => `E-Bilanz ${year} als übermittelt vermerken`,
    tag: "Tag der Übermittlung",
    status: "Übermittelt am",
    gespeichert: (year: number) => `E-Bilanz ${year} als übermittelt vermerkt.`,
    frage: (year: number) => `Vermerk zur E-Bilanz ${year} zurücknehmen?`,
    folgen: "Die Frist der E-Bilanz steht dann wieder offen, und der Ablauf steht wieder bei „E-Bilanz senden“. An das Finanzamt geht nichts.",
  },
  hinterlegung: {
    knopf: "Hinterlegung vermerken",
    dialog: (year: number) => `Bilanz ${year} als hinterlegt vermerken`,
    tag: "Tag der Hinterlegung",
    status: "Hinterlegt am",
    gespeichert: (year: number) => `Bilanz ${year} als hinterlegt vermerkt.`,
    frage: (year: number) => `Vermerk zur Hinterlegung ${year} zurücknehmen?`,
    folgen: "Der Schritt „Hinterlegen“ ist dann wieder offen, und die Seite nennt wieder die Frist. Beim Unternehmensregister ändert sich nichts.",
  },
} as const;

type Aktion = ReturnType<typeof useAction>;

interface VermerkProps {
  art: AbschlussVermerkArt;
  year: number;
  /** Bilanzstichtag, letzter Tag des Wirtschaftsjahres */
  stichtag: string;
  vermerk: AbschlussVermerkStand | null;
  /** Vom Abschnitt gehalten: Mit dem Vermerk rückt dieser Teil bei der E-Bilanz an eine andere Stelle, entsteht neu und verlöre seine Meldung */
  aktion: Aktion;
}

/**
 * Vermerk zum Jahresabschluss (#2174): die E-Bilanz außerhalb von Haben übermittelt oder die Bilanz hinterlegt, mit Tag und
 * optionaler Notiz. Ohne Vermerk ein Knopf, der den Dialog öffnet; mit Vermerk der Stand und „Vermerk zurücknehmen“ nach einer
 * Rückfrage. Beide Knöpfe verschwinden mit ihrer Aktion, der Fokus geht auf die Meldung. Keine eigene Karte: E-Bilanz und
 * Hinterlegung setzen den Teil in ihren Abschnitt.
 */
export function AbschlussVermerk({ art, year, stichtag, vermerk, aktion }: VermerkProps) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      {vermerk ? (
        <Vermerkt art={art} year={year} vermerk={vermerk} aktion={aktion} />
      ) : (
        <VermerkenKnopf art={art} year={year} stichtag={stichtag} melden={aktion.setNotice} />
      )}
      <NoticeBanner notice={aktion.notice} />
    </div>
  );
}

function Vermerkt({ art, year, vermerk, aktion: { busy, run, setNotice } }: Omit<VermerkProps, "stichtag" | "vermerk"> & { vermerk: AbschlussVermerkStand }) {
  const router = useRouter();
  const zuruecknehmen = useServerFn(nimmAbschlussVermerkZurueckFn);
  const [fragen, setFragen] = useState(false);
  const knopf = useRef<HTMLButtonElement>(null);
  const text = TEXT[art];
  return (
    <>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Status tone="ok" inline>
          {text.status} {formatDate(vermerk.datum)}
        </Status>
        {art === "ebilanz" && <span className="small muted">außerhalb von Haben</span>}
      </div>
      {vermerk.note && (
        <p className="small" style={{ margin: 0, overflowWrap: "anywhere" }}>
          {vermerk.note}
        </p>
      )}
      <div className="actions">
        <button ref={knopf} type="button" className="btn btn-danger" disabled={busy} onClick={() => setFragen(true)}>
          Vermerk zurücknehmen
        </button>
      </div>
      <ConfirmDialog
        open={fragen}
        title={text.frage(year)}
        confirmLabel="Vermerk zurücknehmen"
        danger
        onConfirm={() =>
          void run(async () => {
            await zuruecknehmen({ data: { year, art } });
            await router.invalidate({ sync: true });
            setNotice(meldungMitFokus("Vermerk zurückgenommen.", knopf.current));
          })
        }
        onClose={() => setFragen(false)}
      >
        <p>{text.folgen}</p>
      </ConfirmDialog>
    </>
  );
}

function VermerkenKnopf({ art, year, stichtag, melden }: Pick<VermerkProps, "art" | "year" | "stichtag"> & { melden: Aktion["setNotice"] }) {
  const today = useHeute();
  const router = useRouter();
  const vermerken = useServerFn(vermerkeAbschlussFn);
  const { busy, notice, run } = useAction();
  const [open, setOpen] = useState(false);
  const [datum, setDatum] = useState(today);
  const [note, setNote] = useState("");
  const text = TEXT[art];
  // Frühestens am Tag nach dem Stichtag, nicht in der Zukunft; der Server prüft dasselbe (abschluss-vermerke.ts)
  const ab = addDays(stichtag, 1);
  const { form, error, check } = useSubmitCheck({ datum: datumFehler(datum, ab, today) });

  async function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    await run(async () => {
      await vermerken({ data: { year, art, vermerk: { datum, note: note.trim() || undefined } } });
      await router.invalidate({ sync: true });
      setOpen(false);
      melden({ tone: "ok", text: text.gespeichert(year), fokus: true });
    });
  }

  return (
    <>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            melden(null);
            setOpen(true);
          }}
        >
          {text.knopf}
        </button>
      </div>
      <FormDialog open={open} title={text.dialog(year)} onClose={() => setOpen(false)} gesperrt={busy}>
        <form ref={form} onSubmit={absenden} noValidate>
          <Field label={text.tag} error={error("datum")}>
            {(control) => <DatumFeld {...control} value={datum} min={ab} max={today} onChange={(wert) => setDatum(wert)} required />}
          </Field>
          <Field label="Notiz (optional)" hint="Etwa wer übermittelt hat oder das Aktenzeichen.">
            {(control) => <textarea {...control} value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} />}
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
    </>
  );
}
