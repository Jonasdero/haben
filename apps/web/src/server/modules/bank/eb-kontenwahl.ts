import type { EbAccount } from "@haben/import";
import { and, eq, inArray, ne } from "drizzle-orm";
import { externeQuellen } from "./abruf-bindung.ts";
import { accountForIban, normalizeIban } from "./accounts.ts";
import { BankError } from "./bank-error.ts";
import { ABGELAUFEN, abgelaufen } from "./eb-abrufstand.ts";
import { sitzungVon } from "./eb-verbindungen.ts";
import { accountFetchFrom, ausZustimmungenNehmen, kontenUebernehmen } from "./konto-uebernahme.ts";
import { uebernommeneVormerkungenLoeschen, verwaisteVormerkungenLoeschen } from "./vormerkungen.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import type { BankConnectionAccount, BankConnectionReleasedAccount } from "../../db/schema.ts";

/*
 * Konten wählen beim Verbinden über Enable Banking (#2168), wie bei FinTS (#1410): Nur die gewählten Konten legt Haben an
 * und ruft sie ab. Die Zustimmung bei der Bank umfasst trotzdem alle freigegebenen; einschränken lässt sie sich nur dort.
 * Vollständig nennt die Bank die Konten nur beim Anlegen der Sitzung, deshalb merkt Haben sie sich (released_accounts).
 */

type Zustimmung = typeof schema.bankConnections.$inferSelect;

/** Zustimmungen, die schon Konten abrufen oder abgerufen haben; „wartet“ und „wahl“ haben noch keine */
const BISHERIGE = ["aktiv", "abgelaufen", "fehler"] as const;

/**
 * Konten, die die Bank freigegeben hat und die Haben abrufen kann: in Euro und mit IBAN. Manche Banken (z. B. Finom) führen
 * ein Unterkonto in Fremdwährung unter derselben IBAN wie ein Euro-Konto; über die IBAN landete es sonst im selben Konto.
 */
export function freigegebeneKonten(accounts: EbAccount[]): { konten: BankConnectionReleasedAccount[]; fremd: string[]; ohneIban: number } {
  const euro = (a: EbAccount) => !a.currency || a.currency.toUpperCase() === "EUR";
  const mitIban = accounts.filter((a) => a.account_id?.iban);
  const konten = mitIban.filter(euro).map((a) => ({
    uid: a.uid,
    iban: normalizeIban(a.account_id!.iban!),
    ...(a.identification_hash ? { identificationHash: a.identification_hash } : {}),
    // `name` ist laut API-Referenz der Name des Inhabers (AccountResource); er steht nur, wenn die Bank sonst nichts nennt
    label: (a.product || a.details || a.name || "").trim(),
  }));
  const fremd = mitIban.filter((a) => !euro(a)).map((a) => a.currency!.toUpperCase());
  return { konten, fremd, ohneIban: accounts.length - mitIban.length };
}

/** Name eines neu angelegten Kontos wie bei FinTS: Bank, Bezeichnung und die letzten vier Ziffern der IBAN */
export const kontoname = (bank: string, konto: BankConnectionReleasedAccount) =>
  `${bank}${konto.label ? ` ${konto.label}` : ""} …${konto.iban.slice(-4)}`.slice(0, 100);

/** Zustimmungen bei derselben Bank, auch `z` selbst: gleicher Name, gleiches Land und gleiche Art (privat oder geschäftlich) */
const dieselbeBank = (z: Zustimmung, status: readonly Zustimmung["status"][]) =>
  and(
    eq(schema.bankConnections.aspspName, z.aspspName),
    eq(schema.bankConnections.aspspCountry, z.aspspCountry),
    eq(schema.bankConnections.psuType, z.psuType),
    inArray(schema.bankConnections.status, [...status]),
  );

/** Andere Zustimmungen bei derselben Bank */
function beiDerselbenBank(tx: Tx | Db, z: Zustimmung, status: readonly Zustimmung["status"][]) {
  return tx
    .select()
    .from(schema.bankConnections)
    .where(and(dieselbeBank(z, status), ne(schema.bankConnections.id, z.id)));
}

export type Kontowahl = { uid: string; iban: string; bezeichnung: string; gewaehlt: boolean; gesperrt: string | null };

/**
 * Die freigegebenen Konten mit Vorwahl. Vorgewählt sind alle; verbindet die Person dieselbe Bank neu, die, die eine
 * bisherige Zustimmung dort abruft, und bei „Konten wählen“ an einer Zustimmung ihre eigenen. Ein unter Bank
 * ausgeschlossenes Konto (#462) und ein stillgelegtes (#2899) nie. Ein Konto mit externer Quelle ist nicht wählbar (gesperrt nennt den Grund).
 */
