import { GWG_LIMIT, hatEigenschaft, isKapitalgesellschaft, legacyNeutralKind, PRIVATENTNAHME, type LegacyAccountKind, type Rechtsform } from "@haben/core";
import type { LegacyCategoryRow, LegacySource } from "../../db/schema.ts";
import { papierkramCategoryAccountKind } from "@haben/import";
import { categoryTexts, ownKeyOf } from "./legacy-kategorie.ts";
import { sevdeskPositionAccountsOf, sevdeskPositionCategories, type SevdeskAccountCategories } from "./sevdesk-kategorie.ts";

/*
 * Was als Beleg übernommen falsch in der EÜR stünde (#3629): Privates, Darlehen und Steuern vom Einkommen sind keine Ausgabe, ein
 * Anlagegut ist es erst über die AfA. sevDesk nennt dazu das Buchungskonto, die übrigen Quellen nur den Namen der Kategorie. Der
 * Name zählt nur, wenn er eindeutig ist; alles andere bleibt Ausgabe.
 */

export interface KindVoucher {
  source: LegacySource;
  direction: "einnahme" | "ausgabe";
  raw: Record<string, unknown>;
  /** effectivePositions */
  positions: readonly LegacyCategoryRow[];
}

/** Einkommensteuer samt Zuschlagsteuern, privat (§ 12 Nr. 3 EStG); mit „Lohn“ ist es die der Angestellten und Betriebsausgabe */
export const isIncomeTaxName = (name: string): boolean => /einkommens?steuer|kirchensteuer|solidarit(ä|ae)tszuschlag/i.test(name) && !/lohn/i.test(name);

/** Kosten der Finanzierung, auch wenn der Name ein Darlehen nennt: „Zinsen Darlehen“ */
const LOAN_COSTS = /zins|gebühr|gebuehr|kosten|aufwand|aufwend|beratung|versicherung|provision|disagio|damnum/i;
/** Kosten, auch wenn der Name Privates nennt: „Private Kfz-Nutzung“, „Fahrten Privat-Pkw“ */
const PRIVATE_COSTS =
  /zins|gebühr|gebuehr|kosten|aufwand|aufwend|lohn|gehalt|nutzung|fahrt|reise|pkw|kfz|fahrzeug|anteil|kunde|miete|beratung|werbung|provision/i;

// Bezeichnungen in Lexware Office: „Privatentnahmen allgemein“, „Privateinlagen“, „Darlehen“, „Tilgung“ (Hilfe-Artikel 548152 und 548673).
// Entnahme und Einlage bleiben es, auch wenn der Name sagt, wofür („Privatentnahme Miete“)
const LOAN = /darlehen|(?<!ak)kredit(?![\s-]*karte|or|it|institut|vermittlung|auskunft)/i;
/** Nicht als Teil der Kosten selbst: „Tilgungsgebühr“ */
const REPAYMENT = /(tilgung|r(ü|ue)ckzahlung)(?!s?-?(zins|geb|kosten|aufw))/i;
const WITHDRAWAL = /privat(e[nrs]?)?[\s-]*(entnahme|einlage)/i;
/** Steuer auf Kapitalerträge, im Einzelunternehmen auf die Einkommensteuer angerechnet (§ 36 Abs. 2 Nr. 2 EStG) */
const CAPITAL_TAX = /kapitalertrags?steuer|abgeltungs?steuer|zinsabschlag/i;
/** Spenden sind Sonderausgabe (§ 10b EStG); „Privat“ allein oder mit Konto, Vorsorge und Ähnlichem, nicht „Privatunterricht“ oder „Privatpatienten“ */
const PRIVATE = /(?<!\p{L})privat(?![\p{L}-])|privat(e[nrs]?)?[\s-]*(ausgabe|konto|steuer|spende|vorsorge|\p{L}*versicherung)|(?<!\p{L})spenden?(?!\p{L})/iu;

/** Tilgung und Zinsen in einem Betrag */
const repaysWithCosts = (name: string): boolean => REPAYMENT.test(name) && (LOAN.test(name) || /tilgung/i.test(name)) && LOAN_COSTS.test(name);

