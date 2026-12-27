import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Angriffe auf GET /uebersicht und GET /offene-posten (#297): Jeder Test führt den Angriff aus und erwartet das sichere
 * Verhalten. Erfundene Daten.
 */

describe.skipIf(!testDatabaseUrl)("REST-API Übersicht und offene Posten: Angriffe (Postgres, #297)", () => {
  type Scope = import("../mcp/index.ts").TokenScope;
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let mcpServer: typeof import("../mcp/server.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const PFADE = ["/uebersicht", "/offene-posten"];
  // Was laut docs/api.md kein Token sieht oder was nur in den Firmendaten steht
  const GEHEIM = {
    steuernummer: "198/113/10010",
    ustId: "DE123456789",
    iban: "DE89370400440532013000",
    zertifikat: "geheimes-zertifikat-mustermann.pfx",
    schluesselHinweis: "sk-hint-4711",
  };
  let contactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber') on conflict do nothing`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    mcpServer = await import("../mcp/server.ts");
    rechnungen = await import("../rechnungen/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    mcpServer.resetRateLimitForTests();
    await leeren(sql)`truncate mcp_calls, mcp_tokens, mail_log, external_imports, lexoffice_imports, journal_lines, journal_entries, documents,
      invoice_lines, invoice_taxes, invoices, invoice_number_counters, contact_versions, contacts, elster_certificates, psp_connections, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Praxis Beispiel', 'Musterstraße 1', '93047', 'Regensburg', 'praxis@example.com', ${GEHEIM.steuernummer}, ${GEHEIM.ustId}, 'BY',
              ${GEHEIM.iban}, 'COBADEFFXXX', 'Commerzbank', 14)`;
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

  async function token(scopes: Scope[], now = new Date()) {
    return (await mcp.createMcpToken({ name: "Praxissoftware", days: 30, scopes }, now, actor)).token;
  }

  async function anfrage(path: string, init: RequestInit = {}, origin = "http://localhost:3000") {
    const response = await api.handleApiRequest(new Request(`${origin}/api/v1${path}`, init));
    return { status: response.status, text: await response.text(), headers: response.headers };
  }

  const mit = (tokenValue: string, weitere: Record<string, string> = {}) => ({ headers: { Authorization: `Bearer ${tokenValue}`, ...weitere } });

  async function entwurf(name = "Behandlung") {
    return rechnungen.createDraft(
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
        lines: [{ description: name, quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900 }],
      }),
    );
  }

  async function offeneRechnung() {
    const draft = await entwurf();
    return rechnungen.finalizeInvoice(actor, draft.id, (await import("../auswertungen/test-umsatz-stand.ts")).kleinunternehmerStand);
  }

  it("gibt ohne gültiges Token nichts heraus: kein Token, erfundenes Token, nur ein Sitzungscookie", async () => {
    await offeneRechnung();
    const versuche: RequestInit[] = [
      {},
      { headers: { Authorization: "Bearer hb_erfunden0000000000000000000000000000000000" } },
      { headers: { Authorization: "Bearer " } },
      { headers: { Authorization: "Basic aGFiZW46aGFiZW4=" } },
      { headers: { Cookie: "better-auth.session_token=irgendwas; __Secure-better-auth.session_token=irgendwas" } },
    ];
    for (const path of PFADE) {
      for (const init of versuche) {
        const antwort = await anfrage(path, init);
        expect(antwort.status, `${path} ${JSON.stringify(init)}`).toBe(401);
        expect(antwort.text).not.toContain("Praxis Beispiel");
        expect(antwort.text).not.toContain("Erika Beispiel");
      }
    }
  });

  it("lehnt ein widerrufenes, ein abgelaufenes und ein Token bei ausgeschaltetem Zugang ab", async () => {
    await offeneRechnung();
    const abgelaufen = await token(["uebersicht:lesen"], new Date(Date.now() - 40 * 86_400_000));
    const widerrufen = await token(["uebersicht:lesen"]);
    const widerrufenId = (await sql<{ id: string }[]>`select id from mcp_tokens order by created_at desc limit 1`)[0]!.id;
    await mcp.revokeMcpToken(actor, widerrufenId);
    const gueltig = await token(["uebersicht:lesen"]);
    for (const path of PFADE) {
      expect((await anfrage(path, mit(abgelaufen))).status, `abgelaufen ${path}`).toBe(401);
      expect((await anfrage(path, mit(widerrufen))).status, `widerrufen ${path}`).toBe(401);
      expect((await anfrage(path, mit(gueltig))).status, `gültig ${path}`).toBe(200);
    }
    await mcp.setMcpEnabled(actor, false);
    for (const path of PFADE) {
      const antwort = await anfrage(path, mit(gueltig));
      expect(antwort.status, `ausgeschaltet ${path}`).toBe(401);
      expect(antwort.text).not.toContain("Erika Beispiel");
    }
  });

  it("öffnet mit uebersicht:lesen keinen anderen Endpunkt der REST-API", async () => {
    const rechnung = await offeneRechnung();
    const t = await token(["uebersicht:lesen"]);
    const lesend = [
      "/rechnungen",
      `/rechnungen/${rechnung.id}`,
      `/rechnungen/${rechnung.id}/pdf`,
      "/rechnungen/wiederkehrend",
      "/kontakte",
      `/kontakte/${contactId}`,
      "/belege",
      "/artikel",
      "/leistungen",
      "/angebote",
      "/auftragsbestaetigungen",
      "/lieferscheine",
      "/bankquellen",
    ];
    for (const path of lesend) {
      const antwort = await anfrage(path, mit(t));
      expect(antwort.status, path).toBe(403);
      expect(antwort.text, path).not.toContain("Erika Beispiel");
    }
    // Schreiben erst recht nicht
    const schreiben = await anfrage("/kontakte", {
      method: "POST",
      ...mit(t, { "Content-Type": "application/json" }),
      body: JSON.stringify({ name: "Eindringling" }),
    });
    expect(schreiben.status).toBe(403);
    expect((await sql`select 1 from contacts where name = 'Eindringling'`).length).toBe(0);
  });

  it("öffnet mit uebersicht:lesen keine Werkzeuge über MCP", async () => {
    await offeneRechnung();
    const t = await token(["uebersicht:lesen"]);
    for (const [method, params] of [
      ["tools/list", {}],
      ["tools/call", { name: "offene_posten", arguments: {} }],
      ["tools/call", { name: "uebersicht", arguments: {} }],
    ] as const) {
      const response = await mcpServer.handleMcpRequest(
        new Request("http://localhost:3000/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${t}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }),
      );
      const text = await response.text();
      expect(response.status, method).toBe(403);
      expect(text).not.toContain("Erika Beispiel");
      expect(text).not.toContain("Praxis Beispiel");
    }
  });

  it("verrät weder Steuernummer, USt-IdNr., IBAN noch Zertifikat oder Schlüssel der Zahlungsdienstleister", async () => {
    await offeneRechnung();
    // Zertifikat, das bald abläuft, und eine Anbieterfreigabe, die bald abläuft: beide erzeugen eine Frist in der Übersicht
    const bald = new Date(Date.now() + 5 * 86_400_000);
    await sql`insert into elster_certificates (filename, ciphertext, valid_until, active)
      values (${GEHEIM.zertifikat}, ${Buffer.from("verschluesselt-nicht-echt")}, ${bald.toISOString().slice(0, 10)}, true)`;
    await sql`insert into psp_connections (provider, name, account_id, key_hint, ciphertext, zugang_gueltig_bis, fetch_from, abruf_start)
      values ('stripe', 'Shop DE', 'acct_geheim_4711', ${GEHEIM.schluesselHinweis}, ${Buffer.from("zugang-nicht-echt")}, ${bald.toISOString()}::timestamptz, '2026-01-01', '2026-01-01')`;
    const t = await token(["uebersicht:lesen"]);
    for (const path of PFADE) {
      const antwort = await anfrage(path, mit(t));
      expect(antwort.status, path).toBe(200);
      for (const [name, wert] of Object.entries(GEHEIM)) expect(antwort.text, `${path}: ${name}`).not.toContain(wert);
      expect(antwort.text, path).not.toContain("acct_geheim_4711");
      expect(antwort.text, path).not.toContain("nicht-echt");
      expect(antwort.text, path).not.toContain(t);
      expect(antwort.headers.get("cache-control")).toBe("no-store");
    }
    // Die Fristen selbst stehen da, also lief der Weg durch beide Quellen
    const stand = JSON.parse((await anfrage("/uebersicht", mit(t))).text) as { nextDeadlines: { title: string }[]; elsterCertificateValidUntil: string | null };
    expect(stand.elsterCertificateValidUntil).toBe(bald.toISOString().slice(0, 10));
    expect(stand.nextDeadlines.map((f) => f.title)).toContain("ELSTER-Zertifikat läuft ab");
  });

  it("verrät auch bei einer falschen Steuernummer in den Firmendaten ihre Ziffern nicht", async () => {
    // 13 Ziffern, die zu keinem bayerischen Finanzamt passen: der Hinweis in companyIssues darf sie nicht wiederholen
    await sql`update company set steuernummer = '9876543210987'`;
    const t = await token(["uebersicht:lesen"]);
    const antwort = await anfrage("/uebersicht", mit(t));
    expect(antwort.status).toBe(200);
    expect((JSON.parse(antwort.text) as { companyIssues: string[] }).companyIssues.length).toBeGreaterThan(0);
    expect(antwort.text).not.toContain("9876543210987");
    expect(antwort.text).not.toMatch(/9876\d{3,}/);
  });

  it("nennt in den offenen Posten weder Entwürfe noch ungeprüfte oder bar bezahlte Belege", async () => {
    await offeneRechnung();
    await entwurf("Vertrauliche Entwurfsposition");
    await sql`with beleg as (insert into documents (filename, sha256, mime_type, size, status, payment, supplier_name, invoice_number, document_date, due_date, net, tax, gross)
      values ('pruefen.pdf', 'sha-s1', 'application/pdf', 1, 'neu', 'bank', 'Ungeprüfter Lieferant', 'R-NEU-GEHEIM', '2026-03-01', '2026-03-31', 1000, 0, 1000),
             ('bar.pdf', 'sha-s2', 'application/pdf', 1, 'gebucht', 'bar', 'Barzahlung Lieferant', 'R-BAR-GEHEIM', '2026-03-01', '2026-03-31', 1000, 0, 1000)
      returning id, net, tax)
      insert into document_splits (document_id, position, category, tax_rate, net, tax) select id, 1, 'telefon', 0, net, tax from beleg`;
    const t = await token(["uebersicht:lesen"]);
    const antwort = await anfrage("/offene-posten?limit=500", mit(t));
    expect(antwort.status).toBe(200);
    for (const fremd of [
      "Vertrauliche Entwurfsposition",
      "Ungeprüfter Lieferant",
      "R-NEU-GEHEIM",
      "Barzahlung Lieferant",
      "R-BAR-GEHEIM",
      "pruefen.pdf",
      "bar.pdf",
    ])
      expect(antwort.text, fremd).not.toContain(fremd);
    const posten = JSON.parse(antwort.text) as { receivables: { total: number }; payables: { total: number } };
    expect(posten.receivables.total).toBe(1);
    expect(posten.payables.total).toBe(0);
  });

  it("baut Adressen in der Antwort nicht aus Host- oder Forwarded-Headern des Angreifers", async () => {
    const t = await token(["uebersicht:lesen"]);
    const antwort = await anfrage(
      "/uebersicht",
      mit(t, {
        Host: "angreifer.example",
        "X-Forwarded-Host": "angreifer.example",
        "X-Forwarded-Proto": "http",
        Forwarded: "host=angreifer.example",
        Origin: "http://angreifer.example",
      }),
      "http://angreifer.example",
    );
    expect(antwort.status).toBe(200);
    expect(antwort.text).not.toContain("angreifer.example");
    const stand = JSON.parse(antwort.text) as { vatReturn: { url: string }; nextDeadlines: { url: string }[] };
    for (const url of [stand.vatReturn.url, ...stand.nextDeadlines.map((f) => f.url)]) expect(new URL(url).origin).toBe("http://localhost:3000");
    expect(antwort.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("begrenzt die Seite: übergroße, negative, gebrochene oder doppelte limit/offset liefern nie mehr als 500 Posten", async () => {
    const zeilen = Array.from({ length: 520 }, (_, i) => ({
      filename: `b${i}.pdf`,
      sha256: `sha-massen-${i}`,
      mime_type: "application/pdf",
      size: 1,
      status: "gebucht",
      payment: "bank",
      supplier_name: "Nordlicht Technik GmbH",
      invoice_number: `R-${String(i).padStart(4, "0")}`,
      document_date: "2026-03-01",
      due_date: "2026-03-31",
      net: 1000,
      tax: 0,
      gross: 1000,
    }));
    await sql`with beleg as (insert into documents ${sql(zeilen)} returning id, net, tax)
      insert into document_splits (document_id, position, category, tax_rate, net, tax) select id, 1, 'telefon', 0, net, tax from beleg`;
    const t = await token(["uebersicht:lesen"]);
    for (const query of [
      "limit=501",
      "limit=100000",
      "limit=-1",
      "limit=1.5",
      "limit=1e9",
      "limit=Infinity",
      "limit=NaN",
      "limit=",
      "offset=-1",
      "offset=1.5",
      "offset=1e400",
      "offset=-Infinity",
      "limit=500&bis=2020-01-01",
      "limit[]=1000",
      "__proto__=1",
      "constructor=1",
    ]) {
      const antwort = await anfrage(`/offene-posten?${query}`, mit(t));
      if (antwort.status === 200) {
        const posten = JSON.parse(antwort.text) as { payables: { data: unknown[] } };
        expect(posten.payables.data.length, query).toBeLessThanOrEqual(500);
      } else expect(antwort.status, query).toBe(400);
      expect(antwort.status, query).not.toBe(500);
    }
    // Doppelt gesendet zählt der erste Wert, nicht ein späterer größerer
    const doppelt = JSON.parse((await anfrage("/offene-posten?limit=2&limit=100000", mit(t))).text) as {
      limit: number;
      payables: { data: unknown[]; total: number };
    };
    expect(doppelt.limit).toBe(2);
    expect(doppelt.payables.data.length).toBe(2);
    expect(doppelt.payables.total).toBe(520);
    // Weit hinter dem Ende: leer, kein Fehler
    const hinten = await anfrage("/offene-posten?offset=9007199254740991&limit=500", mit(t));
    expect([200, 400]).toContain(hinten.status);
    if (hinten.status === 200) expect((JSON.parse(hinten.text) as { payables: { data: unknown[] } }).payables.data).toEqual([]);
  }, 60_000);

  it("ändert beim Lesen nichts und lässt sich nicht zum Schreiben bringen", async () => {
    await offeneRechnung();
    const t = await token(["uebersicht:lesen"]);
    const stand = async () =>
      (
        await sql<{ audit: number; journal: number; rechnungen: number; belege: number; voranmeldungen: number; firma: string }[]>`select
          (select count(*)::int from audit_log) as audit,
          (select count(*)::int from journal_entries) as journal,
          (select count(*)::int from invoices) as rechnungen,
          (select count(*)::int from documents) as belege,
          (select count(*)::int from vat_returns) as voranmeldungen,
          (select md5(row_to_json(c)::text) from company c) as firma`
      )[0]!;
    const vorher = await stand();
    for (const path of PFADE) {
      expect((await anfrage(path, mit(t))).status).toBe(200);
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const antwort = await anfrage(path, { method, ...mit(t, { "Content-Type": "application/json" }), ...(method === "DELETE" ? {} : { body: "{}" }) });
        expect(antwort.status, `${method} ${path}`).toBe(405);
      }
    }
    expect(await stand()).toEqual(vorher);
  });

  it("zählt Aufrufe der neuen Endpunkte auf die Rate des Tokens", async () => {
    const t = await token(["uebersicht:lesen"]);
    let begrenzt = false;
    for (let i = 0; i < 400 && !begrenzt; i++) begrenzt = (await anfrage("/offene-posten?limit=1", mit(t))).status === 429;
    expect(begrenzt).toBe(true);
  }, 120_000);
});
