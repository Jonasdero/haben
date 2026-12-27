import { dauerbelegSummen, taxIncluded } from "@haben/core";
import { z } from "zod/mini";
import type { DauerbelegValues } from "./dauerbeleg-werte.ts";

/** `?betrag=5900`: abgebuchter Betrag in Cent aus dem Bankabgleich (#4053), ungeprüft: Ein Link kann jeden Betrag nennen. Ein Unsinn zählt nicht */
export const neuerBetragSuche = z.object({ betrag: z.catch(z.optional(z.int().check(z.minimum(1), z.maximum(100_000_000_00))), undefined) });

export interface NeuerBetrag {
  bisher: number;
  neu: number;
  /** Im Formular eingetragen; bei mehreren Positionen weiß Haben nicht, welche teurer wurde */
  eingetragen: boolean;
}

/**
 * Den abgebuchten Betrag ins Formular eintragen, gespeichert wird erst mit „Speichern“. Bei einer Position ist er ihr
 * Endbetrag, die Steuer darin rechnet Haben mit ihrem Satz heraus. `null`: kein neuer Betrag, auch wenn er schon gilt.
 */
export function mitNeuemBetrag(werte: DauerbelegValues, neu: number | undefined): { werte: DauerbelegValues; neuerBetrag: NeuerBetrag | null } {
  const bisher = dauerbelegSummen(werte.amounts).gross;
  if (neu === undefined || neu === bisher) return { werte, neuerBetrag: null };
  const [position, weitere] = werte.amounts;
  if (!position || weitere) return { werte, neuerBetrag: { bisher, neu, eingetragen: false } };
  const tax = werte.taxShown || werte.kleinbetrag ? taxIncluded(neu, position.taxRate) : 0;
  return { werte: { ...werte, amounts: [{ ...position, net: neu - tax, tax }] }, neuerBetrag: { bisher, neu, eingetragen: true } };
}
