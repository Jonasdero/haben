import {
  amountError,
  belegartWorte,
  fixedRate,
  formatEuro,
  kleinunternehmerNachWechsel,
  kleinunternehmerRegelnGelten,
  type OutgoingTaxDetails,
  parseEuro,
  type TaxTreatment,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { UmsatzgrenzeBestaetigung } from "../lib/kleinunternehmer.ts";
import { euFrage } from "../lib/eu-kunde.ts";
import { fehlerFelder } from "../lib/format.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { adoptForeignInvoiceFn, type readForeignInvoice } from "../server/functions/fremdrechnung.ts";
import { EMPTY_DETAILS } from "./OutgoingTaxFields.tsx";
import { replaceContactChoice, savedAsChoice } from "./ContactCombobox.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { ForeignBookingPreview } from "./ForeignBookingPreview.tsx";
import { ForeignInvoiceCostCenters, type ForeignCostCenters, kostenstellenText } from "./ForeignInvoiceCostCenters.tsx";
import { CustomerSection, FormMessages, KUNDE_FEHLT, UebernahmeRueckfrage, FormFooter } from "./ForeignInvoiceParts.tsx";
import { ForeignInvoiceReferences, type ForeignReferences } from "./ForeignInvoiceReferences.tsx";
import { FOREIGN, nurNetto, startZeilen, TaxSection, type TaxRow } from "./ForeignInvoiceTax.tsx";
import { NewContactDialog } from "./NewContactDialog.tsx";
import { UmsatzgrenzeDialog } from "./UmsatzgrenzeDialog.tsx";

type Read = Awaited<ReturnType<typeof readForeignInvoice>>;

/** Absenden an den Server; meldet er die Umsatzgrenze, wartet die Rechnung auf die Bestätigung (`pending`). `wort`: ihre Belegart in der Meldung */
function useAdopt(file: File, wort: string, postfach?: string, onAdopted?: () => void) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** „Der Kunde fehlt.“ vom Server: Es steht am Feld statt über dem Formular */
  const [kundeFehler, setKundeFehler] = useState<string | null>(null);
  const [pending, setPending] = useState<{ payload: object; warning: UmsatzgrenzeBestaetigung } | null>(null);

  async function adopt(payload: object) {
    const form = new FormData();
    form.set("file", file);
    form.set("rechnung", JSON.stringify(payload));
    if (postfach) form.set("postfach", postfach);
    setBusy(true);
    setError(null);
    setKundeFehler(null);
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
      const message = e instanceof Error ? e.message : `Die ${wort} konnte nicht übernommen werden.`;
      (fehlerFelder(e).includes("contactId") ? setKundeFehler : setError)(message);
      setBusy(false);
    }
  }
  return { error, setError, busy, kundeFehler, setKundeFehler, pending, setPending, adopt };
}

/** Nach einem Wechsel (#2014, #2938): Fällt die eingetragene Leistung unter § 19? */
const kuAmLeistungstag = (read: Read, basics: Basics) =>
  kleinunternehmerNachWechsel(read.kleinunternehmerStand, {
    belegdatum: basics.issueDate,
    leistungVon: basics.serviceFrom || null,
    leistungBis: basics.serviceTo || null,
  });

/** Als Kleinunternehmer § 19, außer die Leistung stammt aus einem Jahr vor dem Wechsel (#2938): dann der Vorschlag aus der E-Rechnung */
const startBehandlung = (read: Read): TaxTreatment =>
  kleinunternehmerRegelnGelten(read.kleinunternehmer, kuAmLeistungstag(read, basicsOf(read.proposal))) ? "kleinunternehmer" : read.proposal.taxTreatment;

/** Nummer, Daten, Belegart und Leistungszeitraum aus dem Vorschlag, als Werte der Eingabefelder */
const basicsOf = (p: Read["proposal"]): Basics => ({
  number: p.number,
  issueDate: p.issueDate,
  dueDate: p.dueDate,
  serviceFrom: p.serviceFrom ?? "",
  serviceTo: p.serviceTo ?? "",
  art: p.art,
});

/** Netto und Steuer je Zeile in Cent; null, wenn ein Betrag fehlt, unlesbar oder negativ ist */
function centZeilen(rows: TaxRow[]): { rate: number; net: number; tax: number }[] | null {
  const taxes = rows.map((r) => ({ rate: Number(r.rate), net: parseEuro(r.net), tax: parseEuro(r.tax) }));
  if (taxes.some((t) => t.net === null || t.tax === null || t.net < 0 || t.tax < 0)) return null;
  return taxes.map((t) => ({ rate: t.rate, net: t.net!, tax: t.tax! }));
}

