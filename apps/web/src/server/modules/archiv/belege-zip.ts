import { inArray } from "drizzle-orm";
import { type BelegAuswahl, belegZustand, istVorlagegrundlage } from "../../../lib/belegliste.ts";
import { db, schema } from "../../db/index.ts";
import { loadFile } from "../../storage.ts";
import { belegtreffer } from "../belege/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { EXTENSIONS } from "./export-paths.ts";
import { type ListenEintrag, type ListenZip, listeAlsZip } from "./listen-zip.ts";

type Beleg = Awaited<ReturnType<typeof belegtreffer>>[number];

type Betraege = Pick<ListenEintrag, "net" | "tax" | "gross">;

/**
 * Beträge je Beleg, wie sie auf ihm stehen; die Liste selbst lädt nur das Brutto. Bei § 13b und innergemeinschaftlichem
 * Erwerb steht keine Steuer auf der Rechnung, `tax` hat Haben berechnet (euroAmounts). Ohne Betrag, etwa vor dem Auslesen
 * oder bei Fremdwährung ohne Kurs, bleiben die Felder leer wie in der Liste das „–“, ebenso bei abgelegten Belegen und
 * Verträgen (betragText): Wer die Spalte summiert, zählte sie sonst mit
 */
async function betraegeJeBeleg(belege: readonly Beleg[]): Promise<Map<string, Betraege>> {
  const { id, net, tax, gross, reverseCharge } = schema.documents;
  const ids = belege.filter((beleg) => !istVorlagegrundlage(belegZustand(beleg))).map((beleg) => beleg.id);
  const rows = ids.length > 0 ? await db.select({ id, net, tax, gross, reverseCharge }).from(schema.documents).where(inArray(id, ids)) : [];
  return new Map(rows.filter((row) => row.gross !== 0).map((row) => [row.id, { ...row, tax: row.reverseCharge ? 0 : row.tax }]));
}

/** Wie in der Liste der Lieferant, vor dem Auslesen der Dateiname, hier ohne Endung */
const nameVon = ({ supplierName, filename }: Beleg) => supplierName || filename.replace(/\.[^.]+$/, "");

/** Die Belege, die die Liste mit dieser Auswahl zeigt, als ZIP mit den Originaldateien (#4059); Filter und Reihenfolge aus `belegtreffer` */
export async function belegeZip(auswahl: BelegAuswahl, now: Date, grenze?: number): Promise<ListenZip> {
  const { name: firma, kontenrahmen } = await loadCompany();
  const belege = await belegtreffer(auswahl, kontenrahmen);
  const summen = await betraegeJeBeleg(belege);
  const eintraege = belege.map((beleg) => ({
    nummer: beleg.invoiceNumber,
    datum: beleg.documentDate,
    name: nameVon(beleg),
    net: summen.get(beleg.id)?.net,
    tax: summen.get(beleg.id)?.tax,
    gross: summen.get(beleg.id)?.gross,
    dateien: async () => [{ endung: EXTENSIONS[beleg.mimeType] ?? "bin", inhalt: new Uint8Array(await loadFile(beleg.sha256)) }],
  }));
  return listeAlsZip(eintraege, { art: "Belege", firma, now, grenze });
}
