import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { useAction } from "../lib/use-action.ts";
import { deleteContactPersonFn, saveContactPerson, setContactPersonActiveFn } from "../server/functions/contact-persons.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Trait } from "./Status.tsx";

/**
 * Ansprechpartner eines Kontakts (#424): Name, Anrede, E-Mail, Telefon, Funktion und Abteilung. Im Entwurf von Rechnung und Angebot wählbar
 * und in der Vorlage einer wiederkehrenden Rechnung (#3465); im PDF stehen Abteilung (#3958) und Name unter dem Firmennamen, in der E-Rechnung als BT-56.
 * Die Anrede setzt nur {anrede} im Text des Belegs ein (#3129). Löschen lässt sich eine Person nur, solange sie auf keinem
 * Angebot, keiner Rechnung und in keiner Vorlage steht (#3832), sonst nur deaktivieren. Höchstens eine aktive Person ist der
 * Standard, den neue Rechnungen, Angebote und Vorlagen vorwählen (#3880).
 */

export type ContactPersonRow = {
  id: string;
  name: string;
  email: string;
  telefon: string;
  funktion: string;
  abteilung: string;
  anrede: string;
  isDefault: boolean;
  deactivatedAt: string | null;
  /** Steht auf einem Angebot oder einer Rechnung, auch als Entwurf, oder in der Vorlage einer wiederkehrenden Rechnung */
  inUse: boolean;
};

type Props = { contactId: string; persons: ContactPersonRow[] };

/** Die Angaben aus PersonFormular, wie saveContactPerson sie erwartet */
function personAusFormular(formular: HTMLFormElement) {
  const form = new FormData(formular);
  const text = (name: string) => String(form.get(name) ?? "");
  return {
    name: text("name"),
    anrede: text("anrede"),
    email: text("email"),
    telefon: text("telefon"),
    funktion: text("funktion"),
    abteilung: text("abteilung"),
    isDefault: form.has("isDefault"),
  };
}

export function ContactPersonsCard({ contactId, persons }: Props) {
  const router = useRouter();
  const save = useServerFn(saveContactPerson);
  const setActive = useServerFn(setContactPersonActiveFn);
  const remove = useServerFn(deleteContactPersonFn);
  const { busy, notice, run } = useAction();
  /** Neu anlegen (leer) oder eine Person ändern; null = Formular zu */
  const [editing, setEditing] = useState<ContactPersonRow | "neu" | null>(null);
  const [loeschen, setLoeschen] = useState<ContactPersonRow | null>(null);
  // Fokus nach dem Löschen (WCAG 2.4.3): Ist der Knopf der Zeile weg, geht es bei „hinzufügen“ oder an der Überschrift weiter
  const fokusNachLoeschen = useRef(false);
  const loeschKnopf = useRef<HTMLButtonElement>(null);
  const hinzufuegen = useRef<HTMLButtonElement>(null);
  const ueberschrift = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!fokusNachLoeschen.current || busy) return;
    fokusNachLoeschen.current = false;
    if (!loeschKnopf.current?.isConnected) (hinzufuegen.current ?? ueberschrift.current)?.focus();
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const person = personAusFormular(event.currentTarget);
    const target = editing;
    void run(
      async () => {
        await save({
          data: {
            contactId,
            ...(target && target !== "neu" ? { id: target.id } : {}),
            person,
          },
        });
        // sync: erst die neue Liste, sonst öffnet das nächste Formular mit dem alten Stand
        await router.invalidate({ sync: true });
        setEditing(null);
      },
      target === "neu" ? "Ansprechpartner angelegt." : "Ansprechpartner gespeichert.",
    );
  }

  function toggle(person: ContactPersonRow) {
    void run(async () => {
      await setActive({ data: { id: person.id, active: person.deactivatedAt !== null } });
      await router.invalidate({ sync: true });
    });
  }

  function entfernen(person: ContactPersonRow) {
    void run(async () => {
      try {
        await remove({ data: { id: person.id } });
        setEditing((bisher) => (bisher !== null && bisher !== "neu" && bisher.id === person.id ? null : bisher));
      } finally {
        fokusNachLoeschen.current = true;
        // Auch nach einer Ablehnung: Steht die Person inzwischen auf einem Beleg, verschwindet „Löschen“.
        // sync: erst die neue Liste, dann gibt busy die Knöpfe frei und der Fokus wandert
        await router.invalidate({ sync: true });
      }
    }, `Ansprechpartner „${person.name}“ gelöscht.`);
  }

  return (
    <section className="card" aria-labelledby="ansprechpartner-heading">
      <h2 id="ansprechpartner-heading" ref={ueberschrift} tabIndex={-1}>
        Ansprechpartner
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Im Angebot, in der Rechnung und in der Vorlage einer wiederkehrenden Rechnung wählbar; das PDF nennt Abteilung und Person unter dem Firmennamen, die
        E-Rechnung als Ansprechpartner des Käufers. Beleg und Mahnung behalten den Stand vom Festschreiben, auch wenn sich die Person später ändert. Wer nicht
        mehr dabei ist, wird deaktiviert. Löschen geht, solange die Person auf keinem Angebot und keiner Rechnung steht, auch nicht im Entwurf, und in keiner
        Vorlage gewählt ist.
      </p>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={loeschen !== null}
        title={loeschen ? `Ansprechpartner „${loeschen.name}“ löschen?` : "Ansprechpartner löschen?"}
        confirmLabel="Löschen"
        danger
        onConfirm={() => loeschen && entfernen(loeschen)}
        onClose={() => setLoeschen(null)}
      >
        <p>
          Die Person steht auf keinem Angebot, auf keiner Rechnung und in keiner Vorlage. Löschen lässt sich nicht rückgängig machen; ihr letzter Stand bleibt
          im Änderungsprotokoll.
        </p>
      </ConfirmDialog>
      {persons.map((person) => (
        <PersonZeile
          key={person.id}
          person={person}
          busy={busy}
          onAendern={() => setEditing(person)}
          onUmschalten={() => toggle(person)}
          onLoeschen={(knopf) => {
            loeschKnopf.current = knopf;
            setLoeschen(person);
          }}
        />
      ))}
      {persons.length === 0 && editing === null && (
        <p className="small muted" style={{ margin: 0 }}>
          Noch kein Ansprechpartner.
        </p>
      )}
      {editing === null && (
        <div className="actions">
          <button type="button" className="btn" ref={hinzufuegen} onClick={() => setEditing("neu")}>
            Ansprechpartner hinzufügen
          </button>
        </div>
      )}
      {editing !== null && (
        <PersonFormular
          key={editing === "neu" ? "neu" : editing.id}
          person={editing === "neu" ? null : editing}
          busy={busy}
          onSubmit={onSubmit}
          onAbbrechen={() => setEditing(null)}
        />
      )}
    </section>
  );
}

