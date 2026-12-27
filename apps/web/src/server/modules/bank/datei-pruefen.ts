import { type GepruefteDatei, type HochgeladeneDatei, pdfOderBildPruefen } from "../../datei-pruefen.ts";
import { BankError } from "./bank-error.ts";

export type BankDatei = HochgeladeneDatei;

/** Hochgeladener Kontoauszug oder Beleg einer Kassenzeile */
export const dateiPruefen = (file: BankDatei, art: "Kontoauszug" | "Beleg"): GepruefteDatei =>
  pdfOderBildPruefen(file, { art, typen: ["pdf", "jpeg", "png"], fehler: (meldung) => new BankError(meldung) });
