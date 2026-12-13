import {
  abziehbarerAnteil,
  abziehbareSteuer,
  betrieblicherAnteil,
  bruttoAnteile,
  formatEuro,
  formatHundredths,
  formatTaxRate,
  gespeicherterAnteil,
  parsePercent,
  type BasisPoints,
  type Prozent,
  type SelfAssessedTax,
} from "@haben/core";
import { betrieblicherTeil } from "../lib/anteil.ts";
import { Field } from "./Field.tsx";

/** Abziehbarer Anteil in Basispunkten über parsePercent, höchstens 100 %; null, wenn ungültig. Leer übernimmt die Vorgabe. */
export function parseVorsteuerAnteil(value: string): number | null {
  const points = parsePercent(value);
  return points !== null && points <= 10_000 ? points : null;
}

/**
 * Gilt am Beleg ein Anteil unter 100 % (ohne Vorsteuerabzug laut Firmendaten, am Beleg oder je Satz)? Ein gebuchter Beleg
 * hält auch volle 100 % fest; die zählen nicht als Abweichung
 */
export function vorsteuerAnteilWeichtAb(ohneVorsteuerabzug: boolean, anteile: readonly (number | null)[]): boolean {
  return ohneVorsteuerabzug || anteile.some((anteil) => anteil !== null && anteil !== 10_000);
}

export const formatVorsteuerAnteil = (value: number | null | undefined): string =>
  value == null
    ? ""
    : formatHundredths(value)
        .replace(/,00$/, "")
        .replace(/(,\d)0$/, "$1");

type Beleg = Pick<Props, "value" | "company" | "booked" | "storedDeduction" | "saetzeOhneAbzug">;

/**
 * Abziehbarer Anteil eines Steuersatzes in Basispunkten, wie ihn Vorschau und Beschriftung lesen. Wie beim Buchen
 * (wirksameVorsteuer in belegbuchung.ts): ungebucht 0 für einen Satz mit nicht abziehbaren Geschenken (§ 15 Abs. 1a UStG),
 * sonst der Anteil am Steuersatz, am Beleg oder die Vorgabe, als Kleinunternehmer 0; gebucht der gespeicherte Anteil.
 */
export function zeilenAnteil({ value, company, booked, storedDeduction, saetzeOhneAbzug = [] }: Beleg, satz: string, taxRate?: BasisPoints): number {
  if (!booked && taxRate !== undefined && saetzeOhneAbzug.includes(taxRate)) return 0;
  const amBeleg = parseVorsteuerAnteil(value);
  const amSatz = parseVorsteuerAnteil(satz);
  return booked ? gespeicherterAnteil({ vorsteuerAnteil: amBeleg, vorsteuerAbzug: storedDeduction }, amSatz) : abziehbarerAnteil(company, amSatz ?? amBeleg);
}

/**
 * Beschriftung der Steuerspalte (#978), für eine Zeile oder die ganze Aufteilung: Ist von keinem Satz etwas abziehbar, ist
 * die Steuer auf dem Beleg die Umsatzsteuer des Lieferanten; „Vorsteuer“ legte einen Abzug nahe.
 */
export function steuerSpalte(reverseCharge: SelfAssessedTax | null, beleg: Beleg, saetze: { vorsteuerAnteil: string }[]): string {
  if (reverseCharge === "ig_erwerb") return "Erwerbsteuer";
  if (reverseCharge) return "Steuer § 13b";
  return ohneAbzug(beleg, saetze) ? "Umsatzsteuer" : "Vorsteuer";
}

/** Von keinem Steuersatz ist etwas abziehbar: als Kleinunternehmer, nach der Firmenvorgabe oder mit 0 % */
const ohneAbzug = (beleg: Beleg, saetze: { vorsteuerAnteil: string }[]): boolean =>
  saetze.length > 0 && saetze.every((satz) => zeilenAnteil(beleg, satz.vorsteuerAnteil) === 0);

/** Hinweis am Privatanteil (#1261): Vorsteuer nennt er wie die Steuerspalte nur, wenn es einen Abzug gibt */
export const privatanteilHinweis = (beleg: Beleg, saetze: { vorsteuerAnteil: string }[]): string =>
  `Etwa beim Handyvertrag: Nur der betriebliche Teil wird ${betrieblicherTeil(!ohneAbzug(beleg, saetze))}.`;

