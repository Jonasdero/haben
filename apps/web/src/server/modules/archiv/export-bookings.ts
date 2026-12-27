import { ASSET_KINDS, ASSET_METHODS, CAR_DRIVES, formatDegressiveRate, PAUSCHALE_LABEL } from "@haben/core";
import { and, asc, between, getTableColumns, gte, inArray, lte } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { cashBookFiles, cashEntryFiles } from "../bank/index.ts";
import { accountName, kost1DerPauschale, listAssets, listLeasedVehicles, openingCash, privateUseForYear, vehicleUseForYear } from "../buchhaltung/index.ts";
import { listCostCenters } from "../kostenstellen/index.ts";
import { gbrPartnerDerBuchung } from "../stammdaten/index.ts";
import { csv, type CsvValue, iso, money } from "./csv.ts";
import { today } from "../../today.ts";
import { loadFile } from "../../storage.ts";
import { EXTENSIONS, safeName, uniquePath } from "./export-paths.ts";
import type { ArchiveFile } from "./export-zip.ts";
import { groupBy } from "./group-by.ts";
import { yearEnd, yearStart } from "./jahr.ts";

// Journal, Anlagenverzeichnis, gemietete und geleaste Fahrzeuge, Pauschalen und Kassenbuch des Jahresarchivs

const encoder = new TextEncoder();

/** Herkunft einer Buchung im Journal, wie sie die Datenbank zulässt */
type JournalSource = (typeof schema.journalEntries.$inferInsert)["sourceType"];
const SOURCE_LABELS: Record<JournalSource, string> = {
  // Eigene Buchung neben dem Beleg, wenn dessen Leistung beim Buchen noch nicht ausgeführt war (#693)
  freigabe: "Vorsteuerfreigabe",
  // Zahlung eines bar oder privat bezahlten Belegs, der früher gebucht ist (#2147)
  belegzahlung: "Zahlung zum Beleg",
  invoice: "Rechnung",
  document: "Beleg",
  allocation: "Zahlung",
  asset: "Anlage",
  fahrzeug: "Fahrzeug",
  pauschale: "Pauschale",
  pauschaleArbeitszimmer: "Arbeitszimmer",
  kasse: "Kasse",
  ausbuchung: "Ausbuchung",
  manuell: "Manuell",
  eroeffnung: "Eröffnung",
  ausschuettung: "Ausschüttung",
  lohn: "Lohn",
  import: "Import",
  verrechnung: "Verrechnung",
};

/**
 * Herkunft einer Journalbuchung für die Spalte „Quelle“. Die Zuordnung deckt jeden Wert ab, den das Schema zulässt;
 * eine Herkunft aus einem älteren Stand bleibt roh statt leer.
 */
export function sourceLabel(sourceType: string): string {
  return SOURCE_LABELS[sourceType as JournalSource] ?? sourceType;
}

/** Buchungen, Anlagen, Fahrzeuge, Pauschalen (Eigenbelege) und Kassenbuch des Jahres; heute steht als Stand im PDF des Kassenbuchs */
export async function* bookingFiles(year: number, gbr: boolean, problems: string[] = [], heute = today()): AsyncGenerator<ArchiveFile> {
  yield await journalFile(year, gbr);
  yield await assetsFile(year);
  const fahrzeuge = await vehiclesFile(year);
  if (fahrzeuge) yield fahrzeuge;
  const pauschalen = await pauschalenFile(year);
  if (pauschalen) yield pauschalen;
  // Kassenbuch: mit Anfangsbestand und Bestand nach jeder Zeile; auch wenn nur die Eröffnung einen Bestand bringt
  if ((await db.select({ id: schema.cashEntries.id }).from(schema.cashEntries).limit(1)).length > 0 || (await openingCash()).length > 0) {
    const { csv, pdf } = await cashBookFiles(year, heute);
    yield { path: "kasse/kassenbuch.csv", content: encoder.encode(csv), compress: true };
    // Ein Bericht, der sich nicht setzen lässt, hält das Archiv nicht auf; die Zeilen stehen in der CSV
    try {
      yield { path: "kasse/kassenbuch.pdf", content: pdf(), compress: false };
    } catch (error) {
      problems.push(`Kassenbuch ${year}: PDF nicht erstellt – ${error instanceof Error ? error.message : String(error)}`);
    }
    yield* cashEntryFilesOfYear(year, problems);
  }
}