/**
 * Leistungsort nur bei einer Auslandsleistung (#1392), dazu der Verkauf aus dem Anlagevermögen (#2873) und die Antwort zum
 * Privatkunden im EU-Ausland (#3656); ohne alles null
 */
function steuerDetails({ treatment, foreignPlace, assetDisposal, euConsumer }: Omit<ReturnType<typeof useSteuer>, "rows">): OutgoingTaxDetails | null {
  const ort = FOREIGN.has(treatment) ? foreignPlace : null;
  return ort || assetDisposal || euConsumer ? { ...EMPTY_DETAILS, foreignPlace: ort, assetDisposal, ...(euConsumer ? { euConsumer } : {}) } : null;
}

/** Steuerbehandlung, Leistungsort und Beträge, als Eigenschaften von `TaxSection` */
function useSteuer(read: Read) {
  const p = read.proposal;
  const [treatment, setTreatment] = useState<TaxTreatment>(() => startBehandlung(read));
  const [exemptionReason, setExemptionReason] = useState("");
  /** Nur der Leistungsort einer Auslandsleistung; null = ungeklärt, nie aus der Kundenanschrift vorbelegt */
  const [foreignPlace, setForeignPlace] = useState<OutgoingTaxDetails["foreignPlace"]>(null);
  const [assetDisposal, setAssetDisposal] = useState(p.assetDisposal);
  const [euConsumer, setEuConsumer] = useState<OutgoingTaxDetails["euConsumer"]>(p.euConsumer);
  const [rows, setRows] = useState<TaxRow[]>(() => startZeilen(p.taxes, treatment));
  function onTreatment(value: TaxTreatment) {
    setTreatment(value);
    if (fixedRate(value) === 0) setRows(nurNetto);
    // Wie im Rechnungseditor: Eine neue Behandlung braucht eine erneute Bestätigung des Leistungsorts
    setForeignPlace(null);
    if (value === "nicht_steuerbar") setAssetDisposal(false);
  }
  return {
    treatment,
    onTreatment,
    foreignPlace,
    onForeignPlace: setForeignPlace,
    assetDisposal,
    onAssetDisposal: setAssetDisposal,
    euConsumer,
    onEuConsumer: setEuConsumer,
    exemptionReason,
    onExemptionReason: setExemptionReason,
    rows,
    onRows: setRows,
  };
}

type SteuerProps = { read: Read; basics: Basics; steuer: ReturnType<typeof useSteuer>; kunde: Read["customers"][number] | undefined };

/** Frage nach Privatkunde und Art der Leistung bei einem Kunden im EU-Ausland (#3656), als Eigenschaft von `TaxSection` */
function euKundeFrage({ read, basics, steuer, kunde }: SteuerProps) {
  // Eine Gutschrift stellt nur ein Unternehmen oder eine juristische Person aus (§ 14 Abs. 2 Satz 5 UStG)
  if (basics.art === "gutschrift") return undefined;
  const frage = euFrage({
    treatment: steuer.treatment,
    details: steuerDetails(steuer),
    kunde: kunde?.land ? { land: kunde.land, plz: kunde.plz, vatTerritory: kunde.vatTerritory } : null,
    kleinunternehmer: read.kleinunternehmer,
    kleinunternehmerAmLeistungstag: kuAmLeistungstag(read, basics),
  });
  return frage ? { land: frage.land, antwort: steuer.euConsumer, onAntwort: steuer.onEuConsumer } : undefined;
}

function Umsatzsteuer(props: SteuerProps) {
  const { read, basics, steuer } = props;
  return (
    <TaxSection
      {...steuer}
      art={basics.art}
      euKunde={euKundeFrage(props)}
      kleinunternehmer={read.kleinunternehmer}
      kleinunternehmerAmLeistungstag={kuAmLeistungstag(read, basics)}
    />
  );
}

type Taxes = NonNullable<ReturnType<typeof centZeilen>>;

/** Die Angaben aus den Eingaben, wie der Server sie beim Übernehmen und in der Vorschau erwartet */
function rechnungsPayload(basics: Basics, contactId: string, steuer: ReturnType<typeof useSteuer>, zuordnungen: object, taxes: Taxes) {
  return {
    number: basics.number,
    issueDate: basics.issueDate,
    dueDate: basics.dueDate || undefined,
    art: basics.art,
    contactId,
    taxTreatment: steuer.treatment,
    exemptionReason: steuer.exemptionReason,
    taxDetails: steuerDetails(steuer),
    serviceFrom: basics.serviceFrom || null,
    serviceTo: basics.serviceTo || null,
    taxes,
    ...zuordnungen,
  };
}

