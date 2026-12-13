import { AssetError, linearSpecialSchedule, specialDepreciationIssues, type SpecialDepreciationAmount } from "./afa-sonder.ts";
import { DEGRESSIVE_PERIODS_TEXT, formatDegressiveRate, isElektroDate, MEMO_VALUE, maxDegressiveRate } from "./afa-methoden.ts";
import { monthIndex, planEnds, stepSchedule } from "./afa-stufenplan.ts";
import { addDays } from "./holidays.ts";
import type { BasisPoints, Cents } from "./money.ts";
import type { Kontenrahmen } from "./posting.ts";

/**
 * Abschreibung beweglicher Wirtschaftsgüter (§ 7 Abs. 1, 2, 2a und 3, § 6 Abs. 2 und 2a EStG).
 * - linear: monatsgenau ab dem Monat der Anschaffung, über die Nutzungsdauer
 * - degressiv: fester Satz vom Restbuchwert, im Anschaffungsjahr zeitanteilig (§ 7 Abs. 2 Satz 3 i. V. m. Abs. 1
 *   Satz 4 EStG), Wechsel zur linearen AfA, sobald diese höher ist (§ 7 Abs. 3 EStG)
 * - elektro: Elektrofahrzeug nach § 7 Abs. 2a EStG, 75/10/5/5/3/2 % der Anschaffungskosten, ohne Zwölftelung
 * - digital: Computerhardware und Software mit Nutzungsdauer ein Jahr (BMF 22.02.2022),
 *   voll im Jahr der Anschaffung
 * - gwg: geringwertiges Wirtschaftsgut bis 800 € netto, voll im Jahr der Anschaffung
 * - sammelposten: 250,01 € bis 1.000 € netto, je ein Fünftel im Anschaffungsjahr und den vier folgenden
 */
export const ASSET_METHODS = {
  linear: "Linear über die Nutzungsdauer",
  degressiv: "Degressiv mit Wechsel zur linearen (§ 7 Abs. 2 EStG)",
  elektro: "Elektrofahrzeug 75/10/5/5/3/2 % (§ 7 Abs. 2a EStG)",
  digital: "Computer und Software (Nutzungsdauer 1 Jahr)",
  gwg: "Geringwertiges Wirtschaftsgut (bis 800 € netto)",
  sammelposten: "Sammelposten (250,01 € bis 1.000 € netto, 5 Jahre)",
} as const;

export type AssetMethod = keyof typeof ASSET_METHODS;
export const ASSET_METHOD_KEYS = Object.keys(ASSET_METHODS) as [AssetMethod, ...AssetMethod[]];

/** Methoden mit Nutzungsdauer; bei degressiv bestimmt sie den Höchstsatz und den Wechsel zur linearen AfA */
export const usesUsefulLife = (method: AssetMethod) => method === "linear" || method === "degressiv";

/** Methoden, bei denen ein Erinnerungswert von 1 € stehen bleiben kann; GWG und Sammelposten gehen ganz in den Aufwand */
export const allowsMemoValue = (method: AssetMethod) => method === "linear" || method === "degressiv" || method === "elektro";

/** Art der Anlage: bestimmt Anlagekonto, AfA-Konto und die übliche Nutzungsdauer laut AfA-Tabelle */
export const ASSET_KINDS = {
  kfz: { label: "Fahrzeug", usefulLifeYears: 6, method: "linear" },
  edv: { label: "Computer, Hardware und Software", usefulLifeYears: 1, method: "digital" },
  buero: { label: "Büromöbel und Büroeinrichtung", usefulLifeYears: 13, method: "linear" },
  sonstiges: { label: "Sonstige Betriebs- und Geschäftsausstattung", usefulLifeYears: null, method: "linear" },
  // DATEV „Sonstige Transportmittel“ (#312), etwa Anhänger, Lastenrad, Boot, Gabelstapler. Die Nutzungsdauer kommt aus
  // der AfA-Tabelle des einzelnen Wirtschaftsguts; Pkw-Nutzungsdauer, Privatnutzung und Elektro-AfA gelten nicht
  transport: { label: "Sonstige Transportmittel (z. B. Anhänger, Lastenrad, Boot)", usefulLifeYears: null, method: "linear" },
} as const satisfies Record<string, { label: string; usefulLifeYears: number | null; method: AssetMethod }>;