/** kasse/belege/<Nr.>/: Dateien zu Einlage, Entnahme und Geldtransit (#3377), je laufender Nummer im Kassenbuch ein Ordner */
async function* cashEntryFilesOfYear(year: number, problems: string[]): AsyncGenerator<ArchiveFile> {
  const e = schema.cashEntries;
  const entries = await db
    .select({ id: e.id, number: e.number })
    .from(e)
    .where(and(gte(e.date, yearStart(year)), lte(e.date, yearEnd(year))))
    .orderBy(asc(e.number));
  const files = groupBy(await cashEntryFiles(entries.map((entry) => entry.id)), (file) => file.cashEntryId);
  const used = new Set<string>();
  for (const { id, number } of entries) {
    for (const file of files.get(id) ?? []) {
      const name = safeName(file.filename.replace(/\.(pdf|jpe?g|png)$/i, ""), 100, "Beleg");
      const path = uniquePath(used, `kasse/belege/${number}/${name}.${EXTENSIONS[file.mimeType] ?? "bin"}`);
      try {
        yield { path, content: new Uint8Array(await loadFile(file.sha256)), compress: false };
      } catch {
        problems.push(`Kasse Nr. ${number}: Datei ${file.filename} nicht lesbar.`);
      }
    }
  }
}

/**
 * buchungen/journal.csv: je Zeile einer Buchung des Jahres eine Zeile. Die Beteiligtennummer der GbR ist die der Buchung
 * oder ihrer nachträglichen Zuordnung (#2540), wie in der Feststellung. KOST1 und KOST2 (#3924) stehen immer da, auch leer, und
 * hinten, damit ein Einlesen nach Spaltenposition weiter stimmt.
 */
async function journalFile(year: number, gbr: boolean): Promise<ArchiveFile> {
  const entries = await db
    .select({ ...getTableColumns(schema.journalEntries), gbrPartnerNumber: gbrPartnerDerBuchung() })
    .from(schema.journalEntries)
    .where(and(gte(schema.journalEntries.date, yearStart(year)), lte(schema.journalEntries.date, yearEnd(year))))
    .orderBy(asc(schema.journalEntries.date), asc(schema.journalEntries.createdAt), asc(schema.journalEntries.id));
  const journalLines = entries.length
    ? await db
        .select()
        .from(schema.journalLines)
        .where(
          inArray(
            schema.journalLines.entryId,
            entries.map((e) => e.id),
          ),
        )
        .orderBy(asc(schema.journalLines.credit), asc(schema.journalLines.account))
    : [];
  const linesByEntry = groupBy(journalLines, (l) => l.entryId);
  const journalRows: CsvValue[][] = entries.flatMap((entry) =>
    (linesByEntry.get(entry.id) ?? []).map((line) => [
      entry.date,
      entry.id,
      entry.description,
      sourceLabel(entry.sourceType),
      entry.sourceId,
      entry.kontenrahmen,
      line.account,
      accountName(entry.kontenrahmen, line.account),
      line.debit ? money(line.debit) : "",
      line.credit ? money(line.credit) : "",
      line.taxCode,
      line.basis === null ? "" : money(line.basis),
      entry.reversesId,
      iso(entry.lockedAt),
      iso(entry.createdAt),
      ...(gbr ? [entry.gbrPartnerNumber] : []),
      line.kost1,
      line.kost2,
    ]),
  );
  return {
    path: "buchungen/journal.csv",
    content: csv(
      [
        "Datum",
        "Buchungs-ID",
        "Beschreibung",
        "Quelle",
        "Quell-ID",
        "Kontenrahmen",
        "Konto",
        "Kontoname",
        "Soll",
        "Haben",
        "Steuerschlüssel",
        "Bemessungsgrundlage",
        "Gegenbuchung zu",
        "Festgeschrieben",
        "Erfasst",
        ...(gbr ? ["Beteiligtennummer"] : []),
        "KOST1",
        "KOST2",
      ],
      journalRows,
    ),
    compress: true,
  };
}

