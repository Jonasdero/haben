import { type Belegart, belegartWorte } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../lib/format.ts";
import { uploadInvoiceAttachments } from "../server/functions/invoice-attachments.ts";
import { getMailDraft, sendDocumentMail } from "../server/functions/invoice-mail.ts";
import { getAuthState } from "../server/functions/setup.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { AttachmentNames } from "./AttachmentNames.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { Select } from "./Select.tsx";
import { FormUnavailable } from "./SendMailUnavailable.tsx";
import { ZusatzAnhaenge, uploadPendingAttachments } from "./SendMailAttachments.tsx";

/** Was sich per E-Mail senden lässt; „nachfassen“ ist das Angebot mit eigener Vorlage (#4052) */
type MailKind = Parameters<typeof getMailDraft>[0]["data"]["kind"];
type Draft = Awaited<ReturnType<typeof getMailDraft>>;

/** Zusätzliche Anhänge zur Auswahl gibt es bei Rechnung (#272) und Angebot (#415) */
function extraAttachmentsOf(draft: Draft): { id: string; filename: string }[] {
  return "extraAttachments" in draft ? (draft.extraAttachments as { id: string; filename: string }[]) : [];
}

/** Hält Entwurf, Felder und lokal ausgewählte Anhänge des Versandformulars zusammen */
function useMailFormState(kind: MailKind, id: string) {
  const load = useServerFn(getMailDraft);
  const upload = useServerFn(uploadInvoiceAttachments);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [copyToMe, setCopyToMe] = useState(true);
  const [ansprechpartnerCopy, setAnsprechpartnerCopy] = useState(false);
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadedKey = useRef<string | null>(null);

  useEffect(() => {
    const key = `${kind}:${id}`;
    if (loadedKey.current === key) return;
    let active = true;
    load({ data: { kind, id } })
      .then((d) => {
        if (!active) return;
        loadedKey.current = key;
        setDraft(d);
        setTo(d.to);
        setSubject(d.subject);
        setBody(d.body);
        setAttachmentIds(extraAttachmentsOf(d).map((a) => a.id));
      })
      .catch((e: unknown) => active && setLoadError(errorMessage(e)));
    return () => {
      active = false;
    };
  }, [load, kind, id]);

  async function prepareAttachmentIds(): Promise<{ ids: string[]; error: string | null }> {
    if (kind !== "rechnung" || pendingFiles.length === 0) return { ids: attachmentIds, error: null };
    const { uploadedIds, addedRows, failedFiles, errors } = await uploadPendingAttachments(upload, id, pendingFiles);
    const nextIds = addedRows.length > 0 ? [...new Set([...attachmentIds, ...uploadedIds])] : attachmentIds;
    if (addedRows.length > 0) {
      setDraft((prev) => {
        if (!prev || !("extraAttachments" in prev)) return prev;
        const existing = extraAttachmentsOf(prev);
        const seen = new Set(existing.map((a) => a.id));
        return { ...prev, extraAttachments: [...existing, ...addedRows.filter((a) => !seen.has(a.id))] } as Draft;
      });
      setAttachmentIds(nextIds);
    }
    setPendingFiles(failedFiles);
    return { ids: nextIds, error: errors.length > 0 ? errors.join(" ") : null };
  }

  return {
    draft,
    loadError,
    to,
    setTo,
    subject,
    setSubject,
    body,
    setBody,
    copyToMe,
    setCopyToMe,
    ansprechpartnerCopy,
    setAnsprechpartnerCopy,
    attachmentIds,
    setAttachmentIds,
    pendingFiles,
    setPendingFiles,
    prepareAttachmentIds,
  };
}

/** Name des Formulars für Screenreader */
function formName(kind: MailKind, art?: Belegart): string {
  if (kind === "nachfassen") return "Zum Angebot nachfassen";
  return `${{ rechnung: belegartWorte(art).wort, mahnung: "Mahnung", angebot: "Angebot" }[kind]} per E-Mail senden`;
}

/**
 * Formular zum Versand einer Rechnung, Mahnung oder eines Angebots per E-Mail. Empfänger, Betreff und Text kommen aus der
 * Vorlage und lassen sich vor dem Senden ändern. Gibt es mehrere Vorlagen für Art und Sprache (#2501), wählt man darunter.
 */
