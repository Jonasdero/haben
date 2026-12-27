import { describe, expect, it } from "vitest";
import { type BankCsvMapping, initialMapping, readBankCsv } from "@haben/import";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";

/*
 * Der Ausweg aus docs/bank-spaltenzuordnung.md, „Mit falschem Vorzeichen importiert“ (#521): Importierte Umsätze bleiben
 * stehen. Eine Kreditkarte schließt man deshalb aus, legt sie neu an und importiert noch einmal.
 */

const datei = (zeilen: string[], filename = "karte.csv") => ({ bytes: new TextEncoder().encode(`Datum;Betrag;S/H;Zweck\n${zeilen.join("\n")}\n`), filename });
/** Drei gleiche Ausgaben, dazwischen ein gleicher Eingang, und ein Eingang für sich */
const KARTE = datei([
  "01.10.2026;5,00;S;Kaffee",
  "01.10.2026;5,00;S;Kaffee",
  "02.10.2026;6,00;H;Erstattung",
  "01.10.2026;5,00;S;Kaffee",
  "01.10.2026;5,00;H;Kaffee",
]);
const IBAN = "DE02120300000000202051";

function vorschlag(d = KARTE): BankCsvMapping {
  const csv = readBankCsv(d.bytes);
  if ("error" in csv) throw new Error(csv.error);
  return initialMapping(csv.records, null).mapping;
}
const RICHTIG = vorschlag();
const FALSCH: BankCsvMapping = { ...RICHTIG, columns: { ...RICHTIG.columns, direction: null } };

describe.skipIf(!testDatabaseUrl)("Minus unter „Haben“ (Postgres, #4116)", () => {
  const u = umgebung();

  // Der Weg aus docs/bank-spaltenzuordnung.md, „Richtung und Vorzeichen“; von Hand geht der Umsatz nur nach dem letzten importierten Tag
  it("nennt die Zeile nach dem Import; mit „Haben“ als Betrag kommt nur sie dazu, danach gilt wieder die alte Zuordnung", async () => {
    const { importCsvZuordnung, importStatementFile } = await import("./csv-zuordnung.ts");
    const csv = (zeilen: string[], filename: string) => ({ bytes: new TextEncoder().encode(`Datum;Zweck;Soll;Haben\n${zeilen.join("\n")}\n`), filename });
    const oktober = csv(["01.10.2026;Gebühr;5,00;", "02.10.2026;Gutschrift;;5,00", "02.10.2026;Rücknahme;;-5,00", "05.10.2026;Honorar;;100,00"], "oktober.csv");
    const november = csv(["10.11.2026;Miete;7,00;", "11.11.2026;Honorar;;100,00"], "november.csv");
    const getrennt = vorschlag(oktober);
    const alsBetrag: BankCsvMapping = { ...getrennt, columns: { ...getrennt.columns, amount: getrennt.columns.credit ?? null, debit: null, credit: null } };
    const importieren = (mapping: BankCsvMapping) => importCsvZuordnung(actor, oktober, { accountId: u.kontoId, headerRow: 0, mapping });

    expect(await importieren(getrennt)).toMatchObject({
      added: 3,
      warnings: [expect.stringMatching(/^Zeile 4 nicht übernommen: Unter „Haben“ steht „-5,00“ mit Minus;/)],
    });
    expect(await importieren(alsBetrag)).toMatchObject({ added: 1, skipped: 2 });
    expect(await importieren(getrennt)).toMatchObject({ added: 0, skipped: 3, zuordnungGespeichert: true });
    expect(await importStatementFile(actor, november, u.kontoId)).toMatchObject({ added: 2, warnings: [] });
    const umsaetze = await u.sql`select purpose, amount from bank_transactions where bank_account_id = ${u.kontoId} order by booking_date, amount`;
    expect(umsaetze.map((t) => [t.purpose, Number(t.amount)])).toEqual([
      ["Gebühr", -500],
      ["Rücknahme", -500],
      ["Gutschrift", 500],
      ["Honorar", 10000],
      ["Miete", -700],
      ["Honorar", 10000],
    ]);
  });
});