/**
 * Hat die Anlage im Jahr eine Zeile im Anlagenverzeichnis? Auch ein voll abgeschriebenes Fahrzeug, das noch privat genutzt wird, und
 * eine Anlage, die nach dem Ende ihres Plans entnommen wurde: Jede Buchung einer Anlage findet dort ihre KOST1 (#3924)
 */
const inAssetsFile = (asset: Awaited<ReturnType<typeof listAssets>>[number], year: number) =>
  asset.schedule.some((row) => row.year === year) || (privateUseForYear(asset, year)?.months.length ?? 0) > 0 || asset.bookedYears.includes(year);

/**
 * anlagen/anlagenverzeichnis.csv, mit der KOST1 der Anlage (#3924): Alle Buchungen einer Anlage gehören zu deren Betrieb, auch die ohne
 * eigene KOST1 wie Privatnutzung und Entnahme (euer-betriebe.ts in @haben/core)
 */
async function assetsFile(year: number): Promise<ArchiveFile> {
  const codes = new Map((await listCostCenters()).map((c) => [c.id, c.code]));
  const assetRows: CsvValue[][] = (await listAssets(year))
    .filter((a) => inAssetsFile(a, year))
    .map((a) => [
      a.name,
      ASSET_KINDS[a.kind].label,
      ASSET_METHODS[a.method],
      a.account,
      a.acquisitionDate,
      money(a.cost),
      a.usefulLifeMonths,
      // Verzeichnis nach § 7a Abs. 8 EStG für die degressive AfA: Satz und Wechsel zur linearen
      a.degressiveRate === null ? "" : formatDegressiveRate(a.degressiveRate),
      a.linearFromYear,
      a.memoValue,
      a.openingDate,
      a.openingBookValue === null ? "" : money(a.openingBookValue),
      money(a.year?.opening ?? 0),
      money(a.year?.addition ?? 0),
      money(a.year?.depreciation ?? 0),
      money(a.year?.specialDepreciation ?? 0),
      money(a.year?.disposal ?? 0),
      money(a.year?.closing ?? 0),
      a.disposalDate,
      // Beim Fahrrad keine Entnahme (#530), der Satz für die Einkommensteuer ist 0 %
      a.privateUse ? `${a.privateUse.vehicle === "fahrrad" ? 0 : a.privateUse.rate / 100} %`.replace(".", ",") : "",
      a.privateUse ? money(a.privateUse.listPrice) : "",
      a.privateUseYear ? money(a.privateUseYear.withdrawal) : "",
      a.privateUseYear ? money(a.privateUseYear.vat) : "",
      a.bookedYears.includes(year),
      a.documentId,
      a.id,
      a.kost1Id && codes.get(a.kost1Id),
    ]);
  return {
    path: "anlagen/anlagenverzeichnis.csv",
    content: csv(
      [
        "Bezeichnung",
        "Art",
        "Abschreibung",
        "Anlagekonto",
        "Anschaffung",
        "Anschaffungskosten",
        "Nutzungsdauer (Monate)",
        "Degressiver Satz",
        "Linear ab",
        "Erinnerungswert",
        "Übernommen zum",
        "Buchwert bei Übernahme",
        "Buchwert Jahresanfang",
        "Zugang",
        "AfA",
        "Sonder-AfA",
        "Abgang (Restbuchwert)",
        "Buchwert Jahresende",
        "Abgangsdatum",
        "Privatnutzung Satz",
        "Bruttolistenpreis",
        "Privatnutzung Entnahme",
        "Privatnutzung Umsatzsteuer",
        "AfA gebucht",
        "Beleg-ID",
        "ID",
        "KOST1",
      ],
      assetRows,
    ),
    compress: true,
  };
}