export async function kontenZurWahl(tx: Tx | Db, z: Zustimmung): Promise<Kontowahl[]> {
  const ibans = z.releasedAccounts.map((k) => k.iban);
  const bekannt =
    ibans.length === 0
      ? []
      : await tx
          .select({
            id: schema.bankAccounts.id,
            iban: schema.bankAccounts.iban,
            excludedAt: schema.bankAccounts.excludedAt,
            closedOn: schema.bankAccounts.closedOn,
          })
          .from(schema.bankAccounts)
          .where(inArray(schema.bankAccounts.iban, ibans));
  const konto = new Map(bekannt.map((b) => [b.iban, b]));
  const gesperrt = await externeQuellen(
    tx,
    bekannt.map((b) => b.id),
  );
  const bisher = z.status === "wahl" ? (await beiDerselbenBank(tx, z, BISHERIGE)).flatMap((c) => c.accounts) : z.accounts;
  const vorgewaehlt = (iban: string) => (z.status === "wahl" && bisher.length === 0) || bisher.some((a) => a.iban === iban);
  return z.releasedAccounts.map((k) => {
    const b = konto.get(k.iban);
    const grund = (b && gesperrt.get(b.id)) ?? null;
    return { uid: k.uid, iban: k.iban, bezeichnung: k.label, gesperrt: grund, gewaehlt: !grund && !b?.excludedAt && !b?.closedOn && vorgewaehlt(k.iban) };
  });
}

/** Prüft, ob für diese Zustimmung eine Kontenwahl möglich ist (Status, Ablauf, gemerkte Konten) */
export function wahlPruefen(z: Pick<Zustimmung, "status" | "validUntil" | "releasedAccounts">): void {
  if (z.status !== "wahl" && z.status !== "aktiv") throw new BankError("Die Zustimmung gilt nicht mehr. Bitte neu anmelden.");
  // Sonst nähme eine abgelaufene Zustimmung FinTS und anderen Zustimmungen die Konten ab und könnte sie selbst nicht abrufen.
  // Der Status bleibt: Eine offene Wahl ersetzt dann das neue Verbinden derselben Bank, eine aktive markiert der nächste Abruf
  if (abgelaufen(z.validUntil)) throw new BankError(ABGELAUFEN);
  if (z.releasedAccounts.length === 0) throw new BankError("Welche Konten diese Zustimmung freigibt, weiß Haben erst nach „Neu anmelden“ bei der Bank.");
}

/** Für „Konten wählen“: Bank und die freigegebenen Konten einer Zustimmung */
export async function kontenwahlLaden(id: string) {
  const [z] = await db.select().from(schema.bankConnections).where(eq(schema.bankConnections.id, id));
  if (!z) throw new BankError("Verbindung nicht gefunden.");
  wahlPruefen(z);
  return { id: z.id, aspspName: z.aspspName, konten: await kontenZurWahl(db, z) };
}

/**
 * Das Ergebnis eines Versuchs ersetzt frühere ohne Konto bei derselben Bank: Hat die Bank freigegeben, eine offene Wahl und
 * fehlgeschlagene Freigaben, sonst nur die fehlgeschlagenen (#3964). Vor der ersten Änderung in der Transaktion aufrufen, die
 * das Ergebnis speichert: Scheitert sie, bleibt der bisherige Grund stehen. Gibt die Sitzungen der ersetzten zurück, damit der
 * Aufrufer sie nach der Transaktion auch bei Enable Banking beendet. Hat die Bank freigegeben, gilt auch ein älterer Versuch nicht
 * mehr, dessen Rückleitung Haben noch einlöst (#4117): Er löschte sonst die offene Wahl dieses neueren.
 */
export async function fruehereVersucheErsetzen(tx: Tx, z: Zustimmung, ersetzte: readonly Zustimmung["status"][]): Promise<string[]> {
  // Auch laufende Versuche sperren, nach `id` wie startConnection: Enden zwei gleichzeitig, wartet der zweite hier und sieht dann das Ergebnis des ersten
  const versuche = await tx
    .select()
    .from(schema.bankConnections)
    .where(dieselbeBank(z, ["wartet", "wahl", "fehler"]))
    .orderBy(schema.bankConnections.id)
    .for("update");
  // Hat ein neuerer Versuch diesen schon verworfen (startConnection), steht `z` nicht mehr da und ersetzt deshalb auch nichts
  if (!versuche.some((v) => v.id === z.id)) return [];
  const ueberholt = (v: Zustimmung) => v.status === "wartet" && ersetzte.includes("wahl") && v.createdAt < z.createdAt;
  const frueher = versuche.filter((v) => v.id !== z.id && (ersetzte.includes(v.status) || ueberholt(v)) && v.accounts.length === 0);
  for (const v of frueher) await tx.delete(schema.bankConnections).where(eq(schema.bankConnections.id, v.id));
  return frueher.flatMap(sitzungVon);
}

