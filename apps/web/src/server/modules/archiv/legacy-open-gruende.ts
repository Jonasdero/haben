import {
  isKapitalgesellschaft,
  legacyAccountNeutralKind,
  legacyNeutralKind,
  type Gewinnermittlungsart,
  type LegacyAccountKind,
  type LegacyNeutralKind,
  type LegacyOpenAt,
  type Rechtsform,
} from "@haben/core";
import { LEGACY_SOURCE } from "../../../lib/altbestand.ts";
import type { LegacyFileState } from "../../db/schema.ts";
import type { schema } from "../../db/index.ts";
import { takeoverFileIssue } from "./dateistand.ts";
import { categoryTexts } from "./legacy-kategorie.ts";
import { countedPositions, isIncomeTaxName } from "./legacy-open-arten.ts";
import { VAT_REASON, vatPaymentBlocker } from "./legacy-open-ust.ts";
import type { PositionsProblem } from "./legacy-open-positionen.ts";
import type { NonDeductible } from "./sevdesk-kategorie.ts";

type LegacyVoucher = typeof schema.lexofficeVouchers.$inferSelect;
type AccountKinds = (LegacyAccountKind | null)[] | null;

export function sourceLabel(source: LegacyVoucher["source"]): string {
  return source === "sevdesk-export" ? LEGACY_SOURCE[source].product : LEGACY_SOURCE[source].name;
}

/** Belegarten, die als offener Posten nach Haben wandern können */
export const SALES = new Set(["invoice"]);
const PURCHASES = new Set(["purchaseinvoice"]);
const CREDIT_NOTES = new Set(["creditnote", "salescreditnote", "purchasecreditnote"]);
/** In der Liste, auch wenn nicht übernehmbar: Am Stichtag offene Gutschriften und Einnahmebelege fehlten sonst ohne Grund */
export const LISTED_TYPES = new Set([...SALES, ...PURCHASES, ...CREDIT_NOTES, "salesinvoice"]);

/**
 * Was weder Einnahme noch Ausgabe ist, ist kein offener Posten: Als Beleg übernommen, zählte etwa eine Privatentnahme bei der
 * Zahlung als Betriebsausgabe (§ 4 Abs. 1 Satz 2, § 12 Nr. 1 EStG), die Tilgung eines Darlehens ebenso. Die Zahlung ordnet man
 * im Bankabgleich der passenden Art zu. Wie im Abgleich (legacyNeutralKind) nach Rechtsform: In GmbH und UG sind Steuern vom
 * Einkommen und das Konto des Gesellschafters neutral; im Einzelunternehmen ist die Gewerbesteuer keine Betriebsausgabe
 * (§ 4 Abs. 5b EStG, siehe ownerTaxBlocker).
 */
const NEUTRAL_REASONS: Record<LegacyNeutralKind, (direction: LegacyVoucher["direction"]) => string> = {
  privat: (direction) =>
    `${direction === "einnahme" ? "Privateinlage" : "Privatentnahme"} – kein offener Posten; die Zahlung im Bankabgleich als „Privat“ zuordnen`,
  gesellschafter: () => "Gesellschafter – kein offener Posten; die Zahlung im Bankabgleich als „Gesellschafter (Verrechnungskonto)“ zuordnen",
  // Lexoffice kennt nur den Namen der Kategorie; „Darlehen“ und „Stammkapital“ ergeben dort dieselbe Art (legacy-einordnung.ts)
  kapital: () => "Stammkapital oder Darlehen – kein offener Posten; ein Darlehen im Bankabgleich als „Darlehen“ zuordnen, Stammkapital in Haben direkt buchen",
  ertragsteuern: () => "Steuern vom Einkommen – kein offener Posten; die Zahlung im Bankabgleich als „Steuerzahlung“ zuordnen",
  umsatzsteuer: () => VAT_REASON,
  geldtransit: () => "Geldtransit – kein offener Posten; die Zahlung im Bankabgleich als „Geldtransit“ zuordnen",
};
const LOAN_REASON = "Darlehen – kein offener Posten; die Zahlung im Bankabgleich als „Darlehen“ zuordnen";