export type AssetKind = keyof typeof ASSET_KINDS;
export const ASSET_KIND_KEYS = Object.keys(ASSET_KINDS) as [AssetKind, ...AssetKind[]];

/** Grenzen netto in Cent (bzw. brutto ohne Vorsteuerabzug) */
export const GWG_LIMIT: Cents = 80_000;
export const SAMMELPOSTEN_MIN: Cents = 25_001;
export const SAMMELPOSTEN_MAX: Cents = 100_000;

/** Konten für Anlagen und Abschreibungen. Vor dem Echtbetrieb mit dem Steuerberater abgleichen. */
export const ASSET_ACCOUNTS = {
  SKR03: {
    // DATEV-Kontenrahmen SKR03 2026: 0380 „Sonstige Transportmittel“ in der Gruppe der Fahrzeuge neben 0320 Pkw und 0350 Lkw
    anlage: { kfz: "0320", edv: "0420", buero: "0420", sonstiges: "0490", transport: "0380" },
    gwg: "0480",
    sammelposten: "0485",
    afa: "4830",
    afaKfz: "4832",
    sonderAfa: "4851",
    sonderAfaKfz: "4852",
    // DATEV-Dokument 1000182: AHK-Kuerzung nach § 7g Abs. 2, getrennt nach Kfz.
    iabHerabsetzung: "4853",
    iabHerabsetzungKfz: "4854",
    afaGwg: "4855",
    afaSammelposten: "4862",
    // DATEV 2026: Anlagenabgänge Sachanlagen, Restbuchwert bei Buchverlust (2310) bzw. Buchgewinn (2315); ohne Erlös
    // (Verschrottung, Verkauf per Rechnung) bucht Haben 2310, bei einer Entnahme entscheidet der Entnahmewert (afa-entnahme.ts)
    restbuchwert: "2310",
    restbuchwertGewinn: "2315",
    // Entnahme (#1970): „Erlöse aus Verkäufen Sachanlagevermögen“ mit bzw. ohne 19 % USt, bei Buchgewinn bzw. Buchverlust
    entnahme: { mitUstGewinn: "8820", mitUstVerlust: "8801", ohneUstGewinn: "8829", ohneUstVerlust: "8800" },
    // Verkauf per Rechnung (#2022): „Erlöse aus Verkäufen Sachanlagevermögen“ je Steuer der Rechnung, bei Buchgewinn (das
    // bucht Haben) bzw. Buchverlust (DATEV-Kontenrahmen 2026); 19 % USt, steuerfrei § 4 Nr. 1a bzw. 1b UStG, sonst ohne USt
    verkauf: { ust19: "8820", ausfuhr: "8827", igLieferung: "8828", sonstige: "8829" },
    verkaufVerlust: { ust19: "8801", ausfuhr: "8807", igLieferung: "8808", sonstige: "8800" },
  },
  SKR04: {
    // DATEV-Kontenrahmen SKR04 2026: 0560 „Sonstige Transportmittel“ neben 0520 Pkw und 0540 Lkw
    anlage: { kfz: "0520", edv: "0650", buero: "0650", sonstiges: "0690", transport: "0560" },
    gwg: "0670",
    sammelposten: "0675",
    afa: "6220",
    afaKfz: "6222",
    sonderAfa: "6241",
    sonderAfaKfz: "6242",
    iabHerabsetzung: "6243",
    iabHerabsetzungKfz: "6244",
    afaGwg: "6260",
    afaSammelposten: "6264",
    restbuchwert: "6895",
    restbuchwertGewinn: "4855",
    entnahme: { mitUstGewinn: "4845", mitUstVerlust: "6885", ohneUstGewinn: "4849", ohneUstVerlust: "6889" },
    verkauf: { ust19: "4845", ausfuhr: "4844", igLieferung: "4848", sonstige: "4849" },
    verkaufVerlust: { ust19: "6885", ausfuhr: "6884", igLieferung: "6888", sonstige: "6889" },
  },
} as const;

