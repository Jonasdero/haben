import { TAG_NAME_MAX, tagName, tagNameProblem } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Notice, useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { deleteTagFn, mergeTagsFn, renameTagFn } from "../server/functions/tags.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { MoreActionsMenu } from "./MoreActionsMenu.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Select } from "./Select.tsx";

/** Ein Tag mit der Zahl seiner Zuordnungen, wie `getTags` ihn liefert */
interface ManagedTag {
  id: string;
  name: string;
  uses: number;
}

/** „1 Kontakt“, „3 Kontakte“; später zählen Belege, Rechnungen und Angebote mit, dann heißt es „Zuordnungen“ */
const usesText = (uses: number) => (uses === 1 ? "1 Kontakt" : `${uses} Kontakte`);

type Action = ReturnType<typeof useAction>;

/**
 * Tags verwalten (#2377, Einstellungen › Stammdaten): umbenennen, zusammenführen, löschen. Angelegt werden Tags dort, wo
 * man sie vergibt (`TagCombobox`); hier stehen sie mit der Zahl ihrer Kontakte. Löschen und Zusammenführen fragen nach.
 */
export function TagsCard({ tags }: { tags: ManagedTag[] }) {
  const action = useAction();
  // Scheitert das Speichern, etwa an einem vergebenen Namen, kommt der Fokus auf den gesperrten Knopf zurück
  useFokusNachSperre(action.busy);
  return (
    <section className="card stack" aria-labelledby="tags-heading">
      <h2 id="tags-heading">Tags</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Tags ordnen deine Kontakte, etwa nach Branche, Region oder Messe, und lassen die Liste danach filtern. Du vergibst sie im Kontakt; ein neuer Tag
        entsteht dort beim Speichern. Ausgewertet werden sie nicht, dafür gibt es Kostenstellen.
      </p>
      {tags.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine Tags.
        </p>
      ) : (
        <ul className="tags-card-list">
          {tags.map((tag) => (
            <TagRowItem key={tag.id} tag={tag} others={tags.filter((other) => other.id !== tag.id)} {...action} />
          ))}
        </ul>
      )}
      <NoticeBanner notice={action.notice} />
    </section>
  );
}