/*
 * Steuern des Einzelunternehmers: Im Abgleich zählt die Gewerbesteuer als Ausgabe der alten Bücher, als Beleg übernommen
 * zöge Haben sie aber als Betriebsausgabe ab. Sie ist keine (§ 4 Abs. 5b EStG), ebenso wenig die nicht abziehbaren Zinsen und
 * Zuschläge zu Steuern aus sevDesk (legacy-kontoart.ts); Haben führt sie über „Steuerzahlung“ nur
 * nachrichtlich. Einkommen- und Kirchensteuer sind privat (§ 12 Nr. 3 EStG); Lexoffice setzt dafür nicht immer „privat“.
 */
const TRADE_TAX_REASON =
  "Gewerbesteuer oder nicht abziehbare Nebenleistung zu Steuern – keine Betriebsausgabe, kein offener Posten; die Zahlung im Bankabgleich als „Steuerzahlung“ zuordnen";
const INCOME_TAX_REASON = "Einkommensteuer – privat, kein offener Posten; die Zahlung im Bankabgleich als „Steuerzahlung“ zuordnen";

function ownerTaxBlocker(voucher: LegacyVoucher, accountKinds: AccountKinds, rechtsform: Rechtsform): string | null {
  if (isKapitalgesellschaft(rechtsform) || !accountKinds?.length) return null;
  // Dieselben Kategorien wie für die Kontoart (namedAccountKinds): eine ohne Betrag ändert den Grund nicht
  const names = countedPositions(voucher.categories).flatMap((c) => categoryTexts(voucher, c));
  // sevDesk nennt das Konto; dessen Kontoart „privat“ sagt schon genug
  if (voucher.source !== "sevdesk" && accountKinds.every((k) => k === "privat") && names.length > 0 && names.every(isIncomeTaxName)) return INCOME_TAX_REASON;
  const trade = accountKinds.filter((k) => k === "ertragsteuern").length;
  return trade === 0 ? null : trade === accountKinds.length ? TRADE_TAX_REASON : mixedReason(voucher);
}

const mixedReason = (voucher: LegacyVoucher) =>
  `teils Privates, Gesellschafter, Darlehen, Geldtransit, Umsatzsteuer an das Finanzamt oder Steuern vom Einkommen – in ${sourceLabel(voucher.source)} prüfen, nur den betrieblichen Teil von Hand erfassen und den Rest der Zahlung im Bankabgleich zuordnen`;

function neutralBlocker(voucher: LegacyVoucher, accountKinds: AccountKinds, rechtsform: Rechtsform): string | null {
  // Kontoart je Position, bei sevDesk auch mit Umsatzsteuer. Liegt nur ein Teil auf einem solchen Konto, lässt sich der Beleg
  // nicht als Ganzes übernehmen.
  const kinds = (accountKinds ?? []).map((k) => legacyAccountNeutralKind(k, rechtsform));
  if (kinds.some((k) => k !== null) && new Set(kinds).size > 1) return mixedReason(voucher);
  if (accountKinds?.length && accountKinds.every((k) => k === "darlehen")) return LOAN_REASON;
  const kind =
    kinds[0] ??
    legacyNeutralKind(
      { privat: (voucher.raw as { privat?: unknown }).privat === true, categories: voucher.categories.map((c) => c.name), tax: voucher.tax },
      rechtsform,
    );
  return kind ? NEUTRAL_REASONS[kind](voucher.direction) : null;
}

/*
 * Ein übernommener Beleg ist sofort gebucht, und Haben zieht von der Kategorie Bewirtung immer 70 % ab. Steht eine
 * Position ohne abziehbare daneben auf dem Konto der nicht abziehbaren Bewirtung (etwa unangemessen hoch oder ohne Nachweis,
 * § 4 Abs. 5 Satz 1 Nr. 2 EStG), wäre das zu viel; eine Kategorie ganz ohne Abzug hat Haben nicht. Nur bei EÜR: Mit Bilanz bucht die Übernahme
 * Saldenvortrag an Verbindlichkeiten, der Aufwand steht in den alten Büchern (openingDocumentPosting).
 */
