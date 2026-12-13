import { formatEuro } from "@haben/core";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Jahreserklärung außerhalb von Haben vermerken (#760): Der Betreiber gibt EÜR und Umsatzsteuererklärung extern ab
 * (WISO, Accountable). Der Vermerk hält Tag, Transferticket, Betrag und Protokoll fest, damit die Frist erledigt ist.
 */
describe.skipIf(!testDatabaseUrl)("Jahreserklärungen: Abgabe vermerken (Postgres)", () => {
  let annual: typeof import("./annual.ts");
  let ustErklaerung: typeof import("./ust-erklaerung.ts");
  let jahresvermerk: typeof import("./vermerk.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const TODAY = "2026-10-02";
  const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

  beforeAll(async () => {
    sql = await setupTestDb();
    annual = await import("./annual.ts");
    ustErklaerung = await import("./ust-erklaerung.ts");
    jahresvermerk = await import("./vermerk.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate annual_submissions, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen,
              einkunftsart, taetigkeit)
      values (1, 'Beispielfirma Nordlicht', 'Hafenstraße 5', '20457', 'Hamburg', 'buchhaltung@example.com', '+49 40 1', '22/113/10010',
              'DE123456789', 'HH', 'DE89370400440532013000', 'ist', 'SKR03', 'selbstaendig', 'Softwareentwicklung')`;
  });

  /** Eingabe mit erfundenem Ticket und Begründung; einzelne Felder lassen sich überschreiben */
  const eingabe = (ticket: string, extra: Partial<import("./vermerk.ts").JahresvermerkInput> = {}) => ({
    filedOn: "2026-05-20",
    transferTicket: ticket,
    amount: 12_345,
    note: "Anlage EÜR außerhalb von Haben mit WISO abgegeben.",
    ...extra,
  });

  /** Der in Haben gerechnete Gewinn der EÜR im leeren Testjahr; die Abweichung hängt davon ab */
  const gerechnet = async () => (await annual.annualOverview(2025, TODAY)).euer.gewinn;

  it("vermerkt eine außerhalb abgegebene Erklärung und findet sie wieder", async () => {
    const berechnet = await gerechnet();
    const row = await jahresvermerk.vermerkeJahresabgabe(
      actor,
      "euer",
      2025,
      { ...eingabe("ABC123456789", { abweichungBestaetigt: true }), file: { bytes: pdf("EUER 2025") } },
      TODAY,
    );
    expect(row).toMatchObject({ form: "euer", year: 2025, filedOn: "2026-05-20", amount: 12_345, hasPdf: true });

    const liste = await jahresvermerk.jahresvermerke(2025);
    expect(liste).toHaveLength(1);
    expect(liste[0]).toMatchObject({ transferTicket: "ABC123456789", note: "Anlage EÜR außerhalb von Haben mit WISO abgegeben." });

    const uebersicht = await annual.annualOverview(2025, TODAY);
    expect(uebersicht.euer.submitted).toMatchObject({
      filedOn: "2026-05-20",
      transferTicket: "ABC123456789",
      amount: 12_345,
      note: "Anlage EÜR außerhalb von Haben mit WISO abgegeben.",
      hasPdf: true,
    });
    expect(uebersicht.ust.submitted).toBeNull();

    // Die Zeile trägt die Form einer abgeschlossenen Abgabe, damit Verlauf und Protokoll sie wie eine Sendung zeigen
    const [zeile] = await sql`select kind, ok, code, message, transfer_ticket, figures, request_xml, response_xml, server_response_xml
      from annual_submissions`;
    expect(zeile).toMatchObject({
      kind: "vermerk",
      ok: true,
      code: 0,
      message: "Außerhalb von Haben abgegeben",
      transfer_ticket: "ABC123456789",
      figures: { amount: 12_345, berechnet, abweichung: 12_345 - berechnet, abweichungBestaetigt: true },
      request_xml: "",
      response_xml: "",
      server_response_xml: "",
    });
  });

  // Vorschlag von thomas-baumeister in #1144: Ein neuer Vermerk hält alle gerechneten Zahlen fest wie eine Übermittlung, damit
  // die Prüfung gegen das Journal später jede Zeile vergleicht und nicht nur Gewinn bzw. Abschlusszahlung
  it("hält alle gerechneten Zahlen fest; die Prüfung gegen das Journal vergleicht jede davon", async () => {
    const berechnet = await gerechnet();
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456780", { amount: berechnet }), TODAY);
    const [zeile] = await sql`select figures from annual_submissions where form = 'euer'`;
    expect(zeile!.figures).toMatchObject({ amount: berechnet, gerechnet: expect.objectContaining({ gewinn: berechnet }) });
    const pruefen = await import("./erklaert-pruefen.ts");
    expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([]);
    // Gleicher Gewinn, aber eine Zeile anders als heute gerechnet: fällt nur über die festgehaltenen Zahlen auf
    await leeren(sql)`truncate annual_submission_figures, annual_submissions`;
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, filed_on, note, figures, request_xml, response_xml, server_response_xml)
      values ('euer', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', 'ABC123456781', '2026-05-20', 'x',
              ${JSON.stringify({ amount: berechnet, gerechnet: { gewinn: berechnet, "ausgabe:software": 100_00, einnahmen: 100_00 } })}::jsonb, '', '', '')`;
    const befunde = await pruefen.erklaerteAbweichungen([2025]);
    expect(befunde.sort((a, b) => a.feld.localeCompare(b.feld))).toEqual([
      { year: 2025, form: "euer", art: "vermerkt", feld: "ausgabe:software", erklaert: 100_00, journal: 0 },
      { year: 2025, form: "euer", art: "vermerkt", feld: "einnahmen", erklaert: 100_00, journal: 0 },
    ]);
  });

  // Mit bestätigter Abweichung hält der Vermerk Habens damalige Zahlen fest, nicht die abgegebenen. Rechnet Haben heute den
  // Betrag laut Protokoll (fehlende Buchungen nachgetragen, falsche berichtigt), passt das Journal zur Abgabe; die
  // festgehaltenen Zeilen sind dann überholt und kein Befund
  it("bestätigte Abweichung, heute rechnet Haben den Betrag laut Protokoll: die damals gerechneten Zeilen sind kein Befund", async () => {
    const heute = await gerechnet();
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, filed_on, note, figures, request_xml, response_xml, server_response_xml)
      values ('euer', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', 'ABC123456782', '2026-05-20', 'x',
              ${JSON.stringify({
                amount: heute,
                berechnet: heute - 100_00,
                abweichung: 100_00,
                abweichungBestaetigt: true,
                gerechnet: { gewinn: heute - 100_00, "ausgabe:software": 100_00 },
              })}::jsonb, '', '', '')`;
    const pruefen = await import("./erklaert-pruefen.ts");
    expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([]);
  });

  // Befund 1 der Selbstprüfung Runde 4 in #1144: Die Abschlusszahlung der Umsatzsteuer hängt an den Vorauszahlungen aus den
  // Voranmeldungen, nicht am Journal. Werden Voranmeldungen erst nach dem Vermerk nachgetragen, ändert sich das Journal nicht;
  // neue Vermerke vergleichen deshalb Steuer und Zeilen, nicht die Abschlusszahlung
  it("Umsatzsteuererklärung vermerkt, danach eine Voranmeldung nachgetragen: Journal unverändert, kein Befund", async () => {
    await leeren(sql)`truncate vat_return_submissions, vat_returns cascade`;
    const ust = await ustErklaerung.ustYear(2025);
    await jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, eingabe("UST123456789", { amount: ust.abschluss }), TODAY);
    await sql`insert into vat_returns (year, month, kz81, kz83, status, source, sent_at) values (2025, 12, 0, 50000, 'sent', 'berechnet', now())`;
    expect((await ustErklaerung.ustYear(2025)).abschluss).not.toBe(ust.abschluss);
    const pruefen = await import("./erklaert-pruefen.ts");
    expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([]);
    await leeren(sql)`truncate vat_return_submissions, vat_returns cascade`;
  });

  // #1231: Vermerke von vor #1144 halten nur den Betrag laut Protokoll (bei bestätigter Abweichung dazu den damals gerechneten)
  // fest. Verglichen wird dann die Steuer: Abschlusszahlung plus die Vorauszahlungen, die beim Vermerk gesendet waren
  describe("älterer Vermerk der Umsatzsteuer ohne festgehaltene Zahlen (#1231)", () => {
    const alterVermerk = (figures: Record<string, unknown>) =>
      sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, filed_on, note, figures, request_xml, response_xml, server_response_xml, created_at)
        values ('ust', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', 'UST123456700', '2026-05-20', 'x',
                ${JSON.stringify(figures)}::jsonb, '', '', '', '2026-05-20T10:00:00Z')`;
    const voranmeldung = (month: number, kz83: number, sentAt: string) =>
      sql`insert into vat_returns (year, month, kz81, kz83, status, source, sent_at) values (2025, ${month}, 0, ${kz83}, 'sent', 'berechnet', ${sentAt})`;

    beforeEach(async () => {
      await leeren(sql)`truncate vat_return_submissions, vat_returns cascade`;
      await voranmeldung(1, 50_00, "2026-01-10T10:00:00Z");
    });

    afterEach(async () => {
      await leeren(sql)`truncate vat_return_submissions, vat_returns cascade`;
    });

    it("nach dem Vermerk eine Voranmeldung gesendet, Journal unverändert: kein Befund", async () => {
      // Steuer 0 aus dem leeren Journal, 50 € vorausgezahlt: Abschlusszahlung laut Protokoll -50 €
      await alterVermerk({ amount: -50_00 });
      const pruefen = await import("./erklaert-pruefen.ts");
      expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([]);
      await voranmeldung(12, 500_00, "2026-09-01T10:00:00Z");
      expect((await ustErklaerung.ustYear(2025)).abschluss).toBe(-550_00);
      expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([]);
    });

    it("die Steuer aus dem Journal weicht vom damals gerechneten Wert ab: Befund mit der Steuer", async () => {
      // Damals gerechnet: Abschlusszahlung 100 € bei 50 € Vorauszahlung, also 150 € Steuer; heute rechnet das Journal 0 €
      await alterVermerk({ amount: 300_00, berechnet: 100_00, abweichung: 200_00, abweichungBestaetigt: true });
      await voranmeldung(12, 500_00, "2026-09-01T10:00:00Z");
      const pruefen = await import("./erklaert-pruefen.ts");
      expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([{ year: 2025, form: "ust", art: "vermerkt", feld: "steuer", erklaert: 150_00, journal: 0 }]);
    });

    it("bestätigte Abweichung, heute rechnet Haben die Steuer laut Protokoll: kein Befund", async () => {
      // Laut Protokoll -50 € Abschlusszahlung bei 50 € Vorauszahlung, also 0 € Steuer wie heute aus dem Journal
      await alterVermerk({ amount: -50_00, berechnet: 100_00, abweichung: -150_00, abweichungBestaetigt: true });
      await voranmeldung(12, 500_00, "2026-09-01T10:00:00Z");
      const pruefen = await import("./erklaert-pruefen.ts");
      expect(await pruefen.erklaerteAbweichungen([2025])).toEqual([]);
    });
  });

  it("lehnt einen zweiten Vermerk für dasselbe Formular und Jahr ab", async () => {
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { abweichungBestaetigt: true }), TODAY);
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("XYZ987654321"), TODAY)).rejects.toThrow(/schon vermerkt/);
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(1);
  });

  it("verhindert einen zweiten Vermerk auch ohne Vorprüfung über den partiellen Unique-Index", async () => {
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { abweichungBestaetigt: true }), TODAY);
    await expect(
      sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml)
        values ('euer', 2025, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', '{"amount": 1}'::jsonb, '', '', '')`,
    ).rejects.toThrow(/annual_submissions_vermerk/);
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(1);
  });

  it("lehnt ein noch nicht abgelaufenes Jahr ab", async () => {
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2026, eingabe("ABC123456789"), TODAY)).rejects.toThrow(/Ablauf des Jahres/);
    expect(await jahresvermerk.jahresvermerke(2026)).toHaveLength(0);
  });

  it("lehnt ein Jahr vor den Jahreserklärungen ab", async () => {
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2022, eingabe("ABC123456789"), TODAY)).rejects.toThrow(/ab 2023/);
  });

  it("liest einen Betrag über 21.474.836,47 € ohne Überlauf zurück", async () => {
    // Die Eingabe erlaubt bis 1 Mrd. €; als int gelesen, ließe so ein Vermerk den Jahresüberblick dauerhaft scheitern
    const gross = 3_000_000_000;
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { amount: gross, abweichungBestaetigt: true }), TODAY);
    expect((await annual.annualOverview(2025, TODAY)).euer.submitted).toMatchObject({ amount: gross });
    expect((await jahresvermerk.jahresvermerke(2025))[0]).toMatchObject({ amount: gross });
  });

  it("lehnt die Anlage EÜR im abgeschlossenen Jahr ab", async () => {
    await sql`insert into year_closings (year) values (2025)`;
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789"), TODAY)).rejects.toThrow(/abgeschlossen/);
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
  });

  for (const rechtsform of ["gmbh", "ug"] as const)
    it(`lehnt bei einer Kapitalgesellschaft (${rechtsform}) die Anlage EÜR ab, die Umsatzsteuererklärung nicht`, async () => {
      // Kapitalgesellschaften bilanzieren (§ 6, § 238 HGB); die EÜR nach § 4 Abs. 3 EStG gibt es für sie nicht
      await sql`update company set rechtsform = ${rechtsform} where id = 1`;
      await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { abweichungBestaetigt: true }), TODAY)).rejects.toThrow(
        /Kapitalgesellschaft/,
      );
      expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
      await jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, eingabe("DEF123456789", { abweichungBestaetigt: true }), TODAY);
      expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(1);
    });

  // Körperschaft- und Gewerbesteuer der GmbH gibt oft die Steuerberatung über DATEV ab (#2174): wie die Übermittlung erst nach
  // dem Abschluss, ohne Betrag (das Protokoll nennt keinen Steuerbetrag), und nur für GmbH und UG
  it.each([
    ["gmbh", "SKR04", "kst"],
    ["ug", "SKR03", "gewst"],
  ] as const)("%s, %s: vermerkt die %s nach dem Abschluss, ohne Betrag", async (rechtsform, kontenrahmen, form) => {
    await sql`update company set rechtsform = ${rechtsform}, kontenrahmen = ${kontenrahmen} where id = 1`;
    const kapg = { filedOn: "2026-07-20", transferTicket: "KAP123456789", note: "Von der Steuerberatung über DATEV übermittelt." };
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, form, 2025, kapg, TODAY)).rejects.toThrow(/erst vermerken, wenn 2025 abgeschlossen ist/);
    await sql`insert into year_closings (year) values (2025)`;
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, form, 2025, { ...kapg, amount: 100 }, TODAY)).rejects.toThrow(/nennt keinen Betrag/);
    const row = await jahresvermerk.vermerkeJahresabgabe(actor, form, 2025, kapg, TODAY);
    expect(row).toMatchObject({ form, year: 2025, filedOn: "2026-07-20", amount: null });
    // Weder Zehn-Tage-Kennzeichen noch gerechnete Zahlen: beides gehört zu EÜR und Umsatzsteuer
    const [zeile] = await sql`select figures, kind from annual_submissions`;
    expect(zeile).toMatchObject({ kind: "vermerk", figures: {} });
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, form, 2025, { ...kapg, transferTicket: "KAP987654321" }, TODAY)).rejects.toThrow(/schon vermerkt/);
  });

  it("prüft Abweichung und Doppelabgabe der Umsatzsteuer auch im abgeschlossenen Jahr", async () => {
    await sql`update company set rechtsform = 'gmbh' where id = 1`;
    await sql`insert into year_closings (year) values (2025)`;
    const ust = eingabe("UST123456789", { note: "Umsatzsteuererklärung über Mein ELSTER abgegeben." });
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, ust, TODAY)).rejects.toThrow(/Abweichung prüfen/);
    await jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, { ...ust, abweichungBestaetigt: true }, TODAY);
    const [vermerkt] = await sql`select figures from annual_submissions where form = 'ust'`;
    expect(vermerkt?.figures).toMatchObject({ amount: 12_345, abweichung: 12_345, berechnet: 0, abweichungBestaetigt: true, gerechnet: { abschluss: 0 } });
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, ust, TODAY)).rejects.toThrow(/schon vermerkt/);
  });

  it("lehnt Körperschaft- und Gewerbesteuer im Einzelunternehmen ab", async () => {
    await sql`insert into year_closings (year) values (2025)`;
    for (const form of ["kst", "gewst"] as const) {
      await expect(
        jahresvermerk.vermerkeJahresabgabe(
          actor,
          form,
          2025,
          { filedOn: "2026-07-20", transferTicket: "KAP123456789", note: "Im ELSTER-Portal abgegeben." },
          TODAY,
        ),
      ).rejects.toThrow(/nur für GmbH und UG/);
    }
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
  });

  it("lehnt ein schon verwendetes Transferticket ab", async () => {
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { abweichungBestaetigt: true }), TODAY);
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, eingabe("ABC123456789"), TODAY)).rejects.toThrow(/Transferticket/);
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(1);
  });

  /** Ein Vermerk der Einkommensteuer aus einer Version vor #2739; neue nimmt Haben nicht mehr an */
  const alterEstVermerk = (year: number, ticket: string) =>
    sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, filed_on, figures, request_xml, response_xml, server_response_xml)
      values ('est', ${year}, 'vermerk', true, 0, 'Außerhalb von Haben abgegeben', ${ticket}, ${`${year + 1}-05-20`}, '{}', '', '', '')`;

  it("vermerkt die Einkommensteuererklärung nicht mehr (#2739)", async () => {
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "est" as never, 2025, eingabe("EST123456789"), TODAY)).rejects.toThrow(/lässt sich nicht vermerken/);
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
  });

  // Anlage EÜR und Einkommensteuererklärung gehen in einer Übermittlung, das Protokoll nennt ein Ticket für beide (#1371)
  it("nimmt das Ticket eines älteren Vermerks der Einkommensteuer für die Anlage EÜR desselben Jahres an, aber nicht in einem anderen Jahr", async () => {
    await alterEstVermerk(2024, "ABC123456789");
    // Die Umsatzsteuererklärung bleibt eine eigene Übermittlung
    await expect(
      jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2024, eingabe("ABC123456789", { abweichungBestaetigt: true, filedOn: "2025-05-20" }), TODAY),
    ).rejects.toThrow(/Transferticket/);
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { abweichungBestaetigt: true }), TODAY)).rejects.toThrow(
      /Transferticket ist schon bei der Erklärung 2024/,
    );
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2024, eingabe("ABC123456789", { abweichungBestaetigt: true, filedOn: "2025-05-20" }), TODAY);
    expect(await jahresvermerk.jahresvermerke(2024)).toHaveLength(2);
  });

  it("lehnt ein Transferticket ab, das nicht aus Buchstaben und Ziffern besteht", async () => {
    // Wie bei der Voranmeldung steht das Ticket so im Übermittlungsprotokoll; ein Muster hält Tippfehler fest
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("!!!!------", { abweichungBestaetigt: true }), TODAY)).rejects.toThrow(
      /Buchstaben und Ziffern/,
    );
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
  });

  it("lehnt einen Tag der Abgabe in der Zukunft ab", async () => {
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { filedOn: "2027-01-05" }), TODAY)).rejects.toThrow(/Zukunft/);
  });

  it("meldet eine Abweichung zum gerechneten Betrag als Hinweis", async () => {
    const pruefung = await jahresvermerk.vermerkPruefung("ust", 2025, 500);
    expect(pruefung.berechnet).toBe(0);
    expect(pruefung.abweichung).toBe(500);
    expect(pruefung.hinweis).toContain("weicht");
  });

  it("lehnt einen Tag der Abgabe vor dem Ende des Erklärungsjahres ab", async () => {
    // Die Erklärung 2025 kann frühestens am 1. Januar 2026 abgegeben worden sein
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { filedOn: "2025-06-01" }), TODAY)).rejects.toThrow(
      /vor dem Ende/,
    );
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
  });

  it.each(["euer", "ust"] as const)("lehnt den Vermerk für %s ab, wenn Haben schon übermittelt hat", async (form) => {
    if (form === "ust") {
      await sql`update company set rechtsform = 'ug' where id = 1`;
      await sql`insert into year_closings (year) values (2025)`;
    }
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, figures,
                request_xml, response_xml, server_response_xml)
      values (${form}, 2025, 'send', true, 0, 'Erfolgreich übermittelt', 'SEND123456789', '{}'::jsonb, '', '', '')`;
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, form, 2025, eingabe("ABC123456789"), TODAY)).rejects.toThrow(/schon über Haben übermittelt/);
    expect(await jahresvermerk.jahresvermerke(2025)).toHaveLength(0);
  });

  it("sperrt rückdatierte Buchungen in dem Jahr, dessen Erklärung vermerkt ist", async () => {
    const { periodReported } = await import("../buchhaltung/index.ts");
    const { db } = await import("../../db/index.ts");
    expect(await periodReported(db, "2025-11-05")).toBe(false);
    // Betrag weicht vom gerechneten Wert ab, die Bestätigung ist Teil dieses Wegs
    await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { abweichungBestaetigt: true }), TODAY);
    // Ein Vermerk meldet das Jahr wie eine echte Übermittlung: danach ist keine rückdatierte Buchung mehr möglich
    expect(await periodReported(db, "2025-11-05")).toBe(true);
  });

  it("lehnt einen abweichenden Betrag ohne Bestätigung ab und nennt beide Beträge", async () => {
    const berechnet = await gerechnet();
    const amount = berechnet + 12_345;
    const fehler = await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { amount }), TODAY).catch((error: unknown) => error);
    expect(fehler).toBeInstanceOf(annual.AnnualError);
    const meldung = (fehler as Error).message;
    expect(meldung).toContain(formatEuro(amount));
    expect(meldung).toContain(formatEuro(berechnet));
    expect(meldung).toContain(formatEuro(12_345));
    expect(meldung).toContain("bestätigen");

    // Der Vermerk entsteht gar nicht erst
    const [zeile] = await sql`select count(*)::int as anzahl from annual_submissions`;
    expect(zeile).toMatchObject({ anzahl: 0 });
  });

  it("vermerkt einen abweichenden Betrag mit Bestätigung und hält die Abweichung fest", async () => {
    const berechnet = await gerechnet();
    const amount = berechnet + 12_345;
    const row = await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { amount, abweichungBestaetigt: true }), TODAY);
    expect(row).toMatchObject({ form: "euer", year: 2025, amount });

    const [zeile] = await sql`select figures from annual_submissions`;
    expect(zeile).toMatchObject({ figures: { amount, berechnet, abweichung: 12_345, abweichungBestaetigt: true } });
  });

  it("vermerkt ohne Abweichung ohne Bestätigung", async () => {
    const berechnet = await gerechnet();
    const row = await jahresvermerk.vermerkeJahresabgabe(actor, "euer", 2025, eingabe("ABC123456789", { amount: berechnet }), TODAY);
    expect(row).toMatchObject({ form: "euer", year: 2025, amount: berechnet });

    const [zeile] = await sql`select figures from annual_submissions`;
    expect(zeile).toMatchObject({ figures: { amount: berechnet } });
  });

  /*
   * Das Übermittlungsprotokoll der Einkommensteuer nennt keinen Steuerbetrag (#1073). Der Vermerk belegt die Abgabe,
   * ohne Betrag; das Ergebnis steht in den erklärten Zeilen, nicht in einem zweiten Eintrag.
   */

  it("verlangt bei Umsatzsteuer und EÜR weiter einen Betrag", async () => {
    await expect(jahresvermerk.vermerkeJahresabgabe(actor, "ust", 2025, { ...eingabe("UST123456789"), amount: undefined }, TODAY)).rejects.toThrow(
      /Betrag laut Übermittlungsprotokoll fehlt/,
    );
  });
});
