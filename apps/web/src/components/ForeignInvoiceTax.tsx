import {
  type Belegart,
  belegartWorte,
  fixedRate,
  formatDecimal,
  kleinunternehmerRegelnGelten,
  type OutgoingTaxDetails,
  parseEuro,
  TAX_TREATMENTS,
  type TaxTreatment,
} from "@haben/core";
import { EuKundeFields } from "./EuKundeFields.tsx";
import { Field } from "./Field.tsx";
import { ForeignTaxFields } from "./ForeignTaxFields.tsx";
import { AssetDisposalField, EMPTY_DETAILS } from "./OutgoingTaxFields.tsx";
import { treatmentHint } from "./treatment-hint.ts";

/**
 * Steuer der übernommenen Fremdrechnung (#660): Behandlung, Leistungsort im Ausland (#1392), Verkauf aus dem Anlagevermögen
 * (#2873), Privatkunde im EU-Ausland (#3656), Netto und Steuer je Satz
 */

export type TaxRow = { rate: string; net: string; tax: string };

const RATES = [
  { value: "1900", label: "19 %" },
  { value: "700", label: "7 %" },
  { value: "0", label: "0 %" },
];

/** Behandlungen mit tatsächlichem Leistungsort im Ausland (§ 3a UStG); nur für sie fragt das Formular ihn ab */
export const FOREIGN = new Set<TaxTreatment>(["reverse_charge", "drittland", "eu_sonstige"]);

/**
 * Behandlungen, die die Übernahme annimmt: Ein Kleinunternehmer übernimmt Rechnungen nach § 19 UStG und Auslandsleistungen mit
 * bestätigtem Leistungsort (wie im Editor), alle anderen nicht § 19. Die eigenen Befreiungen von Kleinunternehmern brauchen eine
 * strukturierte Vorschrift, die das Formular nicht abfragt; der Server lehnt sie ab, also werden sie nicht angeboten. Nach dem
 * Wechsel zur Regelbesteuerung steht § 19 da, wenn die Leistung in die Kleinunternehmerzeit fällt (#2014), und bleibt sichtbar,
 * solange er gewählt ist: Passt das Datum nicht mehr, nennt der Hinweis den Grund, statt dass die Auswahl still springt. Nach dem
 * Wechsel zum Kleinunternehmer gilt für eine Leistung aus einem Jahr davor dieselbe Auswahl wie ohne § 19 (#2938).
 */
export function offeredTreatments(kleinunternehmer: boolean, amLeistungstag?: boolean, gewaehlt?: TaxTreatment): TaxTreatment[] {
  const all = Object.keys(TAX_TREATMENTS) as TaxTreatment[];
  return kleinunternehmerRegelnGelten(kleinunternehmer, amLeistungstag)
    ? all.filter((key) => key === "kleinunternehmer" || key === "nicht_steuerbar" || FOREIGN.has(key))
    : all.filter((key) => key !== "kleinunternehmer" || amLeistungstag === true || gewaehlt === "kleinunternehmer");
}

/**
 * Ohne deutsche Umsatzsteuer stehen alle Positionen auf 0 % (`treatmentIssues`), also gibt es nur eine Zeile ohne Steuer (#1880).
 * Mehrere Zeilen werden zum Nettobetrag zusammengerechnet; eine einzelne behält die Eingabe, wie sie ist. Ist ein Betrag
 * unlesbar, bleibt er stehen, damit das Absenden ihn meldet, statt dass er still aus der Summe fällt.
 */
export function nurNetto(rows: TaxRow[]): TaxRow[] {
  const filled = rows.map((r) => r.net.trim()).filter((net) => net !== "");
  const unreadable = filled.find((net) => parseEuro(net) === null);
  const net = rows.length === 1 ? rows[0]!.net : (unreadable ?? (filled.length > 0 ? formatDecimal(filled.reduce((sum, n) => sum + parseEuro(n)!, 0)) : ""));
  return [{ rate: "0", net, tax: "0,00" }];
}

/**
 * Zeilen beim Öffnen: aus der E-Rechnung so, wie sie gelesen wurden (ein Satz über 0 % bei einer Sonderbehandlung bleibt
 * sichtbar und wird beim Übernehmen abgelehnt), ohne E-Rechnung eine leere Zeile, regulär zu 19 %, sonst zu 0 %.
 */
export function startZeilen(taxes: { rate: number; net: number; tax: number }[], treatment: TaxTreatment): TaxRow[] {
  if (taxes.length > 0) return taxes.map((t) => ({ rate: String(t.rate), net: formatDecimal(t.net), tax: formatDecimal(t.tax) }));
  return fixedRate(treatment) === 0 ? nurNetto([{ rate: "1900", net: "", tax: "" }]) : [{ rate: "1900", net: "", tax: "" }];
}

/** Nur der Nettobetrag, wenn ohne deutsche Umsatzsteuer eine Zeile zu 0 % bleibt; sonst Satz, Netto und Steuer je Zeile */
const nurNettoFeld = (treatment: TaxTreatment, rows: TaxRow[]) => fixedRate(treatment) === 0 && rows.length === 1 && rows[0]!.rate === "0";

