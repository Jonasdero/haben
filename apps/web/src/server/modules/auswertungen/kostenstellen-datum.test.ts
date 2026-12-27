import { beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { firma, korrektur, umgebung, umsatz, actor } from "./test-korrektur-ausbuchung.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

/*
 * Datumsbezug der Kostenstellenauswertung (#3669): „Belegdatum“ und „Leistungsdatum“ nach den vier Regeln aus
 * https://github.com/Speicherstadt/haben/issues/3669. Alle Namen und Beträge sind erfunden.
 */
type Modus = "buchung" | "beleg" | "leistung";

describe.skipIf(!testDatabaseUrl)("Datumsbezug der Kostenstellenauswertung (Postgres, #3669)", () => {
  const u = umgebung();
  let ansicht: typeof import("./kostenstellen-ansicht.ts");
  let belege: typeof import("../belege/index.ts");

  beforeEach(async () => {
    ansicht = await import("./kostenstellen-ansicht.ts");
    belege = await import("../belege/index.ts");
    // Die gemeldete Voranmeldung eines Tests, den Rest leert die Umgebung
    await leeren(u.sql)`truncate vat_returns, accounting_transitions, audit_log cascade`;
  });

  /** Ertrag minus Aufwand je Monat (JJJJ-MM), Monate ohne Betrag fehlen; aus den Buchungen, geprüft gegen die Summen der Monate */
  async function jeMonat(modus: Modus): Promise<Record<string, number>> {
    const { buchungen } = await ansicht.kostenstellenAnsicht({ jahr: 2026, zeitraum: "alle", modus }, "alle");
    const monate: Record<string, number> = {};
    for (const b of buchungen) monate[b.datum!.slice(0, 7)] = (monate[b.datum!.slice(0, 7)] ?? 0) + b.ertrag - b.betrag;
    for (const [monat, wert] of Object.entries(monate)) {
      const { gruppen } = await ansicht.kostenstellenAnsicht({ jahr: Number(monat.slice(0, 4)), monat: Number(monat.slice(5)), modus }, 1);
      expect(gruppen.reduce((s, g) => s + g.ertrag - g.betrag, 0)).toBe(wert);
    }
    return Object.fromEntries(Object.entries(monate).filter(([, wert]) => wert !== 0));
  }

  /** „Alle“ ergibt bei Buchungs-, Beleg- und Leistungsdatum dieselben Gruppen */
  async function alleGleich() {
    const je = await Promise.all(
      (["buchung", "beleg", "leistung"] as const).map((modus) => ansicht.kostenstellenAnsicht({ jahr: 2026, zeitraum: "alle", modus }, "alle")),
    );
    for (const d of je) {
      expect(d.gruppen).toEqual(je[0]!.gruppen);
      expect(d.buchungen.map((b) => b.id).sort()).toEqual(je[0]!.buchungen.map((b) => b.id).sort());
    }
  }

  async function rechnung(issueDate: string, serviceFrom: string | null, serviceTo: string | null, netto = 100_000, extra: object = {}) {
    const draft = await u.invoices.createDraft(actor, {
      contactId: u.contactId,
      issueDate,
      serviceFrom,
      serviceTo,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch.", unitPrice: netto, taxRate: 1900 }],
      ...extra,
    } as Parameters<typeof u.invoices.createDraft>[1]);
    return u.invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  async function beleg(documentDate: string, serviceFrom: string | null, serviceTo: string | null, extra: object = {}) {
    const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, u.zaehler++]), filename: `beleg-${u.zaehler}.jpg` });
    await belege.updateDocument(actor, id, {
      supplierName: "Materialhandel Beispiel",
      supplierUstId: "",
      invoiceNumber: `M-${u.zaehler}`,
      documentDate,
      serviceFrom,
      serviceTo,
      dueDate: null,
      note: "",
      payment: "bank",
      amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      positions: [{ category: "buero", taxRate: 1900, net: 10_000 }],
      ...extra,
    } as Parameters<typeof belege.updateDocument>[2]);
    await belege.bookDocument(actor, id);
    return id;
  }

  describe.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("%s, %s", (kontenrahmen, versteuerung) => {
    beforeEach(() => firma(u, { kontenrahmen, versteuerung }));

    it("Leistung im Dezember, Rechnung im Januar: nach Leistungsdatum im alten, nach Belegdatum im neuen Jahr; der ganze Zeitraum am letzten Tag", async () => {
      await rechnung("2027-01-10", "2026-11-20", "2026-12-18");
      expect(await jeMonat("leistung")).toEqual({ "2026-12": 100_000 });
      expect(await jeMonat("beleg")).toEqual({ "2027-01": 100_000 });
      await alleGleich();
    });

    it("ohne Leistungsdatum gilt das Belegdatum, ohne Rechnung oder Beleg das Buchungsdatum", async () => {
      await rechnung("2026-03-05", null, null);
      const [aufwand, bank] = kontenrahmen === "SKR03" ? (["4930", "1200"] as const) : (["6815", "1800"] as const);
      await u.sql.begin(async (tx) => {
        const [e] = await tx<{ id: string }[]>`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
          values ('2026-04-02', 'Von Hand', 'manuell', gen_random_uuid(), ${kontenrahmen}) returning id`;
        await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, ${aufwand}, 500, 0), (${e!.id}, ${bank}, 0, 500)`;
        await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
      });
      for (const modus of ["buchung", "beleg", "leistung"] as const) expect(await jeMonat(modus)).toEqual({ "2026-03": 100_000, "2026-04": -500 });
    });

    it("Storno und Korrektur zählen nach Leistungsdatum wie die ursprüngliche Rechnung, auch über Ketten, nach Belegdatum mit ihrem eigenen", async () => {
      const r = await rechnung("2027-01-10", "2026-12-01", "2026-12-18");
      await u.invoices.cancelInvoice(actor, r.id, "2027-02-03");
      expect(await jeMonat("leistung")).toEqual({});
      expect(await jeMonat("beleg")).toEqual({ "2027-01": 100_000, "2027-02": -100_000 });

      const zweite = await rechnung("2027-01-11", "2026-11-01", "2026-11-18");
      const k = await korrektur(u, zweite.id, [{ netto: -20_000, satz: 1900 }], { datum: "2027-03-04" });
      expect(await jeMonat("leistung")).toEqual({ "2026-11": 80_000 });
      // Storniert auch die Korrektur: Ihr Storno hängt an der Korrektur, die an der Rechnung
      await u.invoices.cancelInvoice(actor, zweite.id, "2027-04-05");
      expect(await u.sql`select 1 from invoices where kind = 'storno' and corrects_id = ${k.id}`).toHaveLength(1);
      expect(await jeMonat("leistung")).toEqual({});
      expect(await jeMonat("beleg")).toEqual({ "2027-01": 200_000, "2027-02": -100_000, "2027-03": -20_000, "2027-04": -80_000 });
      await alleGleich();
    });

    it("Skonto und Forderungsausfall zählen mit der Rechnung, auch aufgehoben", async () => {
      const r = await rechnung("2027-01-10", "2026-12-01", "2026-12-18");
      const zahlung = await umsatz(u, 116_620, "2027-02-01");
      await u.bank.allocateWithRest(actor, { transactionId: zahlung, rest: "skonto", target: { kind: "invoice", invoiceId: r.id } } as Parameters<
        typeof u.bank.allocateWithRest
      >[1]);
      expect(await jeMonat("buchung")).toMatchObject({ "2027-02": -2_000 });
      expect(await jeMonat("leistung")).toEqual({ "2026-12": 98_000 });
      expect(await jeMonat("beleg")).toEqual({ "2027-01": 98_000 });

      const offen = await rechnung("2027-01-12", "2026-11-01", "2026-11-18");
      await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: offen.id, date: "2027-05-01" });
      expect(await jeMonat("leistung")).toEqual({ "2026-12": 98_000 });
      const [ausfall] = await u.sql<{ id: string }[]>`select id from write_offs where kind = 'forderungsausfall'`;
      await u.bank.reverseWriteOff(actor, ausfall!.id, "2027-06-01");
      expect(await jeMonat("leistung")).toEqual({ "2026-11": 100_000, "2026-12": 98_000 });
      await alleGleich();
    });

    it("eine Kursdifferenz zählt mit ihrer Rechnung, bei zu wenig und bei zu viel Geld", async () => {
      // Rechnungen in Fremdwährung mit Umsatzsteuer gibt es nur bei Soll
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      for (const [tag, betrag] of [
        ["2027-01-10", 110_000],
        ["2027-01-11", 130_000],
      ] as const) {
        const r = await rechnung(tag, "2026-12-01", "2026-12-18", 100_000, { currency: "USD", exchangeRate: "1.000000" });
        const zahlung = await umsatz(u, betrag, "2027-02-01");
        await u.bank.allocateWithRest(actor, { transactionId: zahlung, rest: "kursdifferenz", target: { kind: "invoice", invoiceId: r.id } } as Parameters<
          typeof u.bank.allocateWithRest
        >[1]);
      }
      // Offen sind je 1.190 €: 90 € Verlust und 110 € Gewinn
      expect(await jeMonat("leistung")).toEqual({ "2026-12": 202_000 });
      expect(await jeMonat("beleg")).toEqual({ "2027-01": 202_000 });
      await alleGleich();
    });

    it("Belege: Leistungsdatum vor Belegdatum, erhaltenes Skonto mit dem Beleg, das Storno im offenen Zeitraum hebt den Beleg auf", async () => {
      const id = await beleg("2027-01-15", "2026-12-01", "2026-12-20");
      const zahlung = await umsatz(u, -11_662, "2027-02-01");
      await u.bank.allocateWithRest(actor, { transactionId: zahlung, rest: "skontoErhalten", target: { kind: "document", documentId: id } } as Parameters<
        typeof u.bank.allocateWithRest
      >[1]);
      expect(await jeMonat("leistung")).toEqual({ "2026-12": -9_800 });
      expect(await jeMonat("beleg")).toEqual({ "2027-01": -9_800 });

      // Gebucht wird das Storno an den Tag des Belegs, auch wenn die Leistung früher war
      const falsch = await beleg("2026-06-10", "2026-05-01", "2026-05-31");
      await belege.cancelDocument(actor, falsch, { reason: "Doppelt erfasst", allocationIds: [] }, "2026-07-20");
      expect(await jeMonat("beleg")).toEqual({ "2027-01": -9_800 });
      expect(await jeMonat("leistung")).toEqual({ "2026-12": -9_800 });
      await alleGleich();
    });

    it("Storno eines Belegs aus einem gemeldeten Zeitraum: nach Belegdatum am Tag des Stornos, nach Leistungsdatum mit dem Beleg", async () => {
      const id = await beleg("2026-06-10", "2026-06-01", "2026-06-05");
      await u.sql`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (2026, 6, 'sent', 'manuell', now(), now())`;
      await belege.cancelDocument(actor, id, { reason: "Doppelt erfasst", allocationIds: [] }, "2027-02-20");
      expect(await jeMonat("beleg")).toEqual({ "2026-06": -10_000, "2027-02": 10_000 });
      expect(await jeMonat("leistung")).toEqual({});
      await alleGleich();
    });

    it("Beleg nur mit „Leistung von“, nach dem Belegdatum", async () => {
      await beleg("2026-03-11", "2026-08-05", null);
      expect(await jeMonat("leistung")).toEqual({ "2026-08": -10_000 });
      expect(await jeMonat("beleg")).toEqual({ "2026-03": -10_000 });
      await alleGleich();
    });

    it("die Verrechnung mit einer Aufladung zählt mit dem Beleg", async () => {
      const zahlung = await umsatz(u, -9_000, "2026-03-02");
      await u.bank.allocate(actor, { kind: "aufladung", transactionId: zahlung, amount: -9_000, kategorie: { kategorie: "telefon", steuersatz: 0 } });
      const [guthaben] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${zahlung}`;
      const documentId = await beleg("2026-05-10", "2026-04-01", "2026-04-20");
      await u.bank.settleWithTopUp(actor, { documentId, allocationId: guthaben!.id, amount: 5_000, date: "2026-07-01", note: "" });
      expect(await jeMonat("beleg")).toEqual({ "2026-03": -9_000, "2026-05": -5_000 });
      expect(await jeMonat("leistung")).toEqual({ "2026-03": -9_000, "2026-04": -5_000 });
      await alleGleich();
    });

    it("sortiert nach dem gewählten Datum, über Seiten ohne Lücke und Dopplung", async () => {
      await rechnung("2026-12-10", "2026-02-01", "2026-02-15");
      const aufwand = kontenrahmen === "SKR03" ? "4930" : "6815";
      const bank = kontenrahmen === "SKR03" ? "1200" : "1800";
      await u.sql.begin(async (tx) => {
        await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
          select date '2026-01-01' + n * 5, 'Von Hand ' || n, 'manuell', gen_random_uuid(), ${kontenrahmen} from generate_series(1, 60) n`;
        await tx`insert into journal_lines (entry_id, account, debit, credit)
          select e.id, k.konto, k.soll, k.haben from journal_entries e, (values (${aufwand}, 500, 0), (${bank}, 0, 500)) k(konto, soll, haben) where e.source_type = 'manuell'`;
        await tx`update journal_entries set locked_at = now() where source_type = 'manuell'`;
      });
      const suche = { jahr: 2026, zeitraum: "alle" as const, kost1: "", modus: "leistung" as const };
      const alle = (await ansicht.kostenstellenAnsicht(suche, "alle")).buchungen;
      const tage = alle.map((b) => b.datum!);
      expect(tage).toHaveLength(61);
      expect(tage).toEqual([...tage].sort().reverse());
      const seiten = await Promise.all([1, 2].map((seite) => ansicht.kostenstellenAnsicht(suche, seite)));
      expect(seiten.flatMap((s) => s.buchungen.map((b) => b.id))).toEqual(alle.map((b) => b.id));
    });

    it("Seiten, Filterauswahl und CSV folgen demselben Datum", async () => {
      await u.sql`insert into cost_centers (dimension, code, name, created_by) values ('kost1', 'NORD', 'Nord', 'test') on conflict do nothing`;
      const [k] = await u.sql<{ id: string }[]>`select id from cost_centers where code = 'NORD'`;
      const zeile = { description: "Leistung", quantity: 1000, unit: "Psch.", unitPrice: 100, taxRate: 1900 };
      await rechnung("2027-01-10", "2026-12-01", "2026-12-18", 0, { lines: Array.from({ length: 3 }, () => ({ ...zeile, kost1Id: k!.id })) });
      await rechnung("2026-12-28", "2025-12-01", "2025-12-18");
      const suche = { jahr: 2026, modus: "leistung" as const };
      const d = await ansicht.kostenstellenAnsicht(suche, 1);
      expect(d.modus).toBe("leistung");
      expect(d.auswahl.kost1.map((x) => x.code)).toEqual(["NORD"]);
      expect(d.kombinationen).toBe(1);
      const seite = await ansicht.kostenstellenAnsicht({ ...suche, kost1: "NORD" }, 1);
      expect(seite.buchungen.map((b) => b.datum)).toEqual(["2026-12-18"]);
      const datei = await ansicht.kostenstellenDatei(suche, "csv", "2026-12-26");
      const csv = datei.format === "csv" ? datei.csv : "";
      expect(csv).toContain("Auswertung nach;Leistungsdatum");
      expect(csv).toContain("2026-12-18;");
      expect(csv).not.toContain("2025-12-18");
    });
  });

  it("GmbH: kein EÜR-Datum, aber Beleg- und Leistungsdatum; der Erlös einer Anzahlung zählt mit der Leistung der Schlussrechnung", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "gmbh" });
    const anzahlung = await rechnung("2026-10-05", null, null, 30_000, { variant: "abschlag", advanceType: "anzahlung" });
    const zahlung = await umsatz(u, 35_700, "2026-10-20");
    await u.bank.allocate(actor, { kind: "invoice", transactionId: zahlung, invoiceId: anzahlung.id, amount: 35_700 });
    await rechnung("2027-02-10", "2026-12-01", "2027-01-20", 100_000, { variant: "schluss", deducts: [anzahlung.id] });
    expect((await ansicht.kostenstellenAnsicht({ jahr: 2026, modus: "euer" }, 1)).modus).toBe("buchung");
    expect(await jeMonat("buchung")).toEqual({ "2027-01": 100_000 });
    expect(await jeMonat("leistung")).toEqual({ "2027-01": 100_000 });
    expect(await jeMonat("beleg")).toEqual({ "2026-10": 30_000, "2027-02": 70_000 });
    await alleGleich();
  });

  describe("GmbH: Storno und Korrektur, die Haben an der ursprünglichen Rechnung bucht, zählen nach Belegdatum am eigenen Tag", () => {
    beforeEach(() => firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "gmbh" }));

    it.each([
      ["vor", "2027-01-15"],
      ["am Tag", "2027-01-31"],
      ["nach", "2027-03-01"],
    ])("Korrektur %s der Leistung", async (_, datum) => {
      const r = await rechnung("2026-12-10", "2027-01-01", "2027-01-31");
      await korrektur(u, r.id, [{ netto: -20_000, satz: 1900 }], { datum });
      expect(await jeMonat("beleg")).toEqual({ "2026-12": 100_000, [datum.slice(0, 7)]: -20_000 });
      expect(await jeMonat("leistung")).toEqual({ "2027-01": 80_000 });
      await alleGleich();
    });

    it("Storno vor der Leistung, auch mit einer Korrektur", async () => {
      const r = await rechnung("2026-12-10", "2027-02-01", "2027-02-28");
      await korrektur(u, r.id, [{ netto: -20_000, satz: 1900 }], { datum: "2026-12-20" });
      await u.invoices.cancelInvoice(actor, r.id, "2027-01-15");
      expect(await jeMonat("beleg")).toEqual({ "2026-12": 80_000, "2027-01": -80_000 });
      expect(await jeMonat("leistung")).toEqual({});
      await alleGleich();
    });

    it("Ersatzrechnung nach einem Storno und deren Korrektur", async () => {
      const r = await rechnung("2026-10-05", "2026-11-01", "2026-11-30");
      await u.invoices.cancelInvoice(actor, r.id, "2026-12-20");
      const ersatz = await rechnung("2027-01-10", "2026-11-01", "2026-11-30", 100_000, { replacesInvoiceId: r.id });
      await korrektur(u, ersatz.id, [{ netto: -20_000, satz: 1900 }], { datum: "2027-03-01" });
      expect(await jeMonat("beleg")).toEqual({ "2026-10": 100_000, "2026-12": -100_000, "2027-01": 100_000, "2027-03": -20_000 });
      expect(await jeMonat("leistung")).toEqual({ "2026-11": 80_000 });
      await alleGleich();
    });
  });

  it("Einzelunternehmen mit Soll: Korrektur am Tag der Leistung lässt die Rechnung an ihrem Belegdatum", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const r = await rechnung("2026-12-10", "2027-01-01", "2027-01-31");
    await korrektur(u, r.id, [{ netto: -20_000, satz: 1900 }], { datum: "2027-01-31" });
    expect(await jeMonat("beleg")).toEqual({ "2026-12": 100_000, "2027-01": -20_000 });
    await alleGleich();
  });

  it("Wechsel von der EÜR zur Bilanz: Die Bilanzbuchung einer früheren Anzahlung zählt mit der Leistung, nicht noch einmal im alten Jahr", async () => {
    const wechsel = await import("../gewinnermittlung/index.ts");
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const anzahlung = await rechnung("2026-10-05", null, null, 30_000, { variant: "abschlag", advanceType: "anzahlung" });
    await u.sql`insert into year_closings (year) values (2026)`;
    const { stand, balances } = await wechsel.bilanzEntwurf({ year: 2027, kind: "wechsel" }, "2028-03-01");
    await wechsel.bilanzFestschreiben(actor, { year: 2027, kind: "wechsel", stand, balances, corrections: [], bestaetigt: true }, "2028-03-01");
    await rechnung("2027-02-10", "2027-01-01", "2027-01-20", 100_000, { variant: "schluss", deducts: [anzahlung.id] });
    expect(await jeMonat("leistung")).toEqual(await jeMonat("buchung"));
    expect((await jeMonat("beleg"))["2026-10"]).toBe(30_000);
    await alleGleich();
  });
});
