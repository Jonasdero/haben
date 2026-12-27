import {
  BANK_CSV_FIELDS,
  type BankCsvField,
  type BankCsvFile,
  type BankCsvMapping,
  changesDuplicateDetection,
  changesSign,
  findSavedHeader,
  initialMapping,
  sameHeader,
  sameMapping,
} from "@haben/import/bank-zuordnung";

export type ZuordnungStart = {
  headerRow: number;
  mapping: BankCsvMapping;
  saved: boolean;
  /** „Vorzeichen umkehren“ war gesetzt und ist mit einer neuen Spalte entfallen; der Dialog sagt es */
  umkehrenEntfallen?: boolean;
  /** Am Konto gespeicherte Zuordnung, mit der der Dialog begann; eigene Änderungen stehen nur in `mapping` */
  gespeichert?: BankCsvMapping;
  /**
   * Eine gespeicherte Zuordnung ist dem Vorschlag gewichen, und dadurch hat sich etwas geändert: Das Konto ist gewechselt,
   * oder seine Zuordnung gilt nach dem Nachladen für eine andere Kopfzeile. Der Dialog sagt es (zeigtZurueckgesetzt).
   */
  zurueckgesetzt?: boolean;
  /** Stand nach dem letzten Wechsel des Kontos, wenn dabei die Felder zum Betrag blieben, statt aus dem Vorschlag zu kommen */
  betragBehalten?: BankCsvMapping;
  /** Woher „Vorzeichen umkehren“ kommt, wenn nicht aus der Zuordnung des gewählten Kontos (hakenVomVorigenKonto) */
  haken?: "selbst" | "voriges Konto";
  /** Die Person hat die Kopfzeile selbst gewählt */
  kopfzeileGewaehlt?: boolean;
};

/** Zählt am Betrag sein Vorzeichen? Sonst sagen Richtung oder Soll und Haben, was ein Ausgang ist (#521). */
export function vorzeichenZaehlt({ columns }: BankCsvMapping): boolean {
  return (["direction", "debit", "credit"] as const).every((key) => (columns[key] ?? null) === null);
}

/** Legt eine Spalte auf ein Feld; „Vorzeichen umkehren“ fällt weg, sobald das Vorzeichen nicht mehr zählt. */
export function mitSpalte(mapping: BankCsvMapping, key: BankCsvField, index: number | null): BankCsvMapping {
  const next = { ...mapping, columns: { ...mapping.columns, [key]: index } };
  return next.invertSign && !vorzeichenZaehlt(next) ? { ...next, invertSign: false } : next;
}

/** Wahl einer Spalte im Dialog */
export function spalteWaehlen(start: ZuordnungStart, key: BankCsvField, index: number | null): ZuordnungStart {
  const mapping = mitSpalte(start.mapping, key, index);
  const entfallen = Boolean(start.umkehrenEntfallen || start.mapping.invertSign) && !vorzeichenZaehlt(mapping);
  return { ...start, mapping, saved: false, umkehrenEntfallen: entfallen };
}

/** Die Person setzt den Haken „Vorzeichen umkehren“ oder nimmt ihn weg */
export function hakenSetzen(start: ZuordnungStart, invertSign: boolean): ZuordnungStart {
  return { ...start, mapping: { ...start.mapping, invertSign }, saved: false, haken: "selbst" };
}

/**
 * Steht am Haken, dass er noch aus der Zuordnung des vorigen Kontos kommt? Nach dem Wechsel bleibt er, wenn die Felder zum
 * Betrag bleiben (bleibendeGruppen). Nicht, wenn die Kontenliste danach für das gewählte Konto denselben Haken bringt.
 */
export function hakenVomVorigenKonto(start: ZuordnungStart | null, stored: BankCsvMapping | null): boolean {
  if (!start?.mapping.invertSign || start.haken !== "voriges Konto") return false;
  return !(stored?.invertSign && sameHeader(stored.header, start.mapping.header));
}

/** Liest Haben mit beiden Zuordnungen den Betrag gleich? Dazu zählen Richtung, Soll und Haben, Vorzeichen und Zahlenformat. */
function gleicherBetrag(a: BankCsvMapping, b: BankCsvMapping): boolean {
  return (
    BETRAG.every((key) => (a.columns[key] ?? null) === (b.columns[key] ?? null)) &&
    a.amountFormat === b.amountFormat &&
    (a.invertSign ?? false) === (b.invertSign ?? false)
  );
}

/**
 * Hinweis am Feld „Konto“, wenn eine gespeicherte Zuordnung dem Vorschlag gewichen ist (zeigtZurueckgesetzt). Den Betrag
 * nennt er, solange die Felder dazu so stehen, wie der Wechsel sie behalten hat. Die Bitte, die Vorschau zu prüfen, fehlt,
 * wenn sie schon am Haken (`vomVorigenKonto`) oder in der Warnung zu „Soll/Haben-Kennzeichen“ (`offen`) steht.
 */
