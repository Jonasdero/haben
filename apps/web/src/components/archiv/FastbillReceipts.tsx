import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useRef, useState, type FormEvent } from "react";
import { FASTBILL_LIST_MARKER as LIST_MARKER, FASTBILL_SCRIPT_URL as SCRIPT_URL } from "../../lib/fastbill-skript.ts";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import type { getMigration } from "../../server/functions/archive.ts";
import { getFastbillReceiptScriptList, markFastbillReceiptsMissing, uploadFastbillReceipts } from "../../server/functions/fastbill.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";
import { Field } from "../Field.tsx";
import { FilePicker } from "../FilePicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { KonsolenWarnung } from "./KonsolenWarnung.tsx";
import { PunkteListe } from "./PunkteListe.tsx";
import { ScriptCopy } from "./ScriptCopy.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

type Receipt = Awaited<ReturnType<typeof getMigration>>["fastbillReceipts"][number];

/**
 * Ausgaben und Einnahmen (#1938), deren Beleg FastBill nur im angemeldeten Browser herausgibt. Der Abruf archiviert sie erst, wenn der Beleg
 * aus dem Browser-Skript da ist oder jemand „ohne Beleg übernehmen“ wählt; danach holt „Erneut abrufen“ sie nach.
 */
export function FastbillReceipts({ receipts, running }: { receipts: Receipt[]; running: boolean }) {
  const id = useId();
  const scriptList = useServerFn(getFastbillReceiptScriptList);
  const waiting = receipts.filter((r) => r.status === "wartet");
  if (receipts.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} style={{ margin: 0 }}>
        Belege, die FastBill nur im Browser herausgibt
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Bei manchen Ausgaben und Einnahmen gibt FastBill den Beleg nur heraus, wenn du im Browser angemeldet bist. Haben archiviert sie deshalb noch nicht,
        damit sie nicht ohne Beleg im unveränderlichen Archiv landen. Ein Skript lädt genau diese Belege mit deiner Anmeldung in FastBill.
      </p>
      <div className="progress-facts">
        <div>
          <span className="small muted">warten auf Beleg</span>
          <strong>{waiting.length}</strong>
        </div>
        <div>
          <span className="small muted">Beleg bereit</span>
          <strong>{receipts.filter((r) => r.status === "datei").length}</strong>
        </div>
        <div>
          <span className="small muted">ohne Beleg</span>
          <strong>{receipts.filter((r) => r.status === "ohne_beleg").length}</strong>
        </div>
      </div>
      {waiting.length === 0 && (
        // Anleitung und Upload sind dann weg; ins Archiv kommen die Einträge erst mit dem nächsten Abruf
        <p className="small" role="status" style={{ margin: 0 }}>
          {receipts.length === 1 ? "1 Eintrag kommt" : `${receipts.length} Einträge kommen`} beim nächsten Abruf ins Archiv: Starte in Schritt 2 „Erneut
          abrufen“.
        </p>
      )}
      {waiting.length > 0 && (
        <>
          <ol className="small" style={{ margin: 0, paddingLeft: 20 }}>
            <li>In my.fastbill.com anmelden und die Entwicklerwerkzeuge öffnen (F12), dort die Konsole.</li>
            <li>
              „Skript kopieren“, in der Konsole einfügen und mit Enter starten. Fragt der Browser beim ersten Einfügen nach einer Bestätigung, tippe ein, was er
              verlangt (in Chrome, Edge und Brave „allow pasting“).
            </li>
            <li>Die heruntergeladenen ZIP-Dateien hier hochladen, danach in Schritt 2 „Erneut abrufen“.</li>
          </ol>
          <KonsolenWarnung />
          <ScriptCopy url={SCRIPT_URL} marker={LIST_MARKER} data={() => scriptList()} manualLabel="Skript mit der Liste deiner Belege" />
          <ReceiptUpload waitingCount={waiting.length} running={running} />
          <WaitingList waiting={waiting} />
        </>
      )}
    </section>
  );
}

/** ZIP-Dateien aus dem Skript hochladen oder den Rest ausdrücklich ohne Beleg übernehmen */
function ReceiptUpload({ waitingCount, running }: { waitingCount: number; running: boolean }) {
  const router = useRouter();
  const upload = useServerFn(uploadFastbillReceipts);
  const markMissing = useServerFn(markFastbillReceiptsMissing);
  const fileInput = useRef<HTMLInputElement>(null);
  const action = useAction();
  const [confirming, setConfirming] = useState(false);

  const onUpload = (event: FormEvent) => {
    event.preventDefault();
    const files = [...(fileInput.current?.files ?? [])];
    if (files.length === 0) return;
    void action.run(async () => {
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const result = await upload({ data: form });
      if (fileInput.current) fileInput.current.value = "";
      await router.invalidate();
      const parts = [`${result.accepted} Belege zugeordnet. Starte in Schritt 2 „Erneut abrufen“, dann übernimmt Haben die Einträge mit ihrem Beleg.`];
      if (result.unknown) parts.push(`${result.unknown} gehörten zu keinem wartenden Eintrag.`);
      if (result.invalid.length) parts.push(`${result.invalid.length} waren weder PDF noch Bild: ${result.invalid.slice(0, 5).join(", ")}.`);
      action.setNotice({ tone: result.invalid.length ? "danger" : "ok", text: parts.join(" ") });
    });
  };

  const onWithout = () =>
    action.run(async () => {
      const { count } = await markMissing({ data: {} });
      await router.invalidate();
      action.setNotice({ tone: "ok", text: `${count} ${count === 1 ? "Eintrag kommt" : "Einträge kommen"} beim nächsten Abruf ohne Beleg ins Archiv.` });
    });

  return (
    <>
      <form noValidate className="stack" onSubmit={nachPruefung(onUpload)} style={{ gap: 12 }}>
        <Field label="Belege aus dem Skript (ZIP)">
          {(control) => <FilePicker {...control} inputRef={fileInput} multiple accept=".zip,application/zip" />}
        </Field>
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={action.busy || running}>
            {action.busy ? "Lade hoch …" : "Hochladen"}
          </button>
          <button type="button" className="btn" onClick={() => setConfirming(true)} disabled={action.busy || running}>
            Rest ohne Beleg übernehmen
          </button>
        </div>
      </form>
      <NoticeBanner notice={action.notice} />
      <ConfirmDialog
        open={confirming}
        title="Ohne Beleg übernehmen?"
        confirmLabel="Ohne Beleg übernehmen"
        danger
        onConfirm={() => void onWithout()}
        onClose={() => setConfirming(false)}
      >
        <p>
          Die {waitingCount} wartenden Einträge kommen beim nächsten Abruf ohne Datei ins Archiv; dort lässt sich später keine Datei mehr anhängen. Wähle das
          nur, wenn es in FastBill zu diesen Ausgaben und Einnahmen wirklich keinen Beleg gibt.
        </p>
      </ConfirmDialog>
    </>
  );
}

function WaitingList({ waiting }: { waiting: Receipt[] }) {
  return (
    <PunkteListe
      titel={`${waiting.length} ${waiting.length === 1 ? "Eintrag" : "Einträge"} ohne Beleg`}
      noun="Einträge"
      punkte={waiting.map((r) => ({
        key: r.expenseId,
        text: `${r.kind === "einnahme" ? "Einnahme" : "Ausgabe"} · ${r.date ? formatDate(r.date) : "ohne Datum"} · ${r.number || `ID ${r.expenseId}`} · ${r.supplier || "ohne Name"} · ${formatEuro(r.gross)}`,
      }))}
    />
  );
}