/** Eine Person mit ihren Angaben und Aktionen; „Löschen“ fehlt, solange sie auf einem Angebot oder einer Rechnung steht */
function PersonZeile({
  person,
  busy,
  onAendern,
  onUmschalten,
  onLoeschen,
}: {
  person: ContactPersonRow;
  busy: boolean;
  onAendern: () => void;
  onUmschalten: () => void;
  onLoeschen: (knopf: HTMLButtonElement) => void;
}) {
  return (
    <div className="history-row stack" style={{ alignItems: "stretch", gap: 4 }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <strong>{person.name}</strong>
        {person.isDefault && <Trait>Standard</Trait>}
        {person.deactivatedAt && <Trait>deaktiviert</Trait>}
      </div>
      {(person.funktion || person.abteilung || person.email || person.telefon) && (
        <span className="small muted">{[person.funktion, person.abteilung, person.email, person.telefon].filter(Boolean).join(" · ")}</span>
      )}
      <div className="actions" style={{ marginTop: 4 }}>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={onAendern} aria-label={`${person.name} ändern`}>
          Ändern
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={onUmschalten}
          aria-label={`${person.name} ${person.deactivatedAt ? "aktivieren" : "deaktivieren"}`}
        >
          {person.deactivatedAt ? "Aktivieren" : "Deaktivieren"}
        </button>
        {!person.inUse && (
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={busy}
            onClick={(event) => onLoeschen(event.currentTarget)}
            aria-label={`${person.name} löschen`}
          >
            Löschen
          </button>
        )}
      </div>
    </div>
  );
}

/** Formular für eine neue (person = null) oder eine vorhandene Person */
function PersonFormular({
  person,
  busy,
  onSubmit,
  onAbbrechen,
}: {
  person: ContactPersonRow | null;
  busy: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onAbbrechen: () => void;
}) {
  const standardHinweis = useId();
  return (
    <form noValidate className="stack" onSubmit={nachPruefung(onSubmit)} aria-label={person === null ? "Neuer Ansprechpartner" : "Ansprechpartner ändern"}>
      <Field label="Name">{(control) => <input {...control} name="name" required maxLength={100} defaultValue={person?.name} autoFocus />}</Field>
      <Field label="Anrede" hint="Für {anrede} in Rechnung und Angebot, etwa „Sehr geehrte Frau Muster“. Leer steht dort „Guten Tag“.">
        {(control) => <input {...control} name="anrede" maxLength={100} defaultValue={person?.anrede} />}
      </Field>
      <div className="form-row cols-2">
        <Field label="E-Mail">{(control) => <input {...control} name="email" type="email" maxLength={200} defaultValue={person?.email} />}</Field>
        <Field label="Telefon">{(control) => <input {...control} name="telefon" type="tel" maxLength={50} defaultValue={person?.telefon} />}</Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Funktion" hint="Etwa „Einkaufsleitung“. Steht nur hier, nicht im PDF und nicht in der E-Rechnung.">
          {(control) => <input {...control} name="funktion" maxLength={100} defaultValue={person?.funktion} />}
        </Field>
        <Field label="Abteilung" hint="Etwa „Einkauf“. Steht im PDF zwischen Firma und Name, nicht in der E-Rechnung.">
          {(control) => <input {...control} name="abteilung" maxLength={100} defaultValue={person?.abteilung} />}
        </Field>
      </div>
      {!person?.deactivatedAt && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input type="checkbox" name="isDefault" defaultChecked={person?.isDefault} aria-describedby={standardHinweis} />
            Standard für neue Belege
          </label>
          <span id={standardHinweis} className="field-hint">
            In neuen Rechnungen und Angeboten gleich ausgewählt. Höchstens eine Person je Kontakt.
          </span>
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
