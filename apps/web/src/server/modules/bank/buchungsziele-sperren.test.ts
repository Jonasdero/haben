import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, rechnungenMitAnzahlung, sperrtest, type Vorgang } from "../../testdaten/test-banksperren.ts";
import type { ZahlungsZiel } from "./von-hand-zahlung.ts";

describe.skipIf(!testDatabaseUrl)("Bankbuchungen mit konkurrierenden Zahlungen (Postgres)", { timeout: 30_000 }, () => {
  let sql: postgres.Sql;
  let bank: typeof import("./index.ts");
  const { einrichten, zeile, kontoMit, gleichzeitig, protokoll, festeRechnung, gebuchterBeleg, zuordnung } = sperrtest();
  const tag = "2026-10-19";

  beforeAll(async () => {
    ({ sql, bank } = await einrichten("SKR04", "soll"));
  }, 60_000);
  afterAll(() => sql?.end());

  const vonHand = (bankAccountId: string, amount: number, ziel?: ZahlungsZiel) =>
    bank.umsatzEintragen(ACTOR, { id: crypto.randomUUID(), bankAccountId, bookingDate: tag, amount, counterpartyName: "Nordwerk GmbH", ziel });

  async function weitereZahlung(ziel: ZahlungsZiel, amount: number) {
    const { ids } = await kontoMit("fints", [zeile(tag, "Teilzahlung", amount)]);
    return () => bank.allocate(ACTOR, { transactionId: ids[0]!, ...ziel, amount });
  }

  it.each(["invoice", "document"] as const)("sperrt das Ziel %s vor dem Eintrag von Hand", async (kind) => {
    const { konto } = await kontoMit("hand", []);
    const ziel = kind === "invoice" ? { kind, invoiceId: await festeRechnung(100_00) } : { kind, documentId: await gebuchterBeleg() };
    const vorzeichen = kind === "invoice" ? 1 : -1;
    expect(await gleichzeitig(protokoll, () => vonHand(konto, vorzeichen * 100_00, ziel), await weitereZahlung(ziel, vorzeichen * 19_00))).toEqual([]);
  });

  it("behält die Sperrfolge zweier Rechnungen bei, wenn während des Wartens eine Korrektur hinzukommt", async () => {
    const [klein, gross] = [await festeRechnung(100_00), await festeRechnung(100_00)].sort();
    const { ids } = await kontoMit("fints", [zeile(tag, "Erste Zahlung", 20_00), zeile(tag, "Zweite Zahlung", 20_00)]);
    const teilen = (transactionId: string) =>
      bank.allocateSplit(ACTOR, {
        transactionId,
        parts: [klein!, gross!].map((invoiceId) => ({ kind: "invoice" as const, invoiceId, amount: 10_00 })),
      });
    const halten = (halter: postgres.TransactionSql) => halter`select id from invoices where id = ${klein!} for update`;
    const danach = async () => {
      await festeRechnung(-20_00, gross!);
      await teilen(ids[1]!);
    };
    expect(await gleichzeitig(halten, () => teilen(ids[0]!), danach)).toEqual([]);
  });

  const zahlung = async (id: string, amount: number) => {
    const [r] = await sql<{ number: string }[]>`select number from invoices where id = ${id}`;
    return { ...zeile(tag, id, amount), counterpartyName: "Nordwerk GmbH", purpose: `Rechnung ${r!.number}` };
  };

  async function zahlungEintragen(bankAccountId: string, invoiceId: string, amount: number, counterpartyIban?: string, ziel?: ZahlungsZiel) {
    const { purpose, counterpartyName } = await zahlung(invoiceId, amount);
    const { transactionId } = await bank.umsatzEintragen(ACTOR, {
      id: crypto.randomUUID(),
      bankAccountId,
      bookingDate: tag,
      amount,
      purpose,
      counterpartyName,
      counterpartyIban,
      ziel,
    });
    return transactionId;
  }

  it.each(["Eintrag von Hand", "Aufteilung", "Skonto", "Bestätigung"])("sperrt den Kontakt vor der ersten Buchung bei %s mit IBAN", async (weg) => {
    const { rechnung, anzahlung } = await rechnungenMitAnzahlung();
    const { konto } = await kontoMit("hand", []);
    const iban = "DE02120300000000202051";
    const eintragen = (invoiceId: string, amount: number, ziel?: ZahlungsZiel) => zahlungEintragen(konto, invoiceId, amount, iban, ziel);
    const direkt = await eintragen(anzahlung, 10_00);
    const zuordnen = () => bank.allocate(ACTOR, { transactionId: direkt, kind: "invoice", invoiceId: anzahlung, amount: 10_00 });
    const target = { kind: "invoice" as const, invoiceId: rechnung };
    const vorbereiten = async () => {
      if (weg === "Eintrag von Hand") return () => eintragen(rechnung, 10_00, target);
      if (weg === "Bestätigung") {
        const erste = await eintragen(await festeRechnung(100_00), 119_00);
        const zweite = await eintragen(rechnung, 59_50);
        return () => bank.bestaetigeVorschlaege(ACTOR, [erste, zweite]);
      }
      if (weg === "Skonto") {
        const korrektur = await festeRechnung(-10_00, rechnung);
        const transactionId = await eintragen(rechnung, 47_00);
        return () => bank.allocateWithRest(ACTOR, { transactionId, target, rest: "skonto", korrekturen: [korrektur] });
      }
      const transactionId = await eintragen(rechnung, 58_50);
      return () =>
        bank.allocateSplit(ACTOR, {
          transactionId,
          parts: [
            { kind: "gebuehren", amount: -1_00 },
            { ...target, amount: 59_50 },
          ],
        });
    };
    expect(await gleichzeitig(protokoll, await vorbereiten(), zuordnen)).toEqual([]);
    expect(await sql`select c.iban from contacts c join invoices i on c.id = i.contact_id where i.id = ${rechnung}`).toEqual([{ iban }]);
  });

  it("rechnet Zahlung und Rest nach einer erstatteten Korrektur erst, wenn die Rechnung gesperrt ist", async () => {
    const invoiceId = await festeRechnung(100_00);
    const korrekturId = await festeRechnung(-10_00, invoiceId);
    const { ids } = await kontoMit("fints", [zeile(tag, "Erstattung", -11_90), zeile(tag, "Restzahlung", 100_00)]);
    await bank.allocate(ACTOR, { transactionId: ids[0]!, kind: "invoice", invoiceId: korrekturId, amount: -11_90 });
    const skonto = () => bank.writeOff(ACTOR, { kind: "skonto", invoiceId, date: tag, amount: 5_00 });
    const zahlen = () => bank.allocateWithRest(ACTOR, { transactionId: ids[1]!, target: { kind: "invoice", invoiceId }, rest: "skonto", restBetrag: 19_00 });
    expect(await gleichzeitig(protokoll, skonto, zahlen)).toEqual([expect.stringMatching(/Auszubuchen wären jetzt 14,00\s€, nicht 19,00\s€/)]);
  });

  it("sperrt bei der Bestätigung nur Kontakte zu Umsätzen mit IBAN, nach Kontakt-ID", async () => {
    const rechnungen = [await festeRechnung(100_00), await festeRechnung(200_00), await festeRechnung(300_00)];
    const [ohne, klein, gross] = await sql<{ id: string; contact_id: string; gross: number }[]>`
      select id, contact_id, gross from invoices where id in ${sql(rechnungen)} order by contact_id`;
    const { konto } = await kontoMit("hand", []);
    const ids: string[] = [];
    for (const r of [gross!, klein!, ohne!]) ids.push(await zahlungEintragen(konto, r.id, r.gross, r === ohne ? undefined : "DE02120300000000202051"));
    const halten = (halter: postgres.TransactionSql) => halter`select id from contacts where id = ${klein!.contact_id} for update`;
    // Vor der kleineren betroffenen ID muss sowohl der Kontakt ohne Umsatz-IBAN als auch der danach noch frei sein.
    const pruefen = async () => {
      const frei = await sql`select id from contacts where id in (${ohne!.contact_id}, ${gross!.contact_id}) for no key update skip locked`;
      expect(frei).toHaveLength(2);
    };
    expect(await gleichzeitig(halten, () => bank.bestaetigeVorschlaege(ACTOR, ids), pruefen, { zweiterWartet: false })).toEqual([]);
  });

  it("bestätigt beide Vorschläge vor einer weiteren Zahlung auf die zweite Rechnung", async () => {
    const erste = await festeRechnung(100_00);
    const zweite = await festeRechnung(200_00);
    const { ids } = await kontoMit("fints", [await zahlung(erste, 119_00), await zahlung(zweite, 238_00)]);
    const weitere = await weitereZahlung({ kind: "invoice", invoiceId: zweite }, 38_00);
    const fehler = await gleichzeitig(protokoll, () => bank.bestaetigeVorschlaege(ACTOR, ids), weitere);
    expect(fehler).toEqual([expect.stringMatching(/ist nur noch über .* offen/)]);
    expect(await sql`select invoice_id from allocations where transaction_id in ${sql(ids)} order by transaction_id`).toEqual([
      { invoice_id: erste },
      { invoice_id: zweite },
    ]);
  });

  it("sperrt den Gebührenbeleg vor der Zahlung", async () => {
    const { ids } = await kontoMit("stripe-csv", [zeile(tag, "txn_1", 59_50), zeile(tag, "txn_1-gebuehr", -1_50)], "stripe");
    const invoiceId = await festeRechnung(50_00);
    const gebuehrBelegId = await gebuchterBeleg();
    const zahlen = () => bank.allocatePaymentWithFee(ACTOR, { transactionId: ids[0]!, target: { kind: "invoice", invoiceId }, amount: 59_50, gebuehrBelegId });
    expect(await gleichzeitig(protokoll, zahlen, await weitereZahlung({ kind: "document", documentId: gebuehrBelegId }, -117_50))).toEqual([]);
  });

  it.each(["invoice", "document"] as const)("sperrt das zweite Ziel %s vor dem ersten Teil der Aufteilung", async (kind) => {
    const ziel = kind === "invoice" ? { kind, invoiceId: await festeRechnung(100_00) } : { kind, documentId: await gebuchterBeleg() };
    const amount = kind === "invoice" ? 100_00 : -100_00;
    const { ids } = await kontoMit("fints", [zeile(tag, "Aufteilung", amount - 1_00)]);
    const teilen = () =>
      bank.allocateSplit(ACTOR, {
        transactionId: ids[0]!,
        parts: [
          { kind: "gebuehren", amount: -1_00 },
          { ...ziel, amount },
        ],
      });
    expect(await gleichzeitig(protokoll, teilen, await weitereZahlung(ziel, Math.sign(amount) * 19_00))).toEqual([]);
  });

  it.each(["invoice", "document"] as const)("sperrt zwei Ziele %s nach ID, auch bei umgekehrter Aufteilung", async (kind) => {
    const anlegen = () => (kind === "invoice" ? festeRechnung(100_00) : gebuchterBeleg());
    const [klein, gross] = [await anlegen(), await anlegen()].sort();
    const amount = kind === "invoice" ? 20_00 : -20_00;
    const { ids } = await kontoMit("fints", [zeile(tag, "A", 2 * amount), zeile(tag, "B", 2 * amount)]);
    const teil = (id: string) => (kind === "invoice" ? { kind, invoiceId: id, amount } : { kind, documentId: id, amount });
    const sperre = (halter: postgres.TransactionSql) =>
      kind === "invoice" ? halter`select id from invoices where id = ${klein!} for update` : halter`select id from documents where id = ${klein!} for update`;
    const vor = () => bank.allocateSplit(ACTOR, { transactionId: ids[0]!, parts: [teil(klein!), teil(gross!)] });
    const zurueck = () => bank.allocateSplit(ACTOR, { transactionId: ids[1]!, parts: [teil(gross!), teil(klein!)] });
    expect(await gleichzeitig(sperre, vor, zurueck)).toEqual([]);
  });

  it("sperrt die Anzahlung einer Schlussrechnung vor der übrigen Rechnung beider Aufteilungen", async () => {
    const { anzahlung, rechnung, schluss } = await rechnungenMitAnzahlung();
    const { ids } = await kontoMit("fints", [zeile(tag, "A", 20_00), zeile(tag, "B", 20_00), zeile(tag, "C", 20_00)]);
    const teilen = (transactionId: string, ziel: string) => () =>
      bank.allocateSplit(ACTOR, {
        transactionId,
        parts: [ziel, rechnung].map((invoiceId) => ({ kind: "invoice" as const, invoiceId, amount: 10_00 })),
      });
    const halten = (halter: postgres.TransactionSql) => halter`select id from invoices where id = ${rechnung} for update`;
    // Auch ganz ohne Anzahlungssperre gäbe es hier keinen Deadlock. Deshalb die indirekte Sperre selbst prüfen.
    await gesperrt(teilen(ids[2]!, schluss), [anzahlung]);
    expect(await gleichzeitig(halten, teilen(ids[0]!, schluss), teilen(ids[1]!, anzahlung))).toEqual([]);
  });

  it("sperrt die Anzahlung vor der Schlussrechnung auch bei größerer ID wie bei der Einzelzahlung", async () => {
    const { rechnung, schluss } = await rechnungenMitAnzahlung({ anzahlungZuletzt: true });
    const { ids } = await kontoMit("fints", [zeile(tag, "Aufteilung", 20_00)]);
    const teilen = () =>
      bank.allocateSplit(ACTOR, {
        transactionId: ids[0]!,
        parts: [schluss, rechnung].map((invoiceId) => ({ kind: "invoice" as const, invoiceId, amount: 10_00 })),
      });
    const einzeln = await weitereZahlung({ kind: "invoice", invoiceId: schluss }, 10_00);
    const halten = (halter: postgres.TransactionSql) => halter`select id from invoices where id = ${schluss} for update`;
    expect(await gleichzeitig(halten, teilen, einzeln)).toEqual([]);
  });

  // Während der erste Schreibzugriff auf das Protokoll wartet, darf eine andere Verbindung keines der Ziele mehr sperren können.
  async function gesperrt(vorgang: Vorgang, rechnungen: string[]) {
    const pruefen = async () => {
      const frei = await sql`select id from invoices where id in ${sql(rechnungen)} for update skip locked`;
      expect(frei).toHaveLength(0);
    };
    expect(await gleichzeitig(protokoll, vorgang, pruefen, { zweiterWartet: false })).toEqual([]);
  }

  it("sperrt die Aufteilung eines späteren Vorschlags samt Korrektur", async () => {
    const erste = await festeRechnung(100_00);
    const zweite = await festeRechnung(200_00);
    const korrektur = await festeRechnung(-20_00, zweite);
    const { ids } = await kontoMit("fints", [await zahlung(erste, 119_00), await zahlung(zweite, 214_20)]);
    await gesperrt(() => bank.bestaetigeVorschlaege(ACTOR, ids), [erste, zweite, korrektur]);
  });

  it("sperrt auch beim Aufheben alle Rechnungen einer Aufteilung vor der ersten Gegenzeile", async () => {
    const rechnungen = [await festeRechnung(50_00), await festeRechnung(50_00)];
    const { ids } = await kontoMit("fints", [zeile(tag, "Aufheben", 119_00)]);
    const parts = rechnungen.map((invoiceId) => ({ kind: "invoice" as const, invoiceId, amount: 59_50 }));
    await bank.allocateSplit(ACTOR, { transactionId: ids[0]!, parts });
    const id = await zuordnung(ids[0]!);
    await gesperrt(() => bank.reverseAllocation(ACTOR, id, tag), rechnungen);
  });

  it("sperrt die Korrektur vor der Skontobuchung", async () => {
    const invoiceId = await festeRechnung(100_00);
    const korrektur = await festeRechnung(-20_00, invoiceId);
    const { ids } = await kontoMit("fints", [zeile(tag, "Skonto", 94_00)]);
    const buchen = () =>
      bank.allocateWithRest(ACTOR, { transactionId: ids[0]!, target: { kind: "invoice", invoiceId }, rest: "skonto", korrekturen: [korrektur] });
    await gesperrt(buchen, [invoiceId, korrektur]);
  });

  it("sperrt den Eintrag vor dem Storno, wenn gleichzeitig eine Fundstelle nachgetragen wird", async () => {
    const { konto } = await kontoMit("hand", []);
    const { transactionId } = await vonHand(konto, 25_00);
    const nachtragen = () => bank.fundstelleSetzen(ACTOR, { transactionId, reference: "Auszug 1" });
    expect(await gleichzeitig(protokoll, () => bank.umsatzStornieren(ACTOR, transactionId), nachtragen)).toEqual([]);
  });

  it.each(["Kennzeichnung", "Storno"])("%s zuerst schließt den jeweils anderen Vorgang aus", async (zuerst) => {
    const { konto } = await kontoMit("hand", []);
    await sql`update bank_accounts set purpose = 'privat' where id = ${konto}`;
    const { transactionId } = await vonHand(konto, 25_00);
    const markieren = () => bank.markierePrivat(ACTOR, transactionId);
    const stornieren = () => bank.umsatzStornieren(ACTOR, transactionId);
    const privat = zuerst === "Kennzeichnung";
    const fehler = privat ? await gleichzeitig(protokoll, markieren, stornieren) : await gleichzeitig(protokoll, stornieren, markieren);
    expect(
      await sql`select (select count(*)::int from bank_private_marks where transaction_id = ${transactionId}) as marken,
      (select count(*)::int from bank_neutralizations where transaction_id = ${transactionId}) as verrechnet`,
    ).toEqual([privat ? { marken: 1, verrechnet: 0 } : { marken: 0, verrechnet: 1 }]);
    expect(fehler).toEqual([
      privat ? "Der Umsatz ist als privat gekennzeichnet. Erst die Kennzeichnung aufheben." : "Der Umsatz ist schon verrechnet oder ausgebucht.",
    ]);
  });
});
