import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { formatDate, formatSize } from "../lib/format.ts";
import { type Notice, useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { deleteContactFileFn, type getContactFiles, saveContactFile, uploadContactFile } from "../server/functions/contact-files.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { FilePicker } from "./FilePicker.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { TrimmedList } from "./TrimmedList.tsx";

export type ContactFileRow = Awaited<ReturnType<typeof getContactFiles>>["files"][number];

/** Höchstens so viele Zeichen, wie der Server annimmt (contactFileInputSchema in contact-files.ts) */
const MAX_LABEL = 200;

/** Vorschlag für die Bezeichnung: der Dateiname ohne Endung */
export const labelFromFilename = (filename: string) =>
  filename
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .trim()
    .slice(0, MAX_LABEL);

/**
 * Unterlagen am Kontakt (#4066), etwa Vertrag, AVV oder Vollmacht: hochladen, ansehen, herunterladen, umbenennen, löschen,
 * die mit dem jüngsten Datum zuerst. Löschen weist auf die Aufbewahrung hin, sperrt aber nicht.
 */
export function ContactFilesCard({ contactId, files, today }: { contactId: string; files: ContactFileRow[]; today: string }) {
  const router = useRouter();
  const remove = useServerFn(deleteContactFileFn);
  const { busy, notice, setNotice, run } = useAction();
  /** Neu hochladen oder eine ändern; null = Dialog zu */
  const [editing, setEditing] = useState<ContactFileRow | "neu" | null>(null);
  const [deleting, setDeleting] = useState<ContactFileRow | null>(null);
  // Scheitert das Löschen, steht der Grund an der Unterlage: Oben läge er hinter dem Dialog „Alle n Unterlagen“
  const [errorAt, setErrorAt] = useState<string | null>(null);
  // Der Formulardialog verschwindet aus dem Dokument, ohne den Fokus zurückzugeben: zurück auf seinen Auslöser (WCAG 2.4.3)
  const trigger = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  function open(target: ContactFileRow | "neu", button: HTMLButtonElement) {
    setErrorAt(null);
    setNotice(null);
    trigger.current = button;
    setEditing(target);
  }

  function close() {
    setEditing(null);
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      trigger.current?.focus();
      // Mit einem neuen Datum kann die Zeile hinter „n weitere“ gerutscht sein, ihr alter Knopf ist dann weg
      if (document.activeElement === document.body) addButton.current?.focus();
    });
  }

  function onDelete(file: ContactFileRow) {
    // Vor dem Aufruf: Die Meldung steht sonst erst oben, und die Seite springt
    setErrorAt(file.id);
    void run(async () => {
      const { found } = await remove({ data: { id: file.id } });
      await router.invalidate({ sync: true });
      // Die Zeile mit dem Knopf ist weg, der Fokus geht auf die Meldung
      setErrorAt(null);
      setNotice({ tone: "ok", text: `Unterlage „${file.label}“ ${found ? "gelöscht" : "war schon gelöscht"}.`, fokus: true });
    });
  }

  return (
    <section className="card" aria-labelledby="unterlagen-heading">
      <h2 id="unterlagen-heading">Unterlagen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Was zu keinem Beleg gehört, etwa Vertrag, Vollmacht oder Vertrag zur Auftragsverarbeitung (AVV). In Haben sehen sie nur Inhaber, und sie gehen mit
        keiner E-Mail hinaus.
      </p>
      {errorAt === null && <NoticeBanner notice={notice} />}
      {files.length > 0 ? (
        <div>
          <TrimmedList
            items={files}
            noun="Unterlagen"
            title="Unterlagen"
            notice={errorAt === null ? notice : null}
            renderItem={(file) => (
              <FileRow
                key={file.id}
                file={file}
                busy={busy}
                error={errorAt === file.id ? notice : null}
                onEdit={(button) => open(file, button)}
                onDelete={() => setDeleting(file)}
              />
            )}
          />
        </div>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine Unterlage.
        </p>
      )}
      <div className="actions">
        <button ref={addButton} type="button" className="btn" disabled={busy} onClick={(event) => open("neu", event.currentTarget)}>
          Unterlage hinzufügen
        </button>
      </div>
      {editing !== null && (
        <FileDialog
          key={editing === "neu" ? "neu" : editing.id}
          contactId={contactId}
          file={editing === "neu" ? null : editing}
          today={today}
          onClose={close}
          onDone={setNotice}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Unterlage „${deleting.label}“ löschen?` : "Unterlage löschen?"}
        confirmLabel="Löschen"
        danger
        onConfirm={() => deleting && onDelete(deleting)}
        onClose={() => setDeleting(null)}
      >
        <p>Haben entfernt die Datei. In älteren Backups bleibt sie, bis diese ablaufen; Bezeichnung und Dateiname bleiben im Änderungsprotokoll.</p>
        <p>
          Für Verträge und Geschäftsbriefe gelten mindestens sechs Jahre Aufbewahrung ab Jahresende, für Buchungsbelege acht, und länger, solange sie für eine
          offene Steuer zählen (§ 147 AO). Haben prüft das hier nicht.
        </p>
      </ConfirmDialog>
    </section>
  );
}

interface FileRowProps {
  file: ContactFileRow;
  busy: boolean;
  error: Notice;
  onEdit: (button: HTMLButtonElement) => void;
  onDelete: () => void;
}

/** Eine Unterlage: Bezeichnung als Link auf die Datei, darunter Datum, Dateiname und Größe */
function FileRow({ file, busy, error, onEdit, onDelete }: FileRowProps) {
  const href = `/api/unterlage/${file.id}`;
  return (
    <div className="history-row stack" style={{ alignItems: "stretch", gap: 4, overflowWrap: "anywhere" }}>
      <NewTabLink href={href}>{file.label}</NewTabLink>
      <span className="small muted">
        {formatDate(file.date)} · {file.filename} ({formatSize(file.size)})
      </span>
      <NoticeBanner notice={error} />
      <div className="actions" style={{ marginTop: 4 }}>
        <a className="btn btn-sm" href={`${href}?download`} aria-label={`${file.label} herunterladen`}>
          Herunterladen
        </a>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={(event) => onEdit(event.currentTarget)} aria-label={`${file.label} ändern`}>
          Ändern
        </button>
        <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={onDelete} aria-label={`${file.label} löschen`}>
          Löschen
        </button>
      </div>
    </div>
  );
}

interface FileDialogProps {
  contactId: string;
  /** null = neu hochladen */
  file: ContactFileRow | null;
  today: string;
  onClose: () => void;
  /** Ergebnis für die Karte; der Dialog schließt danach */
  onDone: (notice: Notice) => void;
}

/** Hochladen mit Bezeichnung und Datum, oder beides ändern; die Datei selbst lässt sich nicht tauschen */
function FileDialog({ contactId, file, today, onClose, onDone }: FileDialogProps) {
  const router = useRouter();
  const upload = useServerFn(uploadContactFile);
  const save = useServerFn(saveContactFile);
  const { busy, notice, setNotice, run } = useAction();
  const [label, setLabel] = useState(file?.label ?? "");
  // Der letzte Vorschlag aus dem Dateinamen: Eine andere Datei ersetzt ihn, eine getippte Bezeichnung bleibt
  const suggested = useRef("");
  useFokusNachSperre(busy);

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    // Die Meldung zur vorigen Datei stünde sonst neben der neuen
    setNotice(null);
    const suggestion = labelFromFilename(event.target.files?.[0]?.name ?? "");
    if (label === suggested.current) setLabel(suggestion);
    suggested.current = suggestion;
  }

  async function add(form: FormData): Promise<Notice> {
    form.set("contactId", contactId);
    await upload({ data: form });
    return { tone: "ok", text: "Unterlage hinzugefügt." };
  }

  async function change(id: string, date: string): Promise<Notice> {
    const { found } = await save({ data: { id, input: { label, date } } });
    if (found) return { tone: "ok", text: "Unterlage gespeichert." };
    // Mit der Zeile ist auch „Ändern“ weg, der Fokus geht auf die Meldung
    return { tone: "danger", text: "Die Unterlage wurde inzwischen gelöscht. Deine Änderung ist nicht gespeichert.", fokus: true };
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const done = file ? await change(file.id, String(form.get("date") ?? "")) : await add(form);
      // sync: erst die neue Liste, sonst öffnet der nächste Dialog mit dem alten Stand
      await router.invalidate({ sync: true });
      onDone(done);
      onClose();
    });
  }

  return (
    <FormDialog open title={file ? "Unterlage ändern" : "Unterlage hinzufügen"} onClose={onClose} gesperrt={busy}>
      <form noValidate className="stack" onSubmit={nachPruefung(onSubmit)}>
        <NoticeBanner notice={notice} />
        <fieldset className="fieldset-plain stack" disabled={busy}>
          {!file && (
            <Field label="Datei" hint="PDF oder Bild (JPEG, PNG, WebP, HEIC), höchstens 20 MB.">
              {(control) => (
                <FilePicker {...control} name="file" required accept="application/pdf,image/jpeg,image/png,image/webp,image/heic" onChange={onFile} />
              )}
            </Field>
          )}
          <Field label="Bezeichnung" hint="Etwa „Wartungsvertrag“ oder „AVV“.">
            {(control) => <input {...control} name="label" required maxLength={MAX_LABEL} value={label} onChange={(event) => setLabel(event.target.value)} />}
          </Field>
          <Field label="Datum" hint="Etwa der Tag der Unterschrift. Danach ist die Liste sortiert.">
            {(control) => <DatumFeld {...control} name="date" required defaultValue={file?.date ?? today} />}
          </Field>
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {file ? (busy ? "Speichere …" : "Speichern") : busy ? "Wird hochgeladen …" : "Hinzufügen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