export function SendMailForm({
  kind,
  art,
  id,
  onDone,
  onCancel,
}: {
  kind: MailKind;
  /** Belegart der Rechnung (#3744) */
  art?: Belegart;
  id: string;
  onDone: (message: string) => void;
  /** Schließt das Formular ohne zu senden, etwa wenn es mehrere zur Wahl gibt; ohne Angabe kein Knopf */
  onCancel?: () => void;
}) {
  const router = useRouter();
  const loadUser = useServerFn(getAuthState);
  const send = useServerFn(sendDocumentMail);
  const state = useMailFormState(kind, id);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const error = submitError ?? state.loadError;

  const {
    form,
    error: fehler,
    check,
  } = useSubmitCheck({
    to: state.to.trim() === "" ? "Trag die E-Mail-Adresse ein." : null,
    subject: state.subject.trim() === "" ? "Trag einen Betreff ein." : null,
    body: state.body.trim() === "" ? "Trag den Text der E-Mail ein." : null,
  });

  /** Was schiefging, oder null; dann hat `onDone` das Formular geschlossen */
  async function submit(): Promise<string | null> {
    const prepared = await state.prepareAttachmentIds();
    if (prepared.error) return prepared.error;
    const mail = { to: state.to, subject: state.subject, body: state.body, copyToMe: state.copyToMe, ansprechpartnerCopy: state.ansprechpartnerCopy };
    const result = await send({ data: kind === "mahnung" ? { kind, id, mail } : { kind, id, mail: { ...mail, attachmentIds: prepared.ids } } });
    if (!result.ok) return `Nicht gesendet: ${result.error}`;
    onDone(`An ${state.to} gesendet.`);
    return null;
  }

  /** Lädt die Seite nur neu, wenn der Server antwortet und die Sitzung gilt; sonst träte eine andere Seite an die Stelle des Formulars */
  async function reload() {
    const auth = await loadUser().catch(() => null);
    if (auth?.user) await router.invalidate();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    setBusy(true);
    setSubmitError(null);
    const problem = await submit().catch(errorMessage);
    // Auch ein gescheiterter Versuch steht im Protokoll
    if (problem) void reload();
    setSubmitError(problem);
    setBusy(false);
  }

  if (!state.draft?.configured) return <FormUnavailable loading={!state.draft} error={error} onCancel={onCancel} />;

  return (
    <form ref={form} className="stack" style={{ gap: 10 }} onSubmit={onSubmit} noValidate aria-label={formName(kind, art)}>
      {state.draft.absender && (
        <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          Absender: {state.draft.absender}
        </p>
      )}
      <EmpfaengerFeld to={state.to} onTo={state.setTo} quelle={state.draft.empfaengerQuelle} vorbelegt={Boolean(state.draft.to)} error={fehler("to")} />
      <TemplateChoice choices={state.draft.templates} subject={state.subject} body={state.body} setSubject={state.setSubject} setBody={state.setBody} />
      <Field label="Betreff" error={fehler("subject")}>
        {(control) => <input {...control} value={state.subject} onChange={(e) => state.setSubject(e.target.value)} required />}
      </Field>
      <Field label="Text" error={fehler("body")}>
        {(control) => <textarea {...control} value={state.body} onChange={(e) => state.setBody(e.target.value)} rows={8} required />}
      </Field>
      <SignaturVorschau text={state.draft.signature} teile={state.draft.signaturTeile} />
      <AttachmentNames names={state.draft.attachments} />
      <ZusatzAnhaenge
        art={art}
        anhaenge={extraAttachmentsOf(state.draft)}
        gewaehlt={state.attachmentIds}
        onGewaehlt={state.setAttachmentIds}
        canAdd={kind === "rechnung"}
        pendingFiles={state.pendingFiles}
        onAddFiles={(files) =>
          state.setPendingFiles((prev) => {
            const seen = new Set(prev.map((f) => `${f.name}:${f.size}:${f.lastModified}`));
            const fresh = files.filter((f) => !seen.has(`${f.name}:${f.size}:${f.lastModified}`));
            return [...prev, ...fresh];
          })
        }
        onRemovePending={(index) => state.setPendingFiles((prev) => prev.filter((_, i) => i !== index))}
        busy={busy}
      />
      <KopieWahl
        ansprechpartnerEmail={"ansprechpartnerEmail" in state.draft ? state.draft.ansprechpartnerEmail : ""}
        ansprechpartnerCopy={state.ansprechpartnerCopy}
        onAnsprechpartnerCopy={state.setAnsprechpartnerCopy}
        copyPossible={state.draft.copyPossible}
        copyToMe={state.copyToMe}
        onCopyToMe={state.setCopyToMe}
      />
      {error && (
        <div className="banner banner-danger" role="alert" style={{ overflowWrap: "anywhere" }}>
          {error}
        </div>
      )}
      <FormActions busy={busy} onCancel={onCancel} />
    </form>
  );
}

