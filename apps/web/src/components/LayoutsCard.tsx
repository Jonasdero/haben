import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { LetterheadDesign } from "@haben/core";
import { meldungMitFokus } from "../lib/fokus-woanders.ts";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusBeimUmsortieren } from "../lib/use-fokus-beim-umsortieren.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { fehlendeSchriftenText } from "../lib/schriften-meldungen.ts";
import { EigeneSchriften, type FontRow } from "./EigeneSchriften.tsx";
import { EingebauteLayouts } from "./EingebauteLayouts.tsx";
import { LayoutMusterWahl } from "./LayoutMuster.tsx";
import { LayoutUmbenennen } from "./LayoutUmbenennen.tsx";
import { reloadLayoutPackages, removeLayout, replaceLayout, uploadLayout } from "../server/functions/layouts.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { Field } from "./Field.tsx";
import { FilePicker } from "./FilePicker.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { PackageDialog } from "./PackageDialog.tsx";
import { UploadButton } from "./UploadButton.tsx";

export interface LayoutRow {
  id: string;
  name: string;
  art: "beleg" | "mahnung";
  updatedAt: Date | string;
  /** Freigegebene Pakete fehlen im Cache, etwa nach einem Restore */
  packagesMissing: boolean;
}

const ART_LABEL = { beleg: "Belege", mahnung: "Mahnungen" } as const;
const DOWNLOAD = "/api/belegvorlagen";
export const LAYOUTS_DOCS = "https://haben.app/belegvorlagen.html";

/** Meldung nach dem Prüfen; fehlt eine Schrift, ist sie ein Hinweis statt eines Erfolgs (#1376) */
const saveNotice = (text: string, missingFonts: string[]) => {
  const fehlt = fehlendeSchriftenText(missingFonts);
  return fehlt ? { tone: "info" as const, text: `${text} ${fehlt}` } : { tone: "ok" as const, text };
};

/** Datei als Text lesen; Typst-Vorlagen sind UTF-8 */
const readText = (file: File) => file.text();

/** Muster aller Layouts, die eigenen Layouts und was man zum Schreiben eines Layouts braucht */
export function LayoutsCard({
  design,
  layouts,
  fonts,
  logo,
  background,
}: {
  design: LetterheadDesign;
  layouts: LayoutRow[];
  fonts: FontRow[];
  /** sha256 von Logo und Briefpapier, damit die Muster bei einer Änderung neu gesetzt werden */
  logo: string | null;
  background: string | null;
}) {
  return (
    <section className="card" aria-labelledby="layouts-heading">
      <h2 id="layouts-heading">Layouts</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Ein Layout gilt für alle Belegarten; einzelne können ein anderes bekommen, eingebaut oder selbst geschrieben. Ein Wechsel gilt für alles, was ab jetzt
        erzeugt wird, auch für offene Entwürfe; festgeschriebene Belege behalten ihr PDF.
      </p>
      <LayoutMusterWahl design={design} layouts={layouts} logo={logo} background={background} />
      <OwnLayouts layouts={layouts} />
      <LayoutUpload />
      <EigeneSchriften fonts={fonts} />
      <section aria-labelledby="layout-hilfe-heading">
        <h3 id="layout-hilfe-heading">Eigenes Layout erstellen</h3>
        <p className="small muted" style={{ margin: "0 0 8px" }}>
          Ein Layout ist eine Typst-Datei. Am einfachsten mit einem KI-Agenten: Gib ihm die Anleitung und ein eingebautes Layout als Grundlage, beschreibe das
          Aussehen und lade das Ergebnis hier hoch. Haben prüft es mit Beispieldaten, bevor es gilt.
        </p>
        <div className="actions" style={{ flexWrap: "wrap" }}>
          <EingebauteLayouts design={design} />
          <NewTabLink className="btn btn-sm" href={LAYOUTS_DOCS}>
            Dokumentation
          </NewTabLink>
          <a className="btn btn-sm" href={`${DOWNLOAD}?datei=anleitung`} download>
            Anleitung für KI-Agenten
          </a>
          <a className="btn btn-sm" href={`${DOWNLOAD}?datei=beispiele&art=beleg`} download>
            Beispieldaten Belege
          </a>
          <a className="btn btn-sm" href={`${DOWNLOAD}?datei=beispiele&art=mahnung`} download>
            Beispieldaten Mahnung
          </a>
          <a className="btn btn-sm" href={`${DOWNLOAD}?datei=feldvertrag`} download>
            Feldvertrag (JSON Schema)
          </a>
        </div>
      </section>
    </section>
  );
}