interface VorsteuerRow {
  key: number;
  taxRate: number;
  vorsteuerAnteil: string;
  net: number | null;
  tax: number | null;
}

interface Props {
  value: string;
  rows: VorsteuerRow[];
  company: { kleinunternehmer: boolean; ohneVorsteuerabzug: boolean };
  booked: boolean;
  storedDeduction: boolean;
  /** Sätze mit nicht abziehbaren Geschenken (saetzeOhneVorsteuerabzug): ungebucht ohne Vorsteuerabzug, das Feld je Satz gesperrt */
  saetzeOhneAbzug?: readonly BasisPoints[];
  /**
   * Der Prozentsatz steht am Beleg selbst (Altbestand aus der Zeit vor den Positionen, #1975), nicht abgeleitet aus seinen
   * Positionen; gebucht ist er dann mit Netto und Steuer je für sich gerundet
   */
  prozentAmBeleg?: boolean;
  /** Privatanteil in ganzen Prozent; null, wenn die Eingabe ungültig ist, dann ohne Vorschau */
  privateShare: Prozent | null;
  /** Die Zeilen sind schon ohne die Entnahmen gerechnet (Privatanteil als Position, #1975); die Vorschau sagt es dazu */
  ohneEntnahmen?: boolean;
  asset: boolean;
  importVat?: boolean;
  /**
   * Eigene Sätze, deren Vorsteuer noch auf die Bestätigung § 24 wartet (#696): Sie zählt nicht als abziehbar und steht
   * in einer eigenen Zeile
   */
  pending?: readonly BasisPoints[];
  onChange: (value: string) => void;
  onRateChange: (key: number, value: string) => void;
}