export const ASSET_ACCOUNT_NAMES: Record<Kontenrahmen, Record<string, string>> = {
  SKR03: {
    "0320": "Pkw",
    "0380": "Sonstige Transportmittel",
    "0420": "Büroeinrichtung",
    "0480": "Geringwertige Wirtschaftsgüter",
    "0485": "Wirtschaftsgüter Sammelposten",
    "0490": "Sonstige Betriebs- und Geschäftsausstattung",
    "2310": "Anlagenabgänge Sachanlagen (Restbuchwert bei Buchverlust)",
    "2315": "Anlagenabgänge Sachanlagen (Restbuchwert bei Buchgewinn)",
    "4830": "Abschreibungen auf Sachanlagen",
    "4832": "Abschreibungen auf Kfz",
    "4851": "Sonderabschreibungen nach § 7g EStG",
    "4852": "Sonderabschreibungen auf Kfz nach § 7g EStG",
    "4853": "Herabsetzung der Anschaffungskosten nach § 7g EStG",
    "4854": "Herabsetzung der Anschaffungskosten nach § 7g EStG für Kfz",
    "4855": "Sofortabschreibung geringwertiger Wirtschaftsgüter",
    "4862": "Abschreibungen auf den Sammelposten",
    "8800": "Erlöse aus Verkäufen Sachanlagevermögen (bei Buchverlust)",
    "8801": "Erlöse aus Verkäufen Sachanlagevermögen 19 % USt (bei Buchverlust)",
    "8807": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1a UStG (bei Buchverlust)",
    "8808": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1b UStG (bei Buchverlust)",
    "8820": "Erlöse aus Verkäufen Sachanlagevermögen 19 % USt (bei Buchgewinn)",
    "8827": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1a UStG (bei Buchgewinn)",
    "8828": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1b UStG (bei Buchgewinn)",
    "8829": "Erlöse aus Verkäufen Sachanlagevermögen (bei Buchgewinn)",
  },
  SKR04: {
    "0520": "Pkw",
    "0560": "Sonstige Transportmittel",
    "0650": "Büroeinrichtung",
    "0670": "Geringwertige Wirtschaftsgüter",
    "0675": "Wirtschaftsgüter Sammelposten",
    "0690": "Sonstige Betriebs- und Geschäftsausstattung",
    "4844": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1a UStG (bei Buchgewinn)",
    "4845": "Erlöse aus Verkäufen Sachanlagevermögen 19 % USt (bei Buchgewinn)",
    "4848": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1b UStG (bei Buchgewinn)",
    "4849": "Erlöse aus Verkäufen Sachanlagevermögen (bei Buchgewinn)",
    "4855": "Anlagenabgänge Sachanlagen (Restbuchwert bei Buchgewinn)",
    "6220": "Abschreibungen auf Sachanlagen",
    "6222": "Abschreibungen auf Kfz",
    "6241": "Sonderabschreibungen nach § 7g EStG",
    "6242": "Sonderabschreibungen auf Kfz nach § 7g EStG",
    "6243": "Herabsetzung der Anschaffungskosten nach § 7g EStG",
    "6244": "Herabsetzung der Anschaffungskosten nach § 7g EStG für Kfz",
    "6260": "Sofortabschreibung geringwertiger Wirtschaftsgüter",
    "6264": "Abschreibungen auf den Sammelposten",
    "6884": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1a UStG (bei Buchverlust)",
    "6885": "Erlöse aus Verkäufen Sachanlagevermögen 19 % USt (bei Buchverlust)",
    "6888": "Erlöse aus Verkäufen Sachanlagevermögen steuerfrei § 4 Nr. 1b UStG (bei Buchverlust)",
    "6889": "Erlöse aus Verkäufen Sachanlagevermögen (bei Buchverlust)",
    "6895": "Anlagenabgänge Sachanlagen (Restbuchwert bei Buchverlust)",
  },
};

