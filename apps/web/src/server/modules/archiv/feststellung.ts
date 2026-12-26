import { companyFilename } from "@haben/dokumente";
import { UserError } from "../../errors.ts";
import { euerYear, gbrReport, mitGewerbesteuer } from "../jahreserklaerung/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { gbrReportCsv } from "./gbr-csv.ts";

/**
 * Die CSV der Feststellung zum Herunterladen: nur in der GbR und erst mit Verteilungsschlüssel des Jahres. Sie zeigt auch nach
 * dem Vermerk den aktuellen Stand, der Dateiname nennt deshalb den heutigen Namen der GbR (#2535).
 */
export async function feststellungCsv(year: number): Promise<{ filename: string; bytes: Uint8Array }> {
  const company = await loadCompany();
  if (company.rechtsform !== "gbr") throw new UserError("Diesen Bericht gibt es nur für die GbR.");
  const report = await gbrReport(year, (await euerYear(year)).gewinn);
  if (report.gewichtSumme === 0) throw new UserError("Erfasse zuerst den Verteilungsschlüssel für das Jahr.");
  return { filename: companyFilename(`Feststellung-${year}`, company.name, "csv"), bytes: gbrReportCsv(await mitGewerbesteuer(report)) };
}
