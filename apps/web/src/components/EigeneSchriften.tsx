import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useRef, useState } from "react";
import { meldungMitFokus } from "../lib/fokus-woanders.ts";
import { errorMessage, formatDate } from "../lib/format.ts";
import { uploadNotice } from "../lib/schriften-meldungen.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { deleteAllFonts, deleteFont, getFontUsage, uploadFont } from "../server/functions/schriften.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { FilePicker } from "./FilePicker.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

export interface FontRow {
  id: string;
  family: string;
  style: string;
  filename: string;
  embeddingRestricted: boolean;
  createdAt: Date | string;
}

/** Datei als Base64 ohne data:-Präfix */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("Die Datei ließ sich nicht lesen."));
    reader.readAsDataURL(file);
  });
}

/** Eigene Schriften für eigene Layouts (#1376): Liste, Löschen mit Prüfung, welche Layouts sie brauchen, und Hochladen */
export function EigeneSchriften({ fonts }: { fonts: FontRow[] }) {
  const loeschen = useAction();
  const hochladen = useAction();
  // Eine Aktion zur Zeit: Liefen beide, wüsste danach niemand mehr, wohin der Fokus gehört
  const gesperrt = loeschen.busy || hochladen.busy;
  useFokusNachSperre(gesperrt);
  // Jede Aktion nimmt die Meldung der anderen weg: „Hochgeladen: …“ gilt nach dem Löschen nicht mehr und umgekehrt
  return (
    <section aria-labelledby="eigene-schriften-heading">
      <h3 id="eigene-schriften-heading">Eigene Schriften</h3>
      <p className="small muted" style={{ margin: "0 0 8px" }}>
        Für eigene Layouts: je Schnitt eine OTF- oder TTF-Datei. Im Layout nennst du die Familie, etwa <code>#set text(font: "Hausschrift")</code>. Haben bettet
        die Schrift in jedes PDF ein, das sie verwendet.
      </p>
      <FontList fonts={fonts} action={loeschen} gesperrt={gesperrt} onStart={() => hochladen.setNotice(null)} />
      <FontUpload action={hochladen} gesperrt={gesperrt} onStart={() => loeschen.setNotice(null)} />
    </section>
  );
}

/** Was gelöscht werden soll: eine Datei oder alle; layouts sind die, die danach eine Familie nicht mehr fänden (null: wird geprüft) */
type Loeschen = { font: FontRow | "alle"; layouts: string[] | null };

type AktionProps = { action: ReturnType<typeof useAction>; gesperrt: boolean; onStart: () => void };

const schriftName = (font: FontRow) => `${font.family} ${font.style}`;

