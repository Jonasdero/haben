import { gueltigesZahlungsziel } from "../lib/invoice.ts";
import {
  amountError,
  type Allocation,
  dauerbelegSummen,
  KLEINBETRAG_GRENZE,
  KLEINBETRAG_HINWEIS,
  parseEuro,
  type Cents,
  type Recurrence,
  type Rechtsform,
} from "@haben/core";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { savedAsChoice, type ContactChoice } from "./ContactCombobox.tsx";
import { DauerbelegVorschau } from "./DauerbelegVorschau.tsx";
import { NewContactDialog } from "./NewContactDialog.tsx";
import {
  aendereBetragszeile,
  betragszeileAus,
  betragszeileAusVorlage,
  bruttoLesbar,
  kleinbetraegeAus,
  steuerausweisUmschalten,
  type Betragszeile,
} from "../lib/betragszeile.ts";
import {
  aendereVorlagenZeile,
  anteilMitFlaeche,
  dauerbelegPlatzhalter,
  flaechenBetraege,
  formularBetraege,
  nullNebenBetrag,
  satzSchonDarueber,
  satzVergeben,
  zeilenAusVorlage,
  zeilenKategorie,
} from "../lib/dauerbeleg.ts";
import { flaecheZeileFehler } from "../lib/flaeche.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { DauerbelegAllgemein, DauerbelegBetraege, type DauerbelegState, DauerbelegTermine, RATES, type Rate } from "./DauerbelegTeile.tsx";
import { DauerbelegDokument, type SteuerNachweis } from "./DauerbelegDokument.tsx";

export interface DauerbelegValues {
  name: string;
  supplierName: string;
  supplierUstId: string;
  supplierContactId: string | null;
  reference: string;
  category: string;
  payment: "bank" | "privat" | "kasse";
  /** Positionen der Vorlage (#1975): Kategorie, Beschreibung, Schlüssel und an einer Entnahme der Verweis auf ihre Zeile */
  amounts: {
    taxRate: Rate;
    net: number;
    tax: number;
    category?: string | null;
    description?: string;
    key?: string;
    parentKey?: string | null;
    /** Nur an einer Entnahme: die Fläche, aus der ihr Betrag entsteht (#2812) */
    allocation?: Allocation | null;
  }[];
  taxShown: boolean;
  /** Kleinbetragsrechnung: Endbetrag mit Steuersatz bis 250 € je Termin (§ 33 UStDV, #1101) */
  kleinbetrag: boolean;
  note: string;
  recurrence: Recurrence;
  nextDate: string;
  endDate: string | null;
  dueDays: number;
}

let nextKey = 1;

/**
 * Formular für einen Dauerbeleg: Lieferant, Kategorie, Beträge je Steuersatz, Intervall und Vertrag. Beim Anlegen ist der
 * Vertrag Pflicht, beim Ändern ersetzt eine neue Datei ihn nur für künftige Belege.
 */
