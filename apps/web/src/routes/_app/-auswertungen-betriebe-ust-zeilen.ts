import type { JournalKennzahlen } from "@haben/core";
import { KZ_TEXT } from "./umsatzsteuer/-kennzahl-texte.ts";

/** Zeilen der Kennzahlen wie in der Voranmeldung; Bemessung und Steuer je Zeile, soweit es sie gibt */
export const ZEILEN: { kz: string; label: string; bemessung?: keyof JournalKennzahlen; steuer?: keyof JournalKennzahlen }[] = [
  { kz: "81", label: KZ_TEXT["81"], bemessung: "kz81", steuer: "tax81" },
  { kz: "86", label: KZ_TEXT["86"], bemessung: "kz86", steuer: "tax86" },
  { kz: "87", label: KZ_TEXT["87"], bemessung: "kz87" },
  { kz: "21", label: KZ_TEXT["21"], bemessung: "kz21" },
  { kz: "60", label: KZ_TEXT["60"], bemessung: "kz60" },
  { kz: "45", label: KZ_TEXT["45"], bemessung: "kz45" },
  { kz: "50", label: KZ_TEXT["50"], bemessung: "kz50" },
  { kz: "48", label: KZ_TEXT["48"], bemessung: "kz48" },
  { kz: "41", label: KZ_TEXT["41"], bemessung: "kz41" },
  { kz: "43", label: KZ_TEXT["43"], bemessung: "kz43" },
  { kz: "46 / 47", label: KZ_TEXT["46"], bemessung: "kz46", steuer: "kz47" },
  { kz: "84 / 85", label: KZ_TEXT["84"], bemessung: "kz84", steuer: "kz85" },
  { kz: "89", label: KZ_TEXT["89"], bemessung: "kz89", steuer: "tax89" },
  { kz: "93", label: KZ_TEXT["93"], bemessung: "kz93", steuer: "tax93" },
  { kz: "66", label: KZ_TEXT["66"], steuer: "kz66" },
  { kz: "67", label: KZ_TEXT["67"], steuer: "kz67" },
  { kz: "61", label: KZ_TEXT["61"], steuer: "kz61" },
  { kz: "62", label: KZ_TEXT["62"], steuer: "kz62" },
  { kz: "–", label: "Regulär besteuerte Umsätze zu 0 %, in keiner Kennzahl gemeldet", bemessung: "steuerfrei" },
];

/** Zeilen der Gruppe, die etwas tragen */
export const belegteZeilen = (k: JournalKennzahlen) => ZEILEN.filter((z) => (z.bemessung && k[z.bemessung] !== 0) || (z.steuer && k[z.steuer] !== 0));
