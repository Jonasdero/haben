import { amountError, fixedRate, kleinunternehmerNachWechsel, type OutgoingTaxDetails, parseEuro, type TaxTreatment } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { UmsatzgrenzeBestaetigung } from "../lib/kleinunternehmer.ts";
import { adoptForeignInvoiceFn, readForeignInvoice } from "../server/functions/fremdrechnung.ts";
import { EMPTY_DETAILS } from "./OutgoingTaxFields.tsx";
import { ContactCombobox, replaceContactChoice, savedAsChoice } from "./ContactCombobox.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import type { SavedContact } from "./ContactForm.tsx";
import { Field } from "./Field.tsx";
import { FilePicker } from "./FilePicker.tsx";
import { ForeignCancellationForm } from "./ForeignCancellationForm.tsx";
import { ForeignInvoiceReferences, type ForeignReferences } from "./ForeignInvoiceReferences.tsx";
import { FOREIGN, nurNetto, startZeilen, TaxSection, type TaxRow } from "./ForeignInvoiceTax.tsx";
import { NewContactDialog } from "./NewContactDialog.tsx";
import { UmsatzgrenzeDialog } from "./UmsatzgrenzeDialog.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

export type Read = Awaited<ReturnType<typeof readForeignInvoice>>;

/**
 * Rechnung aus einem Fremdsystem übernehmen (#660): Original-PDF wählen, die Angaben prüfen (bei einer E-Rechnung kommen sie
 * aus der Datei) und übernehmen. Nummer und PDF bleiben, gebucht wird wie beim Festschreiben einer eigenen Rechnung.
 */
