import { and, asc, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../../db/index.ts";
import type { PspAdapter } from "./adapter.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";
import { testHinweis } from "./testkonto.ts";

/*
 * In welches Konto in Haben eine Verbindung schreibt (#1729): das gewählte, das schon gebundene (#306) oder das älteste freie
 * des Anbieters.
 */

/**
 * Das älteste laufende (weder ausgeschlossene noch stillgelegte, #2899) Zahlungsdienstleisterkonto dieses Anbieters, das keine
 * andere Verbindung nutzt; ein Privatkonto (#2864) nur, wenn es jemand wählt.
 * Dorthin schrieb der Abruf schon vor #1729; eine Verbindung ohne gewähltes Konto nimmt es beim Speichern und beim ersten Abruf.
 * Testdaten (#4175) nehmen nie von selbst ein vorhandenes Konto: Darin können echte Umsätze aus einer Datei stehen.
 */
export async function freiesKonto(tx: Tx | typeof db, provider: string, ausser: string | null, accountId: string) {
  if (testHinweis(provider, accountId) !== null) return null;
  const belegt = tx
    .select({ id: schema.pspConnections.bankAccountId })
    .from(schema.pspConnections)
    .where(and(sql`${schema.pspConnections.bankAccountId} is not null`, ausser ? ne(schema.pspConnections.id, ausser) : sql`true`));
  const [konto] = await tx
    .select({ id: schema.bankAccounts.id, name: schema.bankAccounts.name })
    .from(schema.bankAccounts)
    .where(
      and(
        eq(schema.bankAccounts.purpose, "zahlungsdienstleister"),
        sql`${schema.bankAccounts.provider} = ${provider}`,
        isNull(schema.bankAccounts.excludedAt),
        isNull(schema.bankAccounts.closedOn),
        notInArray(schema.bankAccounts.id, belegt),
        notInArray(schema.bankAccounts.id, fremdeQuellen(tx, provider, accountId)),
      ),
    )
    .orderBy(asc(schema.bankAccounts.createdAt))
    .limit(1);
  return konto ?? null;
}

/**
 * Konten, an die die Quellenbindung (#306) ein anderes Konto beim selben Anbieter hält: Sie enthalten dessen Umsätze und bekommen
 * kein zweites (ein Konto, eine Quelle), auch nachdem die Verbindung dazu entfernt ist. Ein Konto mit externer Quelle lehnt
 * keineExterneQuelle ab.
 */
function fremdeQuellen(tx: Tx | typeof db, provider: string, accountId: string) {
  return tx
    .select({ id: schema.importSources.bankAccountId })
    .from(schema.importSources)
    .where(and(eq(schema.importSources.provider, provider), ne(schema.importSources.externalAccountId, accountId)));
}

/** Fehler, wenn das gewählte Konto schon die Umsätze eines anderen Kontos beim selben Anbieter bekommt */
async function ohneFremdeQuelle(adapter: PspAdapter, bankAccountId: string, accountId: string) {
  const [fremd] = await db
    .select()
    .from(schema.bankAccounts)
    .where(and(eq(schema.bankAccounts.id, bankAccountId), inArray(schema.bankAccounts.id, fremdeQuellen(db, adapter.provider, accountId))));
  if (fremd) {
    throw new ZahlungsdienstleisterError(
      `Das Konto ${fremd.name} bekommt schon die Umsätze eines anderen ${adapter.name}-Kontos; wähle ein anderes oder „Automatisch“.`,
      {
        felder: ["bankAccountId"],
      },
    );
  }
}

/**
 * Das gebundene Konto (gebundenesKonto) neben der Wahl der Person: Schreibt der Abruf schon in ein Konto, bleibt es dabei.
 * „Automatisch“ nimmt es, eine andere Wahl wird abgelehnt; `bisher` ist das Konto der gespeicherten Verbindung.
 */
export async function kontoNachBindung(
  adapter: PspAdapter,
  accountId: string,
  { id, gewaehlt, bisher }: { id: string | null; gewaehlt: string | null; bisher: string | null },
) {
  const gebunden = await gebundenesKonto(adapter, accountId, id);
  if (gebunden?.excludedAt)
    throw new ZahlungsdienstleisterError(`Dieses ${adapter.name}-Konto schreibt in das ausgeschlossene Konto ${gebunden.name}; nimm es zuerst wieder auf.`);
  if (gebunden?.closedOn && gebunden.id !== bisher)
    throw new ZahlungsdienstleisterError(`Dieses ${adapter.name}-Konto schreibt in das stillgelegte Konto ${gebunden.name}; nimm es zuerst wieder auf.`);
  if (gebunden && gewaehlt && gewaehlt !== gebunden.id) {
    throw new ZahlungsdienstleisterError(
      `Dieses ${adapter.name}-Konto ist schon mit dem Konto ${gebunden.name} verbunden; der Abruf schreibt weiter dorthin.`,
      { felder: ["bankAccountId"] },
    );
  }
  if (gewaehlt && !gebunden) await ohneFremdeQuelle(adapter, gewaehlt, accountId);
  return gebunden;
}

/** Ein ausgeschlossenes Konto nimmt nichts an, ein stillgelegtes (#2899) nur, wenn die Verbindung es schon nutzt (`bisher`) */
function nochNutzbar(konto: Pick<typeof schema.bankAccounts.$inferSelect, "id" | "name" | "excludedAt" | "closedOn">, bisher: string | null) {
  if (konto.excludedAt) throw new ZahlungsdienstleisterError(`Das Konto ${konto.name} ist ausgeschlossen; wähle ein anderes.`, { felder: ["bankAccountId"] });
  if (konto.closedOn && konto.id !== bisher)
    throw new ZahlungsdienstleisterError(`Das Konto ${konto.name} ist stillgelegt; wähle ein anderes.`, { felder: ["bankAccountId"] });
}

/**
 * Beim Speichern noch einmal, mit Sperre: Während der Anbieter den Zugang prüft, kann jemand das Konto ausschließen (#2864) oder
 * stilllegen. Beides sperrt dieselbe Zeile; der Ausschluss sieht danach die Verbindung.
 */
export async function kontoSperren(tx: Tx, bankAccountId: string, bisher: string | null) {
  const [konto] = await tx.select().from(schema.bankAccounts).where(eq(schema.bankAccounts.id, bankAccountId)).for("update");
  if (konto) nochNutzbar(konto, bisher);
}

/** Das gewählte Konto muss eines des Anbieters sein, auch ein privates (#2864), frei, weder ausgeschlossen noch stillgelegt (#2899) */
export async function gewaehltesKonto(bankAccountId: string, provider: string, id: string | null, bisher: string | null) {
  const [konto] = await db.select().from(schema.bankAccounts).where(eq(schema.bankAccounts.id, bankAccountId));
  if (konto?.provider !== provider) {
    throw new ZahlungsdienstleisterError("Das Konto gehört nicht zu diesem Zahlungsdienstleister.", { felder: ["bankAccountId"] });
  }
  nochNutzbar(konto, bisher);
  const [andere] = await db
    .select({ name: schema.pspConnections.name })
    .from(schema.pspConnections)
    .where(and(eq(schema.pspConnections.bankAccountId, bankAccountId), id ? ne(schema.pspConnections.id, id) : sql`true`));
  if (andere) throw new ZahlungsdienstleisterError(`Das Konto ${konto.name} nutzt schon die Verbindung „${andere.name}“.`, { felder: ["bankAccountId"] });
  return konto.id;
}

/**
 * Konto in Haben, an das die Quellenbindung (#306) das Konto beim Anbieter schon hält, auch nach dem Entfernen einer Verbindung:
 * Ein anderes Konto lehnte jeder Abruf ab (sourceFor in bank/import-batch.ts).
 */
export async function gebundenesKonto(adapter: PspAdapter, accountId: string, id: string | null) {
  const [quelle] = await db
    .select({
      id: schema.importSources.bankAccountId,
      name: schema.bankAccounts.name,
      closedOn: schema.bankAccounts.closedOn,
      excludedAt: schema.bankAccounts.excludedAt,
    })
    .from(schema.importSources)
    .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, schema.importSources.bankAccountId))
    .where(and(eq(schema.importSources.provider, adapter.provider), eq(schema.importSources.externalAccountId, accountId)));
  if (!quelle) return null;
  // Nach dem Entfernen kann eine andere Verbindung das Konto übernommen haben; zwei je Konto hält psp_connections_konto ab
  const [andere] = await db
    .select({ name: schema.pspConnections.name })
    .from(schema.pspConnections)
    .where(and(eq(schema.pspConnections.bankAccountId, quelle.id), id ? ne(schema.pspConnections.id, id) : sql`true`));
  if (andere) {
    throw new ZahlungsdienstleisterError(
      `Dieses ${adapter.name}-Konto ist schon mit dem Konto ${quelle.name} verbunden, und das nutzt jetzt die Verbindung „${andere.name}“.`,
    );
  }
  return quelle;
}