export function DauerbelegForm({
  initial,
  suppliers,
  categories,
  kleinunternehmer,
  rechtsform,
  isNew,
  withoutFile = false,
  busy,
  submitLabel,
  onSubmit,
  onDirtyChange,
}: {
  initial: DauerbelegValues;
  suppliers: ContactChoice[];
  categories: { value: string; label: string }[];
  kleinunternehmer: boolean;
  rechtsform: Rechtsform;
  isNew: boolean;
  /** Übernommene Vorlage ohne Datei: Die Datei ist vor dem Fortsetzen nötig */
  withoutFile?: boolean;
  busy: boolean;
  submitLabel: string;
  onSubmit: (values: DauerbelegValues, file: File | null) => void;
  /** Meldet ungespeicherte Änderungen an die Seite; nach dem Neuaufbau mit dem gespeicherten Stand wieder false */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [v, setV] = useState<DauerbelegState>(() => dauerbelegState(initial));
  const set = (patch: Partial<DauerbelegState>) => setV((prev) => ({ ...prev, ...patch }));
  /** Getippter Name, wenn der Dialog für einen neuen Lieferanten offen ist; null = geschlossen */
  const [newSupplierName, setNewSupplierName] = useState<string | null>(null);
  const { nachweis, amounts, setAmounts, chooseNachweis, updateAmount, addRate, addFlaeche } = useBetraege(initial);
  const fileRef = useRef<HTMLInputElement>(null);
  // Ob eine Datei gewählt ist, für die Prüfung beim Speichern; die Datei selbst liest submit aus fileRef
  const [hasFile, setHasFile] = useState(false);
  // Ein ungültig getipptes Datum lässt den letzten gültigen Termin stehen; seine Werte gehören dann nicht ins Menü
  const [terminUngueltig, setTerminUngueltig] = useState(false);
  const platzhalter = dauerbelegPlatzhalter(terminUngueltig ? "" : v.nextDate);
  const pickSupplier = (supplier: ContactChoice | null) =>
    set(supplier ? { supplierContactId: supplier.id, supplierName: supplier.name, supplierUstId: supplier.ustId } : { supplierContactId: null });

  const klein = nachweis === "kleinbetrag" ? kleinbetraegeAus(amounts) : [];
  const parsed = amounts.map((a, i) => betragAus(a, nachweis, klein[i]));
  // Eine Fläche an der Entnahme teilt ihren Betrag (#2812): die Entnahme folgt dem Satz, die Position behält den Rest
  const sums = dauerbelegSummen(flaechenBetraege(parsed, amounts).betraege);
  const ungueltig = parsed.some((a, i) => amounts[i]!.flaeche === undefined && !a.valid);
  const { form, error, check } = useSubmitCheck(dauerbelegErrors(v, amounts, nachweis, ungueltig, sums.gross, isNew && !hasFile, initial.category));
  // Nach einem Fehler beim Speichern steht der Fokus wieder im gesperrten Feld
  useFokusNachSperre(busy);
  // Ob die Steuer von Hand kam und welcher Betrag zuletzt eingegeben wurde, speichert Haben nicht: Zurückgetippt ist nichts offen
  const betraege = amounts.map(({ key: _key, taxTouched: _taxTouched, basis: _basis, ...a }) => a);
  useAenderungenMelden({ v, nachweis, betraege }, hasFile, onDirtyChange);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    const values: DauerbelegValues = {
      ...v,
      name: v.name.trim(),
      supplierName: v.supplierName.trim(),
      supplierUstId: v.supplierUstId.trim(),
      reference: v.reference.trim(),
      // Jede Zeile trägt ihre Kategorie und ist damit eine Position (#1975). Wechselt die Kategorie, ziehen die Zeilen mit,
      // die bisher nur die Kategorie der Vorlage trugen; eine eigene Position (etwa die Entnahme) bleibt. Eine Fläche teilt
      // ihre Position und schreibt die Entnahme als eigene Zeile (#2812).
      amounts: formularBetraege(parsed, amounts, { gewaehlt: v.category, geladen: initial.category }),
      taxShown: nachweis === "ausweis",
      kleinbetrag: nachweis === "kleinbetrag",
      endDate: v.endDate || null,
      dueDays: Number(v.dueDays),
    };
    onSubmit(values, fileRef.current?.files?.[0] ?? null);
  }

  return (
    <>
      <form ref={form} className="card form-card" onSubmit={submit} aria-label="Dauerbeleg" noValidate>
        {/* Gesperrt, solange gespeichert oder pausiert wird: Danach baut die Seite das Formular mit dem neuen `updatedAt` im
            `key` neu auf, und was man bis dahin tippt, ginge verloren (#1793) */}
        <fieldset className="fieldset-plain" disabled={busy}>
          <DauerbelegAllgemein
            v={v}
            platzhalter={platzhalter}
            set={set}
            error={error}
            suppliers={suppliers}
            categories={categories}
            rechtsform={rechtsform}
            pickSupplier={pickSupplier}
            onCreateSupplier={setNewSupplierName}
          />
          <DauerbelegTermine v={v} set={set} error={error} isNew={isNew} onTerminUngueltig={setTerminUngueltig} />
          <DauerbelegDokument
            error={error}
            isNew={isNew}
            withoutFile={withoutFile}
            fileRef={fileRef}
            setHasFile={setHasFile}
            nachweis={nachweis}
            chooseNachweis={chooseNachweis}
            kleinunternehmer={kleinunternehmer}
          />
          <DauerbelegBetraege
            v={v}
            platzhalter={platzhalter}
            set={set}
            error={error}
            categories={categories}
            geladen={initial.category}
            amounts={amounts}
            parsed={parsed}
            nachweis={nachweis}
            sums={sums}
            updateAmount={updateAmount}
            removeAmount={(key) =>
              // Mit der Position geht ihre Unterzeile mit; ein Verweis ins Leere wäre keine Fläche mehr (#2812)
              setAmounts((prev) => {
                const weg = prev.find((x) => x.key === key);
                return prev.filter((x) => x.key !== key && (weg?.zeilenKey === undefined || x.parentKey !== weg.zeilenKey));
              })
            }
            addRate={addRate}
            addFlaeche={addFlaeche}
          />
          <DauerbelegVorschau v={v} gross={sums.gross} />
        </fieldset>
        <div className="actions form-footer">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {submitLabel}
          </button>
        </div>
      </form>
      <NewContactDialog
        rolle="lieferant"
        name={newSupplierName}
        prefill={{ name: v.supplierName, ...(v.supplierUstId ? { ustId: v.supplierUstId } : {}) }}
        onSaved={(saved) => pickSupplier(savedAsChoice(saved))}
        onPickExisting={(id) => pickSupplier(suppliers.find((c) => c.id === id) ?? null)}
        onClose={() => setNewSupplierName(null)}
      />
    </>
  );
}

