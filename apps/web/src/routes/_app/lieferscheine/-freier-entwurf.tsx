import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { ContactCombobox, savedAsChoice } from "../../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import {
  AnschriftFelder,
  anschriftFehler,
  anschriftWerte,
  DeliveryAddressFields,
  deliveryAddressInput,
  deliveryErrors,
  deliveryValues,
  deliveryNachKundenwechsel,
} from "../../../components/DeliveryAddressFields.tsx";
import { Field } from "../../../components/Field.tsx";
import { Icon } from "../../../components/Icon.tsx";
import { NewContactDialog } from "../../../components/NewContactDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../../components/Optionsfelder.tsx";
import { formatDate } from "../../../lib/format.ts";
import { ERSTES_JAHR, LETZTES_JAHR } from "../../../lib/jahre.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useFokusNachSperre } from "../../../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { finalizeDeliveryNoteDraft, type getDeliveryNoteDetail, removeDeliveryNote, saveFreeDeliveryNote } from "../../../server/functions/delivery-notes.ts";
import { FreiePositionen, freieZeile, freieZeilenFehler, freieZeilenInput } from "./-freie-positionen.tsx";
import { mengeMitEinheit } from "./-mengen.tsx";

/*
 * Entwurf eines freien Lieferscheins ohne Auftragsbestätigung (#390): Empfänger aus den Kontakten oder nur für diesen
 * Lieferschein eingetippt, Positionen frei oder aus den Artikeln. Eine abweichende Lieferanschrift gibt es nur beim
 * Kontakt; wer eintippt, tippt gleich den Lieferort. Beim Wählen des Kunden gilt seine Vorgabe wie im Rechnungseditor (#913).
 */

type Detail = Awaited<ReturnType<typeof getDeliveryNoteDetail>>;
type Auswahl = NonNullable<Detail["frei"]>;
type Art = "kontakt" | "eingetippt";

const ARTEN = [
  { value: "kontakt", label: "Kunde aus den Kontakten" },
  { value: "eingetippt", label: "Empfänger eintippen" },
] as const;

function useFreierEntwurf(data: Detail, frei: Auswahl) {
  const [issueDate, setIssueDate] = useState(data.issueDate);
  const [deliveryDate, setDeliveryDate] = useState(data.deliveryDate);
  const [note, setNote] = useState(data.note);
  const [art, setArt] = useState<Art>(data.recipient ? "eingetippt" : "kontakt");
  const [contactId, setContactId] = useState(data.contactId ?? "");
  const [anschrift, setAnschrift] = useState(anschriftWerte(data.recipient));
  const [delivery, setDelivery] = useState(deliveryValues(data.deliveryAddress, data.lieferanschriften));
  const [neue, setNeue] = useState<Auswahl["contacts"]>([]);
  const contacts = [...frei.contacts, ...neue.filter((n) => !frei.contacts.some((c) => c.id === n.id))];
  const [lines, setLines] = useState(() => (data.lines.length ? data.lines.map(freieZeile) : [freieZeile()]));
  const min = `${ERSTES_JAHR}-01-01`;
  const max = `${LETZTES_JAHR}-12-31`;
  const keineAnschrift = { deliveryName: null, deliveryStrasse: null, deliveryPlz: null, deliveryOrt: null };
  const fehler: Record<string, string | null> = {
    issueDate: datumFehler(issueDate, min, max),
    deliveryDate: datumFehler(deliveryDate, min, max),
    contact: art === "kontakt" && !contactId ? "Wähle den Kunden, an den geliefert wird." : null,
    ...(art === "eingetippt" ? anschriftFehler(anschrift) : keineAnschrift),
    // Lieferanschrift nur beim Kontakt; ihre Fehler unter eigenen Schlüsseln, die Felder des Empfängers heißen wie ihre
    ...Object.fromEntries(Object.entries(art === "kontakt" ? deliveryErrors(delivery) : {}).map(([k, v]) => [`liefer.${k}`, v])),
    ...freieZeilenFehler(lines),
  };
  const kontakt = contacts.find((c) => c.id === contactId);
  /** Lieferanschrift (#913): die Vorgabe des neuen Kunden; ohne Vorgabe fällt nur eine gespeicherte des bisherigen weg */
  const chooseContact = (value: string, neu?: Auswahl["contacts"][number]) => {
    if (value !== contactId) setDelivery(deliveryNachKundenwechsel(delivery, (neu ?? contacts.find((c) => c.id === value))?.lieferanschriften));
    setContactId(value);
  };
  const draft = () => ({
    issueDate,
    deliveryDate,
    note,
    contactId: art === "kontakt" && contactId ? contactId : null,
    recipient: art === "eingetippt" ? anschrift : null,
    deliveryAddress: art === "kontakt" ? deliveryAddressInput(delivery) : null,
    lines: freieZeilenInput(lines),
  });
  return {
    ...{ issueDate, setIssueDate, deliveryDate, setDeliveryDate, note, setNote, art, setArt, contactId, chooseContact, kontakt },
    ...{ anschrift, setAnschrift, delivery, setDelivery, lines, setLines, min, max, fehler, draft, contacts, setNeue },
  };
}

type Form = ReturnType<typeof useFreierEntwurf>;

