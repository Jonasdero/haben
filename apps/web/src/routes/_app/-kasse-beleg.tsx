import { type CashBooking, formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { errorMessage, formatDate } from "../../lib/format.ts";
import type { Notice } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { addCashEntryFileFn } from "../../server/functions/cash.ts";

/* Beleg und Eigenbeleg zu Einlage, Entnahme, Abhebung und Einzahlung (#3377) */

const HINWEIS = "PDF, JPG oder PNG, höchstens 20 MB. Ein angehängter Beleg lässt sich nicht ersetzen oder löschen.";

const ACCEPT = "application/pdf,image/jpeg,image/png";

/** Beleg gleich beim Eintragen, freiwillig */
export function BelegFeld() {
  return (
    <Field
      label="Beleg (optional)"
      hint={`${HINWEIS} Kein Beleg da? Nach dem Buchen lädst du unter ⋯ an der Zeile einen Eigenbeleg zum Unterschreiben herunter.`}
      style={{ gridColumn: "1 / -1" }}
    >
      {(control) => <FilePicker {...control} name="file" accept={ACCEPT} />}
    </Field>
  );
}

/** Eine der vier Bewegungen mit ihrer Datei, wie createCashEntryFn sie erwartet */
export function bewegungMitBeleg(values: FormData, angaben: { kind: CashBooking; date: string; amount: number; text: string }): FormData {
  const upload = new FormData();
  upload.set("angaben", JSON.stringify({ ...angaben, partnerNumber: Number(values.get("partnerNumber")) || undefined }));
  const file = values.get("file");
  if (file instanceof File && file.name) upload.set("file", file);
  return upload;
}

/** Angehängte Dateien unter dem Text der Zeile */
export function KassenzeileDateien({ files }: { files: { id: string; filename: string }[] }) {
  return files.map((file) => (
    <NewTabLink
      key={file.id}
      className="small"
      style={{ display: "block", width: "fit-content", minHeight: 24, paddingBlock: 4 }}
      href={`/api/kassenbeleg/${file.id}`}
    >
      {file.filename}
    </NewTabLink>
  ));
}

type Zeile = { id: string; number: number; date: string; amount: number; text: string };

/** ⋯ am Ende der Zeile */
export function KassenzeileMenue({ zeile, onAnhaengen }: { zeile: Zeile; onAnhaengen: () => void }) {
  return (
    <MoreActionsMenu
      ghost
      schwebend
      label={`Aktionen für Nr. ${zeile.number}`}
      items={[
        { key: "beleg", label: "Beleg anhängen", icon: "upload", onSelect: onAnhaengen },
        { key: "eigenbeleg", label: "Eigenbeleg herunterladen (PDF)", icon: "download", href: `/api/eigenbeleg/${zeile.id}` },
      ]}
    />
  );
}

export function BelegDialog({ zeile, onClose, onNotice }: { zeile: Zeile; onClose: () => void; onNotice: (n: Notice) => void }) {
  const router = useRouter();
  const anhaengen = useServerFn(addCashEntryFileFn);
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [gewaehlt, setGewaehlt] = useState(false);
  const pruefung = useSubmitCheck({ file: gewaehlt ? null : "Wähle eine Datei." });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const upload = new FormData(event.currentTarget);
    const dialog = event.currentTarget.closest("dialog");
    if (!pruefung.check()) return;
    upload.set("id", zeile.id);
    setBusy(true);
    setFehler(null);
    try {
      await anhaengen({ data: upload });
      await router.invalidate();
      // Mit Esc schon geschlossen: Inzwischen kann der Dialog einer anderen Zeile offen sein
      if (dialog?.open) onClose();
      onNotice({ tone: "ok", text: `Beleg an Nr. ${zeile.number} angehängt.` });
    } catch (error) {
      // Mit Esc schon geschlossen: Der Fehler gehört dann auf die Seite
      if (dialog?.open) setFehler(errorMessage(error));
      else onNotice({ tone: "danger", text: `Beleg nicht an Nr. ${zeile.number} angehängt: ${errorMessage(error)}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog open title={`Beleg anhängen: Nr. ${zeile.number}`} onClose={onClose}>
      <form ref={pruefung.form} noValidate onSubmit={(e) => void onSubmit(e)} aria-label="Beleg anhängen">
        <p style={{ marginBottom: 0, overflowWrap: "anywhere" }}>
          {zeile.text}, {formatDate(zeile.date)}, {formatEuro(Math.abs(zeile.amount))}
        </p>
        <Field label="Datei" hint={HINWEIS} error={pruefung.error("file")}>
          {(control) => <FilePicker {...control} name="file" accept={ACCEPT} required onChange={(e) => setGewaehlt(!!e.target.files?.length)} />}
        </Field>
        {fehler && (
          <div className="banner banner-danger" role="alert">
            {fehler}
          </div>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Hänge an …" : "Anhängen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
