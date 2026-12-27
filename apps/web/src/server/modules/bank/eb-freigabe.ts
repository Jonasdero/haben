import { and, eq, isNotNull, lt, or } from "drizzle-orm";
import { BankError } from "./bank-error.ts";
import { fruehereVersucheErsetzen, type Gespeichert, kontenSpeichern, kontenZurWahl } from "./eb-kontenwahl.ts";
import { zustimmungenBeenden } from "./eb-verbindungen.ts";
import { verbindungenSperren } from "./konto-uebernahme.ts";
import { encrypt } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import type { BankConnectionReleasedAccount } from "../../db/schema.ts";

/*
 * Rückleitung der Bank über Enable Banking speichern, auch wenn währenddessen ein zweiter Versuch beginnt (#4117). Solange Haben
 * den Code bei Enable Banking einlöst, hält keine Transaktion die Zeile; `state` ist dann schon verbraucht (null).
 */

type Zustimmung = typeof schema.bankConnections.$inferSelect;
/** Was die Bank zur Freigabe liefert; `id` ist die Sitzung bei Enable Banking */
type Sitzung = { id: string; validUntil: Date | null };

/** So lange gilt die Rückleitung der Bank nach dem Start der Verbindung */
export const STATE_MAX_AGE_MS = 60 * 60 * 1000;
const UEBERHOLT = "Diese Freigabe hat Haben nicht gespeichert, weil inzwischen ein neuerer Versuch begonnen hat.";

/**
 * Räumt beim Start eines Versuchs abgebrochene weg. Einer, dessen Rückleitung Haben gerade einlöst, bleibt stehen, bis sie nicht
 * mehr gilt. Gesperrt nach `id` wie in fruehereVersucheErsetzen: Kommt ein Versuch gerade zurück, wartet eine Seite auf die andere.
 */
export async function abgebrocheneVersucheLoeschen(tx: Tx): Promise<void> {
  const { id, status, state, createdAt } = schema.bankConnections;
  const niemandLoestEin = or(isNotNull(state), lt(createdAt, new Date(Date.now() - STATE_MAX_AGE_MS)));
  const abgebrochen = await tx
    .select({ id })
    .from(schema.bankConnections)
    .where(and(eq(status, "wartet"), niemandLoestEin))
    .orderBy(id)
    .for("update");
  for (const v of abgebrochen) await tx.delete(schema.bankConnections).where(eq(id, v.id));
}

/** Schreibt das Ergebnis eines Versuchs an seine Zeile und ersetzt frühere; hat ein neuerer sie verworfen, gilt es nicht mehr */
async function ergebnisSpeichern(
  tx: Tx,
  z: Zustimmung,
  sitzung: Sitzung | null,
  ersetzte: readonly Zustimmung["status"][],
  werte: Partial<typeof schema.bankConnections.$inferInsert>,
) {
  const ersetzt = await fruehereVersucheErsetzen(tx, z, ersetzte);
  const ausSitzung = sitzung ? { ciphertext: encrypt(Buffer.from(sitzung.id, "utf8")), validUntil: sitzung.validUntil } : {};
  const [zeile] = await tx
    .update(schema.bankConnections)
    .set({ ...ausSitzung, ...werte })
    .where(eq(schema.bankConnections.id, z.id))
    .returning();
  if (!zeile) throw new BankError(UEBERHOLT);
  return { ersetzt, zeile };
}

/** Eine Sitzung, die Haben nicht speichert, beendet es auch bei Enable Banking; sonst bliebe sie offen, bis sie abläuft */
async function speichernOderBeenden<T>(sitzung: Sitzung | null, speichern: () => Promise<T>): Promise<T> {
  try {
    return await speichern();
  } catch (error) {
    if (sitzung) await zustimmungenBeenden([sitzung.id]);
    throw error;
  }
}

/**
 * Gescheiterter Versuch: Der Grund bleibt an der Verbindung stehen, bis eine Freigabe bei derselben Bank gelingt, und ersetzt
 * den eines früheren Versuchs (#3964). `sitzung`, wenn die Bank freigegeben hat, aber kein Konto, das Haben abrufen kann.
 */
export async function fehlversuchSpeichern(actor: string, z: Zustimmung, message: string, sitzung: Sitzung | null = null) {
  const { ersetzt } = await speichernOderBeenden(sitzung, () =>
    withActor(actor, (tx) => ergebnisSpeichern(tx, z, sitzung, ["fehler"], { status: "fehler", lastError: message })),
  );
  await zustimmungenBeenden(ersetzt);
  return { connectionId: z.id, ok: false, wahl: false, message };
}

/**
 * Gelungene Freigabe: Mit mehr als einem wählbaren Konto wartet sie auf die Wahl (Status „wahl“, #2168, `gespeichert` ist null),
 * sonst übernimmt Haben das eine Konto. `gesperrt` nennt je Konto, das nicht wählbar ist, den Grund.
 */
export async function freigabeSpeichern(
  actor: string,
  z: Zustimmung,
  sitzung: Sitzung,
  konten: BankConnectionReleasedAccount[],
): Promise<{ gespeichert: Gespeichert | null; gesperrt: string[] }> {
  const { ersetzt, gespeichert, gesperrt } = await speichernOderBeenden(sitzung, async () => {
    const wahl = await kontenZurWahl(db, { ...z, status: "wahl", releasedAccounts: konten });
    const waehlbar = wahl.filter((k) => !k.gesperrt);
    const gesperrt = wahl.flatMap((k) => (k.gesperrt ? [k.gesperrt] : []));
    if (waehlbar.length === 0) throw new BankError(gesperrt[0]!);
    return withActor(actor, async (tx) => {
      await verbindungenSperren(tx);
      const { ersetzt, zeile } = await ergebnisSpeichern(tx, z, sitzung, ["wahl", "fehler"], { status: "wahl", releasedAccounts: konten, lastError: null });
      return { ersetzt, gesperrt, gespeichert: waehlbar.length === 1 ? await kontenSpeichern(tx, zeile, [waehlbar[0]!.uid]) : null };
    });
  });
  await zustimmungenBeenden([...ersetzt, ...(gespeichert?.beenden ?? [])]);
  return { gespeichert, gesperrt };
}