/** Aktionen der Liste; `setzen` ist `run` für alles, wofür Haben das Layout mit Beispieldaten setzt, und `setzt` sagt es an */
function useListenAktion() {
  const action = useAction();
  const [setzt, setSetzt] = useState(false);
  const setzen: typeof action.run = async (work) => {
    setSetzt(true);
    const ok = await action.run(work);
    setSetzt(false);
    return ok;
  };
  return { ...action, setzt, setzen };
}
type Action = ReturnType<typeof useListenAktion>;

/** Die hochgeladenen Layouts; ab sieben scrollt die Liste. Die Meldung bleibt auch stehen, wenn das letzte gelöscht ist */
function OwnLayouts({ layouts }: { layouts: LayoutRow[] }) {
  const action = useListenAktion();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  useFokusNachSperre(action.busy);
  // Nach Namen sortiert: Umbenennen kann Zeilen vertauschen
  const liste = useFokusBeimUmsortieren<HTMLUListElement>(layouts.map((layout) => layout.id).join());

  const leer = layouts.length === 0;
  return (
    <section aria-labelledby={leer ? undefined : "eigene-layouts-heading"}>
      {!leer && <h3 id="eigene-layouts-heading">Eigene Layouts</h3>}
      <div className="stack">
        {leer ? (
          <p className="small muted" style={{ marginBottom: 0 }}>
            Noch keine eigenen Layouts.
          </p>
        ) : (
          <ul ref={liste} className="own-layouts" data-scrolls={layouts.length >= 7 || undefined}>
            {layouts.map((layout) => (
              <OwnLayout
                key={layout.id}
                layout={layout}
                action={action}
                name={editing?.id === layout.id ? editing.name : null}
                // Nur das eigene Feld schließen: Während des Speicherns kann schon das nächste offen sein
                setName={(name) => setEditing((offen) => (name !== null ? { id: layout.id, name } : offen?.id === layout.id ? null : offen))}
              />
            ))}
          </ul>
        )}
        {action.setzt && (
          <p className="small muted" role="status" style={{ margin: 0 }}>
            Haben setzt das Layout mit Beispieldaten …
          </p>
        )}
        <NoticeBanner notice={action.notice} />
      </div>
    </section>
  );
}

interface OwnLayoutProps {
  layout: LayoutRow;
  action: Action;
  /** Der neue Name, solange das Feld zum Umbenennen offen ist */
  name: string | null;
  setName: (name: string | null) => void;
}