export function zurueckgesetztText(start: ZuordnungStart | null, vomVorigenKonto: boolean, offen: string | null): string {
  const behalten = start?.betragBehalten && gleicherBetrag(start.mapping, start.betragBehalten);
  return [
    `Zu diesem Konto ist für diese Datei keine Zuordnung gespeichert, Haben zeigt deshalb den Vorschlag${behalten ? ", liest den Betrag aber wie vor dem Wechsel" : ""}.`,
    ...(vomVorigenKonto || offen ? [] : ["Prüfe in der Vorschau, ob Ausgänge ein Minus tragen."]),
  ].join(" ");
}

/** „2 Ausgänge, 1 Eingang“: Umgekehrte Vorzeichen fallen so auch ohne Blick auf jeden Betrag auf */
export function richtungenText(amounts: readonly number[]): string {
  const ausgaenge = amounts.filter((amount) => amount < 0).length;
  const eingaenge = amounts.length - ausgaenge;
  return `${ausgaenge} ${ausgaenge === 1 ? "Ausgang" : "Ausgänge"}, ${eingaenge} ${eingaenge === 1 ? "Eingang" : "Eingänge"}`;
}

/**
 * Hinweise, wenn die Zuordnung im Dialog von der am Konto gespeicherten für dieselbe Kopfzeile abweicht; sonst null. Die
 * Warnung zum Vorzeichen nennt die doppelten Umsätze selbst. Der allgemeine Hinweis zu Dubletten steht deshalb nur
 * daneben, wenn sich außer dem Vorzeichen noch etwas geändert hat; er gälte auch mit dem alten Vorzeichen.
 */
export function hinweiseZurZuordnung(stored: BankCsvMapping | null, next: BankCsvMapping): { dubletten: boolean; vorzeichen: boolean } | null {
  if (!stored || !sameHeader(stored.header, next.header)) return null;
  const altesVorzeichen = { ...next, invertSign: stored.invertSign, columns: { ...next.columns, direction: stored.columns.direction ?? null } };
  return { dubletten: changesDuplicateDetection(stored, altesVorzeichen), vorzeichen: changesSign(stored, next) };
}

/** Übernimmt das anfangs gewählte Konto, sobald die Kontenliste eintrifft, solange der Nutzer nicht selbst wählte. */
export function kontoNachladen(konto: string, vorgabe: string, konten: readonly { id: string }[], manuellGeaendert: boolean): string {
  if (manuellGeaendert || !vorgabe || !konten.some((k) => k.id === vorgabe)) return konto;
  return vorgabe;
}

/** Zuordnung, mit der der Dialog für ein Konto beginnt; `chosen` ist eine von Hand gewählte Kopfzeile */
export function zuordnungBeginnen(records: BankCsvFile["records"], stored: BankCsvMapping | null, chosen?: number): ZuordnungStart {
  const start = initialMapping(records, stored, chosen);
  return { ...start, ...(start.saved && { gespeichert: start.mapping }), ...(chosen !== undefined && { kopfzeileGewaehlt: true }) };
}

/**
 * Zuordnung, sobald ein anderes Konto gewählt ist oder am Konto eine andere Zuordnung steht (`stored`). Passt sie zur
 * Datei, gilt sie. Sonst zeigt der Dialog den Vorschlag, dazu, was die Person selbst geändert hat, samt den Feldern, die
 * dazugehören, ohne den Rest der vorigen Zuordnung (#521).
 */
export function zuordnungFuerKonto(bisher: ZuordnungStart, records: BankCsvFile["records"], stored: BankCsvMapping | null): ZuordnungStart {
  if (stored && findSavedHeader(records, stored.header) >= 0) return zuordnungBeginnen(records, stored);
  // Nach einem früheren Wechsel steht schon alles so da; nur der Text am Konto meint jetzt diesen
  if (!bisher.gespeichert) return bisher.zurueckgesetzt ? { ...bisher, betragBehalten: behaltenerBetrag(bisher, records) } : bisher;
  const neu = vorschlagMitAenderungen(bisher, bisher.gespeichert, records);
  const hakenBleibt = neu.mapping.invertSign && bisher.haken !== "selbst";
  return {
    ...neu,
    ...(hakenBleibt && { haken: "voriges Konto" }),
    ...(!sameMapping(bisher.mapping, neu.mapping) && { zurueckgesetzt: true, betragBehalten: behaltenerBetrag(neu, records) }),
  };
}

/** Die Zuordnung, wenn ihr Betrag nicht aus dem Vorschlag für diese Kopfzeile kommt */
function behaltenerBetrag({ headerRow, mapping }: ZuordnungStart, records: BankCsvFile["records"]): BankCsvMapping | undefined {
  return gleicherBetrag(mapping, zuordnungBeginnen(records, null, headerRow).mapping) ? undefined : mapping;
}