/**
 * Kontoarten eines Namens im Einzelunternehmen, zwei nur bei „Tilgung und Zinsen“. Gewerbesteuer (§ 4 Abs. 5b EStG) und
 * Einkommensteuer auch mit ihren Nebenleistungen wie Zinsen. `expense`: Die Quelle nennt eine Ausgabenkategorie von Haben, dann
 * zählen nur noch die Steuern am Namen.
 */
function ownerKinds(name: string, expense: boolean): (LegacyAccountKind | null)[] {
  if (/gewerbesteuer/i.test(name)) return ["ertragsteuern"];
  if (isIncomeTaxName(name) || CAPITAL_TAX.test(name)) return ["privat"];
  if (expense) return [null];
  if (WITHDRAWAL.test(name)) return ["privat"];
  if (repaysWithCosts(name)) return ["darlehen", null];
  if (LOAN.test(name) || /tilgung/i.test(name)) return [LOAN_COSTS.test(name) ? null : "darlehen"];
  if (/geldtransit/i.test(name)) return [LOAN_COSTS.test(name) ? null : "geldtransit"];
  return [PRIVATE.test(name) && !PRIVATE_COSTS.test(name) ? "privat" : null];
}

/** GmbH und UG wie im Abgleich; der hält „Tilgung und Zinsen“ für Zinsen und kennt nur „Darlehen“, nicht „Kredit“ */
function corporateKinds(name: string, rechtsform: Rechtsform): (LegacyAccountKind | null)[] {
  if (repaysWithCosts(name)) return ["kapital", null];
  if (!/darlehen/i.test(name) && LOAN.test(name) && !LOAN_COSTS.test(name)) return ["kapital"];
  return [legacyNeutralKind({ privat: false, categories: [name], tax: 0 }, rechtsform)];
}

/** Positionen mit Betrag; nennt die Quelle zu keiner einen, alle */
export function countedPositions(positions: readonly LegacyCategoryRow[]): readonly LegacyCategoryRow[] {
  const withAmount = positions.filter((p) => p.net !== 0 || p.tax !== 0);
  return withAmount.length > 0 ? withAmount : positions;
}

/** Der Schlüssel nennt eine Ausgabenkategorie von Haben und geht dem Namen vor (categoryFor); „Sonstiges“ sagt nichts */
function hasExpenseKey(position: LegacyCategoryRow, source: LegacySource): boolean {
  const key = ownKeyOf(position.categoryId, source);
  return key !== null && key !== "sonstiges" && hatEigenschaft(key, "aufwand");
}

/**
 * Kontoart je Kategorie eines Belegs nach ihrem Namen, bei Accountable und JSON-Paketen auch nach dem Schlüssel von Haben. Eine
 * Position mit Umsatzsteuer ist Leistungsaustausch und bleibt Ausgabe, wie in legacyNeutralKind. Null bei sevDesk (Kontostamm).
 */
export function namedAccountKinds(voucher: KindVoucher, rechtsform: Rechtsform): (LegacyAccountKind | null)[] | null {
  if (voucher.source === "sevdesk") return null;
  return countedPositions(voucher.positions).flatMap((position) => {
    if (position.tax !== 0) return [null];
    if (ownKeyOf(position.categoryId, voucher.source) === PRIVATENTNAHME) return ["privat" as const];
    return categoryTexts(voucher, position).flatMap((name) => {
      // Umsatzsteuer an das Finanzamt und weitere Standardnamen von Papierkram, hier je Kategorie statt für den ganzen Beleg
      const stated = voucher.source === "papierkram-export" ? papierkramCategoryAccountKind(name) : null;
      // Das Muster dort trifft jedes „privat“, auch in „Werbung Privatkunden“
      const privateCosts = /privat/i.test(name) && PRIVATE_COSTS.test(name) && !WITHDRAWAL.test(name);
      if (stated && !privateCosts) return [stated];
      return isKapitalgesellschaft(rechtsform) ? corporateKinds(name, rechtsform) : ownerKinds(name, hasExpenseKey(position, voucher.source));
    });
  });
}

