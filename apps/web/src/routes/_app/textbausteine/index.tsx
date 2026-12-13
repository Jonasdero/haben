import { BELEG_PLATZHALTER, DUNNING_LEVELS } from "@haben/core";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { errorMessage } from "../../../lib/format.ts";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { FormattedText } from "../../../components/FormattedText.tsx";
import { FormattedTextarea } from "../../../components/FormattedTextarea.tsx";
import type { Notice } from "../../../lib/use-action.ts";
import { archiveTextBlock, getTextBlocks, removeTextBlock, saveTextBlock } from "../../../server/functions/text-blocks.ts";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { ContactCombobox, type ContactChoice } from "../../../components/ContactCombobox.tsx";
import { Field } from "../../../components/Field.tsx";
import { PlaceholderField } from "../../../components/PlaceholderField.tsx";
import { SERIE_ZEITRAUM } from "../../../components/beleg-platzhalter-werte.ts";
import { placeholderGroups } from "../../../lib/placeholders.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { neuParam, useNeuAusAdresse } from "../../../lib/use-neu-aus-adresse.ts";
import { FilterLeiste, FilterSuche, textInAdresse, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { z } from "zod/mini";
import { nachPruefung } from "../../../lib/felder-pruefen.ts";

export const Route = createFileRoute("/_app/textbausteine/")({
  // neu=1: „Neuer Textbaustein“ aus der Schnellsuche (#1052)
  validateSearch: z.object({ neu: neuParam, archiv: z.optional(z.boolean()), suche: z.optional(textInAdresse(z.string())) }),
  loader: () => getTextBlocks(),
  head: () => ({ meta: [{ title: "Textbausteine · Haben" }] }),
  component: TextBlocksPage,
});

type Data = Awaited<ReturnType<typeof getTextBlocks>>;
type Block = Data["blocks"][number];

const KIND_LABEL = { kopf: "Kopftext", fuss: "Fußtext" } as const;

/** Ein Baustein kann in jeden Beleg: alle Platzhalter von Rechnung und Angebot, dazu die wiederkehrender Rechnungen */
const PLACEHOLDERS = [...placeholderGroups(BELEG_PLATZHALTER), SERIE_ZEITRAUM];
/** Belegarten für „Standard für“ (#1494), die Mahnung je Stufe (#1678), wie text_blocks.standard_fuer */
const STANDARD_LABEL = {
  rechnung: "Rechnungen",
  angebot: "Angebote",
  auftragsbestaetigung: "Auftragsbestätigungen",
  lieferschein: "Lieferscheine",
  mahnstufe_1: `Mahnungen: ${DUNNING_LEVELS[1].label}`,
  mahnstufe_2: `Mahnungen: ${DUNNING_LEVELS[2].label}`,
  mahnstufe_3: `Mahnungen: ${DUNNING_LEVELS[3].label}`,
} as const;
const STANDARD_WERTE = Object.keys(STANDARD_LABEL) as (keyof typeof STANDARD_LABEL)[];

function TextBlockForm({ block, contacts, onDone }: { block: Block | null; contacts: ContactChoice[]; onDone: (notice: Notice) => void }) {
  const router = useRouter();
  const save = useServerFn(saveTextBlock);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Kunde, für den der Baustein gilt; leer = für alle Kunden */
  const [contactId, setContactId] = useState(block?.contactId ?? "");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await save({
        data: {
          id: block?.id ?? null,
          block: {
            name: value("name"),
            kind: value("kind") === "fuss" ? "fuss" : "kopf",
            text: value("text"),
            contactId: contactId || null,
            standardFuer: STANDARD_WERTE.find((w) => w === value("standardFuer")) ?? null,
          },
        },
      });
      await router.invalidate();
      onDone({ tone: "ok", text: block ? "Textbaustein gespeichert." : "Textbaustein angelegt." });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const title = block ? "Textbaustein bearbeiten" : "Neuer Textbaustein";
  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-label={title}>
      <h2 style={{ margin: 0, fontSize: 16 }}>{title}</h2>
      <div className="form-grid">
        <Field label="Bezeichnung" hint="Nur für die Auswahl, erscheint nicht auf dem Beleg.">
          {(control) => (
            <input
              {...control}
              name="name"
              defaultValue={block?.name ?? ""}
              maxLength={200}
              required
              autoFocus
              placeholder="z. B. Rahmenvertrag Projekt Phoenix"
            />
          )}
        </Field>
        <Field label="Art">
          {(control) => (
            <select {...control} name="kind" defaultValue={block?.kind ?? "kopf"}>
              <option value="kopf">Kopftext (Einleitung über den Positionen)</option>
              <option value="fuss">Fußtext (Hinweis unter den Summen)</option>
            </select>
          )}
        </Field>
        <PlaceholderField
          label="Text"
          placeholders={PLACEHOLDERS}
          hint="In Rechnung und Angebot siehst du die Werte in der Vorschau. In Mahnungen gilt nur {ansprechpartner}, in wiederkehrenden Rechnungen gibt es zusätzliche Platzhalter."
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => <FormattedTextarea {...control} name="text" rows={5} defaultValue={block?.text ?? ""} maxLength={2000} required />}
        </PlaceholderField>
        <Field label="Kunde (optional)" hint="Bei Belegen an diesen Kunden steht der Baustein in der Auswahl oben." style={{ gridColumn: "1 / -1" }}>
          {(control) => (
            <ContactCombobox {...control} rolle="kunde" contacts={contacts} contactId={contactId} placeholder="Für alle Kunden" onChoose={setContactId} />
          )}
        </Field>
        <Field
          label="Standard für"
          hint="Füllt neue Belege dieser Art vor: ein Kopftext die Einleitung, ein Fußtext den Hinweis (bei der Mahnung den Schlusstext, je Stufe eigens; beim Lieferschein nur ein Fußtext). Ein neuer Standard löst den bisherigen derselben Art ab; ein Standard gilt für alle Kunden."
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <select {...control} name="standardFuer" defaultValue={block?.standardFuer ?? ""}>
              <option value="">Kein Standard</option>
              {STANDARD_WERTE.map((w) => (
                <option key={w} value={w}>
                  {STANDARD_LABEL[w]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={() => onDone(null)}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {block ? "Speichern" : "Anlegen"}
        </button>
      </div>
    </form>
  );
}

function Archivwahl({ showArchived, query }: { showArchived: boolean; query: string }) {
  return (
    <nav className="chip-row" aria-label="Archivstatus">
      {[false, true].map((archiv) => (
        <Link
          key={String(archiv)}
          to="/textbausteine"
          search={{ archiv: archiv || undefined, suche: query || undefined }}
          activeOptions={{ explicitUndefined: true }}
          className={archiv === showArchived ? "chip active" : "chip"}
          aria-current={archiv === showArchived ? "page" : undefined}
        >
          {archiv ? "Archiviert" : "Aktiv"}
        </Link>
      ))}
    </nav>
  );
}

function TextBlocksPage() {
  const { blocks, contacts } = Route.useLoaderData();
  const router = useRouter();
  const archive = useServerFn(archiveTextBlock);
  const remove = useServerFn(removeTextBlock);
  const [editing, setEditing] = useState<Block | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const { archiv: showArchived = false, suche } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: (prev) => ({ ...prev, suche }), replace: true, resetScroll: false }));
  const [deleting, setDeleting] = useState<Block | null>(null);
  const needle = query.trim().toLowerCase();
  const shown = blocks.filter(
    (a) => Boolean(a.archivedAt) === showArchived && (!needle || [a.name, a.text].some((text) => text?.toLowerCase().includes(needle))),
  );

  const contactName = (id: string | null) => (id ? (contacts.find((c) => c.id === id)?.name ?? "Archivierter Kontakt") : "Alle Kunden");

  async function toggleArchive(block: Block) {
    try {
      await archive({ data: { id: block.id, archived: !block.archivedAt } });
      await router.invalidate();
      setNotice({ tone: "ok", text: block.archivedAt ? "Textbaustein wieder aktiv." : "Textbaustein archiviert." });
    } catch (e) {
      setNotice({ tone: "danger", text: errorMessage(e) });
    }
  }

  async function deleteBlock(block: Block) {
    try {
      await remove({ data: { id: block.id } });
      // Ein offenes Formular dieses Bausteins speicherte sonst ins Leere
      if (editing?.id === block.id) setEditing(null);
      await router.invalidate();
      setNotice({ tone: "ok", text: "Textbaustein gelöscht." });
    } catch (e) {
      setNotice({ tone: "danger", text: errorMessage(e) });
    }
  }

  const formOpen = creating || editing !== null;
  const neu = () => {
    setEditing(null);
    setCreating(true);
    setNotice(null);
  };
  useNeuAusAdresse(neu, formOpen);
  const newButton = (
    <button type="button" className="btn btn-primary" onClick={neu}>
      Neuer Textbaustein
    </button>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/textbausteine")}</div>
          <h1>Textbausteine</h1>
        </div>
        {!formOpen && <div className="actions">{newButton}</div>}
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Kopf- und Fußtexte legst du einmal an und fügst sie in Rechnung, Angebot oder wiederkehrender Rechnung mit „Textbaustein einfügen“ ein. Eingefügt wird
        eine Kopie: Sie lässt sich im Beleg noch anpassen, und spätere Änderungen am Baustein ändern keine geschriebene Rechnung. Als „Standard für“ eine
        Belegart füllt ein Baustein neue Belege dieser Art von selbst vor.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        {formOpen && (
          <TextBlockForm
            key={editing?.id ?? "neu"}
            block={editing}
            contacts={contacts}
            onDone={(n) => {
              setEditing(null);
              setCreating(false);
              setNotice(n);
            }}
          />
        )}
        <NoticeBanner notice={notice} />
        {blocks.length > 0 && (
          <FilterLeiste label="Textbausteine filtern" zaehler={zaehlerText(shown.length, blocks.length, ["Textbaustein", "Textbausteine", "Textbausteinen"])}>
            <FilterSuche label="Textbausteine durchsuchen" placeholder="Suchen: Bezeichnung oder Text" value={query} onChange={setQuery} />
            <Archivwahl showArchived={showArchived} query={query} />
          </FilterLeiste>
        )}
        <section className="card" aria-label="Textbausteine">
          {shown.length === 0 ? (
            <>
              <p className="muted" style={{ margin: 0 }}>
                {needle
                  ? "Keine passenden Textbausteine."
                  : showArchived
                    ? "Keine archivierten Textbausteine."
                    : "Hier stehen deine Kopf- und Fußtexte für Rechnungen und andere Belege."}
                {(needle || showArchived) && (
                  <>
                    {" "}
                    <Link
                      to="/textbausteine"
                      onClick={(event) => {
                        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setQuery("");
                      }}
                    >
                      Filter zurücksetzen
                    </Link>
                  </>
                )}
              </p>
              {!needle && !showArchived && !formOpen && <div style={{ alignSelf: "flex-start" }}>{newButton}</div>}
            </>
          ) : (
            <div className="table">
              {shown.map((b) => (
                <TextBlockRow
                  key={b.id}
                  block={b}
                  contactName={contactName(b.contactId)}
                  onEdit={() => {
                    setCreating(false);
                    setEditing(b);
                  }}
                  onArchive={() => void toggleArchive(b)}
                  onDelete={() => setDeleting(b)}
                />
              ))}
            </div>
          )}
        </section>
      </div>
      <TextBlockLoeschen block={deleting} loeschen={(b) => void deleteBlock(b)} schliessen={() => setDeleting(null)} />
    </>
  );
}