/** Anlagekonto, auf das die Anschaffung gebucht wird */
export function assetAccount(kind: AssetKind, method: AssetMethod, kontenrahmen: Kontenrahmen): string {
  const accounts = ASSET_ACCOUNTS[kontenrahmen];
  if (method === "gwg") return accounts.gwg;
  if (method === "sammelposten") return accounts.sammelposten;
  return accounts.anlage[kind];
}

/** Aufwandskonto der Abschreibung */
export function depreciationAccount(kind: AssetKind, method: AssetMethod, kontenrahmen: Kontenrahmen): string {
  const accounts = ASSET_ACCOUNTS[kontenrahmen];
  if (method === "gwg") return accounts.afaGwg;
  if (method === "sammelposten") return accounts.afaSammelposten;
  // „Abschreibungen auf Fahrzeuge“ (DATEV 4832/6222) auch für sonstige Transportmittel; 4830/6220 gilt „ohne AfA auf Fahrzeuge“
  return kind === "kfz" || kind === "transport" ? accounts.afaKfz : accounts.afa;
}

export interface ScheduleAsset {
  /** ISO-Datum der Anschaffung (Lieferung) */
  acquisitionDate: string;
  /** Anschaffungskosten netto (ohne Vorsteuerabzug brutto) */
  cost: Cents;
  /** Netto für die Grenzen von GWG und Sammelposten, wenn cost die nicht abziehbare Vorsteuer enthält */
  netCost?: Cents;
  method: AssetMethod;
  /** Nur bei linear und degressiv */
  usefulLifeMonths: number | null;
  /** Art, für die Prüfung der Methode (Elektrofahrzeug nur bei Fahrzeugen); ohne Angabe ungeprüft */
  kind?: AssetKind;
  /** Nur bei degressiv: Satz in Basispunkten (3000 = 30 %) */
  degressiveRate?: BasisPoints | null;
  /** Nur bei degressiv: ab diesem Jahr linear, auch wenn die degressive AfA noch höher wäre (§ 7 Abs. 3 Satz 1 EStG) */
  linearFromYear?: number | null;
  /** Erinnerungswert von 1 € bis zum Abgang */
  memoValue?: boolean;
  /** Aus der Vorgänger-Buchhaltung übernommen: erster Tag in Haben und Buchwert zum Vortag, ab dem Monat schreibt Haben ab */
  opening?: { date: string; bookValue: Cents } | null;
  /** Ausgeschieden (Verkauf, Entnahme, Verschrottung); im Monat des Abgangs wird noch abgeschrieben */
  disposalDate?: string | null;
  specialDepreciation?: readonly SpecialDepreciationAmount[];
}

export interface ScheduleYear {
  year: number;
  /** Buchwert am Jahresanfang (bzw. zum ersten Tag in Haben) */
  opening: Cents;
  /** Zugang im Jahr der Anschaffung */
  addition: Cents;
  depreciation: Cents;
  specialDepreciation?: Cents;
  /** Restbuchwert beim Abgang, wird als Aufwand gebucht */
  disposal: Cents;
  /** Buchwert am Jahresende */
  closing: Cents;
}

export { AssetError } from "./afa-sonder.ts";

const dayOf = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;

/**
 * Der erste Tag in Haben ist ein Monatserster oder der Anschaffungstag: Haben schreibt ab seinem Monat ab, und der
 * Restbuchwert gilt zum Vortag (§ 7 Abs. 1 Satz 4 EStG; R 7.4 Abs. 8 EStR). Ein anderer Tag zählte den Monat doppelt,
 * beim 31.12. den Dezember im Altjahr (#2714). Ohne Anschaffungstag, etwa für eine ganze Datei, nur ein Monatserster.
 * Leer = in Ordnung.
 */