/** Ungespeichert ist, was vom Stand beim Aufbau abweicht, und eine gewählte Datei; zurückgetippt ist nichts mehr offen */
function useAenderungenMelden(stand: unknown, hasFile: boolean, onDirtyChange?: (dirty: boolean) => void) {
  const jetzt = JSON.stringify(stand);
  const [anfang] = useState(jetzt);
  const dirty = hasFile || jetzt !== anfang;
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
}

function dauerbelegState({ amounts: _amounts, taxShown: _taxShown, kleinbetrag: _kleinbetrag, ...values }: DauerbelegValues): DauerbelegState {
  return { ...values, endDate: values.endDate ?? "", dueDays: String(values.dueDays) };
}

/**
 * Fehler je Feld für die Prüfung beim Speichern; null, wo alles stimmt. `geladen` ist die Kategorie, mit der die Vorlage
 * geladen wurde: Eine Fläche gilt nur an einer Position, deren gespeicherte Kategorie Miete oder häusliches Arbeitszimmer ist (#2875).
 */
export function dauerbelegErrors(
  v: DauerbelegState,
  amounts: Betragszeile[],
  nachweis: SteuerNachweis,
  ungueltig: boolean,
  gross: number,
  fileMissing: boolean,
  geladen: string,
): Record<string, string | null> {
  const BETRAG = amountError("den Betrag", 85_000);
  const taxShown = nachweis === "ausweis";
  const nurBrutto = nachweis === "kleinbetrag";
  const kein = (text: string) => parseEuro(text) === null || parseEuro(text)! < 0;
  const vorlage = { gewaehlt: v.category, geladen };
  /**
   * Kategorie, nach der eine Unterzeile an ihrer Position hängt: ohne eigene die der Vorlage, und eine Zeile mit der geladenen
   * folgt einem Wechsel (#2875). Dieselbe Regel wie beim Speichern (`zeilenKategorie`), sonst stünde der Fehler erst nach dem
   * Speichern und an der ausgeblendeten Entnahme.
   */
  const kategorieVon = (zeile: Betragszeile) => {
    const ausgang = zeile.parentKey ? amounts.find((z) => z.zeilenKey === zeile.parentKey) : undefined;
    return ausgang ? zeilenKategorie(ausgang.category, vorlage) : v.category;
  };
  return {
    ...Object.fromEntries(
      amounts.flatMap((a, i) => [
        // Eine Entnahme mit Fläche trägt ihre Beträge aus der Fläche (#2812), sie hat keine eigenen Betragsfelder
        ...(a.flaeche
          ? [[`flaeche-${a.key}`, flaecheZeileFehler(kategorieVon(a), a.flaeche)]]
          : [
              [`netto-${a.key}`, !nurBrutto && kein(a.net) ? BETRAG : null],
              [`steuer-${a.key}`, taxShown && kein(a.tax) ? BETRAG : null],
              // Ein vertipptes Brutto lässt die vorigen Beträge stehen; gespeichert würde dann etwas anderes als eingegeben
              [`brutto-${a.key}`, (taxShown && !bruttoLesbar(a)) || (nurBrutto && kein(a.gross)) ? BETRAG : null],
            ]),
        [`satz-${a.key}`, satzSchonDarueber(amounts, i, vorlage) ? "Diesen Satz gibt es schon in einer Zeile darüber." : null],
      ]),
    ),
    summe: ungueltig ? null : gross <= 0 ? "Der Betrag je Termin muss über 0 liegen." : nurBrutto && gross > KLEINBETRAG_GRENZE ? KLEINBETRAG_HINWEIS : null,
    name: v.name.trim() === "" ? "Trag eine Bezeichnung ein, etwa Büromiete Hafenstraße." : null,
    supplier: v.supplierName.trim() === "" ? "Trag den Lieferanten ein." : null,
    category: v.category === "" ? "Wähle die Kategorie." : null,
    nextDate: v.nextDate ? null : "Wähle den Tag des ersten Belegs.",
    endDate: v.endDate && v.endDate < v.nextDate ? "Wähle einen Tag ab dem ersten Beleg." : null,
    due: gueltigesZahlungsziel(v.dueDays) ? null : "Trag ganze Tage von 0 bis 120 ein.",
    file: fileMissing ? "Wähle den Vertrag oder die Dauerrechnung." : null,
  };
}

