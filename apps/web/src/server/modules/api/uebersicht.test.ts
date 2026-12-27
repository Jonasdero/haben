import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Stand auf einen Blick und offene Posten über die REST-API (#297). Erfundene Daten. */

describe.skipIf(!testDatabaseUrl)("REST-API GET /uebersicht und /offene-posten (Postgres, #297)", () => {
  type Scope = import("../mcp/index.ts").TokenScope;
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let mcpServer: typeof import("../mcp/server.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let schemas: typeof import("./uebersicht.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber') on conflict do nothing`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    mcpServer = await import("../mcp/server.ts");
    rechnungen = await import("../rechnungen/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    schemas = await import("./uebersicht.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    mcpServer.resetRateLimitForTests();
    await leeren(sql)`truncate mcp_calls, mcp_tokens, mail_log, external_imports, lexoffice_imports, journal_lines, journal_entries, documents,
      invoice_lines, invoice_taxes, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Praxis Beispiel', 'Musterstraße 1', '93047', 'Regensburg', 'praxis@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    await mcp.setMcpEnabled(actor, true);
    contactId = (
      await stammdaten.createContact(actor, {
        kundennummer: "10001",
        name: "Erika Beispiel",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "erika@example.com",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  }, 30_000);

  async function token(scopes: Scope[]) {
    return (await mcp.createMcpToken({ name: "Praxissoftware", days: 30, scopes }, new Date(), actor)).token;
  }

  async function get(tokenValue: string, path: string) {
    const response = await api.handleApiRequest(new Request(`http://localhost:3000/api/v1${path}`, { headers: { Authorization: `Bearer ${tokenValue}` } }));
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  }

  /** Festgeschriebene Rechnung per Überweisung, seit September 2026 fällig: 119,00 € brutto, nichts bezahlt */
  async function offeneRechnung(issueDate = "2026-09-01") {
    const draft = await rechnungen.createDraft(
      actor,
      rechnungen.draftSchema.parse({
        contactId,
        issueDate,
        serviceFrom: issueDate,
        serviceTo: null,
        paymentTermDays: 14,
        paymentMethod: "ueberweisung",
        format: "zugferd",
        language: "de",
        note: "",
        taxTreatment: "regulaer",
        priceMode: "netto",
        lines: [{ description: "Behandlung", quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900 }],
      }),
    );
    return rechnungen.finalizeInvoice(actor, draft.id, (await import("../auswertungen/test-umsatz-stand.ts")).kleinunternehmerStand);
  }

  it("verlangt das Recht uebersicht:lesen; das Recht für KI-Assistenten oder für Rechnungen reicht nicht", async () => {
    for (const scopes of [["haben:lesen"], ["rechnungen:lesen"]] as Scope[][]) {
      const ohne = await token(scopes);
      for (const path of ["/uebersicht", "/offene-posten"]) {
        const antwort = await get(ohne, path);
        expect(antwort.status, `${scopes[0]} ${path}`).toBe(403);
        expect(antwort.json).toMatchObject({ error: { code: "forbidden", message: expect.stringContaining("uebersicht:lesen") } });
      }
    }
  });

  it("nennt ohne Daten den leeren Stand in der Form der OpenAPI-Beschreibung", async () => {
    const antwort = await get(await token(["uebersicht:lesen"]), "/uebersicht");
    expect(antwort.status).toBe(200);
    const stand = schemas.overviewSchema.parse(antwort.json);
    expect(stand.company).toBe("Praxis Beispiel");
    expect(stand.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(stand.invoices).toMatchObject({ openSum: 0, openCount: 0, overdueCount: 0, drafts: 0 });
    expect(stand.invoices.netRevenueMonth).toEqual({ month: stand.today.slice(0, 7), amount: 0 });
    expect(stand.vatReturn).toMatchObject({ status: "missing", payable: 0, url: expect.stringMatching(/^http:\/\/localhost:3000\/umsatzsteuer\//) });
    expect(stand.vatReturn!.url.endsWith(stand.vatPeriod)).toBe(true);
    expect(stand.documentsToReview).toBe(0);
  });

  it("zählt eine offene, überfällige Rechnung in Cent, in der Übersicht wie in den offenen Posten", async () => {
    const rechnung = await offeneRechnung();
    const t = await token(["uebersicht:lesen"]);

    const stand = schemas.overviewSchema.parse((await get(t, "/uebersicht")).json);
    expect(stand.invoices).toMatchObject({ openSum: 11_900, openCount: 1, overdueCount: 1 });

    const antwort = await get(t, "/offene-posten");
    expect(antwort.status).toBe(200);
    const posten = schemas.openItemsSchema.parse(antwort.json);
    expect(posten).toMatchObject({ limit: 100, offset: 0, payables: { sum: 0, overdueSum: 0, total: 0, data: [] } });
    expect(posten.receivables).toMatchObject({ sum: 11_900, overdueSum: 11_900, total: 1 });
    expect(posten.receivables.data).toEqual([
      {
        id: rechnung.id,
        number: rechnung.number,
        party: "Erika Beispiel",
        date: "2026-09-01",
        dueDate: "2026-09-15",
        gross: 11_900,
        open: 11_900,
        daysOverdue: expect.any(Number),
      },
    ]);
    expect(posten.receivables.data[0]!.daysOverdue).toBeGreaterThan(0);
  });

  it("trennt fällig von überfällig: ein Posten vor seiner Fälligkeit hat 0 Tage und zählt nicht zur überfälligen Summe", async () => {
    const t = await token(["uebersicht:lesen"]);
    const { today } = schemas.overviewSchema.parse((await get(t, "/uebersicht")).json);
    await offeneRechnung("2026-09-01");
    const neu = await offeneRechnung(today);
    // Verbindlichkeiten wie gebuchte Belege mit Zahlung per Bank: einer seit März 2026 fällig, einer erst 2099. Erfunden.
    await sql`with beleg as (insert into documents (filename, sha256, mime_type, size, status, payment, supplier_name, invoice_number, document_date, due_date, net, tax, gross)
      values ('alt.pdf', 'sha-alt', 'application/pdf', 1, 'gebucht', 'bank', 'Nordlicht Technik GmbH', 'R-ALT', '2026-03-01', '2026-03-31', 20000, 0, 20000),
             ('neu.pdf', 'sha-neu', 'application/pdf', 1, 'gebucht', 'bank', 'Nordlicht Technik GmbH', 'R-NEU', '2026-03-01', '2099-01-31', 5000, 0, 5000)
      returning id, net, tax)
      insert into document_splits (document_id, position, category, tax_rate, net, tax) select id, 1, 'telefon', 0, net, tax from beleg`;

    const posten = schemas.openItemsSchema.parse((await get(t, "/offene-posten")).json);
    expect(posten.receivables).toMatchObject({ sum: 23_800, overdueSum: 11_900, total: 2 });
    expect(posten.receivables.data.map((p) => [p.id, p.daysOverdue > 0])).toEqual([
      [expect.any(String), true],
      [neu.id, false],
    ]);
    expect(posten.receivables.data[1]!.daysOverdue).toBe(0);
    expect(posten.payables).toMatchObject({ sum: 25_000, overdueSum: 20_000, total: 2 });
    expect(posten.payables.data.map((p) => ({ number: p.number, party: p.party, open: p.open, due: p.dueDate, late: p.daysOverdue > 0 }))).toEqual([
      { number: "R-ALT", party: "Nordlicht Technik GmbH", open: 20_000, due: "2026-03-31", late: true },
      { number: "R-NEU", party: "Nordlicht Technik GmbH", open: 5_000, due: "2099-01-31", late: false },
    ]);

    const stand = schemas.overviewSchema.parse((await get(t, "/uebersicht")).json);
    expect(stand.invoices).toMatchObject({ openSum: 23_800, openCount: 2, overdueCount: 1 });
  });

  it("nennt den Umsatz netto des laufenden Monats und des Vormonats getrennt, in Cent", async () => {
    const t = await token(["uebersicht:lesen"]);
    const { today } = schemas.overviewSchema.parse((await get(t, "/uebersicht")).json);
    const monat = today.slice(0, 7);
    const [jahr, m] = monat.split("-").map(Number) as [number, number];
    const vormonat = m === 1 ? `${jahr - 1}-12` : `${jahr}-${String(m - 1).padStart(2, "0")}`;
    const verkauf = (externalId: string, date: string, net: number, tax: number) => ({
      kind: "journal" as const,
      externalId,
      date,
      description: "Shop-Verkauf ohne Rechnung in Haben",
      lines: [
        { account: "1200", debit: net + tax, credit: 0, taxCode: null },
        { account: "8400", debit: 0, credit: net, taxCode: "USt19" as const },
        { account: "1776", debit: 0, credit: tax, taxCode: "USt19" as const },
      ],
    });
    const imports = await import("../datenimport/index.ts");
    await imports.runExternalImport(
      actor,
      {
        version: 2,
        source: "shop-test",
        kontenrahmen: "SKR03",
        entries: [verkauf("verkauf-vormonat", `${vormonat}-15`, 5_000, 950), verkauf("verkauf-monat", `${monat}-01`, 3_000, 570)],
        settlements: [],
      },
      async () => new Uint8Array(),
    );
    const stand = schemas.overviewSchema.parse((await get(t, "/uebersicht")).json);
    expect(stand.invoices.netRevenueMonth).toEqual({ month: monat, amount: 3_000 });
    expect(stand.invoices.netRevenuePreviousMonth).toEqual({ month: vormonat, amount: 5_000 });
  });

  it("blättert die Posten mit limit und offset; die Summen zählen immer alle", async () => {
    await offeneRechnung("2026-09-01");
    await offeneRechnung("2026-09-02");
    const t = await token(["uebersicht:lesen"]);
    const erste = schemas.openItemsSchema.parse((await get(t, "/offene-posten?limit=1")).json);
    const zweite = schemas.openItemsSchema.parse((await get(t, "/offene-posten?limit=1&offset=1")).json);
    expect(erste.receivables).toMatchObject({ sum: 23_800, total: 2 });
    expect(zweite.receivables).toMatchObject({ sum: 23_800, total: 2 });
    expect(erste.receivables.data.map((p) => p.dueDate)).toEqual(["2026-09-15"]);
    expect(zweite.receivables.data.map((p) => p.dueDate)).toEqual(["2026-09-16"]);

    const falsch = await get(t, "/offene-posten?limit=0");
    expect(falsch.status).toBe(400);
    expect(falsch.json).toMatchObject({ error: { code: "validation_failed" } });
    expect((await get(t, "/offene-posten?unbekannt=1")).status).toBe(400);
  });

  it("steht mit beiden Pfaden, dem Recht und den Antwortschemas in der OpenAPI-Beschreibung", () => {
    const doc = api.openApiDocument() as unknown as {
      paths: Record<
        string,
        { get: { tags: string[]; security: { token: string[] }[]; responses: Record<string, { content: Record<string, { schema: { $ref: string } }> }> } }
      >;
      components: { schemas: Record<string, unknown>; securitySchemes: { token: { description: string } } };
      tags: { name: string }[];
    };
    for (const [path, schema] of [
      ["/uebersicht", "Overview"],
      ["/offene-posten", "OpenItems"],
    ] as const) {
      const get = doc.paths[path]!.get;
      expect(get.tags).toEqual(["Übersicht"]);
      expect(get.security).toEqual([{ token: ["uebersicht:lesen"] }]);
      expect(get.responses["200"]!.content["application/json"]!.schema.$ref).toBe(`#/components/schemas/${schema}`);
      expect(doc.components.schemas).toHaveProperty(schema);
    }
    expect(doc.tags.map((t) => t.name)).toContain("Übersicht");
    expect(doc.components.securitySchemes.token.description).toContain("uebersicht:lesen");
  });

  it("zählt Entwürfe und Belege zu prüfen und nennt die nächsten Fristen mit vollständiger Adresse", async () => {
    // Ein Entwurf, zwei Belege „Zu prüfen“ und ein gebuchter Beleg, der nicht mitzählt. Erfunden.
    await rechnungen.createDraft(
      actor,
      rechnungen.draftSchema.parse({
        contactId,
        issueDate: "2026-09-01",
        serviceFrom: "2026-09-01",
        serviceTo: null,
        paymentTermDays: 14,
        paymentMethod: "ueberweisung",
        format: "zugferd",
        language: "de",
        note: "",
        taxTreatment: "regulaer",
        priceMode: "netto",
        lines: [{ description: "Behandlung", quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900 }],
      }),
    );
    await sql`with beleg as (insert into documents (filename, sha256, mime_type, size, status, payment, supplier_name, invoice_number, document_date, due_date, net, tax, gross)
      values ('p1.pdf', 'sha-p1', 'application/pdf', 1, 'neu', 'bank', 'Nordlicht Technik GmbH', 'R-P1', '2026-03-01', '2026-03-31', 1000, 0, 1000),
             ('p2.pdf', 'sha-p2', 'application/pdf', 1, 'neu', 'bank', 'Nordlicht Technik GmbH', 'R-P2', '2026-03-01', '2026-03-31', 1000, 0, 1000),
             ('g1.pdf', 'sha-g1', 'application/pdf', 1, 'gebucht', 'bank', 'Nordlicht Technik GmbH', 'R-G1', '2026-03-01', '2026-03-31', 1000, 0, 1000)
      returning id, net, tax)
      insert into document_splits (document_id, position, category, tax_rate, net, tax) select id, 1, 'telefon', 0, net, tax from beleg`;

    const stand = schemas.overviewSchema.parse((await get(await token(["uebersicht:lesen"]), "/uebersicht")).json);
    expect(stand.invoices).toMatchObject({ drafts: 1, openCount: 0, openSum: 0 });
    expect(stand.documentsToReview).toBe(2);
    // Regelbesteuert mit monatlicher Voranmeldung: Es gibt immer offene Fristen, höchstens fünf werden genannt
    expect(stand.nextDeadlines.length).toBeGreaterThan(0);
    expect(stand.nextDeadlines.length).toBeLessThanOrEqual(5);
    for (const frist of stand.nextDeadlines) {
      expect(frist.url).toMatch(/^http:\/\/localhost:3000\/[a-z]/);
      expect(frist.title).not.toBe("");
    }
    expect(stand.nextDeadlines.map((f) => f.date)).toEqual(stand.nextDeadlines.map((f) => f.date).sort());
    expect(stand.vatReturn!.dueDate >= `${stand.today.slice(0, 8)}01`).toBe(true);
  });

  // Zuletzt: Der Wechsel zum Kleinunternehmer steht im Änderungsprotokoll und gälte für spätere Tests weiter
  it("nennt für Kleinunternehmer keine Voranmeldung, den Zeitraum aber weiter", async () => {
    // Haben liest den Stand je Zeitraum aus dem Änderungsprotokoll: also von Anfang an Kleinunternehmer, ohne frühere Einträge
    await leeren(sql)`truncate audit_log, mcp_tokens, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kleinunternehmer)
      values (1, 'Praxis Beispiel', 'Musterstraße 1', '93047', 'Regensburg', 'praxis@example.com', '198/113/10010', 'BY', true)`;
    await mcp.setMcpEnabled(actor, true);
    const stand = schemas.overviewSchema.parse((await get(await token(["uebersicht:lesen"]), "/uebersicht")).json);
    expect(stand.vatReturn).toBeNull();
    expect(stand.vatPeriod).toMatch(/^\d{4}-(\d{2}|Q[1-4])$/);
  });
});