export function openingDateIssue(openingDate: string, acquisitionDate?: string | null): string | null {
  if (openingDate.endsWith("-01") || openingDate === acquisitionDate) return null;
  const next = addDays(openingDate, 1);
  if (next.endsWith("-01")) {
    const last = openingDate.endsWith("-12-31") ? "der letzte Tag des Jahres" : "der letzte Tag des Monats";
    return `Der ${dayOf(openingDate)} ist ${last}: Nimm den ${dayOf(next)} als ersten Tag in Haben; der Restbuchwert gilt zum Vortag.`;
  }
  return acquisitionDate
    ? "Der erste Tag in Haben ist ein Monatserster oder der Anschaffungstag; der Restbuchwert gilt zum Vortag."
    : "Der erste Tag in Haben ist ein Monatserster; der Restbuchwert gilt zum Vortag.";
}

/** Prüft die Eingaben; leer = in Ordnung */
export function assetIssues(asset: ScheduleAsset): string[] {
  const issues: string[] = [];
  if (asset.cost <= 0) issues.push("Anschaffungskosten müssen positiv sein");
  if (usesUsefulLife(asset.method) && (!asset.usefulLifeMonths || asset.usefulLifeMonths < 1)) issues.push("Nutzungsdauer fehlt");
  const net = asset.netCost ?? asset.cost;
  if (asset.method === "gwg" && net > GWG_LIMIT) issues.push("Als GWG nur bis 800 € netto");
  if (asset.method === "sammelposten" && (net < SAMMELPOSTEN_MIN || net > SAMMELPOSTEN_MAX)) {
    issues.push("Sammelposten nur von 250,01 € bis 1.000 € netto");
  }
  if (asset.opening) {
    if (asset.opening.date < asset.acquisitionDate) issues.push("Der erste Tag in Haben liegt vor der Anschaffung");
    if (asset.opening.bookValue < 0 || asset.opening.bookValue > asset.cost) issues.push("Restbuchwert muss zwischen 0 und den Anschaffungskosten liegen");
  }
  if (asset.disposalDate) {
    const start = asset.opening?.date ?? asset.acquisitionDate;
    if (asset.disposalDate < start) issues.push("Abgang liegt vor der Anschaffung bzw. Übernahme");
  }
  issues.push(...methodIssues(asset));
  if (asset.specialDepreciation?.length) {
    issues.push(...specialDepreciationIssues(asset.acquisitionDate, asset.cost, asset.specialDepreciation));
    // § 7g Abs. 6 Nr. 2 EStG: https://www.gesetze-im-internet.de/estg/__7g.html
    const acquisitionYear = Number(asset.acquisitionDate.slice(0, 4));
    if (asset.disposalDate && Number(asset.disposalDate.slice(0, 4)) <= acquisitionYear + 1 && asset.specialDepreciation.some(({ amount }) => amount > 0)) {
      issues.push("Sonder-AfA setzt voraus, dass die Anlage bis zum Ende des Folgejahres im Betrieb verbleibt");
    }
    if (!usesUsefulLife(asset.method)) {
      issues.push("Sonder-AfA wird derzeit nur bei linearer oder degressiver AfA berechnet");
    }
  }
  if (asset.opening && asset.specialDepreciation?.length) {
    if (!asset.opening.date.endsWith("-01-01")) issues.push("Sonder-AfA bei Übernahme nur zum 1. Januar");
  } else if (issues.length === 0 && asset.opening && (asset.method === "degressiv" || asset.method === "elektro")) {
    issues.push(...takeoverIssues(asset));
  }
  return issues;
}