const NON_DEDUCTIBLE_REASONS: Record<NonNullable<NonDeductible>, string> = {
  ganz: "Ganz nicht abzugsfähige Bewirtung – Haben zöge 70 % als Betriebsausgabe ab; das Konto in sevDesk prüfen und die Buchung mit der Steuerberatung klären",
  anteil:
    "Mehr als 30 % der Bewirtung stehen auf dem Konto der nicht abzugsfähigen – Haben zöge 70 % der ganzen Bewirtung ab; in sevDesk prüfen und von Hand erfassen, sonst mit der Steuerberatung klären",
  unklar:
    "Bewirtung unklar – sevDesk nennt zum Konto die Nummern für abziehbare und für nicht abzugsfähige Bewirtung; in sevDesk prüfen, abziehbare von Hand erfassen, sonst mit der Steuerberatung klären",
};

/** Nur bei EÜR, wie NON_DEDUCTIBLE_REASONS: Mit Bilanz steht das Anlagegut in den alten Büchern, gebucht wird nur die Verbindlichkeit */
const ASSET_REASON =
  "Anlagegut – Haben zöge die ganze Zahlung als Ausgabe ab, abziehbar ist aber nur die Abschreibung, bei Grund und Boden oder Beteiligungen sind es die Kosten erst bei Verkauf oder Entnahme; nicht als Beleg erfassen, bewegliche Güter unter Anlagen übernehmen, falls sie dort fehlen, und die Zahlung mit der Steuerberatung klären";

/** Sie mindert die Anschaffungskosten; Gutschriften zu Anlagen kann Haben nicht buchen (docs/anlagen.md) */
const ASSET_CREDIT_REASON =
  "Gutschrift zu einem Anlagegut – sie mindert die Anschaffungskosten, Haben zählte sie als geringere Ausgabe; mit der Steuerberatung klären";

/** Mehrere Kategorien, die sich nicht aufteilen lassen (takeoverPositions): Eine für alles stünde nach dem Übernehmen gesperrt in der EÜR */
const POSITIONS_REASONS: Record<NonNullable<PositionsProblem>, string> = {
  amounts: "Kategorien der Positionen passen nicht zu Netto und Steuersatz des Belegs",
  unsplit: "Mehrere Kategorien ohne Betrag je Kategorie",
};

/**
 * Gutschriften übernimmt Haben nach ihrer Richtung (legacy-open-uebernahme.ts): die eines Lieferanten als Beleg mit negativen
 * Beträgen, eine im Gutschriftverfahren (§ 14 Abs. 2 Satz 5 UStG, Honorar und Provision aus sevDesk) wie eine Eingangsrechnung,
 * eine an einen Kunden als Korrektur. Eine Gutschrift auf ein Buchungskonto, dessen Art Haben nicht erkennt, hat keine
 * sichere Richtung.
 */
function typeBlocker(type: string, accountingTypeUnclear: boolean): string | null {
  if (CREDIT_NOTES.has(type) && accountingTypeUnclear)
    return "Gutschrift auf ein Buchungskonto, das Haben nicht erkennt – in der Belegansicht einordnen, dann übernehmen";
  if (type === "salesinvoice") return "Einnahmebeleg – Haben übernimmt nur Rechnungen aus dem Rechnungsmodul; den Zahlungseingang in Haben direkt buchen";
  return null;
}

export interface BlockerInput {
  state: LegacyOpenAt;
  cutoff: string;
  hasPdf: boolean;
  fileState: LegacyFileState | null;
  accountKinds: AccountKinds;
  rechtsform: Rechtsform;
  /** Brutto mit dem Vorzeichen der effektiven Richtung: Honorar und Provision aus sevDesk positiv (sevdesk-richtung.ts) */
  effectiveGross: number;
  /** sevDesk-Gutschrift auf ein Buchungskonto ohne erkannte Art (altbestand-kontoart.ts) */
  accountingTypeUnclear: boolean;
  /** Eine Position gehört ins Anlagenverzeichnis (hasAsset in legacy-open-arten.ts) */
  asset: boolean;
  /** Nicht abziehbare Bewirtung aus sevDesk ohne abziehbare daneben (nonDeductible in sevdesk-kategorie.ts) */
  nonDeductible: NonDeductible;
  /** Kategorien der Positionen eines Ausgabebelegs lassen sich nicht übernehmen (takeoverPositions) */
  positionsProblem: PositionsProblem;
  /** Am Tag nach dem Stichtag, an dem Haben die Übernahme bucht */
  gewinnermittlung: Gewinnermittlungsart;
}

