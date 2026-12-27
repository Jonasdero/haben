import { and, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { Fenster } from "./adapter.ts";
import { minusDays, utcDay } from "./regeln.ts";

/*
 * Welchen Zeitraum eine Verbindung lückenlos abgerufen hat (#4137), `covered_from` und `covered_to`. Den Abrufstand einer Lieferung hält
 * `import_batches` fest; ein Abruf ohne neue Umsätze legt aber keine an, und `last_sync_at` setzt der Zeitplan auch nach einem Fehler.
 */

type Row = typeof schema.pspConnections.$inferSelect;

/** Lückenlos abgerufener Zeitraum; vor dem ersten vollständigen Tag liegt `bis` vor `von` */
interface Stand {
  von: string;
  bis: string;
}

/**
 * Stand vor diesem Abruf. Ohne `covered_to` (Verbindung von vor der Spalte oder neu angelegt) gilt der Stand der Lieferungen, und
 * davor endet er, wo eine etwas offen ließ, das keine spätere nachholte. Leere Abrufe danach zeigt nur `fetch_from`, denn nur ein
 * gelungener Abruf rückt es vor. Das zählt, wenn schon der gewählte erste Tag an die Lieferungen anschloss; sonst liegt dort eine
 * Lücke, die ein früher gewählter erster Tag schließt.
 */
export async function standVorAbruf(row: Row): Promise<Stand> {
  if (row.coveredTo) return { von: row.coveredFrom ?? row.abrufStart, bis: row.coveredTo };
  const b = schema.importBatches;
  const lieferungen = (
    await db
      .select({ checkpoint: b.checkpoint, blocking: b.blocking, openFrom: b.openFrom, von: b.coverageFrom, bis: b.coverageTo })
      .from(b)
      .innerJoin(schema.importSources, eq(schema.importSources.id, b.sourceId))
      .where(and(eq(schema.importSources.provider, row.provider), eq(schema.importSources.externalAccountId, row.accountId)))
  ).map((l) => ({ ...l, offenAb: l.blocking > 0 ? (l.openFrom ?? l.von) : null }));
  const von = lieferungen.map((l) => l.von).sort()[0] ?? row.abrufStart;
  const offen = lieferungen.flatMap(({ offenAb, bis }) => {
    const nachgeholt = offenAb && lieferungen.some((n) => n.von <= offenAb && n.bis >= bis && (!n.offenAb || n.offenAb > offenAb));
    return offenAb && !nachgeholt ? minusDays(offenAb, 1) : [];
  });
  if (offen.length > 0) return { von, bis: offen.sort()[0]! };
  const checkpoint = lieferungen
    .flatMap((l) => l.checkpoint ?? [])
    .sort()
    .at(-1);
  const bisStart = minusDays(row.fetchFrom, 1);
  const bisStartGilt = !checkpoint || (minusDays(row.abrufStart, 1) <= checkpoint && bisStart > checkpoint);
  return { von, bis: bisStartGilt ? bisStart : checkpoint };
}

/** Was ein gelungener Abruf ergab: wie weit abgerufen ist und ob sein Fenster ohne Lücke und ohne Offenes ist */
export interface Abgerufen {
  bis: string | undefined;
  vollstaendig: boolean;
}

/** Ein Abruf ohne neue Umsätze schließt sein Fenster ab, wenn es an den Stand anschließt; sonst liegt davor noch etwas offen */
export function leerAbgerufen(stand: Stand, { dateFrom, dateTo }: Fenster): Abgerufen {
  const vollstaendig = minusDays(dateFrom, 1) <= stand.bis;
  return { bis: vollstaendig ? dateTo : undefined, vollstaendig };
}

/** So lange kann PayPal eine Transaktion verspätet zeigen (Transaction Search: „a maximum of three hours“) */
const VERZUG = 3 * 60 * 60 * 1000;

/**
 * Neuer Stand nach einem gelungenen Abruf, nie kleiner als der bisherige. Der Tag des Abrufs zählt nicht, er ist noch nicht vorbei,
 * und der Vortag erst nach dem Verzug.
 */
export function nachAbruf(stand: Stand, { bis, vollstaendig }: Abgerufen, { dateFrom }: Fenster, now: Date) {
  const gestern = minusDays(utcDay(new Date(now.getTime() - VERZUG)), 1);
  const neu = bis && bis < gestern ? bis : gestern;
  return {
    coveredFrom: vollstaendig && dateFrom < stand.von ? dateFrom : stand.von,
    coveredTo: bis && neu > stand.bis ? neu : stand.bis,
  };
}
