import {
  feststellungFehler,
  hinterlegungBilanz,
  hinterlegungFrist,
  hinterlegungMaengel,
  isKapitalgesellschaft,
  type HinterlegungBilanz,
  type HinterlegungFirma,
} from "@haben/core";
import { buildHinterlegungPdf, companyFilename } from "@haben/dokumente";
import { z } from "zod";
import { UserError } from "../../errors.ts";
import { loadCompany, wirtschaftsjahrDerFirma, type Company } from "../stammdaten/index.ts";
import { abschlussVermerke, type AbschlussVermerk } from "./abschluss-vermerke.ts";
import { jahresBilanzen } from "./bilanzen.ts";
import { bilanzVermerkeFuer } from "./restlaufzeiten.ts";
import { beschlussFeststellung } from "./gesellschafterbeschluss.ts";

/*
 * Bilanz einer GmbH oder UG zur Hinterlegung beim Unternehmensregister (§ 326 Abs. 2 HGB), als PDF, mit Vorjahresspalte
 * (bilanzen.ts) und den Vermerken zu Restlaufzeiten und Gesellschaftern (restlaufzeiten.ts). Ohne bestätigte
 * Restlaufzeiten gibt es keine Datei: Die Vermerke sind Pflicht (§ 268 Abs. 4 und 5 HGB).
 */

export class HinterlegungError extends UserError {}

export const hinterlegungAngabenSchema = z.object({
  haftungsverhaeltnisse: z.string().trim().max(2000).default(""),
  organkredite: z.string().trim().max(2000).default(""),
  festgestelltAm: z.iso.date("Tag der Feststellung fehlt").optional(),
});
type HinterlegungEingaben = z.infer<typeof hinterlegungAngabenSchema>;

export interface HinterlegungStand {
  /** Letzter Tag der Hinterlegung, JJJJ-MM-TT */
  frist: string;
  fristAbgelaufen: boolean;
  /** Was der Datei entgegensteht; leer = sie lässt sich erzeugen */
  maengel: string[];
  /** Hat die Bilanz eine Vorjahresspalte? Ohne: erstes Geschäftsjahr in Haben */
  vorjahr: boolean;
  /** Vermerk „Hinterlegt am“ (#2174), sonst null */
  hinterlegt: AbschlussVermerk | null;
  /** Aus der neuesten unterschrieben abgelegten Beschlussvorlage; sonst wird der Tag eingegeben. */
  festgestelltAm: string | null;
}

function firmaOf(company: Company): HinterlegungFirma {
  return { name: company.name, sitz: company.sitz || company.ort, registergericht: company.registergericht, registernummer: company.registernummer };
}

/** Frist und Mängel für die Seite; null, wo es keine Hinterlegung gibt (Einzelunternehmen, laufendes Jahr) */
export async function hinterlegungStand(year: number, today: string): Promise<HinterlegungStand | null> {
  const company = await loadCompany();
  const stichtag = wirtschaftsjahrDerFirma(company, year).bis;
  if (!isKapitalgesellschaft(company.rechtsform) || stichtag >= today) return null;
  const { report, vorjahr } = await jahresBilanzen(year, company.kontenrahmen);
  const vermerke = await bilanzVermerkeFuer(year, company.kontenrahmen);
  const frist = hinterlegungFrist(stichtag);
  const beschluss = company.rechtsform === "gmbh" ? await beschlussFeststellung(year, report, company.kontenrahmen) : null;
  return {
    frist,
    fristAbgelaufen: frist < today,
    maengel: [...hinterlegungMaengel(firmaOf(company), report, vorjahr), ...vermerke.maengel, ...(beschluss?.fehler ? [beschluss.fehler] : [])],
    vorjahr: vorjahr !== null,
    hinterlegt: (await abschlussVermerke(year)).hinterlegung,
    festgestelltAm: beschluss?.datum ?? null,
  };
}

/** Die Bilanz zur Hinterlegung mit den Angaben; wirft HinterlegungError, solange etwas fehlt */
export async function hinterlegungBilanzFuer(year: number, angaben: HinterlegungEingaben, today: string): Promise<HinterlegungBilanz> {
  const company = await loadCompany();
  if (!isKapitalgesellschaft(company.rechtsform)) throw new HinterlegungError("Hinterlegen beim Unternehmensregister gibt es nur für GmbH und UG.");
  const stichtag = wirtschaftsjahrDerFirma(company, year).bis;
  if (stichtag >= today) throw new HinterlegungError(`Das Jahr ${year} ist noch nicht vorbei.`);
  const { report, vorjahr } = await jahresBilanzen(year, company.kontenrahmen);
  const beschluss = company.rechtsform === "gmbh" ? await beschlussFeststellung(year, report, company.kontenrahmen) : null;
  if (beschluss?.fehler) throw new HinterlegungError(beschluss.fehler);
  // § 328 Abs. 1a, 5 HGB: Maßgeblich ist der bestätigte Beschlusstag, nicht eine zweite Eingabe beim Download.
  // https://www.gesetze-im-internet.de/hgb/__328.html
  const festgestelltAm = beschluss?.datum ?? angaben.festgestelltAm;
  if (!festgestelltAm) throw new HinterlegungError("Tag der Feststellung fehlt.");
  const fehler = feststellungFehler(stichtag, festgestelltAm, today);
  if (fehler) throw new HinterlegungError(fehler);
  const firma = firmaOf(company);
  const { maengel: offen, ...vermerke } = await bilanzVermerkeFuer(year, company.kontenrahmen);
  const maengel = [...hinterlegungMaengel(firma, report, vorjahr), ...offen];
  if (maengel.length > 0) throw new HinterlegungError(maengel.join(" "));
  return hinterlegungBilanz({ stichtag, firma, report, vorjahr, angaben: { ...angaben, festgestelltAm }, vermerke });
}

/** PDF der Bilanz zur Hinterlegung; der Dateiname nennt die Gesellschaft wie das PDF, mit dem heutigen Namen (#2535) */
export async function hinterlegungPdf(year: number, angaben: HinterlegungEingaben, today: string): Promise<{ filename: string; pdf: Uint8Array }> {
  const bilanz = await hinterlegungBilanzFuer(year, angaben, today);
  return { filename: companyFilename(`Bilanz-${year}-Hinterlegung`, bilanz.firma.name, "pdf"), pdf: buildHinterlegungPdf(bilanz, today) };
}