/** Kontoart für die Übernahme: Die aus den Rohdaten geht vor; Papierkram ordnet dort einen Beleg mit mehreren Kategorien nur als Ganzes ein */
export function openAccountKinds(
  voucher: KindVoucher,
  stated: (LegacyAccountKind | null)[] | null,
  rechtsform: Rechtsform,
): (LegacyAccountKind | null)[] | null {
  return stated?.some((kind) => kind !== null) ? stated : (namedAccountKinds(voucher, rechtsform) ?? stated);
}

/** Das Anlagevermögen selbst oder Güter, die nie geringwertig sind: § 6 Abs. 2 EStG gilt nur für bewegliche abnutzbare */
const FIXED_ASSETS =
  /anlagevermögen|anlagevermoegen|anlagegut|anlagegüter|sachanlage|(?<!\p{L})(grundstücke?|grund und boden|\p{L}*gebäude|immobilien?|beteiligung(en)?|finanzanlagen?|wertpapiere?|(firmen|geschäfts|praxis)wert|immaterielle\p{L}*)(?!\p{L})/iu;
/** Namen wie die DATEV-Anlagekonten (ASSET_ACCOUNT_NAMES), dazu „Anschaffungen“ aus Lexware Office (Hilfe-Artikel 548146) */
const ASSET_NAMES =
  /(?<!\p{L})((?!suchmaschine)\p{L}*maschinen?|technische anlagen|pkw|lkw|\p{L}*fahrzeuge?|(kraft|personenkraft|lastkraft|firmen|dienst|geschäfts)?wagen|fahrzeugkauf|büromöbel|fuhrpark|transportmittel|(büro|laden|betriebs|geschäfts)?(einrichtung|ausstattung)|anschaffung(en|s(neben)?kosten)?)(?!\p{L})/iu;
const RUNNING_COSTS =
  /kosten|aufwand|aufwend|reparatur|wartung|instandhaltung|(?<!ver)miet|vermietung|(?<!an)leih|leasing|versicherung|steuer|zins|gebühr|abschreibung|nutzung|reinigung|treibstoff|kraftstoff|benzin|diesel|tanken|maut|tüv|ersatzteil|betriebsstoff|hilfsstoff|pacht|hausmeister|heizung|müll|abgabe|renovierung/i;

/** `credit`: Gutschrift. Die GWG-Grenze gilt für die Anschaffung, deren Betrag eine Gutschrift nicht nennt */
function isNamedAsset(name: string, net: number, credit: boolean): boolean {
  if (RUNNING_COSTS.test(name.replace(/anschaffungs(neben)?kosten/gi, "Anschaffung"))) return false;
  // Über fünf Jahre verteilt, schon ab 250,01 € (§ 6 Abs. 2a EStG)
  if (/sammelposten/i.test(name)) return true;
  if (/gwg|geringwertig/i.test(name)) return false;
  // Bis zur GWG-Grenze ist der ganze Betrag im Jahr der Anschaffung abziehbar (§ 6 Abs. 2 EStG)
  return FIXED_ASSETS.test(name) || ((credit || net > GWG_LIMIT) && ASSET_NAMES.test(name));
}

/** Ob eine Position eines Ausgabebelegs ins Anlagenverzeichnis gehört: Übernommen stünde sie ganz im Aufwand, neben der AfA der Anlage */
export function hasAsset(voucher: KindVoucher, known: SevdeskAccountCategories): boolean {
  if (voucher.direction !== "ausgabe") return false;
  if (voucher.source === "sevdesk") {
    const categories = sevdeskPositionCategories(voucher.positions, sevdeskPositionAccountsOf(voucher.raw), known) ?? [];
    return categories.some((category, i) => category?.art === "anlage" && (voucher.positions[i]!.net !== 0 || voucher.positions[i]!.tax !== 0));
  }
  const credit = voucher.positions.reduce((sum, p) => sum + p.net, 0) < 0;
  return countedPositions(voucher.positions).some(
    (position) =>
      ownKeyOf(position.categoryId, voucher.source) === "anlage" ||
      (!hasExpenseKey(position, voucher.source) && categoryTexts(voucher, position).some((name) => isNamedAsset(name, position.net, credit))),
  );
}