describe.skipIf(!testDatabaseUrl)("Nach einem Import mit falschem Vorzeichen (Postgres, #521)", () => {
  const u = umgebung();
  const modul = () => import("./csv-zuordnung.ts");
  const importieren = async (konto: string, mapping: BankCsvMapping, d = KARTE) =>
    (await modul()).importCsvZuordnung(actor, d, { accountId: konto, headerRow: 0, mapping });
  const betraege = async (konto: string) =>
    (await u.sql`select amount from bank_transactions where bank_account_id = ${konto} order by amount`).map((t) => Number(t.amount));
  const karte = (extra: Record<string, unknown> = {}) => u.bank.createAccount(actor, { name: "Firmenkarte", purpose: "kreditkarte", ...extra });

  const buchen = async (kontoId: string, amount: number) => {
    const [t] = await u.sql`select id from bank_transactions where bank_account_id = ${kontoId} and amount = ${amount} limit 1`;
    await u.bank.allocate(actor, { kind: "privat", transactionId: t!.id, amount });
  };
  const aufheben = async (kontoId: string) => {
    const [z] = await u.sql`select a.id from allocations a join bank_transactions t on t.id = a.transaction_id where t.bank_account_id = ${kontoId}`;
    await u.bank.reverseAllocation(actor, z!.id);
  };
  const saldo = async (konto: string) =>
    Number((await u.sql`select coalesce(sum(debit - credit), 0)::int as saldo from journal_lines where account = ${konto}`)[0]!.saldo);

  it.each([
    ["SKR03", "soll", "1361", "1362"],
    ["SKR04", "ist", "1461", "1462"],
  ] as const)("%s, %s: Zuordnungen aufheben, ausschließen; die neue Karte bekommt das nächste Verrechnungskonto", async (kr, versteuerung, alt, neu) => {
    await firma(u, { kontenrahmen: kr, versteuerung });
    const a = await karte();
    await importieren(a.id, FALSCH);
    await buchen(a.id, 500);
    await expect(u.bank.excludeAccount(actor, a.id)).rejects.toThrow("noch zugeordnet");
    await aufheben(a.id);
    await u.bank.excludeAccount(actor, a.id);

    const b = await karte();
    expect(await importieren(b.id, RICHTIG)).toMatchObject({ added: 5, skipped: 0 });
    expect(await betraege(b.id)).toEqual([-500, -500, -500, 500, 600]);
    await buchen(b.id, -500);
    expect([await saldo(alt), await saldo(neu)]).toEqual([0, -500]);
    expect((await u.bank.listAccounts()).filter((k) => k.name === "Firmenkarte").map((k) => k.id)).toEqual([b.id]);
  });

  it.each([
    ["SKR03", "ist", "1730"],
    ["SKR04", "soll", "3610"],
  ] as const)(
    "%s, %s: Die Kreditkartenabrechnung %s gibt man vor dem Ausschließen frei; nach einer Buchung geht das nicht mehr",
    async (kr, versteuerung, konto) => {
      await firma(u, { kontenrahmen: kr, versteuerung });
      const a = await karte({ cardClearingAccount: true });
      await importieren(a.id, FALSCH);
      await u.bank.excludeAccount(actor, a.id);
      await expect(karte({ cardClearingAccount: true })).rejects.toThrow(`Auf die Kreditkartenabrechnung ${konto} bucht schon das Konto „Firmenkarte“.`);

      await u.bank.includeAccount(actor, a.id);
      await u.bank.updateAccount(actor, { id: a.id, name: "Firmenkarte", purpose: "kreditkarte", cardClearingAccount: false });
      await u.bank.excludeAccount(actor, a.id);
      const b = await karte({ cardClearingAccount: true });
      expect(await importieren(b.id, RICHTIG)).toMatchObject({ added: 5 });
      await buchen(b.id, -500);
      expect(await saldo(konto)).toBe(-500);

      // Auch eine aufgehobene Zuordnung hält das Konto fest: Die dritte Karte bekommt ein Verrechnungskonto
      await aufheben(b.id);
      await expect(u.bank.updateAccount(actor, { id: b.id, name: "Firmenkarte", purpose: "kreditkarte", cardClearingAccount: false })).rejects.toThrow(
        /nur, solange kein Umsatz zugeordnet ist/,
      );
      await u.bank.excludeAccount(actor, b.id);
      await expect(karte({ cardClearingAccount: true })).rejects.toThrow("bucht schon das Konto");
      expect((await karte()).ledgerIndex).toBe(2);
    },
  );

  it("eine Karte mit IBAN legt man ohne IBAN neu an; ein Bankkonto braucht seine IBAN und lässt sich so nicht ersetzen", async () => {
    const alt = await karte({ iban: IBAN });
    await importieren(alt.id, FALSCH);
    await u.bank.excludeAccount(actor, alt.id);
    await expect(karte({ iban: IBAN })).rejects.toThrow("mit dieser IBAN ist ausgeschlossen");
    const neu = await karte();
    expect(await importieren(neu.id, RICHTIG)).toMatchObject({ added: 5 });
    await expect(u.bank.updateAccount(actor, { id: neu.id, name: "Firmenkarte", iban: IBAN })).rejects.toThrow(/IBAN/);
    await expect(u.bank.createAccount(actor, { name: "Bank", iban: IBAN })).rejects.toThrow("mit dieser IBAN ist ausgeschlossen");
  });

  it("ein Anfangsbestand sperrt das Sachkonto wie eine Buchung, aber nicht das Ausschließen; die neue Karte bekommt ihn wieder", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const anfangsbestand = { stichtag: "2026-09-30", betrag: -100 };
    const alt = await karte({ cardClearingAccount: true });
    await importieren(alt.id, FALSCH);
    await u.bank.updateAccount(actor, { id: alt.id, name: "Firmenkarte", purpose: "kreditkarte", anfangsbestand });
    await expect(u.bank.updateAccount(actor, { id: alt.id, name: "Firmenkarte", purpose: "kreditkarte", cardClearingAccount: false })).rejects.toThrow(
      /keinen Anfangsbestand hat/,
    );
    await u.bank.excludeAccount(actor, alt.id);
    const neu = await karte();
    await u.bank.updateAccount(actor, { id: neu.id, name: "Firmenkarte", purpose: "kreditkarte", anfangsbestand });
    expect(await importieren(neu.id, RICHTIG)).toMatchObject({ added: 5 });
    const [bestand] = await u.sql`select amount from bank_opening_balances where bank_account_id = ${neu.id}`;
    expect(Number(bestand!.amount)).toBe(-100);
  });

  it("Umsätze von Hand trägt man an derselben Stelle wieder ein: nach den früheren und vor den späteren Dateien", async () => {
    const spaeter = datei(["10.11.2026;9,00;S;Papier"], "november.csv");
    const vonHand = (konto: string) =>
      u.bank.umsatzEintragen(actor, {
        id: crypto.randomUUID(),
        bankAccountId: konto,
        bookingDate: "2026-11-05",
        amount: 900,
        counterpartyName: "Beispielbank",
        purpose: "Ausgleich Kreditkarte",
      });
    const alt = await karte();
    await importieren(alt.id, FALSCH);
    await vonHand(alt.id);
    await u.bank.excludeAccount(actor, alt.id);

    const neu = await karte();
    expect(await importieren(neu.id, RICHTIG)).toMatchObject({ added: 5 });
    await vonHand(neu.id);
    expect(await importieren(neu.id, RICHTIG, spaeter)).toMatchObject({ added: 1 });
    await expect(vonHand(neu.id)).rejects.toThrow("sind Umsätze bis 10.11.2026 importiert");
    expect(await betraege(neu.id)).toEqual([-900, -500, -500, -500, 500, 600, 900]);
  });

  it("auf einem Bankkonto bleiben falsche und richtige Umsätze offen nebeneinander; ohne Zuordnung ist nichts gebucht", async () => {
    await importieren(u.kontoId, FALSCH);
    await importieren(u.kontoId, RICHTIG);
    expect(await betraege(u.kontoId)).toEqual([-500, -500, -500, 500, 500, 500, 500, 600]);
    expect(await u.sql`select 1 from journal_entries`).toHaveLength(0);
  });

  it("ein anderer Buchungstag nach dem ersten Import bringt jeden Umsatz ein zweites Mal", async () => {
    const k = await karte();
    const d = {
      bytes: new TextEncoder().encode("Einkauf;Buchung;Betrag;S/H\n30.12.2026;02.01.2027;5,00;S\n31.12.2026;02.01.2027;6,00;S\n"),
      filename: "karte.csv",
    };
    const mapping = (bookingDate: number): BankCsvMapping => ({
      header: ["Einkauf", "Buchung", "Betrag", "S/H"],
      columns: { bookingDate, amount: 2, direction: 3 },
      amountFormat: "de",
    });
    await importieren(k.id, mapping(1), d);
    expect(await importieren(k.id, mapping(0), d)).toMatchObject({ added: 2, skipped: 0 });
    expect(await betraege(k.id)).toEqual([-600, -600, -500, -500]);
  });
});