/** Eine Zeile der Liste: Bezeichnung, Art, Kunde, Standard und Text, rechts Bearbeiten, Archivieren bzw. Wiederherstellen und Löschen */
function TextBlockRow({
  block: b,
  contactName,
  onEdit,
  onArchive,
  onDelete,
}: {
  block: Block;
  contactName: string;
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  return (
    // Am Handy reicht die Breite nicht für Text und drei Knöpfe: Die Knöpfe brechen dann unter den Text um
    <div className="table-row" style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" }}>
      <div style={{ minWidth: 0, flex: "1 1 16rem" }}>
        <div style={{ fontWeight: 500 }}>{b.name}</div>
        <div className="small muted">
          {KIND_LABEL[b.kind]} · {contactName}
          {b.standardFuer && <strong> · Standard für {STANDARD_LABEL[b.standardFuer]}</strong>}
        </div>
        <div className="small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 4 }}>
          <FormattedText text={b.text} />
        </div>
      </div>
      <div className="actions" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
        {!b.archivedAt && (
          <button type="button" className="btn btn-sm" onClick={onEdit} aria-label={`${b.name} bearbeiten`}>
            Bearbeiten
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={onArchive} aria-label={`${b.name} ${b.archivedAt ? "wiederherstellen" : "archivieren"}`}>
          {b.archivedAt ? "Wiederherstellen" : "Archivieren"}
        </button>
        <button type="button" className="btn btn-sm btn-danger" onClick={onDelete} aria-label={`${b.name} löschen`}>
          Löschen
        </button>
      </div>
    </div>
  );
}

/**
 * Rückfrage vor dem Löschen (#1896): Belege behalten ihre Kopie, ein Standard füllt nichts mehr vor. Nur bei einem aktiven
 * Baustein der Rat, ihn stattdessen zu archivieren; ein archivierter steht schon nicht mehr zur Auswahl und ist kein Standard.
 */
function TextBlockLoeschen({ block, loeschen, schliessen }: { block: Block | null; loeschen: (block: Block) => void; schliessen: () => void }) {
  const aktiv = block !== null && !block.archivedAt;
  return (
    <ConfirmDialog
      open={block !== null}
      title={`Textbaustein „${block?.name ?? ""}“ löschen?`}
      confirmLabel="Löschen"
      danger
      onConfirm={() => block && loeschen(block)}
      onClose={schliessen}
    >
      <p>
        {aktiv ? "Der Baustein steht danach nicht mehr zur Auswahl und lässt sich" : "Der Baustein lässt sich danach"} nicht wiederherstellen; Belege, in die du
        ihn eingefügt hast, behalten ihren Text.
        {block?.standardFuer && ` Als Standard für ${STANDARD_LABEL[block.standardFuer]} füllt er neue Belege nicht mehr vor.`}
        {aktiv && " Willst du ihn nur aus der Auswahl nehmen, archiviere ihn stattdessen."} Das Löschen steht im Änderungsprotokoll.
      </p>
    </ConfirmDialog>
  );
}