export type Gespeichert = {
  /** Namen der Konten, die Haben dabei angelegt hat */
  neu: string[];
  /** Namen der Konten, die bisher abgerufen wurden und abgewählt sind */
  nichtMehr: string[];
  /** Sitzungen abgelöster Zustimmungen, nach der Transaktion bei Enable Banking zu beenden */
  beenden: string[];
};

/**
 * Speichert die Wahl: Die gewählten Konten ordnet Haben über die IBAN zu (fehlende legt es an) und nimmt sie aus jeder
 * anderen Verbindung (kontenUebernehmen); ein schon abgerufenes behält seinen Abrufstand. Bei der ersten Wahl ruft auch
 * eine bisherige Zustimmung derselben Bank ein abgewähltes Konto nicht mehr ab, wie bei FinTS ein abgewähltes Konto
 * desselben Zugangs; Konten, die die neue Zustimmung nicht freigibt, bleiben bei ihr.
 */
export async function kontenSpeichern(tx: Tx, z: Zustimmung, uids: string[]): Promise<Gespeichert> {
  if (uids.some((uid) => !z.releasedAccounts.some((k) => k.uid === uid))) throw new BankError("Dieses Konto hat die Bank nicht freigegeben.");
  const gewaehlt = z.releasedAccounts.filter((k) => uids.includes(k.uid));
  if (gewaehlt.length === 0) throw new BankError("Wähle mindestens ein Konto.");
  // Auch abgelaufene Zustimmungen ablösen, sonst stünde das Konto doppelt in der Liste
  const andere = await tx
    .select()
    .from(schema.bankConnections)
    .where(and(inArray(schema.bankConnections.status, [...BISHERIGE]), ne(schema.bankConnections.id, z.id)));
  const vorher = [...andere.flatMap((o) => o.accounts), ...z.accounts];
  const neu: string[] = [];
  const accounts: BankConnectionAccount[] = [];
  for (const k of gewaehlt) {
    const [bekannt] = await tx.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.iban, k.iban));
    const bankAccount = await accountForIban(tx, k.iban, kontoname(z.aspspName, k));
    if (!bekannt) neu.push(bankAccount.name);
    const previous = vorher.find((a) => a.bankAccountId === bankAccount.id);
    // Nennt die neue Sitzung keinen Hash, gilt der bisherige: sonst fiele ein gebundenes Konto auf den Weg ohne Vertrag
    const hash = k.identificationHash || previous?.identificationHash;
    accounts.push({
      uid: k.uid,
      iban: k.iban,
      ...(hash !== undefined ? { identificationHash: hash } : {}),
      name: bankAccount.name,
      bankAccountId: bankAccount.id,
      syncedTo: previous?.syncedTo ?? null,
      ...accountFetchFrom(previous, z.fetchFrom),
    });
  }
  const abgewaehlt = z.releasedAccounts.filter((k) => !uids.includes(k.uid)).map((k) => k.iban);
  const weg =
    abgewaehlt.length === 0
      ? []
      : await tx
          .select({
            id: schema.bankAccounts.id,
            name: schema.bankAccounts.name,
            excludedAt: schema.bankAccounts.excludedAt,
            closedOn: schema.bankAccounts.closedOn,
          })
          .from(schema.bankAccounts)
          .where(inArray(schema.bankAccounts.iban, abgewaehlt));
  const gleicheBank = z.status === "wahl" ? await beiDerselbenBank(tx, z, BISHERIGE) : [];
  const abgerufen = new Set([...gleicheBank.flatMap((c) => c.accounts), ...z.accounts].map((a) => a.bankAccountId));
  const beenden = [
    ...(await ausZustimmungenNehmen(tx, new Set(weg.map((k) => k.id)), { nur: gleicheBank.map((c) => c.id) })),
    // Ein Konto, ein Abruf: Dieselben Konten fallen aus jeder anderen Zustimmung und jeder FinTS- oder Vivid-Verbindung
    ...(await kontenUebernehmen(tx, new Set(accounts.map((a) => a.bankAccountId)), z.id)),
  ];
  await tx.update(schema.bankConnections).set({ status: "aktiv", accounts, lastError: null }).where(eq(schema.bankConnections.id, z.id));
  // Schon hier, nicht erst mit dem Abruf danach: Der kann ausbleiben
  await verwaisteVormerkungenLoeschen(tx);
  await uebernommeneVormerkungenLoeschen(tx, accounts, vorher);
  return { neu, nichtMehr: weg.filter((k) => abgerufen.has(k.id) && !k.excludedAt && !k.closedOn).map((k) => k.name), beenden };
}