/** Ein eigenes Layout mit seinen Aktionen */
function OwnLayout({ layout, action, name, setName }: OwnLayoutProps) {
  const { busy, run, setzen, setNotice } = action;
  const router = useRouter();
  const remove = useServerFn(removeLayout);
  const reload = useServerFn(reloadLayoutPackages);
  const [deleting, setDeleting] = useState(false);
  const zeile = useRef<HTMLLIElement>(null);
  const feld = useRef<HTMLInputElement>(null);
  const umbenennen = useRef<HTMLButtonElement>(null);

  /** Der Auslöser verschwindet mit der Aktion, der Fokus geht auf die Meldung; `weg` ist, was mit ihm verschwindet */
  const mitFokus = async (aktion: Action["run"], work: () => Promise<unknown>, text: string, weg: Element | null) => {
    const ok = await aktion(async () => {
      await work();
      await router.invalidate();
    });
    if (ok) setNotice(meldungMitFokus(text, weg));
  };

  const feldAuf = () => {
    flushSync(() => setName(layout.name));
    feld.current?.focus();
  };

  return (
    <li ref={zeile}>
      {name === null ? (
        <div className="own-layout-name">
          <strong>{layout.name}</strong>
          <span className="small muted">
            {ART_LABEL[layout.art]} · geändert {formatDate(new Date(layout.updatedAt).toISOString().slice(0, 10))}
          </span>
        </div>
      ) : (
        <LayoutUmbenennen layout={layout} action={action} name={name} setName={setName} feld={feld} knopf={umbenennen} />
      )}
      {layout.packagesMissing && (
        <div className="banner banner-warn" role="status">
          Die freigegebenen Pakete fehlen, etwa nach einer Wiederherstellung. Bis du sie neu lädst, lässt sich mit diesem Layout nichts erzeugen.
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            aria-label={`Pakete neu laden für ${layout.name}`}
            onClick={(event) => void mitFokus(setzen, () => reload({ data: layout.id }), "Pakete geladen und geprüft.", event.currentTarget)}
          >
            Pakete neu laden
          </button>
        </div>
      )}
      <div className="actions">
        <a className="btn btn-sm" href={`${DOWNLOAD}?datei=layout&id=${layout.id}`} download aria-label={`${layout.name} herunterladen`}>
          Herunterladen
        </a>
        <LayoutReplace layout={layout} busy={busy} setzen={setzen} setNotice={setNotice} />
        <button ref={umbenennen} type="button" className="btn btn-sm" aria-label={`${layout.name} umbenennen`} onClick={feldAuf}>
          Umbenennen
        </button>
        <button type="button" className="btn btn-sm btn-danger" disabled={busy} aria-label={`${layout.name} löschen`} onClick={() => setDeleting(true)}>
          Löschen
        </button>
      </div>
      <ConfirmDialog
        open={deleting}
        title={`Layout „${layout.name}“ löschen?`}
        confirmLabel="Layout löschen"
        danger
        onConfirm={() =>
          void mitFokus(
            run,
            () => remove({ data: layout.id }),
            `Layout „${layout.name}“ gelöscht. Wo es zugeordnet war, gilt wieder das eingebaute Layout.`,
            zeile.current,
          )
        }
        onClose={() => setDeleting(false)}
      >
        <p>Wo es zugeordnet ist, gilt danach wieder das eingebaute Layout. Festgeschriebene Belege behalten ihr PDF.</p>
      </ConfirmDialog>
    </li>
  );
}

/** Neue Datei für ein Layout der Liste; braucht sie Pakete, fragt Haben erst nach */
function LayoutReplace({ layout, busy, setzen, setNotice }: { layout: LayoutRow } & Pick<Action, "busy" | "setzen" | "setNotice">) {
  const router = useRouter();
  const replace = useServerFn(replaceLayout);
  const knopf = useRef<HTMLButtonElement>(null);
  const [approving, setApproving] = useState<{ source: string; packages: string[] } | null>(null);

  const replaceWith = (source: string, approve?: string[]) =>
    setzen(async () => {
      const result = await replace({ data: { id: layout.id, source, ...(approve ? { approve } : {}) } });
      // Ohne Meldung: Was fehlt, sagt die Rückfrage, und nach „Abbrechen“ gibt es nichts mehr zu bestätigen
      if ("needsApproval" in result) return setApproving({ source, packages: result.needsApproval });
      await router.invalidate();
      setNotice(saveNotice(`„${layout.name}“ geprüft und ersetzt.`, result.missingFonts));
    });

  return (
    <>
      <UploadButton
        className="btn btn-sm"
        accept=".typ,text/plain"
        disabled={busy}
        inputLabel={`Neue Datei für ${layout.name}`}
        aria-label={`${layout.name} ersetzen`}
        knopfRef={knopf}
        onFiles={([file]) => file && readText(file).then((source) => replaceWith(source))}
      >
        Ersetzen
      </UploadButton>
      <PackageDialog
        packages={approving?.packages ?? null}
        fokusDanach={knopf}
        onConfirm={() => approving && void replaceWith(approving.source, approving.packages)}
        onClose={() => setApproving(null)}
      />
    </>
  );
}

