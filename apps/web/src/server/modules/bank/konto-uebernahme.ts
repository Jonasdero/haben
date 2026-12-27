import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import type { BankConnectionAccount } from "../../db/schema.ts";
import { keineExterneQuelle } from "./abruf-bindung.ts";
import { sitzungVon } from "./eb-verbindungen.ts";

/**
 * Sperrt alle Bankverbindungen. Vor dem ersten Schreiben jeder Transaktion aufrufen, die kontenUebernehmen nutzt: Schreiben nimmt
 * die Hash-Kette, und wer erst danach eine Verbindung sperrt, verklemmt sich mit einem Abruf, der gerade abschließt.
 */
export async function verbindungenSperren(tx: Tx): Promise<void> {
  for (const tabelle of [schema.fintsConnections, schema.vividConnections, schema.bankConnections])
    await tx.select({ id: tabelle.id }).from(tabelle).orderBy(tabelle.id).for("update");
}

/** Kontenliste am Ende eines Abrufs: Ein Konto, das inzwischen eine andere Verbindung abruft, kommt nicht zurück */
export function mitAbrufstand(jetzt: BankConnectionAccount[], abgerufen: BankConnectionAccount[]): BankConnectionAccount[] {
  const stand = new Map(abgerufen.map((k) => [k.bankAccountId, k]));
  return jetzt.map((k) => stand.get(k.bankAccountId) ?? k);
}

/**
 * Ein Konto, ein Abruf (#654): Verbindet Enable Banking, FinTS oder Vivid ein Konto, fällt es aus jeder anderen Verbindung.
 * Die Wege schreiben den Verwendungszweck verschieden, der Dubletten-Hash erkennte dieselbe Zahlung sonst nicht.
 * Ein Konto mit externer Quelle lässt sich über keinen dieser Wege verbinden.
 *
 * Eine Zustimmung bei Enable Banking ohne Konten wird gelöscht; ihre Sitzungen gibt die Funktion zurück, damit der
 * Aufrufer sie nach der Transaktion auch bei Enable Banking beendet. Eine FinTS-Verbindung ohne Konten bleibt stehen,
 * bis jemand sie trennt: Sie hält den Zugang zur Bank, und weitere Konten kann sie beim nächsten Verbinden wieder
 * bekommen.
 *
 * @param ausser die Zustimmung bei Enable Banking, die die Konten gerade bekommt
 */
export async function kontenUebernehmen(tx: Tx, bankAccountIds: Set<string>, ausser?: string): Promise<string[]> {
  if (bankAccountIds.size === 0) return [];
  await keineExterneQuelle(tx, [...bankAccountIds]);
  const fints = await tx.select({ id: schema.fintsConnections.id, accounts: schema.fintsConnections.accounts }).from(schema.fintsConnections);
  for (const v of fints) {
    const bleiben = v.accounts.filter((a) => !bankAccountIds.has(a.bankAccountId));
    if (bleiben.length < v.accounts.length) await tx.update(schema.fintsConnections).set({ accounts: bleiben }).where(eq(schema.fintsConnections.id, v.id));
  }
  const vivid = await tx.select({ id: schema.vividConnections.id, accounts: schema.vividConnections.accounts }).from(schema.vividConnections);
  for (const v of vivid) {
    const bleiben = v.accounts.filter((a) => !bankAccountIds.has(a.bankAccountId));
    if (bleiben.length === v.accounts.length) continue;
    if (bleiben.length > 0) await tx.update(schema.vividConnections).set({ accounts: bleiben }).where(eq(schema.vividConnections.id, v.id));
    else await tx.delete(schema.vividConnections).where(eq(schema.vividConnections.id, v.id));
  }
  return ausZustimmungenNehmen(tx, bankAccountIds, { ausser });
}

/**
 * Nimmt die Konten aus Zustimmungen bei Enable Banking, ohne `nur` aus allen. Eine Zustimmung ohne Konten wird gelöscht;
 * ihre Sitzungen gibt die Funktion zurück, damit der Aufrufer sie nach der Transaktion auch bei Enable Banking beendet.
 */
export async function ausZustimmungenNehmen(tx: Tx, bankAccountIds: Set<string>, { ausser, nur }: { ausser?: string; nur?: string[] } = {}): Promise<string[]> {
  if (bankAccountIds.size === 0) return [];
  const sitzungen: string[] = [];
  const eb = await tx
    .select({ id: schema.bankConnections.id, accounts: schema.bankConnections.accounts, ciphertext: schema.bankConnections.ciphertext })
    .from(schema.bankConnections);
  for (const c of eb) {
    if (c.id === ausser || (nur && !nur.includes(c.id))) continue;
    const bleiben = c.accounts.filter((a) => !bankAccountIds.has(a.bankAccountId));
    if (bleiben.length === c.accounts.length) continue;
    if (bleiben.length > 0) {
      await tx.update(schema.bankConnections).set({ accounts: bleiben }).where(eq(schema.bankConnections.id, c.id));
      continue;
    }
    sitzungen.push(...sitzungVon(c));
    await tx.delete(schema.bankConnections).where(eq(schema.bankConnections.id, c.id));
  }
  return sitzungen;
}

export type FetchFrom = Pick<BankConnectionAccount, "fetchFrom" | "fetchFromDerived">;

/** Der Tag, den das Konto schon hat, samt seiner Herkunft */
export function previousFetchFrom({ fetchFrom, fetchFromDerived }: BankConnectionAccount): FetchFrom {
  return { ...(fetchFrom && { fetchFrom }), ...(fetchFromDerived && { fetchFromDerived }) };
}

/**
 * „Umsätze abrufen ab“ eines Kontos nach dem Verbinden: Ein schon abgerufenes Konto behält seinen bisherigen Tag, sonst
 * ginge der Folgeabruf nach dem Erneuern der Zustimmung wieder davor zurück (siehe followUpStart in abruf-beginn.ts). Der
 * neu gewählte Tag gilt für alle anderen Konten, auch für ein abgewähltes und wieder angehaktes.
 */
export function accountFetchFrom(previous: BankConnectionAccount | undefined, chosen: string | null): FetchFrom {
  if (previous?.syncedTo) return previousFetchFrom(previous);
  return chosen ? { fetchFrom: chosen } : {};
}

/** Hinweis nach dem Verbinden auf Konten, die Haben dabei angelegt hat */
export function neuAngelegt(namen: string[]): string | null {
  return namen.length > 0 ? `Neu angelegt: ${namen.join(", ")}. Name und Zweck (z. B. Steuerkonto) legst du unter Bank mit „Name und Zweck“ fest.` : null;
}

/** Hinweis nach dem Verbinden auf Konten, die bisher abgerufen wurden und abgewählt sind */
export function nichtMehrAbgerufen(namen: string[]): string | null {
  return namen.length > 0
    ? `Nicht mehr abgerufen: ${namen.join(", ")}. Die Umsätze bleiben; ein fremdes oder versehentlich angelegtes Konto schließt du unter Bank mit „Konto ausschließen“ aus.`
    : null;
}

/** Hinweis auf Konten in Fremdwährung, die Haben nicht abruft */
export function fremdwaehrung(waehrungen: string[]): string | null {
  if (waehrungen.length === 0) return null;
  return `${waehrungen.length} Konten in Fremdwährung (${[...new Set(waehrungen)].join(", ")}) werden nicht abgerufen, Haben bucht nur in Euro.`;
}
