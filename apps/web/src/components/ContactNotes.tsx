import { useLocation, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { formatDate, formatDateTime } from "../lib/format.ts";
import { type Notice, useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { deleteContactNoteFn, type getContactNotes, saveContactNote } from "../server/functions/contact-notes.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { TrimmedList } from "./TrimmedList.tsx";
import { VerlassenNachfragen } from "./VerlassenNachfragen.tsx";

export type ContactNoteRow = Awaited<ReturnType<typeof getContactNotes>>["notes"][number];

/** Anker des Abschnitts; ein Treffer der Schnellsuche in einer Notiz öffnet ihn darüber (lib/befehlspalette.ts) */
export const NOTIZEN_ANKER = "notizen";

/** Höchstens so viele Zeichen je Notiz, wie der Server annimmt (MAX_NOTE_LENGTH in contact-notes.ts) */
const MAX_LENGTH = 10_000;

const herkunft = (note: ContactNoteRow) =>
  note.source ? `aus ${note.source === "sevdesk" ? "sevDesk" : "einem Umzug"}` : (note.createdByName ?? "früherer Zugang");

/**
 * Notizen am Kontakt (#2378), eingeklappt: schreiben, ändern, löschen, die neueste zuerst. Ohne Datum zur Erinnerung, das
 * wäre eine Aufgabe. Der Verlauf aus Rechnungen und Belegen kommt als eigener Schritt dazu.
 */
export function ContactNotes({ contactId, notes }: { contactId: string; notes: ContactNoteRow[] }) {
  const [offen, setOffen] = useAnkerOffen();
  const action = useAction();
  // Scheitert das Löschen, steht der Grund an der Notiz: Oben läge er hinter dem Dialog „Alle n Notizen“
  const [fehlerAn, setFehlerAn] = useState<string | null>(null);
  return (
    <EinklappAbschnitt id={NOTIZEN_ANKER} titel="Notizen und Verlauf" kurz={zusammenfassung(notes)} offen={offen} onOffen={setOffen} ebene={2}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          Was sonst in keinem Feld steht, etwa Absprachen. Notizen stehen auf keinem Beleg, und in Haben sieht sie nur der Inhaber. Frühere Fassungen bleiben
          erhalten.
        </p>
        {fehlerAn === null && <NoticeBanner notice={action.notice} />}
        <NeueNotiz contactId={contactId} action={action} onStart={() => setFehlerAn(null)} />
        {notes.length > 0 && <NotizListe contactId={contactId} notes={notes} action={action} fehlerAn={fehlerAn} setFehlerAn={setFehlerAn} />}
      </div>
    </EinklappAbschnitt>
  );
}

/**
 * Zugeklappt, bis ein Treffer der Schnellsuche den Anker anspringt. Zuklappen nimmt den Anker aus der Adresse: Sonst wäre
 * derselbe Treffer ein zweites Mal kein Wechsel der Adresse, und der Abschnitt bliebe zu.
 */
function useAnkerOffen() {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const angesprungen = useLocation({ select: (location) => location.hash === NOTIZEN_ANKER });
  // Erst nach dem Laden im Browser: Der Server kennt den Anker nicht
  useEffect(() => {
    if (angesprungen) setOffen(true);
  }, [angesprungen]);
  function umschalten(neu: boolean) {
    setOffen(neu);
    if (!neu && angesprungen) void router.navigate({ to: ".", search: true, hash: "", replace: true, resetScroll: false });
  }
  return [offen, umschalten] as const;
}

type Action = ReturnType<typeof useAction>;

function NeueNotiz({ contactId, action, onStart }: { contactId: string; action: Action; onStart: () => void }) {
  const router = useRouter();
  const save = useServerFn(saveContactNote);
  const [text, setText] = useState("");
  // Scheitert das Speichern, kommt der Fokus auf den gesperrten Knopf zurück
  useFokusNachSperre(action.busy);

  function anlegen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onStart();
    void action
      .run(async () => {
        await save({ data: { contactId, text } });
        setText("");
        // sync: erst die neue Liste, dann gibt busy die Knöpfe frei
        await router.invalidate({ sync: true });
        // Das Formular ist wieder leer, der Fokus geht auf die Meldung
      })
      .then((ok) => ok && action.setNotice({ tone: "ok", text: "Notiz gespeichert.", fokus: true }));
  }

  return (
    // post: Abgeschickt, bevor das JavaScript geladen ist, stünde der Text sonst in der Adresse
    <form noValidate method="post" onSubmit={nachPruefung(anlegen)} aria-label="Neue Notiz">
      <VerlassenNachfragen geaendert={text.trim() !== ""} />
      <fieldset className="fieldset-plain stack" disabled={action.busy}>
        <Field label="Neue Notiz">
          {(control) => <textarea {...control} name="text" required rows={3} maxLength={MAX_LENGTH} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <div className="actions">
          <button type="submit" className="btn btn-primary">
            Notiz speichern
          </button>
        </div>
      </fieldset>
    </form>
  );
}

interface NotizListeProps {
  contactId: string;
  notes: ContactNoteRow[];
  action: Action;
  fehlerAn: string | null;
  setFehlerAn: (id: string | null) => void;
}

function NotizListe({ contactId, notes, action, fehlerAn, setFehlerAn }: NotizListeProps) {
  const router = useRouter();
  const remove = useServerFn(deleteContactNoteFn);
  const [aendern, setAendern] = useState<ContactNoteRow | null>(null);
  const [loeschen, setLoeschen] = useState<ContactNoteRow | null>(null);

  function aendernAuf(note: ContactNoteRow) {
    // Ein alter Fehler vom Löschen sähe nach dem Speichern aus, als wäre das Ändern gescheitert
    setFehlerAn(null);
    action.setNotice(null);
    setAendern(note);
  }

  /** Nur diese Notiz: Mit Escape geschlossen, speichert der Dialog zu Ende, und inzwischen kann ein anderer offen sein */
  function aendernZu(note: ContactNoteRow) {
    setAendern((offen) => (offen?.id === note.id ? null : offen));
  }

  function entfernen(note: ContactNoteRow) {
    // Vor dem Aufruf: Die Meldung steht sonst erst oben, und die Seite springt
    setFehlerAn(note.id);
    void action
      .run(async () => {
        await remove({ data: { id: note.id } });
        await router.invalidate({ sync: true });
      })
      .then((ok) => {
        if (!ok) return;
        // Die Zeile mit dem Knopf ist weg, der Fokus geht auf die Meldung
        setFehlerAn(null);
        action.setNotice({ tone: "ok", text: "Notiz gelöscht.", fokus: true });
      });
  }

  return (
    <div>
      <TrimmedList
        items={notes}
        noun="Notizen"
        title="Notizen"
        notice={fehlerAn === null ? action.notice : null}
        renderItem={(note) => (
          <NotizZeile
            key={note.id}
            note={note}
            busy={action.busy}
            fehler={fehlerAn === note.id ? action.notice : null}
            onAendern={() => aendernAuf(note)}
            onLoeschen={() => setLoeschen(note)}
          />
        )}
      />
      <FormDialog open={aendern !== null} title="Notiz ändern" onClose={() => aendern && aendernZu(aendern)}>
        {aendern && <NotizFormular key={aendern.id} contactId={contactId} note={aendern} onClose={() => aendernZu(aendern)} />}
      </FormDialog>
      <ConfirmDialog
        open={loeschen !== null}
        title="Notiz löschen?"
        confirmLabel="Löschen"
        danger
        onConfirm={() => loeschen && entfernen(loeschen)}
        onClose={() => setLoeschen(null)}
      >
        <p>{loeschen && `Die Notiz vom ${formatDateTime(loeschen.createdAt)} verschwindet vom Kontakt. Ihr letzter Stand bleibt im Änderungsprotokoll.`}</p>
      </ConfirmDialog>
    </div>
  );
}

function zusammenfassung(notes: ContactNoteRow[]): string {
  if (!notes[0]) return "Noch keine Notiz";
  return `${notes.length === 1 ? "1 Notiz" : `${notes.length} Notizen`}, zuletzt ${formatDate(notes[0].createdAt)}`;
}

interface NotizZeileProps {
  note: ContactNoteRow;
  busy: boolean;
  fehler: Notice;
  onAendern: () => void;
  onLoeschen: () => void;
}

/** Eine Notiz: Zeit und Autor, darunter der Text mit seinen Umbrüchen */
function NotizZeile({ note, busy, fehler, onAendern, onLoeschen }: NotizZeileProps) {
  const wann = formatDateTime(note.createdAt);
  return (
    <div className="history-row stack" style={{ alignItems: "stretch", gap: 4 }}>
      <span className="small muted">
        {`${wann} · ${herkunft(note)}`}
        {note.updatedAt && ` · geändert ${formatDateTime(note.updatedAt)}${note.updatedByName ? ` von ${note.updatedByName}` : ""}`}
      </span>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{note.text}</p>
      <NoticeBanner notice={fehler} />
      <div className="actions" style={{ marginTop: 4 }}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onAendern} aria-label={`Notiz vom ${wann} ändern`}>
          Ändern
        </button>
        <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={onLoeschen} aria-label={`Notiz vom ${wann} löschen`}>
          Löschen
        </button>
      </div>
    </div>
  );
}

/** Ändern im Dialog: Die Zeile kann selbst in einem Dialog stehen („Alle 24 Notizen“), ein Formular darin wäre verschachtelt */
function NotizFormular({ contactId, note, onClose }: { contactId: string; note: ContactNoteRow; onClose: () => void }) {
  const router = useRouter();
  const save = useServerFn(saveContactNote);
  const { busy, notice, run } = useAction();
  const [text, setText] = useState(note.text);
  useFokusNachSperre(busy);
  function speichern(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await save({ data: { contactId, id: note.id, text } });
      await router.invalidate({ sync: true });
    }).then((ok) => ok && onClose());
  }
  return (
    <form noValidate className="stack" onSubmit={nachPruefung(speichern)}>
      <NoticeBanner notice={notice} />
      <fieldset className="fieldset-plain" disabled={busy}>
        <Field label="Notiz">
          {(control) => <textarea {...control} name="text" required rows={8} maxLength={MAX_LENGTH} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
      </fieldset>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
