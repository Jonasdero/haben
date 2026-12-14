import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Vermerk „In der alten Buchhaltung bezahlt“ (#2649): Nach einem Umzug stehen die Zahlungen an das Finanzamt schon als
 * Buchungen im übernommenen Journal. Eine so vermerkte Voranmeldung zählt wie Altbestand: kein offener Posten, keine Aufgabe
 * „nicht bezahlt“, nichts im Abschlussstand, bis eine Zahlung mit Bezug dazukommt. SKR03 und SKR04, Ist und Soll,
 * Zahllast und Erstattung.
 */

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}

const finanzamt = (date: string, purpose: string, amount: string) => [
  date,
  date,
  "Gebucht",
  "Testfirma",
  "Finanzamt Regensburg",
  purpose,
  amount.startsWith("-") ? "Ausgang" : "Eingang",
  "DE76750000000075001007",
  amount,
  "",
  "",
  "",
];

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

describe.skipIf(!testDatabaseUrl)("Vermerk „In der alten Buchhaltung bezahlt“ (Postgres)", () => {
  let vat: typeof import("./vat.ts");
  let vermerk: typeof import("./vermerk.ts");
  let zahlung: typeof import("./zahlung.ts");
  let bank: typeof import("../bank/index.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let exporter: typeof import("../archiv/export.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const oktober = { year: 2026, month: 10 };

  beforeAll(async () => {
    sql = await setupTestDb();
    vat = await import("./vat.ts");
    vermerk = await import("./vermerk.ts");
    zahlung = await import("./zahlung.ts");
    bank = await import("../bank/index.ts");
    fristen = await import("../finanzamt/fristen.ts");
    reports = await import("../auswertungen/reports.ts");
    exporter = await import("../archiv/export.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await leeren(sql)`truncate vat_return_filings, vat_return_submissions, vat_returns, allocations, bank_transactions, bank_imports,
      bank_accounts, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
    // Erste Buchung im September: Ab dann gibt es die Frist der Voranmeldung (#2103)
    const [forderung, erloese] = kontenrahmen === "SKR03" ? ["1400", "8400"] : ["1200", "4400"];
    await sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-09-15', 'Übernommen', 'invoice', gen_random_uuid(), ${kontenrahmen}) returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, ${forderung}, 100, 0), (${e!.id}, ${erloese}, 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
  }

  /** Voranmeldung mit Werten von Hand, wie aus der Kanzlei übernommen; kz66 für eine Erstattung */
  const entwurf = (kz81: number, kz66 = 0) =>
    vat.saveDraft(actor, oktober, { mode: "manuell", kz81, kz86: 0, kz66, reason: "Werte laut Übermittlungsprotokoll der Kanzlei" });

  const abgabe = (kz83: number, paidInPreviousBooks: boolean, transferTicket = "et2649altbuch01") => ({
    filedOn: "2026-11-09",
    transferTicket,
    kz83,
    paidInPreviousBooks,
    file: { bytes: pdf(`Übermittlungsprotokoll ${transferTicket}`), filename: "UStVA_2026-10_Protokoll.pdf" },
  });

  const txId = async (purpose: string) => (await sql`select id from bank_transactions where purpose = ${purpose}`)[0]!.id as string;

  it.each([
    ["SKR03", "soll", 100_000, 0, 19_000],
    ["SKR04", "ist", 100_000, 38_000, -19_000],
  ] as const)(
    "%s, %s: mit Haken kein Posten, keine Aufgabe, nicht im Abschlussstand; Frist erledigt; mit Zahlung mit Bezug wieder Posten",
    async (kontenrahmen, versteuerung, kz81, kz66, kz83) => {
      await firma(kontenrahmen, versteuerung);
      const draft = await entwurf(kz81, kz66);
      expect(draft.kz83).toBe(kz83);
      await vermerk.vermerkeAbgabe(actor, draft.id, abgabe(kz83, true), "2026-11-09");
      expect(await vermerk.filingsFor([draft.id])).toEqual([expect.objectContaining({ kz83, paidInPreviousBooks: true })]);
      expect((await fristen.listFristen("2026-11-20")).find((f) => f.id === "ustva-2026-10")?.status).toBe("erledigt");

      // Kein Posten: weder in der Übersicht (Aufgabe „nicht bezahlt“) noch im Bankabgleich, in den offenen Posten oder im Abschlussstand
      expect((await zahlung.ustvaPosten()).posten).toEqual([]);
      expect(await zahlung.ustvaOpenItems()).toEqual([]);
      expect((await reports.openPositions("2026-12-20")).vat).toEqual([]);
      expect((await reports.openPositions("2027-01-20", { bis: "2026-12-31" })).vat).toEqual([]);

      // Eine Zahlung mit Bezug macht die Voranmeldung wieder zum Posten, wie bei Altbestand
      const betrag = kz83 > 0 ? "-100,00" : "100,00";
      await bank.importStatement(actor, { bytes: dkbCsv([finanzamt("12.11.26", "USt 10/26 Teil", betrag)]), filename: "fa.csv" }, null);
      await bank.allocate(actor, { kind: "ustva", transactionId: await txId("USt 10/26 Teil"), vatReturnId: draft.id, amount: kz83 > 0 ? -10_000 : 10_000 });
      const rest = kz83 > 0 ? kz83 - 10_000 : kz83 + 10_000;
      expect((await zahlung.ustvaPosten()).posten).toEqual([expect.objectContaining({ vatReturnId: draft.id, betrag: kz83, offen: rest })]);
      expect((await reports.openPositions("2026-12-20")).vat).toEqual([expect.objectContaining({ open: rest })]);
    },
    60_000,
  );

  it("SKR04, soll: ohne Haken bleibt die vermerkte Voranmeldung ein Posten wie bisher", async () => {
    await firma("SKR04", "soll");
    const draft = await entwurf(100_000);
    await vermerk.vermerkeAbgabe(actor, draft.id, abgabe(19_000, false), "2026-11-09");
    expect(await vermerk.filingsFor([draft.id])).toEqual([expect.objectContaining({ paidInPreviousBooks: false })]);
    expect((await zahlung.ustvaPosten()).posten).toEqual([expect.objectContaining({ vatReturnId: draft.id, betrag: 19_000, offen: 19_000 })]);
    expect(await zahlung.ustvaOpenItems()).toEqual([expect.objectContaining({ id: draft.id, open: -19_000 })]);
  }, 60_000);

  it("SKR03, ist: Berichtigung mit Haken ist kein Posten, ohne Haken einer über die Differenz", async () => {
    await firma("SKR03", "ist");
    const draft = await entwurf(100_000);
    await vermerk.vermerkeAbgabe(actor, draft.id, abgabe(19_000, true), "2026-11-09");

    // Von der Kanzlei berichtigt, die Nachzahlung steht ebenfalls im übernommenen Journal
    const erste = await vat.createCorrection(actor, oktober);
    await entwurf(150_000);
    await vermerk.vermerkeAbgabe(actor, erste.id, abgabe(28_500, true, "et2649berichtigt1"), "2026-11-09");
    expect((await zahlung.ustvaPosten()).posten).toEqual([]);

    // In Haben berichtigt und von dort bezahlt: Posten über die Differenz
    const zweite = await vat.createCorrection(actor, oktober);
    await entwurf(200_000);
    await vermerk.vermerkeAbgabe(actor, zweite.id, abgabe(38_000, false, "et2649berichtigt2"), "2026-11-09");
    expect((await zahlung.ustvaPosten()).posten).toEqual([expect.objectContaining({ vatReturnId: zweite.id, betrag: 9_500, berichtigt: true, offen: 9_500 })]);
  }, 60_000);

  it.each([
    ["SKR03", "soll", true],
    ["SKR04", "ist", false],
  ] as const)(
    "%s, %s: übermittlungen.csv im Jahresarchiv nennt den Haken nur, wenn er gesetzt ist (Haken: %s)",
    async (kontenrahmen, versteuerung, haken) => {
      await firma(kontenrahmen, versteuerung);
      const draft = await entwurf(100_000);
      await vermerk.vermerkeAbgabe(actor, draft.id, abgabe(19_000, haken), "2026-11-09");
      const chunks: Uint8Array[] = [];
      for await (const chunk of exporter.exportYear(2026, new Date("2026-11-10T10:00:00Z"))) chunks.push(chunk);
      const csv = new TextDecoder().decode(unzipSync(Buffer.concat(chunks))["umsatzsteuer/2026-10/übermittlungen.csv"]);
      expect(csv).toContain("Abgabe vermerkt");
      if (haken) expect(csv).toContain("Kz 83 190,00; bezahlt in der alten Buchhaltung; Protokoll");
      else expect(csv).not.toContain("alten Buchhaltung");
    },
    60_000,
  );

  it("SKR04, ist: Der Haken gehört zum Siegel der Voranmeldung", async () => {
    await firma("SKR04", "ist");
    const draft = await entwurf(100_000);
    await vermerk.vermerkeAbgabe(actor, draft.id, abgabe(19_000, true), "2026-11-09");
    await expect(sql`update vat_return_filings set paid_in_previous_books = false`).rejects.toThrow(/nur ergänzt/);
    const problems = async () => (await sql`select * from haben_integrity_problems()`).filter((p) => p.zeile === draft.id);
    expect(await problems()).toEqual([]);
    // An den Triggern vorbei (Superuser) entfernt: Die Integritätsprüfung meldet es
    await sql.begin(async (tx) => {
      await tx`alter table vat_return_filings disable trigger vat_return_filings_append_only`;
      await tx`update vat_return_filings set paid_in_previous_books = false where vat_return_id = ${draft.id}`;
      await tx`alter table vat_return_filings enable trigger vat_return_filings_append_only`;
    });
    expect(await problems()).toEqual([expect.objectContaining({ tabelle: "vat_returns", zeile: draft.id, befund: "Tabellen weichen vom Dokument ab" })]);
  }, 60_000);
});
