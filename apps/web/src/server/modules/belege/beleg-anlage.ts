import { abziehbareSteuer, assetAccount } from "@haben/core";
import { schema, type Tx } from "../../db/index.ts";
import type { Company } from "../stammdaten/index.ts";
import { documentAssetMethod } from "./buchungsreife.ts";
import type { Document } from "./documents.ts";
import { einzigePosition, type Belegposition } from "./positionen.ts";

/** Die Anlage, die beim Buchen eines Belegs der Kategorie „anlage“ entsteht */
export async function anlageAusBeleg(
  tx: Tx,
  id: string,
  asset: NonNullable<Document["asset"]>,
  positionen: readonly Belegposition[],
  company: Company,
  buchungstag: string,
  netto: number,
  wirksameBetraege: readonly { tax: number; vorsteuerAnteil: number | null }[],
): Promise<void> {
  // Ein Anlagegut lässt sich nicht aufteilen (splitIssues): Sein Satz hat nie verschiedene Anteile je Position (null)
  const betraege = wirksameBetraege.map((a) => {
    if (a.vorsteuerAnteil === null) throw new RangeError("Ein Anlagegut mit verschiedenen Vorsteueranteilen gibt es nicht");
    return { ...a, vorsteuerAnteil: a.vorsteuerAnteil };
  });
  const kontierung = einzigePosition(positionen);
  await tx.insert(schema.assets).values({
    name: asset.name,
    kind: asset.kind,
    method: asset.method,
    account: assetAccount(asset.kind, asset.method, company.kontenrahmen),
    // Mit der Buchung, damit Anlagenkonto und Anlagenverzeichnis im selben Jahr stehen (Erwerb mit später Rechnung, #2139)
    acquisitionDate: buchungstag,
    // Nicht abziehbare Vorsteuer gehört zu den Anschaffungskosten (§ 9b Abs. 1 EStG).
    cost: netto + betraege.reduce((sum, a) => sum + a.tax - abziehbareSteuer(a.tax, a.vorsteuerAnteil), 0),
    ...documentAssetMethod(asset, buchungstag),
    documentId: id,
    kost1Id: kontierung?.kost1Id ?? null,
    kost2Id: kontierung?.kost2Id ?? null,
  });
}