/**
 * Betrag einer Zeile in Cent. Mit Steuerausweis Netto und Steuer wie eingegeben, ohne Steuer nur das Netto. Bei der
 * Kleinbetragsrechnung zählt nur der Endbetrag: Haben teilt ihn auf wie am Beleg (`kleinbetraegeAus`, § 35 Abs. 1 UStDV),
 * so wie es der Server nachrechnet.
 */
function betragAus(zeile: Betragszeile, nachweis: SteuerNachweis, betrag: { net: Cents; tax: Cents } | null | undefined) {
  // Die Zeilen teilen Betragszeile mit dem Beleg, der auch einen eigenen Satz kennt (#696); eine Vorlage wählt nur aus RATES
  const a = { ...zeile, taxRate: zeile.taxRate as Rate };
  if (nachweis === "kleinbetrag") {
    return betrag ? { taxRate: a.taxRate, ...betrag, valid: true } : { taxRate: a.taxRate, net: 0, tax: 0, valid: false };
  }
  const net = parseEuro(a.net);
  const tax = nachweis === "ausweis" ? parseEuro(a.tax) : 0;
  return { taxRate: a.taxRate, net: net ?? 0, tax: tax ?? 0, valid: net !== null && net >= 0 && tax !== null && tax >= 0 };
}

/**
 * Beträge je Satz und was das Dokument zur Steuer sagt. Bei der Kleinbetragsrechnung ist der Endbetrag die einzige Eingabe:
 * Ein anderer Satz teilt ihn neu auf, statt die Steuer aus dem verborgenen Netto zu rechnen (10,00 € + 1,90 € folgt auch aus
 * dem Netto, Review #1996); beim Wechsel bleibt der bisher sichtbare Betrag der Endbetrag.
 */
function useBetraege(initial: DauerbelegValues) {
  const [nachweis, setNachweis] = useState<SteuerNachweis>(initial.taxShown ? "ausweis" : initial.kleinbetrag ? "kleinbetrag" : "keine");
  const [amounts, setAmounts] = useState<Betragszeile[]>(() => {
    // Eine Entnahme nach Fläche kommt mit ihrer Position als eine Zeile ins Formular (#2812): Die Fläche teilt den ganzen
    // Betrag, den dann die Position trägt; erst das Speichern spaltet die Entnahme wieder ab.
    const geladen = zeilenAusVorlage(initial.amounts);
    return geladen.map((a, i) => {
      const zeile = betragszeileAusVorlage(nextKey++, a, initial.taxShown || initial.kleinbetrag, nullNebenBetrag(geladen, i));
      // Jede Zeile braucht ihren Schlüssel, damit eine Entnahme auf ihre Ausgangsposition verweisen kann (#2812)
      const mitSchluessel = { ...zeile, zeilenKey: zeile.zeilenKey ?? crypto.randomUUID() };
      return initial.kleinbetrag ? { ...mitSchluessel, basis: "gross" as const } : mitSchluessel;
    });
  });

  // Selbst geschuldete Steuer (§ 13b) gibt es am Dauerbeleg nicht; eine Entnahme nach Fläche folgt dem Satz ihrer Position
  function updateAmount(key: number, patch: Partial<Omit<Betragszeile, "key">>) {
    setAmounts((prev) => aendereVorlagenZeile(prev, key, patch));
  }

  function chooseNachweis(neu: SteuerNachweis) {
    const bisher = nachweis;
    setNachweis(neu);
    setAmounts((prev) => {
      const umgeschaltet = steuerausweisUmschalten(prev, neu !== "keine");
      if (neu !== "kleinbetrag") return umgeschaltet;
      // Ohne Steuer war das Netto sichtbar, mit Steuerausweis das Brutto
      return umgeschaltet.map((zeile, i) => aendereBetragszeile(zeile, { gross: bisher === "keine" ? prev[i]!.net : prev[i]!.gross }, false));
    });
  }

  function addRate(kategorie: string) {
    // Der neue Satz muss in die Kategorie der Vorlage passen: Dort landet die neue Zeile (#2816)
    const rate = RATES.find((r) => !satzVergeben(amounts, { gewaehlt: kategorie, geladen: initial.category }, r));
    if (rate !== undefined) setAmounts((prev) => [...prev, { ...betragszeileAus(nextKey++, rate, 0, 0, true, false), zeilenKey: crypto.randomUUID() }]);
  }

  /**
   * Eine Entnahme nach Fläche unter der Position (#2812): Ihre Beträge entstehen beim Speichern aus der Fläche. Steht darunter
   * schon eine Entnahme (Privatanteil nach Prozent aus #1975), wird sie zur Zeile nach Fläche, statt eine zweite anzulegen.
   */
  function addFlaeche(key: number) {
    setAmounts((prev) => anteilMitFlaeche(prev, key, nextKey++));
  }

  return { nachweis, amounts, setAmounts, chooseNachweis, updateAmount, addRate, addFlaeche };
}