/** Neues Layout hochladen: Haben prüft es, bevor es gespeichert wird */
function LayoutUpload() {
  const router = useRouter();
  const upload = useServerFn(uploadLayout);
  const { busy, notice, setNotice, run } = useAction();
  const [name, setName] = useState("");
  const [art, setArt] = useState<"beleg" | "mahnung">("beleg");
  const [file, setFile] = useState<File | null>(null);
  // Neuer key leert die Dateiauswahl samt Anzeige nach dem Speichern
  const [saved, setSaved] = useState(0);
  const [approving, setApproving] = useState<{ source: string; packages: string[] } | null>(null);
  const pruefen = useRef<HTMLButtonElement>(null);
  useFokusNachSperre(busy);
  const { form, error, check } = useSubmitCheck({
    name: name.trim() === "" ? "Trag einen Namen für das Layout ein." : null,
    file: file ? null : "Wähle die Typst-Datei.",
  });

  const send = (source: string, approve?: string[]) =>
    run(async () => {
      const result = await upload({ data: { name, art, source, ...(approve ? { approve } : {}) } });
      // Ohne Meldung, wie beim Ersetzen
      if ("needsApproval" in result) return setApproving({ source, packages: result.needsApproval });
      setName("");
      setFile(null);
      setSaved((n) => n + 1);
      await router.invalidate();
      setNotice(saveNotice("Geprüft und gespeichert. Ordne es oben einer Belegart zu, damit es gilt.", result.missingFonts));
    });

  return (
    <form
      ref={form}
      aria-labelledby="layout-upload-heading"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (check() && file) void readText(file).then((source) => send(source));
      }}
    >
      <h3 id="layout-upload-heading">Layout hochladen</h3>
      <div className="stack">
        <div className="banner banner-warn">
          <span>
            Für eigene Layouts übernimmt Haben keine Gewähr. Die Prüfung beim Hochladen findet nur Offensichtliches; du bist selbst dafür verantwortlich, dass
            dein Layout alle Angaben richtig zeigt und die Belege den gesetzlichen Anforderungen genügen.
          </span>
        </div>
        <div className="form-grid">
          <Field label="Name" error={error("name")}>
            {(control) => <input {...control} value={name} maxLength={60} required onChange={(event) => setName(event.target.value)} />}
          </Field>
          <Field label="Für">
            {(control) => (
              <select {...control} value={art} onChange={(event) => setArt(event.target.value as "beleg" | "mahnung")}>
                <option value="beleg">Rechnung, Angebot, Auftragsbestätigung, Lieferschein</option>
                <option value="mahnung">Mahnung</option>
              </select>
            )}
          </Field>
          <Field label="Typst-Datei" hint=".typ, bis 256 KB" error={error("file")}>
            {(control) => (
              <FilePicker key={saved} {...control} accept=".typ,text/plain" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            )}
          </Field>
        </div>
        <div className="actions">
          <button ref={pruefen} type="submit" className="btn btn-primary" disabled={busy}>
            Prüfen und speichern
          </button>
        </div>
        {busy && (
          <p className="small muted" role="status" style={{ margin: 0 }}>
            Haben setzt das Layout mit Beispieldaten …
          </p>
        )}
        <NoticeBanner notice={notice} />
      </div>
      <PackageDialog
        packages={approving?.packages ?? null}
        fokusDanach={pruefen}
        onConfirm={() => approving && void send(approving.source, approving.packages)}
        onClose={() => setApproving(null)}
      />
    </form>
  );
}