function TagRowItem({ tag, others, busy, run, setNotice }: { tag: ManagedTag; others: ManagedTag[] } & Action) {
  const router = useRouter();
  const rename = useServerFn(renameTagFn);
  const remove = useServerFn(deleteTagFn);
  const [editing, setEditing] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);
  const zusammenfuehren = () => {
    // Ein Fehler von vorher, etwa beim Umbenennen, stünde sonst noch hinter dem Dialog
    setNotice(null);
    setMerging(true);
  };
  // Nach dem Umbenennen oder Abbrechen zurück auf ⋯ der Zeile, sonst stünde der Fokus auf der Seite
  const trigger = useRef<HTMLButtonElement>(null);
  const focusTrigger = useRef(false);
  useEffect(() => {
    if (editing !== null || !focusTrigger.current) return;
    focusTrigger.current = false;
    trigger.current?.focus();
  }, [editing]);
  const endEditing = () => {
    focusTrigger.current = true;
    setEditing(null);
  };
  const [deleting, setDeleting] = useState(false);
  const { form, check, error } = useSubmitCheck({ name: editing === null ? null : tagNameProblem(tagName(editing)) });

  function saveName(event: FormEvent) {
    event.preventDefault();
    if (editing === null || !check()) return;
    void run(
      async () => {
        await rename({ data: { id: tag.id, name: editing } });
        endEditing();
        await router.invalidate();
      },
      `Tag „${tagName(editing)}“ gespeichert.`,
    );
  }

  function deleteTag() {
    setDeleting(false);
    void run(async () => {
      await remove({ data: { id: tag.id } });
      await router.invalidate();
    }, `Tag „${tag.name}“ gelöscht.`);
  }

  if (editing !== null) {
    return (
      <li className="history-row">
        <form ref={form} onSubmit={saveName} className="stack" style={{ flex: 1, minWidth: 0 }} noValidate>
          <Field label={`Neuer Name für „${tag.name}“`} error={error("name")}>
            {(control) => (
              <input
                {...control}
                value={editing}
                maxLength={TAG_NAME_MAX + 10}
                onChange={(e) => setEditing(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape") return;
                  e.preventDefault();
                  endEditing();
                }}
                autoFocus
              />
            )}
          </Field>
          <div className="actions">
            <button type="button" className="btn btn-sm" onClick={endEditing}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-sm" disabled={busy}>
              Speichern
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="history-row">
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <span className="pill">
          <span className="pill-text">{tag.name}</span>
        </span>
        <div className="small muted">
          {tag.uses === 0 ? (
            "Keinem Kontakt zugeordnet"
          ) : (
            <Link to="/kontakte" search={{ tags: tag.id, archiv: true }} aria-label={`${usesText(tag.uses)} mit Tag ${tag.name} zeigen`}>
              {usesText(tag.uses)}
            </Link>
          )}
        </div>
      </div>
      <div className="actions">
        <MoreActionsMenu
          label={`Aktionen für Tag ${tag.name}`}
          triggerRef={trigger}
          items={[
            { key: "umbenennen", label: "Umbenennen", disabled: busy, onSelect: () => setEditing(tag.name) },
            { key: "zusammen", label: "Zusammenführen …", disabled: others.length === 0, onSelect: zusammenfuehren },
            { key: "loeschen", label: "Löschen", danger: true, onSelect: () => setDeleting(true) },
          ]}
        />
      </div>
      <ConfirmDialog
        open={deleting}
        title={`Tag „${tag.name}“ löschen?`}
        confirmLabel="Tag löschen"
        danger
        onConfirm={deleteTag}
        onClose={() => setDeleting(false)}
      >
        <p>
          {tag.uses === 0
            ? "Der Tag ist keinem Kontakt zugeordnet."
            : `${usesText(tag.uses)} ${tag.uses === 1 ? "verliert" : "verlieren"} den Tag. Die Kontakte selbst bleiben, wie sie sind.`}
        </p>
      </ConfirmDialog>
      {merging && <MergeDialog tag={tag} others={others} onClose={() => setMerging(false)} melden={setNotice} />}
    </li>
  );
}

/** Zusammenführen: `tag` geht in einem anderen auf; wer beide trug, behält einen */
function MergeDialog({
  tag,
  others,
  onClose,
  melden,
}: {
  tag: ManagedTag;
  others: ManagedTag[];
  onClose: () => void;
  /** Die Zeile mit dem Auslöser verschwindet, die Meldung zeigt die Karte */
  melden: (meldung: Notice) => void;
}) {
  const router = useRouter();
  const merge = useServerFn(mergeTagsFn);
  const { busy, notice, run } = useAction();
  const [into, setInto] = useState<string | null>(null);
  const { form, check, error } = useSubmitCheck({ into: into ? null : "Wähle den Tag, in dem er aufgeht." });
  const target = others.find((other) => other.id === into);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check() || !target) return;
    void run(async () => {
      await merge({ data: { from: tag.id, into: target.id } });
      await router.invalidate({ sync: true });
      onClose();
      melden({ tone: "ok", text: `„${tag.name}“ ist jetzt „${target.name}“.`, fokus: true });
    });
  }

  return (
    <FormDialog open title={`Tag „${tag.name}“ zusammenführen`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <Field
          label="Aufgehen in"
          hint={`Kontakte mit „${tag.name}“ tragen danach den gewählten Tag; „${tag.name}“ ist dann weg. Wer beide hatte, behält einen.`}
          error={error("into")}
        >
          {(control) => (
            <Select
              {...control}
              value={into}
              onChange={setInto}
              placeholder="Tag wählen"
              options={others.map((other) => ({ value: other.id, label: other.name, description: usesText(other.uses) }))}
            />
          )}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Zusammenführen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