/**
 * Steht am Feld „Konto“, dass dort keine Zuordnung für diese Datei gespeichert ist und Haben den Vorschlag zeigt? Nicht,
 * wenn die Kontenliste nach dem Wechsel doch noch eine bringt: Der Dialog lädt sie dann nicht nach, der Satz wäre falsch.
 */
export function zeigtZurueckgesetzt(
  start: ZuordnungStart | null,
  konto: string,
  records: BankCsvFile["records"] | null,
  stored: BankCsvMapping | null,
): boolean {
  const gespeichert = Boolean(records && stored && findSavedHeader(records, stored.header) >= 0);
  return Boolean(konto && start?.zurueckgesetzt) && !gespeichert;
}

/** Was bestimmt, wie Haben den Betrag liest; dazu gehören „Vorzeichen umkehren“ und das Zahlenformat */
const BETRAG: readonly BankCsvField[] = ["amount", "direction", "debit", "credit"];
/** Felder, die nur zusammen gelten; jedes andere steht für sich */
const GRUPPEN: readonly (readonly BankCsvField[])[] = [
  BETRAG,
  ...BANK_CSV_FIELDS.map(({ key }) => key)
    .filter((key) => !BETRAG.includes(key))
    .map((key) => [key]),
];

/** Spalten der Datei, die eine Gruppe belegt; zum Verwendungszweck gehören die weiteren Spalten einer Vorlage */
function spaltenVon(gruppe: readonly BankCsvField[], { columns, extraPurposeColumns = [] }: BankCsvMapping): number[] {
  return [...gruppe.map((key) => columns[key] ?? null), ...(gruppe.includes("purpose") ? extraPurposeColumns : [])].filter((index) => index !== null);
}

/**
 * Gruppen, die beim Wechsel des Kontos bleiben, wie sie im Dialog stehen: die selbst geänderten und jede, deren Vorschlag
 * eine Spalte will, die eine bleibende schon belegt. So passt das Ergebnis immer zusammen, wenn es vorher zusammenpasste.
 */
function bleibendeGruppen(mapping: BankCsvMapping, gespeichert: BankCsvMapping, vorschlag: BankCsvMapping) {
  const selbstGeaendert = (gruppe: readonly BankCsvField[]) =>
    gruppe === BETRAG ? !gleicherBetrag(mapping, gespeichert) : gruppe.some((key) => (mapping.columns[key] ?? null) !== (gespeichert.columns[key] ?? null));
  const bleiben = new Set(GRUPPEN.filter(selbstGeaendert));
  for (;;) {
    const belegt = new Set([...bleiben].flatMap((gruppe) => spaltenVon(gruppe, mapping)));
    const verdraengt = GRUPPEN.find((gruppe) => !bleiben.has(gruppe) && spaltenVon(gruppe, vorschlag).some((index) => belegt.has(index)));
    if (!verdraengt) return bleiben;
    bleiben.add(verdraengt);
  }
}

/** Vorschlag, dazu alles, was die Person an der gespeicherten Zuordnung selbst geändert hat, samt den Feldern, die dazugehören */
function vorschlagMitAenderungen(
  { headerRow, kopfzeileGewaehlt, mapping }: ZuordnungStart,
  gespeichert: BankCsvMapping,
  records: BankCsvFile["records"],
): ZuordnungStart {
  if (sameMapping(gespeichert, mapping)) return zuordnungBeginnen(records, null, kopfzeileGewaehlt ? headerRow : undefined);
  const start = zuordnungBeginnen(records, null, headerRow);
  const bleiben = bleibendeGruppen(mapping, gespeichert, start.mapping);
  const quelle = (key: BankCsvField) => ([...bleiben].some((gruppe) => gruppe.includes(key)) ? mapping : start.mapping);
  const { amountFormat, invertSign } = quelle("amount");
  const { extraPurposeColumns } = quelle("purpose");
  return {
    ...start,
    mapping: {
      header: start.mapping.header,
      columns: Object.fromEntries(BANK_CSV_FIELDS.map(({ key }) => [key, quelle(key).columns[key] ?? null])),
      amountFormat,
      ...(extraPurposeColumns && { extraPurposeColumns }),
      ...(invertSign && { invertSign }),
    },
  };
}

/**
 * Start-Zuordnung für den Dialog `BankCsvZuordnung`: Übernimmt ein nachträglich geladenes `csvMapping` am Konto
 * (etwa nach `router.invalidate()` direkt nach dem ersten Import), solange der Nutzer im Dialog noch nichts von Hand
 * geändert hat. Gilt die gespeicherte inzwischen für eine andere Kopfzeile, bleibt auch die frühere nicht stehen.
 */
export function zuordnungNachladen(
  bisher: ZuordnungStart | null,
  records: BankCsvFile["records"],
  stored: BankCsvMapping | null,
  bearbeitet: boolean,
): ZuordnungStart {
  if (!bisher) return zuordnungBeginnen(records, stored);
  return bearbeitet ? bisher : zuordnungFuerKonto(bisher, records, stored);
}