/** Warum sich ein Posten nicht übernehmen lässt; null = übernehmbar */
export function blockerFor(voucher: LegacyVoucher, input: BlockerInput): string | null {
  const {
    state,
    cutoff,
    hasPdf,
    fileState,
    accountKinds,
    rechtsform,
    effectiveGross,
    accountingTypeUnclear,
    asset,
    nonDeductible,
    positionsProblem,
    gewinnermittlung,
  } = input;
  const vat = vatPaymentBlocker(voucher, accountKinds);
  if (vat) return vat;
  const neutral = ownerTaxBlocker(voucher, accountKinds, rechtsform) ?? neutralBlocker(voucher, accountKinds, rechtsform);
  if (neutral) return neutral;
  if (voucher.currency !== "EUR") return "Fremdwährung";
  if (voucher.date > cutoff) return "nach dem Stichtag ausgestellt – gehört in die Bücher von Haben; dort als Rechnung bzw. Beleg erfassen";
  if (asset && gewinnermittlung === "euer") return effectiveGross < 0 ? ASSET_CREDIT_REASON : ASSET_REASON;
  if (nonDeductible && gewinnermittlung === "euer") return NON_DEDUCTIBLE_REASONS[nonDeductible];
  if (positionsProblem && gewinnermittlung === "euer")
    return `${POSITIONS_REASONS[positionsProblem]} – in ${sourceLabel(voucher.source)} prüfen und von Hand erfassen`;
  const type = typeBlocker(voucher.type, accountingTypeUnclear);
  if (type) return type;
  if (state.issue) return `Stand am Stichtag unklar (${state.issue}) – in ${sourceLabel(voucher.source)} prüfen und von Hand erfassen`;
  // Die Rechnung in Haben trägt den Betrag des Original-PDFs; offen ist dort, was keine Zahlung im Bankabgleich deckt.
  // Eine Zahlung vor dem Stichtag hat keinen Bankumsatz in Haben, eine Ausbuchung änderte die Steuer (§ 17 Abs. 1 UStG).
  if (state.open !== Math.abs(voucher.gross))
    return `bis zum Stichtag teilweise bezahlt – Restbetrag erst in ${sourceLabel(voucher.source)} ausgleichen oder in Haben direkt buchen`;
  if (voucher.taxes.some((t) => ![1900, 700, 0].includes(t.rate))) return "Steuersatz, den Haben nicht kennt";
  // Negativ nur als Gutschrift: vom Lieferanten ein Beleg, an einen Kunden eine Korrektur
  if (effectiveGross === 0 || (effectiveGross < 0 && voucher.direction === "einnahme" && !CREDIT_NOTES.has(voucher.type))) return "Betrag nicht positiv";
  // Dateistand (#345): ein fehlendes XML neben dem PDF blockiert ebenso, das XML einer E-Rechnung ist das Original
  // Ein fehlender Anhang oder ein fehlgeschlagener Abruf blockiert auch neben einer anderen Datei, etwa einem weiteren Anhang aus Lexoffice oder einer
  // später in sevDesk genannten Datei (#472): Unvollständig Abgerufenes übernimmt Haben nicht ohne Rückfrage (Konventionen, „Umzüge“)
  if (fileState === "anhang_fehlt" || fileState === "abruf_fehlgeschlagen" || !hasPdf)
    return takeoverFileIssue(fileState, voucher.source, voucher.raw.quelle) ?? `keine Datei aus ${sourceLabel(voucher.source)}`;
  return null;
}