/** Bezüge zur Bestellung und zur Zahlung sowie die Kostenstellen, vorbelegt aus dem Vorschlag */
function useZuordnungen(p: Read["proposal"]) {
  const [referenzen, setReferenzen] = useState<ForeignReferences>({
    buyerOrderReference: p.buyerOrderReference,
    sellerOrderReference: p.sellerOrderReference,
    paymentReference: p.paymentReference,
  });
  const [kosten, setKosten] = useState<ForeignCostCenters>({ kost1Id: p.kost1Id, kost2Id: p.kost2Id });
  return { referenzen, setReferenzen, kosten, setKosten };
}

export function ForeignInvoiceForm({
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
  const [basics, setBasics] = useState<Basics>(() => basicsOf(p));
  const { art } = basics;
  const { wort } = belegartWorte(art);
  const { error, setError, busy, kundeFehler, setKundeFehler, pending, setPending, adopt } = useAdopt(file, wort, postfach, onAdopted);
  const [customers, setCustomers] = useState(read.customers);
  const [contactId, setContactId] = useState(p.contactId ?? "");
  /** Offener Dialog „Neuer Kunde“ mit dem vorgetragenen Namen; null = geschlossen */
  const [newContactName, setNewContactName] = useState<string | null>(null);
  const steuer = useSteuer(read);
  const { referenzen, setReferenzen, kosten, setKosten } = useZuordnungen(p);
  const zuordnung = kostenstellenText(read.kostenstellen, kosten);
  /** Änderungen an Kunden über den Stift, damit „So wird gebucht“ neu rechnet */
  const [kontaktStand, setKontaktStand] = useState(0);
  /** Was „Übernehmen“ schickt und woraus „So wird gebucht“ rechnet */
  const angaben = (taxes: Taxes) => rechnungsPayload(basics, contactId, steuer, { ...referenzen, ...kosten }, taxes);

  const pruefung = useSubmitCheck({ kunde: contactId ? null : KUNDE_FEHLT }, { feldregeln: true });
  /** Die geprüften Angaben, solange die Rückfrage offen ist */
  const [frage, setFrage] = useState<{ payload: object; gross: number } | null>(null);
  const kunde = customers.find((c) => c.id === contactId);

  /** Aus der Liste oder dem Dialog „Neuer Kunde“: Die Meldung des Servers gilt dem alten */
  function waehleKunde(id: string) {
    // Die Antwort zum Privatkunden gilt dem bisherigen Kunden; die der REST-API gilt dem Käufer, bis hier ein Kunde feststeht
    if (contactId && id !== contactId) steuer.onEuConsumer(undefined);
    setContactId(id);
    setKundeFehler(null);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    const taxes = centZeilen(steuer.rows);
    if (!taxes) {
      setError(amountError("Netto und Steuer als Betrag ab 0", 100_000));
      return;
    }
    setError(null);
    setFrage({ gross: taxes.reduce((sum, t) => sum + t.net + t.tax, 0), payload: angaben(taxes) });
  }

  const taxes = centZeilen(steuer.rows);

  return (
    <>
      <form ref={pruefung.form} noValidate onSubmit={submit} aria-label={`Angaben zur ${wort}`} style={{ display: "flex", flexDirection: "column" }}>
        <FormMessages warnings={p.warnings} error={error} />
        <BasicsSection value={basics} onChange={setBasics} />
        <CustomerSection
          art={art}
          proposal={p}
          customers={customers}
          contactId={contactId}
          error={pruefung.error("kunde")}
          vomServer={kundeFehler}
          onContactId={waehleKunde}
          onNewContact={setNewContactName}
          // Die Kunden lädt das Formular einmal; eine Änderung über den Stift kommt so ins Feld, ohne die Eingaben zu verlieren
          onContactSaved={(saved) => {
            setCustomers((list) => replaceContactChoice(list, saved, "kunde"));
            setKontaktStand((n) => n + 1);
          }}
        />
        <Umsatzsteuer read={read} basics={basics} steuer={steuer} kunde={kunde} />
        <ForeignInvoiceCostCenters art={art} kostenstellen={read.kostenstellen} value={kosten} onChange={setKosten} />
        <ForeignInvoiceReferences value={referenzen} onChange={setReferenzen} />
        <ForeignBookingPreview
          file={file}
          art="rechnung"
          angaben={taxes && angaben(taxes)}
          stand={kontaktStand}
          vorab={taxes ? undefined : "Trag Netto und Steuer je Satz ein, dann stehen hier die Buchungen."}
        />
        <FormFooter aktion={busy ? "Übernehme …" : "Übernehmen"} busy={busy} onClose={onClose} />
      </form>
      {/* Neben dem Formular, nicht darin: Das Formular im Dialog schickte sonst auch dieses ab */}
      <NewContactDialog
        rolle="kunde"
        name={newContactName}
        prefill={p.buyerContact ?? {}}
        onSaved={(saved) => {
          setCustomers((list) => [...list.filter((c) => c.id !== saved.id), savedAsChoice(saved)]);
          waehleKunde(saved.id);
        }}
        onPickExisting={waehleKunde}
        onClose={() => setNewContactName(null)}
      />
      <UebernahmeRueckfrage
        open={frage !== null}
        title={`${wort} ${basics.number} übernehmen?`}
        confirmLabel="Übernehmen"
        facts={[
          { label: "Nummer", value: basics.number },
          { label: "Kunde", value: kunde?.name ?? "" },
          ...(zuordnung ? [{ label: "Kostenstellen", value: zuordnung }] : []),
          { label: "Betrag", value: formatEuro(frage?.gross ?? 0), strong: true },
        ]}
        onConfirm={() => frage && void adopt(frage.payload)}
        onClose={() => setFrage(null)}
      />
      {pending && (
        <UmsatzgrenzeDialog
          warnung={pending.warning}
          action="übernehmen"
          art={art}
          onClose={() => setPending(null)}
          onConfirm={() => void adopt({ ...pending.payload, bestaetigt: pending.warning })}
        >
          <p>Bei Abbruch wird nichts übernommen.</p>
        </UmsatzgrenzeDialog>
      )}
    </>
  );
}

type Basics = { number: string; issueDate: string; dueDate: string; serviceFrom: string; serviceTo: string; art: "rechnung" | "gutschrift" };

function BasicsSection({ value, onChange }: { value: Basics; onChange: (value: Basics) => void }) {
  const set = (patch: Partial<Basics>) => onChange({ ...value, ...patch });
  const gutschrift = value.art === "gutschrift";
  const { wort, nummer, datum } = belegartWorte(value.art);
  const hintId = useId();
  return (
    <section className="form-section" aria-labelledby="fremdrechnung-basis">
      <h3 id="fremdrechnung-basis">{wort}</h3>
      <div className="checkbox-hinted">
        <label className="checkbox">
          {/* Kein Pflichtfeld: Die E-Rechnung vom Typ 389 setzt den Haken selbst */}
          <input
            type="checkbox"
            checked={gutschrift}
            aria-describedby={hintId}
            onChange={(event) => set({ art: event.target.checked ? "gutschrift" : "rechnung" })}
          />
          Der Kunde hat diese Rechnung ausgestellt (Gutschrift)
        </label>
        <span id={hintId} className="field-hint">
          Im Gutschriftverfahren stellt der Kunde die Rechnung in deinem Namen aus; für dich ist sie die Ausgangsrechnung (§ 14 Abs. 2 Satz 5 UStG).
        </span>
      </div>
      <div className="form-grid">
        <Field label={nummer}>{(control) => <input {...control} value={value.number} onChange={(e) => set({ number: e.target.value })} required />}</Field>
        <Field label={datum}>{(control) => <DatumFeld {...control} value={value.issueDate} onChange={(wert) => set({ issueDate: wert })} required />}</Field>
        <Field label="Fällig am" hint={gutschrift ? "Nur wenn die Gutschrift ein Zahlungsziel nennt; sonst leer lassen" : undefined}>
          {(control) => <DatumFeld {...control} value={value.dueDate} onChange={(wert) => set({ dueDate: wert })} required={!gutschrift} />}
        </Field>
        <Field
          label="Leistung von"
          hint={`Bei Zahlung vor der Leistung immer eintragen. Bei Soll-Versteuerung auch, wenn Leistung und ${wort} in verschiedene Monate fallen.`}
        >
          {(control) => <DatumFeld {...control} value={value.serviceFrom} onChange={(wert) => set({ serviceFrom: wert })} />}
        </Field>
        <Field label="Leistung bis">{(control) => <DatumFeld {...control} value={value.serviceTo} onChange={(wert) => set({ serviceTo: wert })} />}</Field>
      </div>
    </section>
  );
}