export function FreierEntwurf({ data, frei }: { data: Detail; frei: Auswahl }) {
  const router = useRouter();
  const navigate = useNavigate();
  const save = useServerFn(saveFreeDeliveryNote);
  const remove = useServerFn(removeDeliveryNote);
  const finalize = useServerFn(finalizeDeliveryNoteDraft);
  const { busy, notice, run } = useAction();
  useFokusNachSperre(busy);
  const form = useFreierEntwurf(data, frei);
  const check = useSubmitCheck<string>(form.fehler);
  const [confirm, setConfirm] = useState<"delete" | "finalize" | null>(null);
  // Speichern geht ohne Kunden; erst das Festschreiben braucht ihn
  const onSave = () =>
    check.check(["contact"]) &&
    run(async () => {
      await save({ data: { id: data.id, draft: form.draft() } });
      await router.invalidate();
    }, "Entwurf gespeichert.");
  const onFinalize = () =>
    run(async () => {
      setConfirm(null);
      await save({ data: { id: data.id, draft: form.draft() } });
      await finalize({ data: data.id });
      await router.invalidate();
      document.getElementById("lieferschein-titel")?.focus();
    });
  const onDelete = () =>
    run(async () => {
      setConfirm(null);
      await remove({ data: data.id });
      await navigate({ to: "/lieferscheine" });
    });
  const kunde = form.art === "eingetippt" ? form.anschrift.name : (form.kontakt?.name ?? "");
  return (
    <form
      ref={check.form}
      noValidate
      className="card"
      aria-label="Lieferscheinentwurf"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <NoticeBanner notice={notice} />
      {data.replaces && (
        <div className="banner banner-info" role="status">
          <Icon name="info" />
          <span>
            Korrektur zu{" "}
            <Link to="/lieferscheine/$id" params={{ id: data.replaces.id }}>
              Lieferschein {data.replaces.number}
            </Link>
            : Beim Festschreiben ersetzt er ihn.
          </span>
        </div>
      )}
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <Empfaenger form={form} error={(key) => check.error(key)} />
        <div className="form-grid">
          <Field label="Datum" error={check.error("issueDate")}>
            {(control) => <DatumFeld {...control} min={form.min} max={form.max} value={form.issueDate} onChange={form.setIssueDate} required />}
          </Field>
          <Field label="Lieferdatum" error={check.error("deliveryDate")}>
            {(control) => <DatumFeld {...control} min={form.min} max={form.max} value={form.deliveryDate} onChange={form.setDeliveryDate} required />}
          </Field>
        </div>
        <FreiePositionen lines={form.lines} setLines={form.setLines} units={frei.units} articles={frei.articles} error={(key) => check.error(key)} />
        <Field label="Hinweis auf dem Lieferschein (optional)">
          {(control) => <textarea {...control} rows={3} value={form.note} onChange={(e) => form.setNote(e.target.value)} />}
        </Field>
        <div className="actions">
          <button type="button" className="btn btn-danger" onClick={() => setConfirm("delete")}>
            Entwurf löschen
          </button>
          <button type="submit" className="btn">
            Entwurf speichern
          </button>
          <button type="button" className="btn btn-primary" onClick={() => check.check() && setConfirm("finalize")}>
            Festschreiben
          </button>
        </div>
      </fieldset>
      <ConfirmDialog
        open={confirm === "finalize"}
        title="Lieferschein festschreiben?"
        confirmLabel="Festschreiben"
        facts={[
          { label: form.art === "eingetippt" ? "Empfänger" : "Kunde", value: kunde },
          { label: "Lieferdatum", value: formatDate(form.deliveryDate) },
          ...form
            .draft()
            .lines.filter((line) => line.quantity > 0)
            .map((line, i) => ({ label: `${i + 1}. ${line.description}`, value: mengeMitEinheit(line.quantity, line.unit) })),
        ]}
        onConfirm={() => void onFinalize()}
        onClose={() => setConfirm(null)}
      >
        Er bekommt die nächste Nummer und bleibt danach unverändert.
        {data.replaces && ` Er ersetzt Lieferschein ${data.replaces.number}.`}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === "delete"}
        title="Entwurf löschen?"
        confirmLabel="Entwurf löschen"
        danger
        onConfirm={() => void onDelete()}
        onClose={() => setConfirm(null)}
      >
        Der Entwurf verschwindet, eine Nummer ist noch nicht vergeben.
      </ConfirmDialog>
    </form>
  );
}

/** Kunde aus den Kontakten mit seiner Lieferanschrift, oder Empfänger nur für diesen Lieferschein */
function Empfaenger({ form, error }: { form: Form; error: (key: string) => string | undefined }) {
  // Neuer Kontakt im selben Schritt, wie bei der Auftragsbestätigung; er steht danach in der Auswahl
  const [newName, setNewName] = useState<string | null>(null);
  return (
    <>
      <Optionsfelder label="Lieferschein an" options={ARTEN} value={form.art} onChange={form.setArt} />
      {form.art === "kontakt" ? (
        <>
          <Field label="Kunde" error={error("contact")}>
            {(control) => (
              <ContactCombobox
                {...control}
                rolle="kunde"
                contacts={form.contacts}
                contactId={form.contactId}
                onChoose={(id) => form.chooseContact(id)}
                onCreate={setNewName}
                required
              />
            )}
          </Field>
          <DeliveryAddressFields
            value={form.delivery}
            onChange={form.setDelivery}
            customerLand={form.kontakt?.land ?? "DE"}
            saved={form.kontakt?.lieferanschriften ?? []}
            error={(key) => error(`liefer.${key}`)}
          />
        </>
      ) : (
        <div className="form-grid delivery-address">
          <AnschriftFelder value={form.anschrift} onChange={(patch) => form.setAnschrift((a) => ({ ...a, ...patch }))} error={(key) => error(key)} />
        </div>
      )}
      <NewContactDialog
        rolle="kunde"
        name={newName}
        onClose={() => setNewName(null)}
        onPickExisting={(id) => form.chooseContact(id)}
        onSaved={(contact) => {
          const neu = { ...savedAsChoice(contact), land: contact.land ?? "DE", lieferanschriften: [] };
          form.setNeue((bisher) => [...bisher, neu]);
          form.chooseContact(contact.id, neu);
        }}
      />
    </>
  );
}
