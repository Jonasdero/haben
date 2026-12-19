import {
  abziehbarerAnteil,
  abziehbareSteuerDesSatzes,
  betrieblicherAnteil,
  bruttoAnteile,
  formatEuro,
  formatHundredths,
  formatTaxRate,
  gemischterAbzug,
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

type Beleg = Props["beleg"];

/** Ein gesperrtes Feld zeigt 0. Sein bisheriger Text zählt erst wieder, wenn der Satz einen Abzug erlaubt. */
export const satzGesperrt = (beleg: Beleg, steuer: BasisPoints) => !beleg.booked && beleg.saetzeOhneAbzug?.includes(steuer) === true;

/**
 * Abziehbarer Anteil eines Steuersatzes in Basispunkten, wie ihn Vorschau und Beschriftung lesen. Wie beim Buchen
 * (wirksameVorsteuer in core): ungebucht 0 bei Ausschluss nach § 15 Abs. 1 Satz 2 oder Abs. 1a UStG, sonst der Anteil am
 * Steuersatz, am Beleg oder die Vorgabe, als Kleinunternehmer 0; gebucht der gespeicherte Anteil. Bei mehreren Betrieben
 * im Entwurf steht der Anteil je Satz in `satzAnteile` (null: gemischter Satz, den die Positionen teilen).
 */
export function zeilenAnteil(beleg: Beleg, satz: string, taxRate?: BasisPoints): number {
  if (taxRate !== undefined && satzGesperrt(beleg, taxRate)) return 0;
  const jeBetrieb = taxRate === undefined ? undefined : beleg.satzAnteile?.get(taxRate);
  if (jeBetrieb != null) return jeBetrieb;
  const { value, company, booked, storedDeduction } = beleg;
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
  saetze.length > 0 &&
  saetze.every((satz) => zeilenAnteil(beleg, satz.vorsteuerAnteil) === 0) &&
  !(beleg.positionen ?? []).some((p) => p.tax !== 0 && (p.vorsteuerAnteil ?? 0) > 0);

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
  rows: VorsteuerRow[];
  beleg: {
    value: string;
    company: { kleinunternehmer: boolean; ohneVorsteuerabzug: boolean };
    booked: boolean;
    storedDeduction: boolean;
    /** Sätze ohne Abzug im Entwurf. Bei gebuchten Belegen zählt der gespeicherte Anteil. */
    saetzeOhneAbzug?: readonly BasisPoints[];
    /** Davon die Sätze mit einem Gegenstand unter 10 % betrieblicher Nutzung */
    unterGrenze?: readonly BasisPoints[];
    /** Gebuchte Positionen mit festgehaltenem Anteil; ein gemischter Satz rechnet je Betrieb (#484) */
    positionen?: readonly { category: string | null; taxRate: BasisPoints; tax: number; vorsteuerAnteil?: BasisPoints | null }[];
    /** Im Entwurf mit mehreren Betrieben der Anteil je Satz wie beim Buchen; null bei gemischtem Abzug (#484) */
    satzAnteile?: ReadonlyMap<BasisPoints, BasisPoints | null>;
    /** Woher die Vorgabe kommt, wenn das Feld leer bleibt: Firmendaten, der eine Betrieb der Positionen oder je Position deren Betrieb */
    vorgabeVon?: "firma" | "betrieb" | "betriebe";
    /**
     * Der Prozentsatz steht am Beleg selbst (Altbestand aus der Zeit vor den Positionen, #1975), nicht abgeleitet aus seinen
     * Positionen; gebucht ist er dann mit Netto und Steuer je für sich gerundet
     */
    prozentAmBeleg?: boolean;
  };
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

function vorgabeText(von: Beleg["vorgabeVon"], ohne: boolean): string {
  if (von === "betriebe") return "Leer gilt je Position die Vorgabe ihres Betriebs.";
  return `Leer gilt die ${von === "betrieb" ? "Vorgabe des Betriebs" : "Firmenvorgabe"} von ${ohne ? "0" : "100"} %.`;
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
  const { beleg, rows, privateShare, asset, onChange, importVat = false, pending = [], ohneEntnahmen = false } = props;
  const { value, company, booked, prozentAmBeleg = false } = beleg;
  const blocked = !booked && company.kleinunternehmer;
  const jeBetrieb = booked && value.trim() === "" && (beleg.positionen ?? []).some((p) => p.vorsteuerAnteil != null);
  const defaultShare = zeilenAnteil(beleg, "");
  const offen = rows.filter((row) => !satzGesperrt(beleg, row.taxRate));
  const valid = [value, ...offen.map((row) => row.vorsteuerAnteil)].every((text) => text.trim() === "" || parseVorsteuerAnteil(text) !== null);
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
          const share = zeilenAnteil(beleg, row.vorsteuerAnteil, row.taxRate);
          const deductible = abziehbareSteuerDesSatzes(tax, share, beleg.positionen ?? [], row.taxRate);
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
              ? jeBetrieb
                ? "Der Abzug gilt je Position nach ihrem Betrieb."
                : `Gespeicherter Beleganteil: ${formatVorsteuerAnteil(defaultShare)} %.`
              : `${vorgabeText(beleg.vorgabeVon, company.ohneVorsteuerabzug)} Der Anteil folgt der wirtschaftlichen Zuordnung, nicht dem Privatanteil.`
        }
      />
      {!blocked && (
        <details open={rows.some((row) => row.vorsteuerAnteil !== "") || undefined}>
          <summary className="small">Abweichend je Steuersatz</summary>
          <div className="form-grid" style={{ marginTop: 12 }}>
            {rows.map((row) => (
              <SatzAnteil
                key={row.key}
                row={row}
                beleg={beleg}
                onRateChange={props.onRateChange}
                defaultShare={defaultShare}
                jeBetrieb={booked && gemischterAbzug(beleg.positionen ?? [], row.taxRate) !== null}
                belegJeBetrieb={jeBetrieb}
              />
            ))}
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

function SatzAnteil({
  row,
  beleg,
  onRateChange,
  defaultShare,
  jeBetrieb,
  belegJeBetrieb,
}: Pick<Props, "beleg" | "onRateChange"> & { row: VorsteuerRow; defaultShare: number; jeBetrieb: boolean; belegJeBetrieb: boolean }) {
  const gesperrt = satzGesperrt(beleg, row.taxRate);
  const grund = beleg.unterGrenze?.includes(row.taxRate)
    ? "Weniger als 10 % betriebliche Nutzung. Keine Vorsteuer (§ 15 Abs. 1 Satz 2 UStG)."
    : "Nicht abziehbare Geschenke: ohne Vorsteuer (§ 15 Abs. 1a UStG).";
  return (
    <AnteilField
      label={`Vorsteueranteil bei ${formatTaxRate(row.taxRate).replace("\u00a0", " ")}${jeBetrieb ? " je Betrieb" : " in %"}`}
      value={gesperrt ? "0" : row.vorsteuerAnteil}
      disabled={beleg.booked || gesperrt}
      onChange={(text) => onRateChange(row.key, text)}
      hint={
        gesperrt
          ? grund
          : jeBetrieb
            ? "Der Abzug gilt je Position nach ihrem Betrieb."
            : belegJeBetrieb
              ? "Der Anteil gilt für diesen Steuersatz."
              : `Leer = Beleganteil (${formatVorsteuerAnteil(defaultShare)} %).`
      }
    />
  );
}
