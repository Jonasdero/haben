import { isKapitalgesellschaft, kontenOhneEuerZeile, sonstigeNachKontoart, type Cents, type Kontenrahmen, type Rechtsform } from "@haben/core";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import type { Abgleich } from "./abgleich.ts";
import { bloecke, buchungen } from "./euer-journal-buchungen.ts";

/*
 * Übernommene Buchungen auf Erfolgskonten ohne Zeile der EÜR (#2650). Im Einzelunternehmen und in der GbR fehlen sie in der
 * EÜR: Der Import lehnt sie heute ab; was vorher übernommen ist, steht hier als Abweichung je Buchung und Konto. Bei GmbH
 * und UG zählt die Übersicht nach Zahlung sie nach dem GuV-Posten des Kontos als sonstige Einnahmen bzw. Ausgaben
 * (sonstigeNachKontoart); ein Hinweis nennt die Konten.
 */

const datum = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

interface Fund {
  buchungId: string;
  date: string;
  kontenrahmen: Kontenrahmen;
  konto: string;
  /** Soll − Haben auf dem Konto in dieser Buchung */
  betrag: Cents;
}

/** Je importierter Buchung des Jahres und Konto ohne Zeile der EÜR der Betrag */
async function funde(year: number, q: Db | Tx): Promise<Fund[]> {
  const e = schema.journalEntries;
  // buchungen löst eigene Konten (#270) auf ihre Elternkategorie auf, die eine Zeile hat
  const importiert = await buchungen(q, and(gte(e.date, `${year}-01-01`), lt(e.date, `${year + 1}-01-01`), eq(e.sourceType, "import")));
  return importiert.flatMap((b) =>
    kontenOhneEuerZeile(b.kontenrahmen, b.zeilen).flatMap((konto) => {
      const betrag = b.zeilen.filter((z) => z.account === konto).reduce((s, z) => s + z.debit - z.credit, 0);
      return betrag === 0 ? [] : [{ buchungId: b.id, date: b.date, kontenrahmen: b.kontenrahmen, konto, betrag }];
    }),
  );
}

/** Quellbuchung (externalId) je importierter Buchung */
async function quellbuchungen(q: Db | Tx, ids: string[]): Promise<Map<string, string>> {
  const x = schema.externalImports;
  const result = new Map<string, string>();
  for (const block of bloecke([...new Set(ids)]))
    for (const r of await q.select({ entryId: x.entryId, externalId: x.externalId }).from(x).where(inArray(x.entryId, block)))
      if (r.entryId) result.set(r.entryId, r.externalId);
  return result;
}

/** GmbH und UG: welche Konten in der Übersicht als sonstige Einnahmen bzw. Ausgaben zählen, je mit der Zahl der Buchungen */
function hinweisNachKontoart(gefunden: Fund[]): string[] {
  const zaehlen = gefunden.filter((f) => sonstigeNachKontoart(f.kontenrahmen, f.konto, f.betrag) !== null);
  if (zaehlen.length === 0) return [];
  const jeKonto = new Map<string, Set<string>>();
  for (const f of zaehlen) jeKonto.set(f.konto, (jeKonto.get(f.konto) ?? new Set()).add(f.buchungId));
  const buchungen = new Set(zaehlen.map((f) => f.buchungId)).size;
  const konten = [...jeKonto]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([konto, ids]) => `Konto ${konto} (${ids.size} ${ids.size === 1 ? "Buchung" : "Buchungen"})`)
    .join(", ");
  return [
    buchungen === 1
      ? `Eine übernommene Buchung auf einem Erfolgskonto ohne eigene Zeile der EÜR zählt in den Auswertungen als sonstige Einnahme bzw. Ausgabe: ${konten}.`
      : `${buchungen} übernommene Buchungen auf Erfolgskonten ohne eigene Zeile der EÜR zählen in den Auswertungen als sonstige Einnahmen bzw. Ausgaben: ${konten}.`,
  ];
}

/** Abweichungen bzw. Hinweise zu importierten Buchungen des Jahres auf Erfolgskonten ohne Zeile der EÜR */
export async function importeOhneEuerZeile(year: number, rechtsform: Rechtsform | null, q: Db | Tx): Promise<Abgleich> {
  const gefunden = await funde(year, q);
  if (gefunden.length === 0) return { zeilen: [], hinweise: [] };
  if (rechtsform !== null && isKapitalgesellschaft(rechtsform)) return { zeilen: [], hinweise: hinweisNachKontoart(gefunden) };
  const quelle = await quellbuchungen(
    q,
    gefunden.map((f) => f.buchungId),
  );
  return {
    zeilen: gefunden.map((f) => ({
      bereich: "euer",
      zeitraum: String(year),
      posten: `Übernommene Buchung ${quelle.get(f.buchungId) ?? f.buchungId} vom ${datum(f.date)}: Konto ${f.konto} ohne Zeile der EÜR`,
      schluessel: `ohneZeile:${f.buchungId}:${f.konto}`,
      journal: f.betrag,
      quelle: 0,
      gegen: "in der EÜR",
    })),
    hinweise: [],
  };
}
