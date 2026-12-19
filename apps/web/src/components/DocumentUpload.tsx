import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type DragEvent, type Ref } from "react";
import { errorMessage } from "../lib/format.ts";
import { uploadDocuments } from "../server/functions/documents-upload.ts";
import { Icon } from "./Icon.tsx";
import { UploadButton } from "./UploadButton.tsx";

/** Dateien, die Haben als Beleg annimmt (documentFileProblem); auch für „Beleg duplizieren“ */
export const BELEG_DATEITYPEN = "application/pdf,image/jpeg,image/png,image/webp,image/heic,.xml,application/xml,text/xml";

/** Ablagefläche für Belege: Ziehen und Ablegen, Dateiauswahl oder Kamera (Handy). `knopfRef` zeigt auf „Dateien auswählen“. */
export function DocumentUpload({ aiAvailable, knopfRef }: { aiAvailable: boolean; knopfRef?: Ref<HTMLButtonElement> }) {
  const router = useRouter();
  const upload = useServerFn(uploadDocuments);
  const hintId = useId();
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<{ tone: "ok" | "warn" | "danger"; text: string }[]>([]);

  async function send(files: File[]) {
    if (files.length === 0) return;
    setBusy(true);
    setMessages([]);
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const results = await upload({ data: form });
      setMessages(
        results.map((r) =>
          r.error
            ? { tone: "danger" as const, text: r.error }
            : r.duplicate
              ? { tone: "warn" as const, text: `${r.filename}: liegt schon in Haben, nicht doppelt abgelegt.` }
              : { tone: "ok" as const, text: `${r.filename}: abgelegt.` },
        ),
      );
      await router.invalidate();
    } catch (error) {
      setMessages([{ tone: "danger", text: errorMessage(error) }]);
    } finally {
      setBusy(false);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void send([...event.dataTransfer.files]);
  }

  return (
    <section className="card" aria-label="Belege hochladen">
      <div
        className={`dropzone${dragging ? " dragging" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <Icon name="upload" size={28} />
        <div style={{ fontWeight: 500 }}>
          {busy ? (
            "Wird abgelegt …"
          ) : (
            <>
              <span className="pointer-fine">Belege hierher ziehen</span>
              <span className="camera-only-text">Beleg fotografieren oder Datei wählen</span>
            </>
          )}
        </div>
        <p id={hintId} className="small muted" style={{ margin: 0, textAlign: "center" }}>
          PDF, Foto oder E-Rechnung (XRechnung, ZUGFeRD), bis 20 MB. <span className="nowrap">E-Rechnungen</span> liest Haben direkt aus
          {aiAvailable ? ", andere Belege liest die KI vor; du bestätigst immer selbst." : "; andere Belege füllst du von Hand aus."}
        </p>
        <div className="actions" style={{ justifyContent: "center" }}>
          <UploadButton className="btn camera-only" accept="image/*" capture="environment" disabled={busy} inputLabel="Foto aufnehmen" onFiles={send}>
            Foto aufnehmen
          </UploadButton>
          <UploadButton
            knopfRef={knopfRef}
            className="btn btn-primary"
            multiple
            accept={BELEG_DATEITYPEN}
            disabled={busy}
            inputLabel="Dateien auswählen"
            aria-describedby={hintId}
            onFiles={send}
          >
            Dateien auswählen
          </UploadButton>
        </div>
      </div>
      {/* Die Rolle am Umschlag: An der Liste selbst nähme sie den Einträgen ihre Liste (axe: listitem) */}
      {messages.length > 0 && (
        <div role="status">
          <ul className="upload-messages">
            {messages.map((m, i) => (
              <li key={i} className={`banner banner-${m.tone === "warn" ? "info" : m.tone}`}>
                {m.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