export function ForeignInvoiceImport({
  onClose,
  onAdopted,
  vorgabe,
}: {
  onClose: () => void;
  /** Statt zur Rechnung zu springen: etwa zur nächsten wartenden Rechnung unter „Zu übernehmen“ */
  onAdopted?: () => void;
  /** Eine wartende Datei aus Postfach oder REST-API; `quelle` sagt, wie sie kam, etwa „Per E-Mail von Webshop“ */
  vorgabe?: { file: File; data: Read; postfach: string; quelle: string };
}) {
  const [read, setRead] = useState<{ file: File; data: Read } | null>(vorgabe ?? null);
  const [error, setError] = useState<string | null>(null);

  async function choose(file: File | null) {
    setRead(null);
    setError(null);
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    try {
      setRead({ file, data: await readForeignInvoice({ data: form }) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Die Datei lässt sich nicht lesen.");
    }
  }

  return (
    <section className="card form-card" aria-labelledby="fremdrechnung-heading">
      <div className="form-card-head">
        <h2 id="fremdrechnung-heading">Ausgangsrechnung hochladen</h2>
        <p className="muted">
          Für Rechnungen, die ein anderes Programm geschrieben und verschickt hat, und deren Stornos. Nummer und PDF bleiben unverändert, die Rechnung wird wie
          eine eigene gebucht und läuft danach durch Bankabgleich und Mahnwesen.
        </p>
      </div>
      <div className="form-section">
        {error && (
          <div className="banner banner-danger" role="alert">
            {error}
          </div>
        )}
        {vorgabe ? (
          <p className="muted" style={{ margin: 0 }}>
            {vorgabe.quelle}: <span className="mono small">{vorgabe.file.name}</span>
          </p>
        ) : (
          <Field label="Original der Rechnung oder des Stornos (PDF, auch ZUGFeRD)">
            {(control) => <FilePicker {...control} accept="application/pdf,.pdf" onChange={(e) => void choose(e.target.files?.[0] ?? null)} />}
          </Field>
        )}
      </div>
      {read?.data.proposal.cancels ? (
        <ForeignCancellationForm
          key={read.file.name + read.file.size + read.file.lastModified}
          file={read.file}
          proposal={read.data.proposal}
          cancels={read.data.proposal.cancels}
          postfach={vorgabe?.postfach}
          onAdopted={onAdopted}
          onClose={onClose}
        />
      ) : read ? (
        <ForeignInvoiceForm
          key={read.file.name + read.file.size + read.file.lastModified}
          file={read.file}
          read={read.data}
          postfach={vorgabe?.postfach}
          onAdopted={onAdopted}
          onClose={onClose}
        />
      ) : (
        <div className="actions form-footer">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      )}
    </section>
  );
}

/** Absenden an den Server; meldet er die Umsatzgrenze, wartet die Rechnung auf die Bestätigung (`pending`) */
function useAdopt(file: File, postfach?: string, onAdopted?: () => void) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ payload: object; warning: UmsatzgrenzeBestaetigung } | null>(null);

  async function adopt(payload: object) {
    const form = new FormData();
    form.set("file", file);
    form.set("rechnung", JSON.stringify(payload));
    if (postfach) form.set("postfach", postfach);
    setBusy(true);
    setError(null);
    try {
      const result = await adoptForeignInvoiceFn({ data: form });
      if (result.status === "umsatzgrenze") {
        const { umsatz, rechnung, grenze, vorjahresumsatz } = result;
        setPending({ payload, warning: { umsatz, rechnung, grenze, ...(vorjahresumsatz === undefined ? {} : { vorjahresumsatz }) } });
        setBusy(false);
        return;
      }
      if (onAdopted) {
        setBusy(false);
        onAdopted();
        return;
      }
      await router.navigate({ to: "/rechnungen/$id", params: { id: result.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Die Rechnung konnte nicht übernommen werden.");
      setBusy(false);
    }
  }
  return { error, setError, busy, pending, setPending, adopt };
}

/** § 19 nach dem Wechsel zur Regelbesteuerung (#2014): War die Firma am Tag der eingetragenen Leistung Kleinunternehmer? */
const kuAmLeistungstag = (read: Read, basics: Basics) =>
  kleinunternehmerNachWechsel(read.kleinunternehmerStand, {
    belegdatum: basics.issueDate,
    leistungVon: basics.serviceFrom || null,
    leistungBis: basics.serviceTo || null,
  });

/** Nummer, Daten und Leistungszeitraum aus dem Vorschlag, als Werte der Eingabefelder */
const basicsOf = (p: Read["proposal"]): Basics => ({
  number: p.number,
  issueDate: p.issueDate,
  dueDate: p.dueDate,
  serviceFrom: p.serviceFrom ?? "",
  serviceTo: p.serviceTo ?? "",
});

/** Netto und Steuer je Zeile in Cent; null, wenn ein Betrag fehlt, unlesbar oder negativ ist */
function centZeilen(rows: TaxRow[]): { rate: number; net: number; tax: number }[] | null {
  const taxes = rows.map((r) => ({ rate: Number(r.rate), net: parseEuro(r.net), tax: parseEuro(r.tax) }));
  if (taxes.some((t) => t.net === null || t.tax === null || t.net < 0 || t.tax < 0)) return null;
  return taxes.map((t) => ({ rate: t.rate, net: t.net!, tax: t.tax! }));
}

/** Leistungsort nur bei einer Auslandsleistung (#1392), dazu der Verkauf aus dem Anlagevermögen (#2873); ohne beides null */
function steuerDetails(treatment: TaxTreatment, foreignPlace: OutgoingTaxDetails["foreignPlace"], assetDisposal: boolean): OutgoingTaxDetails | null {
  const ort = FOREIGN.has(treatment) ? foreignPlace : null;
  return ort || assetDisposal ? { ...EMPTY_DETAILS, foreignPlace: ort, assetDisposal } : null;
}

function ForeignInvoiceForm({
  file,
  read,
  postfach,
  onAdopted,
  onClose,
}: {
  file: File;
  read: Read;
  postfach?: string;
  onAdopted?: () => void;
  onClose: () => void;
}) {
  const p = read.proposal;
  const { error, setError, busy, pending, setPending, adopt } = useAdopt(file, postfach, onAdopted);
  const [basics, setBasics] = useState<Basics>(() => basicsOf(p));
  const [customers, setCustomers] = useState(read.customers);
  const [contactId, setContactId] = useState(p.contactId ?? "");
  /** Offener Dialog „Neuer Kunde“ mit dem vorgetragenen Namen; null = geschlossen */
  const [newContactName, setNewContactName] = useState<string | null>(null);
  const initialTreatment: TaxTreatment = read.kleinunternehmer ? "kleinunternehmer" : p.taxTreatment;
  const [treatment, setTreatment] = useState<TaxTreatment>(initialTreatment);
  const [exemptionReason, setExemptionReason] = useState("");
  /** Nur der Leistungsort einer Auslandsleistung; null = ungeklärt, nie aus der Kundenanschrift vorbelegt */
  const [foreignPlace, setForeignPlace] = useState<OutgoingTaxDetails["foreignPlace"]>(null);
  const [assetDisposal, setAssetDisposal] = useState(p.assetDisposal);
  const [rows, setRows] = useState<TaxRow[]>(() => startZeilen(p.taxes, initialTreatment));
  const [referenzen, setReferenzen] = useState<ForeignReferences>({
    buyerOrderReference: p.buyerOrderReference,
    sellerOrderReference: p.sellerOrderReference,
    paymentReference: p.paymentReference,
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const taxes = centZeilen(rows);
    if (!taxes) {
      setError(amountError("Netto und Steuer als Betrag ab 0", 100_000));
      return;
    }
    if (!contactId) {
      setError("Bitte einen Kunden wählen oder neu anlegen.");
      return;
    }
    await adopt({
      number: basics.number,
      issueDate: basics.issueDate,
      dueDate: basics.dueDate,
      contactId,
      taxTreatment: treatment,
      exemptionReason,
      taxDetails: steuerDetails(treatment, foreignPlace, assetDisposal),
      serviceFrom: basics.serviceFrom || null,
      serviceTo: basics.serviceTo || null,
      taxes,
      ...referenzen,
    });
  }

  return (
    <>
      <form noValidate onSubmit={nachPruefung((e) => void submit(e))} aria-label="Angaben zur Rechnung" style={{ display: "flex", flexDirection: "column" }}>
        <FormMessages warnings={p.warnings} error={error} />
        <BasicsSection value={basics} onChange={setBasics} />
        <CustomerSection
          proposal={p}
          customers={customers}
          contactId={contactId}
          onContactId={setContactId}
          onNewContact={setNewContactName}
          // Die Kunden lädt das Formular einmal; eine Änderung über den Stift kommt so ins Feld, ohne die Eingaben zu verlieren
          onContactSaved={(saved) => setCustomers((list) => replaceContactChoice(list, saved, "kunde"))}
        />
        <TaxSection
          treatment={treatment}
          onTreatment={(value) => {
            setTreatment(value);
            if (fixedRate(value) === 0) setRows(nurNetto);
            // Wie im Rechnungseditor: Eine neue Behandlung braucht eine erneute Bestätigung des Leistungsorts
            setForeignPlace(null);
            if (value === "nicht_steuerbar") setAssetDisposal(false);
          }}
          foreignPlace={foreignPlace}
          onForeignPlace={setForeignPlace}
          assetDisposal={assetDisposal}
          onAssetDisposal={setAssetDisposal}
          kleinunternehmer={read.kleinunternehmer}
          kleinunternehmerAmLeistungstag={kuAmLeistungstag(read, basics)}
          exemptionReason={exemptionReason}
          onExemptionReason={setExemptionReason}
          rows={rows}
          onRows={setRows}
        />
        <ForeignInvoiceReferences value={referenzen} onChange={setReferenzen} />
        <div className="actions form-footer">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Übernehmen
          </button>
        </div>
      </form>
      {/* Neben dem Formular, nicht darin: Das Formular im Dialog schickte sonst auch dieses ab */}
      <NewContactDialog
        rolle="kunde"
        name={newContactName}
        onSaved={(saved) => {
          setCustomers((list) => [...list.filter((c) => c.id !== saved.id), savedAsChoice(saved)]);
          setContactId(saved.id);
        }}
        onPickExisting={setContactId}
        onClose={() => setNewContactName(null)}
      />
      {pending && (
        <UmsatzgrenzeDialog
          warnung={pending.warning}
          action="übernehmen"
          onClose={() => setPending(null)}
          onConfirm={() => void adopt({ ...pending.payload, bestaetigt: pending.warning })}
        >
          <p>Bei Abbruch wird nichts übernommen.</p>
        </UmsatzgrenzeDialog>
      )}
    </>
  );
}

/** Hinweise aus dem Lesen der Datei und der Fehler beim Übernehmen über dem Formular */
function FormMessages({ warnings, error }: { warnings: readonly string[]; error: string | null }) {
  if (warnings.length === 0 && !error) return null;
  return (
    <div className="form-section">
      {warnings.map((w) => (
        <div key={w} className="banner banner-warn" role="status">
          {w}
        </div>
      ))}
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** Kunde wählen oder anlegen; der Dialog „Neuer Kunde“ steht neben dem Formular (siehe ForeignInvoiceForm) */
function CustomerSection({
  proposal,
  customers,
  contactId,
  onContactId,
  onNewContact,
  onContactSaved,
}: {
  proposal: Read["proposal"];
  customers: Read["customers"];
  contactId: string;
  onContactId: (id: string) => void;
  /** Öffnet den Dialog mit diesem Namen als Vorgabe */
  onNewContact: (name: string) => void;
  onContactSaved: (saved: SavedContact) => void;
}) {
  return (
    <section className="form-section" aria-labelledby="fremdrechnung-kunde">
      <h2 id="fremdrechnung-kunde">Kunde</h2>
      <Field
        label="Kunde"
        hint={proposal.buyerName && !proposal.contactId ? `Auf der Rechnung: ${proposal.buyerName}. Dazu gibt es keinen eindeutigen Kontakt.` : undefined}
      >
        {(control) => (
          <ContactCombobox
            {...control}
            rolle="kunde"
            contacts={customers}
            contactId={contactId}
            required
            onChoose={onContactId}
            onCreate={(name) => onNewContact(name || proposal.buyerName || "")}
            onContactSaved={onContactSaved}
          />
        )}
      </Field>
      <div className="actions">
        <button type="button" className="btn btn-sm" onClick={() => onNewContact(proposal.buyerName ?? "")}>
          Neuen Kunden anlegen
        </button>
      </div>
    </section>
  );
}

type Basics = { number: string; issueDate: string; dueDate: string; serviceFrom: string; serviceTo: string };

function BasicsSection({ value, onChange }: { value: Basics; onChange: (value: Basics) => void }) {
  const set = (patch: Partial<Basics>) => onChange({ ...value, ...patch });
  return (
    <section className="form-section" aria-labelledby="fremdrechnung-basis">
      <h2 id="fremdrechnung-basis">Rechnung</h2>
      <div className="form-grid">
        <Field label="Rechnungsnummer">
          {(control) => <input {...control} value={value.number} onChange={(e) => set({ number: e.target.value })} required />}
        </Field>
        <Field label="Rechnungsdatum">
          {(control) => <DatumFeld {...control} value={value.issueDate} onChange={(wert) => set({ issueDate: wert })} required />}
        </Field>
        <Field label="Fällig am">{(control) => <DatumFeld {...control} value={value.dueDate} onChange={(wert) => set({ dueDate: wert })} required />}</Field>
        <Field
          label="Leistung von"
          hint="Nur wenn die Leistung in einem anderen Monat liegt als das Rechnungsdatum: Bei Soll-Versteuerung zählt der Monat der Leistung"
        >
          {(control) => <DatumFeld {...control} value={value.serviceFrom} onChange={(wert) => set({ serviceFrom: wert })} />}
        </Field>
        <Field label="Leistung bis">{(control) => <DatumFeld {...control} value={value.serviceTo} onChange={(wert) => set({ serviceTo: wert })} />}</Field>
      </div>
    </section>
  );
}
