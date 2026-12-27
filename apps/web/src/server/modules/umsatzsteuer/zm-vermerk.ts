import { isZmJahr, periodLabel, zmEuro, type VatPeriod, type ZmZeile } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { lockFileUse } from "../../db/file-in-use.ts";
import { db, schema } from "../../db/index.ts";
import { loadFile, sha256Of, storeFile } from "../../storage.ts";
import { today } from "../../today.ts";
import { SPERRE, underSendLock } from "../elster/index.ts";
import { loadFrequencies } from "../stammdaten/index.ts";
import { VatError } from "./vat.ts";
import { abgabetagProblem, protocolFilename, protokollProblem } from "./vermerk-protokoll.ts";
import { zmOverview, zmZeitraumProblem } from "./zm.ts";

/*
 * Abgabe vermerken (#2727): Eine Zusammenfassende Meldung, die außerhalb von Haben abgegeben wurde (Mein ELSTER oder
 * BZStOnline-Portal, etwa weil Haben das Senden bei mehr als 50.000 € Lieferungen sperrt), wird mit Tag der Abgabe,
 * Kennung und Übermittlungsprotokoll festgehalten. Als gemeldet gelten die Meldezeilen, die Haben beim Vermerk zeigt;
 * der Vermerk zählt danach wie die erste Echtübermittlung (sentMeldungen in zm.ts): Die Frist ist erledigt, und
 * geänderte Zeilen gehen als Berichtigung. Je Quartal ein Vermerk, auch wenn drei Monatsmeldungen abgegeben sind,
 * bei jährlicher Meldung (§ 18a Abs. 9 UStG) einer für das Kalenderjahr.
 */

export interface ZmVermerkInput {
  /** Tag der Abgabe laut Übermittlungsprotokoll, JJJJ-MM-TT; bei Monatsmeldungen der Tag der letzten */
  filedOn: string;
  /** Transferticket (Mein ELSTER) oder Vorgangsnummer (BZStOnline-Portal) */
  kennung: string;
  /** Die Meldezeilen, die der Nutzer gesehen und als gemeldet bestätigt hat */
  zeilen: readonly ZmZeile[];
  /** Übermittlungsprotokoll als PDF; die Protokolle mehrerer Monatsmeldungen in einer Datei */
  file: { bytes: Uint8Array; filename: string };
}

/** Längste Kennung, wie beim Transferticket (packages/elster/src/ticket.ts); das BZStOnline-Portal legt kein Format fest */
export const ZM_KENNUNG_MAX = 64;

/** Was gegen die Eingaben spricht, die ohne Datenbank prüfbar sind, oder null */
export function zmVermerkProblem(input: ZmVermerkInput, period: VatPeriod, heute: string): string | null {
  const tagProblem = abgabetagProblem(input.filedOn, period, heute);
  if (tagProblem) return tagProblem;
  const kennung = input.kennung.trim();
  if (!kennung) return "Bitte das Transferticket oder die Vorgangsnummer angeben.";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Steuerzeichen gehören nicht in eine Kennung
  if (kennung.length > ZM_KENNUNG_MAX || /[\u0000-\u001f\u007f]/.test(kennung)) {
    return `Transferticket oder Vorgangsnummer: höchstens ${ZM_KENNUNG_MAX} Zeichen in einer Zeile.`;
  }
  return protokollProblem(input.file.bytes);
}

/** Dieselben Zeilen in vollen Euro, wie sie gemeldet werden */
function gleicheZeilen(a: readonly ZmZeile[], b: readonly ZmZeile[]): boolean {
  const text = (zeilen: readonly ZmZeile[]) =>
    zeilen
      .map((z) => `${z.art} ${z.ustId} ${zmEuro(z.betrag)}`)
      .sort()
      .join("\n");
  return text(a) === text(b);
}

/**
 * Vermerkt die Abgabe außerhalb von Haben. Unter derselben Sendesperre wie die Übermittlung über ERiC, damit nicht beide
 * zugleich melden. Die Vorprüfung der Meldung gilt hier nicht: Vermerkt wird, was schon beim BZSt liegt, auch wenn Haben
 * das Senden sperrt, nur der eingestellte Meldezeitraum. Weichen die bestätigten Zeilen vom Stand der Rechnungen ab, lehnt Haben ab.
 */