/** Hat das gemietete oder geleaste Fahrzeug im Jahr eine Zeile, also Privatnutzung oder eine Buchung? */
const inVehiclesFile = (vehicle: Awaited<ReturnType<typeof listLeasedVehicles>>[number], year: number) =>
  vehicleUseForYear(vehicle, year).months.length > 0 || vehicle.bookedYears.includes(year);

/**
 * Welche der Jahre im Anlagenverzeichnis oder bei den geleasten Fahrzeugen eine Zeile haben, nach derselben Regel wie die
 * Dateien. Der Bestand wird einmal geladen, mit den Plänen bis zum letzten Jahr: je Jahr dauerte es bei 1.000 Anlagen Sekunden
 */
export async function yearsWithAssets(years: readonly number[]): Promise<number[]> {
  if (years.length === 0) return [];
  const last = Math.max(...years);
  const assets = await listAssets(last);
  const vehicles = await listLeasedVehicles(last);
  return years.filter((year) => assets.some((a) => inAssetsFile(a, year)) || vehicles.some((v) => inVehiclesFile(v, year)));
}

/** anlagen/fahrzeuge.csv: Privatnutzung gemieteter und geleaster Fahrzeuge (#3085); null ohne Nutzung im Jahr */
async function vehiclesFile(year: number): Promise<ArchiveFile | null> {
  const vehicles = (await listLeasedVehicles(year)).filter((v) => inVehiclesFile(v, year));
  if (vehicles.length === 0) return null;
  return {
    path: "anlagen/fahrzeuge.csv",
    content: csv(
      [
        "Bezeichnung",
        "Antrieb",
        "Satz",
        "Bruttolistenpreis",
        "Umsatzsteuer",
        "Leasing ab",
        "In Haben ab",
        "Leasing bis",
        "Monate",
        "Entnahme",
        "Umsatzsteuer im Jahr",
        "Gebucht",
        "ID",
      ],
      vehicles.map((v) => [
        v.name,
        CAR_DRIVES[v.drive],
        `${v.rate / 100} %`.replace(".", ","),
        money(v.listPrice),
        v.vat,
        v.leaseStart,
        v.openingDate,
        v.leaseEnd,
        v.privateUseYear.months.length,
        money(v.privateUseYear.withdrawal),
        money(v.privateUseYear.vat),
        v.bookedYears.includes(year),
        v.id,
      ]),
    ),
    compress: true,
  };
}

/** pauschalen/pauschalen.csv; null ohne Pauschale im Jahr */
async function pauschalenFile(year: number): Promise<ArchiveFile | null> {
  const pauschalen = await db
    .select({ ...getTableColumns(schema.pauschalen), kost1: kost1DerPauschale() })
    .from(schema.pauschalen)
    .where(between(schema.pauschalen.date, yearStart(year), yearEnd(year)))
    .orderBy(asc(schema.pauschalen.date), asc(schema.pauschalen.createdAt), asc(schema.pauschalen.id));
  if (pauschalen.length === 0) return null;
  return {
    path: "pauschalen/pauschalen.csv",
    content: csv(
      ["Datum", "Art", "Beschreibung", "Angaben", "Betrag", "Storno von", "Buchungs-ID", "Erfasst", "ID", "KOST1"],
      pauschalen.map((p) => [
        p.date,
        PAUSCHALE_LABEL[p.art],
        p.description,
        JSON.stringify(p.details),
        money(p.amount),
        p.reversesId,
        p.journalEntryId,
        p.createdAt.toISOString(),
        p.id,
        p.kost1,
      ]),
    ),
    compress: true,
  };
}
