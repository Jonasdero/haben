import { istSphaerenEinnahme, type EuerHerkunft } from "@haben/core";
import { jedesSteuerkontoZaehlt } from "./euer-import-steuer.ts";
import type { Buchung } from "./euer-journal-buchungen.ts";

/*
 * Herkunft einer Buchung für die EÜR aus dem Journal (euer-journal-wirkung.ts).
 */

export interface Ziel {
  invoiceId: string | null;
  documentId: string | null;
  loanId?: string | null;
  kategorie?: string | null;
}

/**
 * Herkunft einer Buchung in der EÜR: Pauschale, Anlage (auch ein Beleg der Kategorie Anlage ohne offenen Posten, etwa privat
 * bezahlt; sein GWG-Konto ist Anlagevermögen, #1397), Zahlung auf ein Darlehen für Anlagevermögen oder sonst
 */
export const herkunftVon = (b: Buchung, ziel: Ziel | undefined, anlageDarlehen: ReadonlySet<string>, anlagen: ReadonlySet<string>): EuerHerkunft => {
  if (b.sourceType === "import" && jedesSteuerkontoZaehlt(b)) return "importZahlung";
  if (b.sourceType === "allocation" && (ziel?.kategorie === "kartenCashback" || ziel?.kategorie === "sonstigeErtraege")) return ziel.kategorie;
  // Spende und Zuschuss aus Bank und Kasse (#3769)
  const kategorie = b.sourceType === "allocation" || b.sourceType === "kasse" ? ziel?.kategorie : null;
  if (istSphaerenEinnahme(kategorie)) return kategorie;
  if (b.sourceType === "pauschaleArbeitszimmer" || b.sourceType === "pauschale") return b.sourceType;
  if (b.sourceType === "asset" || b.sourceType === "fahrzeug") return "asset";
  if (b.sourceType === "document" && anlagen.has(b.sourceId)) return "anlage";
  return ziel?.loanId && anlageDarlehen.has(ziel.loanId) ? "darlehenAnlagevermoegen" : "sonst";
};
