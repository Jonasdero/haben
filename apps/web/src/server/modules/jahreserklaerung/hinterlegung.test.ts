import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LeseAnfrage } from "../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfText } from "../rechnungen/test-pdf-text.ts";

// Die Tests zum Dateinamen rufen die Route als Inhaber auf
vi.mock("../../rollen.ts", async (original) => ({
  ...(await original<typeof import("../../rollen.ts")>()),
  requireUser: async () => ({ id: "test-user", name: "Inhaber", email: "inhaber@example.de", role: "inhaber" }),
}));
vi.mock("../../today.ts", () => ({ today: () => "2027-02-10" }));

describe.skipIf(!testDatabaseUrl)("Bilanz zur Hinterlegung beim Unternehmensregister (Postgres)", () => {
  let sql: postgres.Sql;
  let hinterlegung: typeof import("./hinterlegung.ts");
  let restlaufzeiten: typeof import("./restlaufzeiten.ts");
  let manual: typeof import("../buchhaltung/manual.ts");
  let ledger: typeof import("../buchhaltung/ledger.ts");
  const actor = "test-user";
  const today = "2027-02-10";
  const KEINE = { haftungsverhaeltnisse: "", organkredite: "", festgestelltAm: "2027-02-01" };

  beforeAll(async () => {
    sql = await setupTestDb();
    hinterlegung = await import("./hinterlegung.ts");
    restlaufzeiten = await import("./restlaufzeiten.ts");
    manual = await import("../buchhaltung/manual.ts");
    ledger = await import("../buchhaltung/ledger.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function setup(
    rechtsform: "einzelunternehmen" | "gmbh",
    kontenrahmen: "SKR03" | "SKR04",
    versteuerung: "ist" | "soll",
    register = { sitz: "", registergericht: "Amtsgericht Bremen", registernummer: "HRB 12345 HB" },
  ) {
    await leeren(sql)`truncate journal_lines, journal_entries, document_amounts, documents, asset_depreciations, assets, residual_terms, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform,
                                   sitz, registergericht, registernummer)
      values (1, 'Nordlicht GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB',
              ${kontenrahmen}, ${versteuerung}, ${rechtsform}, ${register.sitz}, ${register.registergericht}, ${register.registernummer})`;
  }

  async function book(date: string, lines: [string, number, number][]) {
    const { withActor } = await import("../../db/actor.ts");
    return withActor(actor, async (tx) =>
      ledger.post(tx, await ledger.openBooks(tx), {
        date,
        description: "Test",
        sourceType: "document",
        sourceId: crypto.randomUUID(),
        lines: lines.map(([account, debit, credit]) => ({ account, debit, credit, taxCode: null })),
      }),
    );
  }

  async function eroeffnung(bank: string, kapital: string, date = "2026-01-01") {
    await manual.createManualEntry(
      actor,
      {
        kind: "eroeffnung",
        date,
        description: "Eröffnungsbilanz",
        lines: [
          { account: bank, debit: 2_500_000, credit: 0 },
          { account: kapital, debit: 0, credit: 2_500_000 },
        ],
      },
      today,
    );
  }

  describe.each([
    ["SKR03", { bank: "1200", kapital: "0800", erloes: "8400", ust: "1776", forderung: "1400" }],
    ["SKR04", { bank: "1800", kapital: "2900", erloes: "4400", ust: "3806", forderung: "1200" }],
  ] as const)("%s", (kontenrahmen, k) => {
    it.each(["ist", "soll"] as const)("%s: Vorjahr aus der Eröffnung, Sitz aus dem Ort, PDF", async (versteuerung) => {
      await setup("gmbh", kontenrahmen, versteuerung);
      await eroeffnung(k.bank, k.kapital);
      await book("2026-03-01", [
        [k.bank, 1_190_000, 0],
        [k.erloes, 0, 1_000_000],
        [k.ust, 0, 190_000],
      ]);

      // Die Umsatzsteuer ist eine Verbindlichkeit: ohne bestätigte Restlaufzeit keine Datei (§ 268 Abs. 5 HGB)
      expect((await hinterlegung.hinterlegungStand(2026, today))?.maengel).toEqual([
        "Die Restlaufzeiten der Forderungen und Verbindlichkeiten zum 31.12.2026 sind noch nicht bestätigt (§ 268 Abs. 4 und 5 HGB).",
      ]);
      await restlaufzeiten.saveRestlaufzeiten(actor, 2026, { jahr: [{ account: k.ust, ueber1Jahr: 0 }], vorjahr: [] });
      const stand = await hinterlegung.hinterlegungStand(2026, today);
      expect(stand).toEqual({ frist: "2027-12-31", fristAbgelaufen: false, maengel: [], vorjahr: true, hinterlegt: null, festgestelltAm: null });

      const bilanz = await hinterlegung.hinterlegungBilanzFuer(2026, KEINE, today);
      expect(bilanz.firma).toEqual({ name: "Nordlicht GmbH", sitz: "Bremen", registergericht: "Amtsgericht Bremen", registernummer: "HRB 12345 HB" });
      expect(bilanz.vorjahresstichtag).toBe("2025-12-31");
      expect(bilanz.aktiva).toEqual([{ label: "B. Umlaufvermögen", betrag: 3_690_000, vorjahr: 2_500_000 }]);
      expect(bilanz.passiva).toEqual([
        { label: "A. Eigenkapital", betrag: 3_500_000, vorjahr: 2_500_000 },
        { label: "C. Verbindlichkeiten", betrag: 190_000, vorjahr: 0 },
        { label: "davon mit einer Restlaufzeit bis zu einem Jahr", betrag: 190_000, vorjahr: 0, vermerk: true },
        { label: "davon mit einer Restlaufzeit von mehr als einem Jahr", betrag: 0, vorjahr: 0, vermerk: true },
      ]);
      expect(bilanz.summeAktiva.betrag).toBe(bilanz.summePassiva.betrag);

      const { filename, pdf } = await hinterlegung.hinterlegungPdf(2026, KEINE, today);
      expect(filename).toBe("Bilanz-2026-Hinterlegung-Nordlicht-GmbH.pdf");
      expect(Buffer.from(pdf.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    });

    it("Vorjahr aus dem Saldenvortrag, wenn schon im Vorjahr gebucht ist", async () => {
      await setup("gmbh", kontenrahmen, "ist");
      await book("2025-02-01", [
        [k.bank, 2_500_000, 0],
        [k.kapital, 0, 2_500_000],
      ]);
      await book("2025-06-01", [
        [k.bank, 500_000, 0],
        [k.erloes, 0, 500_000],
      ]);
      const bilanz = await hinterlegung.hinterlegungBilanzFuer(2026, KEINE, today);
      expect(bilanz.aktiva).toEqual([{ label: "B. Umlaufvermögen", betrag: 3_000_000, vorjahr: 3_000_000 }]);
      expect(bilanz.passiva).toEqual([{ label: "A. Eigenkapital", betrag: 3_000_000, vorjahr: 3_000_000 }]);
    });

    it("Vorjahr mit Beständen, die wie dokumentiert gegen 9000 übernommen sind (Eröffnung und Umzug)", async () => {
      await setup("gmbh", kontenrahmen, "soll");
      // Eröffnungsbuchung: Bank 20.000 an 9000, 9000 an Gezeichnetes Kapital 25.000 (docs/gmbh-abschluss.md)
      await manual.createManualEntry(
        actor,
        {
          kind: "eroeffnung",
          date: "2026-01-01",
          description: "Eröffnungsbilanz",
          lines: [
            { account: k.bank, debit: 2_000_000, credit: 0 },
            { account: "9000", debit: 500_000, credit: 0 },
            { account: k.kapital, debit: 0, credit: 2_500_000 },
          ],
        },
        today,
      );
      // Offene Rechnung aus dem Umzug: Forderung an 9000 am ersten Tag in Haben; danach ist 9000 ausgeglichen
      await book("2026-01-01", [
        [k.forderung, 500_000, 0],
        ["9000", 0, 500_000],
      ]);
      // Die übernommene Forderung ist in einem Jahr fällig, im Jahr und in der Vorjahresspalte
      const offen = [{ account: k.forderung, ueber1Jahr: 0 }];
      await restlaufzeiten.saveRestlaufzeiten(actor, 2026, { jahr: offen, vorjahr: offen });
      const stand = await hinterlegung.hinterlegungStand(2026, today);
      expect(stand?.maengel).toEqual([]);
      const bilanz = await hinterlegung.hinterlegungBilanzFuer(2026, KEINE, today);
      expect(bilanz.aktiva).toEqual([{ label: "B. Umlaufvermögen", betrag: 2_500_000, vorjahr: 2_500_000 }]);
      expect(bilanz.passiva).toEqual([{ label: "A. Eigenkapital", betrag: 2_500_000, vorjahr: 2_500_000 }]);
    });

    it("ohne Registerangaben keine Datei; im ersten Jahr ohne Vorjahresspalte", async () => {
      await setup("gmbh", kontenrahmen, "soll", { sitz: "", registergericht: "", registernummer: "" });
      await book("2026-02-01", [
        [k.bank, 2_500_000, 0],
        [k.kapital, 0, 2_500_000],
      ]);
      const stand = await hinterlegung.hinterlegungStand(2026, today);
      expect(stand?.vorjahr).toBe(false);
      expect(stand?.maengel).toEqual(["Das Registergericht fehlt in den Firmendaten.", "Die Handelsregisternummer fehlt in den Firmendaten."]);
      await expect(hinterlegung.hinterlegungPdf(2026, KEINE, today)).rejects.toThrow("Das Registergericht fehlt");
    });
  });

  it("Dateiname: der heutige Name der Gesellschaft, den auch das PDF nennt (#2535)", async () => {
    await setup("gmbh", "SKR04", "soll");
    await eroeffnung("1800", "2900");
    const { Route } = await import("../../../routes/api/hinterlegung/$jahr.ts");
    const { handlers } = Route.options.server as { handlers: { GET: (args: LeseAnfrage<"jahr">) => Promise<Response> } };
    const abruf = (jahr: string, angaben: Record<string, string> = {}) =>
      handlers.GET({ request: new Request(`http://localhost/api/hinterlegung?${new URLSearchParams({ ...KEINE, ...angaben })}`), params: { jahr } });
    const dateiname = async (firma: string, angaben?: Record<string, string>) => {
      await sql`update company set name = ${firma} where id = 1`;
      const antwort = await abruf("2026", angaben);
      expect(antwort.status).toBe(200);
      // Ohne pdftotext (null) nur der Dateiname
      if (firma.endsWith(" GmbH")) expect(pdfText(new Uint8Array(await antwort.arrayBuffer())) ?? firma).toContain(firma);
      const header = antwort.headers.get("Content-Disposition")!;
      expect(header).toMatch(/^attachment; filename\*=UTF-8''[A-Za-z0-9\-._~!%]+$/);
      return decodeURIComponent(header.split("''")[1]!);
    };
    // Haben speichert die Bilanz nicht: Nach einer Umfirmierung nennen PDF und Dateiname den neuen Namen
    expect(await dateiname("Neue Firma GmbH")).toBe("Bilanz-2026-Hinterlegung-Neue-Firma-GmbH.pdf");
    expect(await dateiname("Müller & Söhne · Bau GmbH")).toBe("Bilanz-2026-Hinterlegung-Müller-&-Söhne-Bau-GmbH.pdf");
    expect(await dateiname('Evil"\r\nBcc: x@example.com; filename="../x.exe')).toBe("Bilanz-2026-Hinterlegung-Evil-Bcc-x@example.com;-filename=-..-x.exe.pdf");
    // 200 Byte − 24 − „-“ − „.pdf“ = 171: 85 Umlaute
    expect(await dateiname("ü".repeat(200))).toBe(`Bilanz-2026-Hinterlegung-${"ü".repeat(85)}.pdf`);
    // Angaben aus der Adresse kommen nicht in den Header, eine unpassende gibt keinen Dateinamen
    const angaben = { haftungsverhaeltnisse: 'x"; filename="e.exe\r\nSet-Cookie: a=1', organkredite: "../../e", filename: "e.exe" };
    expect(await dateiname("Nordlicht GmbH", angaben)).toBe("Bilanz-2026-Hinterlegung-Nordlicht-GmbH.pdf");
    for (const jahr of ["abc", "2026\r\nSet-Cookie: a=1", "../2026", "2026.5"]) {
      const unpassend = await abruf(jahr);
      expect([jahr, unpassend.status, unpassend.headers.get("Content-Disposition")]).toEqual([jahr, 404, null]);
    }
  });

  it("Dateiname bei abweichendem Wirtschaftsjahr: das Jahr, in dem es endet (#2535)", async () => {
    await setup("gmbh", "SKR03", "ist");
    // Das Wirtschaftsjahr 2025 läuft vom 01.10.2024 bis 30.09.2025
    await sql`update company set wirtschaftsjahr_beginn = 10 where id = 1`;
    await eroeffnung("1200", "0800", "2024-10-01");
    const { filename, pdf } = await hinterlegung.hinterlegungPdf(2025, { ...KEINE, festgestelltAm: "2026-02-01" }, today);
    expect(filename).toBe("Bilanz-2025-Hinterlegung-Nordlicht-GmbH.pdf");
    // Ohne pdftotext (null) nur der Dateiname
    expect(pdfText(pdf) ?? "30.09.2025").toContain("30.09.2025");
  });

  it("nur GmbH und UG, nur vergangene Jahre, Feststellung nach dem Stichtag", async () => {
    await setup("gmbh", "SKR04", "ist");
    await expect(hinterlegung.hinterlegungPdf(2026, { haftungsverhaeltnisse: "", organkredite: "" }, today)).rejects.toThrow("Tag der Feststellung fehlt");
    expect(await hinterlegung.hinterlegungStand(2027, today)).toBeNull();
    await expect(hinterlegung.hinterlegungPdf(2027, { ...KEINE, festgestelltAm: "2027-02-01" }, today)).rejects.toThrow("Das Jahr 2027 ist noch nicht vorbei.");
    await expect(hinterlegung.hinterlegungPdf(2026, { ...KEINE, festgestelltAm: "2026-12-31" }, today)).rejects.toThrow("nach dem Bilanzstichtag");
    // Frist abgelaufen: 2024 hätte bis Ende 2025 hinterlegt werden müssen
    expect((await hinterlegung.hinterlegungStand(2024, today))?.fristAbgelaufen).toBe(true);

    await setup("einzelunternehmen", "SKR04", "ist");
    expect(await hinterlegung.hinterlegungStand(2026, today)).toBeNull();
    await expect(hinterlegung.hinterlegungPdf(2026, KEINE, today)).rejects.toThrow("nur für GmbH und UG");
  });
});
