import { SPHAEREN_ZUORDNUNGEN } from "@haben/core";
import { type CostCenter, listBetriebe, listCostCenters } from "../kostenstellen/index.ts";
import { csv } from "./csv.ts";
import type { ArchiveFile } from "./export-zip.ts";

/**
 * stammdaten/kostenstellen.csv (#3924): alle Kostenstellen, auch archivierte, zu den Kennungen in Journal und Pauschalen. Die Zeile
 * ohne Kennung nennt den Betrieb für Buchungen ohne KOST1, sonst wäre er aus dem Archiv nicht abzulesen. Zuordnungen stehen auch da,
 * wenn Betriebe oder Sphären ausgeschaltet sind: Gebuchte Zeilen behalten sie.
 */
export async function costCentersFile(): Promise<ArchiveFile> {
  const [costCenters, betriebe] = await Promise.all([listCostCenters(), listBetriebe()]);
  const betriebNames = new Map(betriebe.map((b) => [b.id, b.name]));
  const assignment = (c: CostCenter) => (c.betriebId ? betriebNames.get(c.betriebId) : c.sphaere && SPHAEREN_ZUORDNUNGEN[c.sphaere]);
  return {
    path: "stammdaten/kostenstellen.csv",
    content: csv(
      ["Feld", "Kennung", "Name", "Betrieb oder Sphäre"],
      [
        ...betriebe.filter((b) => b.isFallback).map((b) => ["KOST1", "", "Ohne KOST1", b.name]),
        ...costCenters.map((c) => [c.dimension.toUpperCase(), c.code, c.name, assignment(c)]),
      ],
    ),
    compress: true,
  };
}