/** Voraussetzungen von degressiver AfA, Elektrofahrzeug und Erinnerungswert */
function methodIssues(asset: ScheduleAsset): string[] {
  const issues: string[] = [];
  if (asset.method === "degressiv" && asset.usefulLifeMonths) {
    const max = maxDegressiveRate(asset.acquisitionDate, asset.usefulLifeMonths);
    if (max === null) issues.push(`Degressive AfA nur bei Anschaffung vom ${DEGRESSIVE_PERIODS_TEXT} (§ 7 Abs. 2 EStG)`);
    else if (!asset.degressiveRate || asset.degressiveRate < 1) issues.push("Satz der degressiven AfA fehlt");
    else if (asset.degressiveRate > max) issues.push(`Degressiver Satz höchstens ${formatDegressiveRate(max)} bei dieser Nutzungsdauer`);
  }
  if (asset.method !== "degressiv" && asset.degressiveRate) issues.push("Ein degressiver Satz gehört nur zur degressiven AfA");
  if (asset.linearFromYear != null) {
    if (asset.method !== "degressiv") issues.push("Den Wechsel zur linearen AfA gibt es nur bei der degressiven");
    else if (asset.linearFromYear < Number(asset.acquisitionDate.slice(0, 4))) issues.push("Wechsel zur linearen AfA liegt vor der Anschaffung");
  }
  if (asset.method === "elektro") {
    if (asset.kind && asset.kind !== "kfz") issues.push("AfA nach § 7 Abs. 2a EStG nur für Fahrzeuge");
    if (!isElektroDate(asset.acquisitionDate)) issues.push("AfA nach § 7 Abs. 2a EStG nur bei Anschaffung vom 01.07.2025 bis 31.12.2027");
  }
  if (asset.memoValue) {
    if (!allowsMemoValue(asset.method)) issues.push("Erinnerungswert nur bei linearer, degressiver und Elektro-AfA");
    else if (asset.cost <= MEMO_VALUE || (asset.opening && asset.opening.bookValue < MEMO_VALUE)) issues.push("Erinnerungswert braucht mehr als 1 € Buchwert");
  }
  return issues;
}

/**
 * Übernahme degressiver und Elektro-Anlagen: Die AfA hängt am Verlauf seit der Anschaffung, darum nur zum 01.01. eines
 * späteren Jahres und nur, wenn der Restbuchwert zum eigenen Plan passt (je Jahr bis 1 € Rundung). Sonst übernimmst du
 * die Anlage linear mit Restbuchwert und Restnutzungsdauer; das ist der Wechsel nach § 7 Abs. 3 Satz 2 EStG.
 */