function AnteilField({
  label,
  value,
  hint,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  hint: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const invalid = value.trim() !== "" && parseVorsteuerAnteil(value) === null;
  return (
    <Field label={label} hint={hint} error={invalid ? "0 bis 100 % mit höchstens zwei Nachkommastellen eingeben." : undefined}>
      {(control) => (
        <input {...control} inputMode="decimal" value={value} placeholder="Vorgabe" disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      )}
    </Field>
  );
}

export function VorsteuerAnteil(props: Props) {
  const {
    value,
    rows,
    company,
    booked,
    privateShare,
    asset,
    onChange,
    onRateChange,
    importVat = false,
    prozentAmBeleg = false,
    pending = [],
    ohneEntnahmen = false,
    saetzeOhneAbzug = [],
  } = props;
  const blocked = !booked && company.kleinunternehmer;
  const defaultShare = zeilenAnteil(props, "");
  const valid = [value, ...rows.map((row) => row.vorsteuerAnteil)].every((text) => text.trim() === "" || parseVorsteuerAnteil(text) !== null);
  const preview = valid && rows.every((row) => row.net !== null && row.tax !== null) && privateShare !== null;
  const privat = privateShare ?? 0;
  const importVatReady =
    !blocked &&
    privateShare === 0 &&
    rows.length > 0 &&
    rows.every((row) => row.taxRate === 0 && row.tax === 0 && (parseVorsteuerAnteil(row.vorsteuerAnteil) ?? defaultShare) === 10_000);
  // Der Zollbetrag selbst ist Vorsteuer ohne Aufwand (§ 15 Abs. 1 Satz 1 Nr. 2 UStG), nicht die Steuer auf diesen Betrag.
  // Quelle: https://www.gesetze-im-internet.de/ustg_1980/__15.html. Die bestehende EUSt-Grenze erlaubt hier keinen Teilabzug.
  const totals = importVat
    ? { deductible: rows.reduce((sum, row) => sum + (row.net ?? 0) + (row.tax ?? 0), 0), excluded: 0, cost: 0, pendingTax: 0 }
    : rows.reduce(
        (sum, row) => {
          // Neu gebucht wird der Privatanteil vom Brutto (bruttoAnteile, #1975); ein festgeschriebener Beleg mit Prozentsatz am
          // Beleg ist mit Netto und Steuer je für sich gerundet gebucht. Die Steuer ist bei beiden dieselbe
          const betrieb =
            booked && prozentAmBeleg && privat !== 0
              ? { net: betrieblicherAnteil(row.net ?? 0, privat), tax: betrieblicherAnteil(row.tax ?? 0, privat) }
              : bruttoAnteile({ net: row.net ?? 0, tax: row.tax ?? 0 }, privat).business;
          const tax = betrieb.tax;
          const share = zeilenAnteil(props, row.vorsteuerAnteil, row.taxRate);
          const deductible = abziehbareSteuer(tax, share);
          // Bis zur Bestätigung § 24 weder abziehbar noch Aufwand: Sie wird Vorsteuer, sobald der Haken gesetzt ist
          const withheld = pending.includes(row.taxRate) ? deductible : 0;
          return {
            deductible: sum.deductible + deductible - withheld,
            excluded: sum.excluded + tax - deductible,
            cost: sum.cost + betrieb.net + tax - deductible,
            pendingTax: sum.pendingTax + withheld,
          };
        },
        { deductible: 0, excluded: 0, cost: 0, pendingTax: 0 },
      );
  return (
    <div className="stack" style={{ gap: 12 }}>
      <AnteilField
        label="Abziehbare Vorsteuer in %"
        value={blocked ? "0" : value}
        disabled={blocked || booked}
        onChange={onChange}
        hint={
          blocked
            ? "Als Kleinunternehmer ist kein Vorsteuerabzug möglich."
            : booked
              ? `Gespeicherter Beleganteil: ${formatVorsteuerAnteil(defaultShare)} %.`
              : `Leer gilt die Firmenvorgabe von ${company.ohneVorsteuerabzug ? "0" : "100"} %. Der Anteil folgt der wirtschaftlichen Zuordnung, nicht dem Privatanteil.`
        }
      />
      {!blocked && (
        <details open={rows.some((row) => row.vorsteuerAnteil !== "") || undefined}>
          <summary className="small">Abweichend je Steuersatz</summary>
          <div className="form-grid" style={{ marginTop: 12 }}>
            {rows.map((row) => {
              const geschenke = !booked && saetzeOhneAbzug.includes(row.taxRate);
              return (
                <AnteilField
                  key={row.key}
                  label={`Vorsteueranteil bei ${formatTaxRate(row.taxRate).replace("\u00a0", " ")} in %`}
                  value={geschenke ? "0" : row.vorsteuerAnteil}
                  disabled={booked || geschenke}
                  onChange={(text) => onRateChange(row.key, text)}
                  hint={
                    geschenke
                      ? "Nicht abziehbare Geschenke: ohne Vorsteuer (§ 15 Abs. 1a UStG)."
                      : `Leer = Beleganteil (${formatVorsteuerAnteil(defaultShare)} %).`
                  }
                />
              );
            })}
          </div>
        </details>
      )}
      <p className="small" role="status" aria-label="Vorsteuervorschau" style={{ margin: 0 }}>
        {preview && (!importVat || importVatReady) ? (
          <>
            Abziehbare Vorsteuer <strong className="amount">{formatEuro(totals.deductible)}</strong>
            {" · "}
            Nicht abziehbare Steuer <span className="amount">{formatEuro(totals.excluded)}</span>
            {" · "}
            {asset ? "Anschaffungskosten" : "Aufwand"} <span className="amount">{formatEuro(totals.cost)}</span>
            {(privat > 0 || ohneEntnahmen) && " (nach Privatanteil)"}.
          </>
        ) : importVat && preview ? (
          "Einfuhrumsatzsteuer wird nur als reiner Steuerbetrag zu 0 % mit vollständigem Vorsteuerabzug und ohne Privatanteil unterstützt."
        ) : (
          "Vorschau nach gültiger Eingabe der Beträge und Anteile."
        )}
      </p>
      {preview && totals.pendingTax !== 0 && (
        <p className="small" style={{ margin: 0 }}>
          Noch nicht abziehbar: <span className="amount">{formatEuro(totals.pendingTax)}</span> zu {pending.map(formatTaxRate).join(" und ")}, erst mit
          Bestätigung nach § 24 UStG.
        </p>
      )}
    </div>
  );
}