function FormActions({ busy, onCancel }: { busy: boolean; onCancel?: () => void }) {
  return (
    <div className="actions">
      {onCancel && (
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Abbrechen
        </button>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Sendet …" : "Jetzt senden"}
      </button>
    </div>
  );
}

/**
 * Die beiden Kopien unter dem Empfänger (#912, #272): an den Ansprechpartner am Beleg, wenn er eine Adresse hat, und
 * blind an sich selbst, wenn es dafür eine Adresse gibt. Beim Angebot ist der Ansprechpartner schon der Empfänger, dort entfällt die erste Kopie.
 */
export function KopieWahl({
  ansprechpartnerEmail,
  ansprechpartnerCopy,
  onAnsprechpartnerCopy,
  copyPossible,
  copyToMe,
  onCopyToMe,
}: {
  ansprechpartnerEmail: string;
  ansprechpartnerCopy: boolean;
  onAnsprechpartnerCopy: (an: boolean) => void;
  copyPossible: boolean;
  copyToMe: boolean;
  onCopyToMe: (an: boolean) => void;
}) {
  return (
    <>
      {ansprechpartnerEmail && (
        <label className="checkbox" style={{ overflowWrap: "anywhere" }}>
          <input type="checkbox" checked={ansprechpartnerCopy} onChange={(e) => onAnsprechpartnerCopy(e.target.checked)} />
          Kopie an {ansprechpartnerEmail}
        </label>
      )}
      {copyPossible && (
        <label className="checkbox">
          <input type="checkbox" checked={copyToMe} onChange={(e) => onCopyToMe(e.target.checked)} />
          Blindkopie an mich
        </label>
      )}
    </>
  );
}

/** Empfänger mit Quelle (#912) oder dem Hinweis, dass beim Kunden keine Adresse hinterlegt ist */
function EmpfaengerFeld({
  to,
  onTo,
  quelle,
  vorbelegt,
  error,
}: {
  to: string;
  onTo: (to: string) => void;
  quelle: string;
  /** Der Entwurf hatte schon eine Adresse; sonst steht der Hinweis zum Nachtragen */
  vorbelegt: boolean;
  error: string | null | undefined;
}) {
  // Das Formular ersetzt den Knopf, der es geöffnet hat; ohne neues Ziel ginge der Fokus verloren (docs/barrierefreiheit.md)
  const feld = useRef<HTMLInputElement>(null);
  useEffect(() => feld.current?.focus(), []);
  return (
    <>
      <Field label="An" error={error}>
        {(control) => <input {...control} ref={feld} value={to} onChange={(e) => onTo(e.target.value)} placeholder="kunde@example.com" required />}
      </Field>
      {quelle && (
        <p className="small muted" style={{ margin: "-4px 0 0" }}>
          Empfänger {quelle}.
        </p>
      )}
      {!vorbelegt && (
        <p className="small muted" style={{ margin: "-6px 0 0" }}>
          Beim Kunden ist keine E-Mail-Adresse hinterlegt; im Kontakt eintragen, dann ist sie beim nächsten Mal vorbelegt.
        </p>
      )}
    </>
  );
}

/** Was Haben beim Senden unter den Text setzt: Signatur (#4021) und Pflichtangaben */
function SignaturVorschau({ text, teile: { eigene, logo, pflichtangaben } }: { text: string; teile: Draft["signaturTeile"] }) {
  const signatur = eigene ? `die Signatur${logo ? " mit Logo" : ""}` : logo ? "das Logo" : "";
  const teile = [signatur, pflichtangaben ? "die Pflichtangaben der Firma" : ""].filter(Boolean).join(" und ");
  if (!teile) return null;
  return (
    <div className="small muted" style={{ overflowWrap: "anywhere" }}>
      <p style={{ margin: 0 }}>
        Darunter hängt Haben {teile} an{text ? ":" : "."}
      </p>
      {/* Das Trennzeichen steht nur im Textteil der Mail */}
      {text && <p style={{ margin: "4px 0 0", whiteSpace: "pre-line" }}>{text.replace(/^-- \n/, "")}</p>}
    </div>
  );
}

type Choice = Draft["templates"][number];
const STANDARD = "standard";

/**
 * Auswahl der Vorlage (#2501), nur bei mehr als einer für Art und Sprache. Ein Wechsel setzt Betreff und Text neu; sind sie
 * schon geändert, fragt sie vorher, denn die Änderungen gingen verloren.
 */
function TemplateChoice({
  choices,
  subject,
  body,
  setSubject,
  setBody,
}: {
  choices: Choice[];
  subject: string;
  body: string;
  setSubject: (text: string) => void;
  setBody: (text: string) => void;
}) {
  const [chosenId, setChosenId] = useState(STANDARD);
  const [pending, setPending] = useState<string | null>(null);
  if (choices.length < 2) return null;
  const find = (id: string) => choices.find((c) => (c.id ?? STANDARD) === id);
  const apply = (id: string) => {
    const choice = find(id);
    if (!choice) return;
    setChosenId(id);
    setSubject(choice.subject);
    setBody(choice.body);
  };
  const chosen = find(chosenId);
  const choose = (id: string) => (chosen && (subject !== chosen.subject || body !== chosen.body) ? setPending(id) : apply(id));
  return (
    <>
      <Field label="Vorlage">
        {(control) => <Select {...control} value={chosenId} options={choices.map((c) => ({ value: c.id ?? STANDARD, label: c.name }))} onChange={choose} />}
      </Field>
      <ConfirmDialog
        open={pending !== null}
        title="Betreff und Text ersetzen?"
        confirmLabel="Ersetzen"
        danger
        onConfirm={() => {
          if (pending !== null) apply(pending);
          setPending(null);
        }}
        onClose={() => setPending(null)}
      >
        <p>Du hast Betreff oder Text geändert. Mit der anderen Vorlage gehen diese Änderungen verloren.</p>
      </ConfirmDialog>
    </>
  );
}