/** Die hochgeladenen Schriften; die Meldung bleibt auch stehen, wenn die letzte gelöscht ist */
function FontList({ fonts, action, gesperrt, onStart }: AktionProps & { fonts: FontRow[] }) {
  const router = useRouter();
  const remove = useServerFn(deleteFont);
  const removeAll = useServerFn(deleteAllFonts);
  const usage = useServerFn(getFontUsage);
  const { notice, setNotice, run } = action;
  const [deleting, setDeleting] = useState<Loeschen | null>(null);
  const liste = useRef<HTMLDivElement>(null);

  const askDelete = (font: FontRow | "alle") => {
    setDeleting({ font, layouts: null });
    const gleich = (current: Loeschen | null) =>
      current !== null && (current.font === font || (current.font !== "alle" && font !== "alle" && current.font.id === font.id));
    void usage({ data: font === "alle" ? "alle" : font.id })
      .then((layouts) => setDeleting((current) => (gleich(current) ? { font, layouts } : current)))
      .catch(() => setDeleting((current) => (gleich(current) ? { font, layouts: [] } : current)));
  };

  const loeschen = async (font: FontRow | "alle") => {
    onStart();
    const ok = await run(async () => {
      await (font === "alle" ? removeAll() : remove({ data: font.id }));
      await router.invalidate();
    });
    // Mit der Schrift ist auch ihr Knopf weg
    if (ok) setNotice(meldungMitFokus(font === "alle" ? "Alle eigenen Schriften gelöscht." : `Schrift „${schriftName(font)}“ gelöscht.`, liste.current));
  };

  const alle = deleting?.font === "alle";
  const name = deleting && deleting.font !== "alle" ? schriftName(deleting.font) : "";
  return (
    <div ref={liste} className="stack">
      {fonts.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine eigenen Schriften.
        </p>
      ) : (
        <ul className="own-layouts" data-scrolls={fonts.length >= 7 || undefined} aria-label="Eigene Schriften">
          {fonts.map((font) => (
            <li key={font.id}>
              <div className="own-layout-name">
                <strong>{schriftName(font)}</strong>
                <span className="small muted">
                  {font.filename} · hochgeladen {formatDate(new Date(font.createdAt).toISOString().slice(0, 10))}
                </span>
              </div>
              {font.embeddingRestricted && (
                <div className="banner banner-warn" role="status">
                  Laut Datei erlaubt der Hersteller das Einbetten nur eingeschränkt (nur als Bitmap oder nur ganz). Haben bettet sie trotzdem ein, weil du
                  bestätigt hast, dass deine Lizenz es erlaubt.
                </div>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  disabled={gesperrt}
                  aria-label={`${schriftName(font)} löschen`}
                  onClick={() => askDelete(font)}
                >
                  Löschen
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {fonts.length > 1 && (
        <div className="actions">
          <button type="button" className="btn btn-sm btn-danger" disabled={gesperrt} onClick={() => askDelete("alle")}>
            Alle {fonts.length} Schriften löschen
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={deleting !== null}
        title={alle ? `Alle ${fonts.length} Schriften löschen?` : `Schrift „${name}“ löschen?`}
        confirmLabel={alle ? "Alle Schriften löschen" : "Schrift löschen"}
        danger
        onConfirm={() => deleting && void loeschen(deleting.font)}
        onClose={() => setDeleting(null)}
      >
        {deleting?.layouts === null && <p role="status">Haben prüft, welche Layouts die {alle ? "Schriften" : "Schrift"} brauchen …</p>}
        {deleting?.layouts && deleting.layouts.length > 0 && (
          <p>
            Diese Layouts finden {alle ? "ihre eigenen Schriften" : `die Familie „${deleting.font !== "alle" ? deleting.font.family : ""}“`} danach nicht mehr
            und setzen mit einer Ersatzschrift: {deleting.layouts.map((layout) => `„${layout}“`).join(", ")}.
          </p>
        )}
        {deleting?.layouts?.length === 0 && <p>{alle ? "Kein eigenes Layout braucht diese Schriften." : "Kein eigenes Layout braucht nur diese Datei."}</p>}
        <p>Festgeschriebene Belege behalten ihr PDF.</p>
      </ConfirmDialog>
    </div>
  );
}

function FontUpload({ action, gesperrt, onStart }: AktionProps) {
  const router = useRouter();
  const upload = useServerFn(uploadFont);
  const { notice, setNotice, run } = action;
  const [files, setFiles] = useState<File[]>([]);
  const [license, setLicense] = useState(false);
  // Neuer key leert die Dateiauswahl samt Anzeige nach dem Speichern
  const [saved, setSaved] = useState(0);
  const { form, error, check } = useSubmitCheck({
    file: files.length > 0 ? null : "Wähle mindestens eine Schriftdatei.",
    license: license ? null : "Bestätige die Lizenz, sonst lädt Haben die Schriften nicht hoch.",
  });

  /** Jede Datei für sich: Eine abgelehnte hält die anderen nicht auf, die Meldung nennt beides */
  const send = async (chosen: File[]) => {
    onStart();
    const fonts: Awaited<ReturnType<typeof upload>>[] = [];
    const failed: string[] = [];
    await run(async () => {
      for (const file of chosen) {
        try {
          fonts.push(await upload({ data: { filename: file.name, base64: await readBase64(file), licenseConfirmed: true } }));
        } catch (error) {
          failed.push(`${file.name}: ${errorMessage(error)}`);
        }
      }
      setFiles([]);
      setLicense(false);
      setSaved((n) => n + 1);
      // sync: erst die längere Liste, dann die Meldung, sonst schiebt die Liste sie wieder aus dem Bild
      await router.invalidate({ sync: true });
    });
    setNotice(uploadNotice(fonts, failed));
  };

  return (
    <form
      ref={form}
      aria-labelledby="schrift-upload-heading"
      style={{ marginTop: 16 }}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (check()) void send(files);
      }}
    >
      <h4 id="schrift-upload-heading" className="visually-hidden">
        Schriften hochladen
      </h4>
      <div className="stack">
        <div className="form-grid">
          <Field
            label="Schriftdateien"
            hint=".otf oder .ttf, je Datei bis 5 MB, zusammen bis 20 Dateien und 50 MB; alle Schnitte auf einmal"
            error={error("file")}
          >
            {(control) => (
              <FilePicker
                key={saved}
                {...control}
                accept=".otf,.ttf,font/otf,font/ttf"
                multiple
                required
                onChange={(event) => setFiles([...(event.target.files ?? [])])}
              />
            )}
          </Field>
        </div>
        <LicenseCheckbox checked={license} onChange={setLicense} message={error("license")} />
        <div className="actions">
          <button type="submit" className="btn" disabled={gesperrt}>
            Schriften hochladen
          </button>
        </div>
        <NoticeBanner notice={notice} />
      </div>
    </form>
  );
}

/** Bestätigung der Lizenz: Ein Fehler steht über dem Hinweis, und `aria-describedby` nennt ihn zuerst (DESIGN.md › Felder) */
function LicenseCheckbox({ checked, onChange, message }: { checked: boolean; onChange: (checked: boolean) => void; message: string | undefined }) {
  const licenseHint = useId();
  const licenseError = useId();
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          required
          aria-describedby={message ? `${licenseError} ${licenseHint}` : licenseHint}
          aria-invalid={message ? true : undefined}
        />
        Die Lizenz der Schriften erlaubt das Einbetten in PDF-Dokumente
      </label>
      {message && (
        <span id={licenseError} className="field-error">
          {message}
        </span>
      )}
      <span id={licenseHint} className="field-hint">
        Ob die Lizenz das Einbetten erlaubt, prüfst du selbst. Freie Schriften (SIL Open Font License) erlauben es; gekaufte brauchen oft eine eigene Lizenz für
        Server oder Dokumente.
      </span>
    </div>
  );
}