function takeoverIssues(asset: ScheduleAsset): string[] {
  const opening = asset.opening!;
  const openingYear = Number(opening.date.slice(0, 4));
  const years = openingYear - Number(asset.acquisitionDate.slice(0, 4));
  if (!opening.date.endsWith("-01-01") || years < 1) {
    return ["Degressive und Elektro-AfA nur zum 01.01. eines Jahres nach der Anschaffung übernehmen"];
  }
  const plan = depreciationSchedule({ ...asset, opening: null, disposalDate: null }, openingYear - 1);
  const expected = plan.find((r) => r.year === openingYear - 1)?.closing ?? 0;
  if (Math.abs(expected - opening.bookValue) > years * 100) {
    const euro = (expected / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const method = asset.method === "elektro" ? "AfA nach § 7 Abs. 2a EStG" : "degressiven AfA";
    return [`Restbuchwert passt nicht zur ${method} (rechnerisch ${euro} €); dann linear übernehmen`];
  }
  return [];
}

/**
 * Abschreibungsplan je Jahr, vom Anschaffungs- bzw. Übernahmejahr bis der Buchwert 0 ist oder die
 * Anlage ausscheidet. Gerundet wird auf die Summe, damit am Ende genau die Anschaffungskosten
 * (bzw. der übernommene Buchwert) abgeschrieben sind. Mit Erinnerungswert bleibt 1 € stehen; der Plan reicht
 * dann bis untilYear (bzw. bis zum Abgang), damit jedes Jahr bis dahin seinen Buchwert hat.
 */
export function depreciationSchedule(asset: ScheduleAsset, untilYear?: number): ScheduleYear[] {
  const issues = assetIssues(asset);
  if (issues.length > 0) throw new AssetError(issues.join(", "));
  if (asset.opening) {
    const transferYear = Number(asset.opening.date.slice(0, 4));
    if (asset.specialDepreciation?.some(({ year, amount }) => year < transferYear && amount > 0)) {
      return depreciationSchedule({ ...asset, opening: null }, untilYear).filter(({ year }) => year >= transferYear);
    }
  }
  if (asset.method === "linear" && asset.specialDepreciation?.some(({ amount }) => amount > 0))
    return linearSpecialSchedule(asset, untilYear, depreciationSchedule);
  if (asset.method === "degressiv" || asset.method === "elektro") return stepSchedule(asset, untilYear, depreciationSchedule);
  const memo = asset.memoValue ? MEMO_VALUE : 0;

  const start = asset.opening?.date ?? asset.acquisitionDate;
  const firstYear = Number(start.slice(0, 4));
  const disposalYear = asset.disposalDate ? Number(asset.disposalDate.slice(0, 4)) : null;
  const cumulativeUntilYearEnd = cumulativeDepreciation(asset, start, memo);

  const yearRow = (year: number, opening: Cents): ScheduleYear => {
    const addition = !asset.opening && year === firstYear ? asset.cost : 0;
    const depreciation = cumulativeUntilYearEnd(year) - cumulativeUntilYearEnd(year - 1);
    const remaining = opening + addition - depreciation;
    const isDisposal = disposalYear === year && asset.method !== "sammelposten";
    return { year, opening, addition, depreciation, disposal: isDisposal ? remaining : 0, closing: isDisposal ? 0 : remaining };
  };
  const rows: ScheduleYear[] = [];
  // Jedes Jahr beginnt beim Buchwert am Ende des Vorjahres
  let bookValue = asset.opening ? asset.opening.bookValue : 0;
  for (let year = firstYear; ; year++) {
    const row = yearRow(year, bookValue);
    rows.push(row);
    if (planEnds(row.closing, memo, year, disposalYear, untilYear)) return rows;
    bookValue = row.closing;
  }
}

/** Kumulierte Abschreibung bis zum Ende eines Jahres, nach Monaten bzw. Jahren seit `start` (Anschaffung bzw. Übernahme) */
function cumulativeDepreciation(asset: ScheduleAsset, start: string, memo: Cents): (year: number) => Cents {
  const base = asset.opening ? asset.opening.bookValue : asset.cost;
  const firstYear = Number(start.slice(0, 4));
  if (asset.method === "linear") {
    const startMonth = monthIndex(start);
    const used = asset.opening ? monthIndex(asset.opening.date) - monthIndex(asset.acquisitionDate) : 0;
    const remaining = Math.max(1, asset.usefulLifeMonths! - used);
    const lastMonth = asset.disposalDate ? monthIndex(asset.disposalDate) : Infinity;
    return (year) => {
      const months = Math.min(year * 12 + 11, lastMonth) - startMonth + 1;
      return Math.min(Math.round((base * Math.min(Math.max(months, 0), remaining)) / remaining), base - memo);
    };
  }
  if (asset.method === "sammelposten") {
    // Abgänge ändern den Sammelposten nicht (§ 6 Abs. 2a Satz 3 EStG)
    const usedYears = asset.opening ? firstYear - Number(asset.acquisitionDate.slice(0, 4)) : 0;
    const remaining = Math.max(1, 5 - usedYears);
    return (year) => Math.round((base * Math.min(Math.max(year - firstYear + 1, 0), remaining)) / remaining);
  }
  return (year) => (year >= firstYear ? base : 0);
}