export function TaxSection({
  art,
  treatment,
  onTreatment,
  kleinunternehmer,
  kleinunternehmerAmLeistungstag,
  exemptionReason,
  onExemptionReason,
  foreignPlace,
  onForeignPlace,
  assetDisposal,
  onAssetDisposal,
  euKunde,
  rows,
  onRows,
}: {
  /** Wie der Beleg in den Hinweisen heißt */
  art?: Belegart;
  treatment: TaxTreatment;
  kleinunternehmer: boolean;
  /** Nach einem Wechsel: Fällt die Leistung unter § 19 (#2014, #2938)? Ohne Datum undefined */
  kleinunternehmerAmLeistungstag?: boolean | undefined;
  onTreatment: (treatment: TaxTreatment) => void;
  foreignPlace: OutgoingTaxDetails["foreignPlace"];
  onForeignPlace: (place: OutgoingTaxDetails["foreignPlace"]) => void;
  assetDisposal: boolean;
  onAssetDisposal: (assetDisposal: boolean) => void;
  /** Kunde im EU-Ausland: Frage nach Privatkunde und Art der Leistung (euFrage); sonst undefined */
  euKunde?: { land: string; antwort: OutgoingTaxDetails["euConsumer"]; onAntwort: (antwort: OutgoingTaxDetails["euConsumer"]) => void } | undefined;
  exemptionReason: string;
  onExemptionReason: (reason: string) => void;
  rows: TaxRow[];
  onRows: (rows: TaxRow[]) => void;
}) {
  const { wort, mehrzahl, betrag } = belegartWorte(art);
  return (
    <section className="form-section" aria-labelledby="fremdrechnung-steuer">
      <h3 id="fremdrechnung-steuer">Steuer</h3>
      <Field
        label="Steuerbehandlung"
        hint={
          kleinunternehmerRegelnGelten(kleinunternehmer, kleinunternehmerAmLeistungstag) && treatment === "kleinunternehmer"
            ? `Als Kleinunternehmer übernimmt Haben hier ${mehrzahl} nach § 19 UStG und Auslandsleistungen mit geklärtem Leistungsort.`
            : treatmentHint(treatment, kleinunternehmer, kleinunternehmerAmLeistungstag, art)
        }
        announceHint
      >
        {(control) => (
          <select {...control} value={treatment} onChange={(e) => onTreatment(e.target.value as TaxTreatment)}>
            {offeredTreatments(kleinunternehmer, kleinunternehmerAmLeistungstag, treatment).map((key) => (
              <option key={key} value={key}>
                {TAX_TREATMENTS[key].kurz}
              </option>
            ))}
          </select>
        )}
      </Field>
      {(treatment === "steuerfrei" || treatment === "steuerfrei_vorsteuer" || treatment === "kleinunternehmer") && (
        <Field label="Befreiungsvorschrift" hint={`Wie auf der ${wort}, etwa „Steuerfrei nach § 4 Nr. 14 UStG“`}>
          {(control) => (
            <input
              {...control}
              value={exemptionReason}
              onChange={(e) => onExemptionReason(e.target.value)}
              required={treatment === "steuerfrei" || treatment === "steuerfrei_vorsteuer"}
            />
          )}
        </Field>
      )}
      {FOREIGN.has(treatment) && (
        <ForeignTaxFields
          values={{ ...EMPTY_DETAILS, foreignPlace }}
          disabled={false}
          update={(patch) => onForeignPlace(patch.foreignPlace ?? null)}
          treatment={treatment}
          kleinunternehmer={kleinunternehmerRegelnGelten(kleinunternehmer, kleinunternehmerAmLeistungstag)}
        />
      )}
      {euKunde && (
        <EuKundeFields
          land={euKunde.land}
          treatment={treatment}
          abschluss="Übernehmen"
          values={{ ...EMPTY_DETAILS, foreignPlace, euConsumer: euKunde.antwort }}
          disabled={false}
          update={(patch) => euKunde.onAntwort(patch.euConsumer)}
        />
      )}
      <AssetDisposalField values={{ ...EMPTY_DETAILS, assetDisposal }} disabled={false} update={(patch) => onAssetDisposal(patch.assetDisposal ?? false)} />
      {!nurNettoFeld(treatment, rows) ? (
        <>
          <TaxRowFields rows={rows} onChange={onRows} />
          <div className="actions">
            <button type="button" className="btn btn-sm" onClick={() => onRows([...rows, { rate: "0", net: "", tax: "0,00" }])}>
              Weiteren Steuersatz
            </button>
          </div>
        </>
      ) : (
        <Field label="Netto (€)" hint={`Ohne deutsche Umsatzsteuer gilt 0 %; trag den ${betrag} ein.`}>
          {(control) => (
            <input
              {...control}
              inputMode="decimal"
              value={rows[0]?.net ?? ""}
              onChange={(e) => onRows([{ rate: "0", net: e.target.value, tax: "0,00" }])}
              required
            />
          )}
        </Field>
      )}
    </section>
  );
}

function TaxRowFields({ rows, onChange }: { rows: TaxRow[]; onChange: (rows: TaxRow[]) => void }) {
  const set = (i: number, patch: Partial<TaxRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return rows.map((row, i) => (
    // Zeilen werden nur angehängt, nie umsortiert: der Index ist ein stabiler Schlüssel
    <div key={i} className="form-grid">
      <Field label={`Steuersatz ${i + 1}`}>
        {(control) => (
          <select {...control} value={row.rate} onChange={(e) => set(i, { rate: e.target.value })}>
            {RATES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={`Netto ${i + 1} (€)`}>
        {(control) => <input {...control} inputMode="decimal" value={row.net} onChange={(e) => set(i, { net: e.target.value })} required />}
      </Field>
      <Field label={`Steuer ${i + 1} (€)`}>
        {(control) => <input {...control} inputMode="decimal" value={row.tax} onChange={(e) => set(i, { tax: e.target.value })} required />}
      </Field>
    </div>
  ));
}