export function vermerkeZmAbgabe(actor: string, period: VatPeriod, input: ZmVermerkInput, heute = today()) {
  return underSendLock(SPERRE.zm(period), "send", async () => {
    const problem = zmVermerkProblem(input, period, heute);
    if (problem) throw new VatError(problem);
    const kennung = input.kennung.trim();
    const [vermerkt] = await db
      .select({ id: schema.zmFilings.id })
      .from(schema.zmFilings)
      .where(and(eq(schema.zmFilings.year, period.year), eq(schema.zmFilings.month, period.month)));
    if (vermerkt) throw new VatError(`Für ${periodLabel(period)} ist schon eine Abgabe vermerkt.`);
    const zeitraumProblem = zmZeitraumProblem(await loadFrequencies(), period);
    if (zeitraumProblem) throw new VatError(zeitraumProblem.text);
    const overview = await zmOverview(period);
    if (overview.sent) throw new VatError("Die Meldung ist schon aus Haben übermittelt; Änderungen sendest du als Berichtigung.");
    if (overview.zeilen.length === 0)
      throw new VatError(`Im ${isZmJahr(period) ? "Kalenderjahr" : "Quartal"} gibt es keine Umsätze zu melden; ohne Meldezeilen ist nichts zu vermerken.`);
    if (!gleicheZeilen(input.zeilen, overview.zeilen)) {
      throw new VatError("Die Meldezeilen haben sich geändert. Lade die Seite neu und vergleiche sie noch einmal mit dem Protokoll.");
    }
    const [andere] = await db
      .select({ year: schema.zmFilings.year, month: schema.zmFilings.month })
      .from(schema.zmFilings)
      .where(eq(schema.zmFilings.kennung, kennung));
    const [gesendet] = andere
      ? []
      : await db
          .select({ year: schema.zmSubmissions.year, month: schema.zmSubmissions.month })
          .from(schema.zmSubmissions)
          .where(and(eq(schema.zmSubmissions.transferTicket, kennung), eq(schema.zmSubmissions.kind, "send"), eq(schema.zmSubmissions.ok, true)));
    const benutzt = andere ?? gesendet;
    if (benutzt) throw new VatError(`Diese Kennung gehört schon zur Zusammenfassenden Meldung ${periodLabel(benutzt)}.`);
    const sha256 = sha256Of(input.file.bytes);
    return withActor(actor, async (tx) => {
      await lockFileUse(tx, sha256);
      await storeFile(input.file.bytes);
      const [filing] = await tx
        .insert(schema.zmFilings)
        .values({
          year: period.year,
          month: period.month,
          filedOn: input.filedOn,
          kennung,
          zeilen: [...overview.zeilen],
          filename: protocolFilename(input.file.filename),
          sha256,
          size: input.file.bytes.byteLength,
        })
        .returning({ id: schema.zmFilings.id });
      return filing!;
    });
  });
}

/** Abgabevermerk eines Quartals oder Kalenderjahres für den Verlauf, oder null */
export async function zmVermerk(period: VatPeriod) {
  const f = schema.zmFilings;
  const [row] = await db
    .select({ id: f.id, filedOn: f.filedOn, kennung: f.kennung, zeilen: f.zeilen, filename: f.filename, size: f.size, createdAt: f.createdAt })
    .from(f)
    .where(and(eq(f.year, period.year), eq(f.month, period.month)));
  return row ?? null;
}

export type ZmVermerk = NonNullable<Awaited<ReturnType<typeof zmVermerk>>>;

/** Übermittlungsprotokoll eines Vermerks zum Anzeigen; die Datei prüft loadFile gegen ihren SHA-256 */
export async function loadZmVermerkProtocol(id: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const [row] = await db
    .select({ sha256: schema.zmFilings.sha256, filename: schema.zmFilings.filename })
    .from(schema.zmFilings)
    .where(eq(schema.zmFilings.id, id));
  if (!row) return null;
  return { pdf: new Uint8Array(await loadFile(row.sha256)), filename: row.filename };
}
