import { buildEInvoice } from "@haben/dokumente";
import { sampleDocument } from "@haben/dokumente/samples";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/*
 * Ausgangsrechnungen und Stornos aus einem Fremdsystem über die REST-API einliefern (#297, #104): Die Datei wartet wie eine
 * aus dem Postfach auf der Seite Rechnungen unter „Zu übernehmen“; die API bucht nichts. Rechnung 2026-034 und Storno 2026-035
 * kommen als ZUGFeRD aus samples.ts, die übrigen PDFs sind erfunden.
 */

/** Kleinste Datei, die Haben als PDF erkennt; der Marker macht jede Datei einzigartig (anderer SHA-256) */
const pdf = (marker: string) => new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF\n`);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, 3, 4]);

describe.skipIf(!testDatabaseUrl)("REST-API /api/v1/rechnungen/extern (Postgres)", () => {
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let mcpServer: typeof import("../mcp/server.ts");
  let belege: typeof import("../belege/index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let rechnungPdf: Uint8Array<ArrayBuffer>;
  let stornoPdf: Uint8Array<ArrayBuffer>;
  let korrekturPdf: Uint8Array<ArrayBuffer>;
  let contactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber')`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    mcpServer = await import("../mcp/server.ts");
    belege = await import("../belege/index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    rechnungPdf = new Uint8Array((await buildEInvoice(sampleDocument())).pdf);
    const stornoDoc = { ...sampleDocument({ kind: "storno" }), corrects: { number: "2026-034", issueDate: "2026-10-02" } };
    stornoPdf = new Uint8Array((await buildEInvoice(stornoDoc)).pdf);
    // Teilgutschrift über 100,00 € netto zu 2026-034 (#3108)
    const teil = [{ description: "Teilretoure", quantity: 1000, unit: "Psch." as const, unitPrice: 10_000, taxRate: 1900 as const }];
    korrekturPdf = new Uint8Array(
      (await buildEInvoice({ ...sampleDocument({ kind: "korrektur", number: "2026-036", lines: teil }), corrects: stornoDoc.corrects })).pdf,
    );
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    mcpServer.resetRateLimitForTests();
    await leeren(sql)`truncate mcp_calls, mcp_tokens, inbox_outgoing, write_offs, allocations, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, cost_centers, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen,
                                   payment_term_days, skonto)
      values (1, 'Erika Mustermann', 'Lindenstraße 12', '10969', 'Berlin', 'rechnung@mustermann.example', '+49 30 1234567', '13/345/67890',
              'DE123456789', 'BE', 'DE89370400440532013000', 'soll', 'SKR03', 14, '[]'::jsonb)`;
    ({ id: contactId } = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Musterkunde GmbH",
      strasse: "Marktplatz 3",
      plz: "93047",
      ort: "Regensburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    }));
  });

  type Scope = import("../mcp/index.ts").TokenScope;
  type Json = Record<string, unknown> & { error?: { code: string; message: string; issues?: { path: string; message: string }[] } };

  async function token(scopes: Scope[], name = "Webshop") {
    await mcp.setMcpEnabled(actor, true);
    return (await mcp.createMcpToken({ name, days: 30, scopes }, new Date(), actor)).token;
  }

  async function send(tokenValue: string | null, method: string, path: string, body?: BodyInit) {
    const response = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1${path}`, {
        method,
        headers: tokenValue ? { Authorization: `Bearer ${tokenValue}` } : {},
        body,
      }),
    );
    const text = await response.text();
    return { status: response.status, headers: response.headers, json: text ? (JSON.parse(text) as Json) : null };
  }

  /** Wie mit curl -F datei=@rechnung.pdf -F angaben='{…}' */
  function einliefern(tokenValue: string, file: Uint8Array<ArrayBuffer>, fields: Record<string, string> = {}, filename = "Rechnung.pdf", feld = "datei") {
    const form = new FormData();
    form.append(feld, new File([file], filename));
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    return send(tokenValue, "POST", "/rechnungen/extern", form);
  }

  const angaben = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      number: "SHOP-1001",
      issueDate: "2026-09-25",
      dueDate: "2026-10-09",
      contactId,
      taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }],
      ...over,
    });

  const offene = async () => (await sql`select count(*)::int as n from inbox_outgoing where status = 'offen'`)[0]!.n as number;
  const buchungen = async () => (await sql`select count(*)::int as n from journal_entries`)[0]!.n as number;

  it("ohne Token 401; nur rechnungen:extern liefert ein und liest den Stand, andere Rechte reichen nicht", async () => {
    expect((await einliefern("hb_falsch", pdf("a"))).status).toBe(401);
    for (const scopes of [["rechnungen:entwuerfe"], ["rechnungen:lesen"], ["belege:anlegen"]] as Scope[][]) {
      const t = await token(scopes);
      const forbidden = await einliefern(t, pdf("a"));
      expect(forbidden.status).toBe(403);
      expect(forbidden.json!.error!.message).toContain("rechnungen:extern");
    }
    expect(await offene()).toBe(0);
    const t = await token(["rechnungen:extern"]);
    const created = await einliefern(t, pdf("a"));
    expect(created.status).toBe(201);
    expect((await send(t, "GET", `/rechnungen/extern/${created.json!.id as string}`)).status).toBe(200);
  });

  it("legt das PDF zum Übernehmen ab, mit dem Token als Quelle und Akteur, und bucht nichts", async () => {
    const t = await token(["rechnungen:extern"], "Webshop");
    const created = await einliefern(t, pdf("b"), { angaben: angaben() }, "Rechnung-SHOP-1001.pdf");
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      status: "offen",
      art: "unbekannt",
      filename: "Rechnung-SHOP-1001.pdf",
      invoiceId: null,
      storniert: null,
      url: "http://localhost:3000/rechnungen",
    });
    // Die erfundene Datei hat keine lesbare E-Rechnung: Die Angaben stehen im Formular, der Nutzer prüft sie
    expect(created.json!.hinweise).toEqual([expect.stringMatching(/E-Rechnung.*; die Angaben sind vorbelegt, bitte prüfen\.$/)]);
    expect(created.headers.get("location")).toBe(`/api/v1/rechnungen/extern/${created.json!.id as string}`);

    const [row] = await sql`select herkunft, sender, subject, status, angaben from inbox_outgoing where id = ${created.json!.id as string}`;
    expect(row).toMatchObject({ herkunft: "api", sender: "Webshop", subject: "", status: "offen" });
    expect(row!.angaben).toMatchObject({ number: "SHOP-1001", contactId });
    expect(await buchungen()).toBe(0);
    expect((await sql`select count(*)::int as n from invoices`)[0]!.n).toBe(0);

    const [audit] = await sql`select actor from audit_log where table_name = 'inbox_outgoing' and action = 'INSERT' order by seq desc limit 1`;
    expect(audit!.actor).toMatch(/^api:[0-9a-f-]{36}:Webshop$/);
  });

  it("dieselbe Datei ein zweites Mal liefert den vorhandenen Eintrag mit 200, auch die Datei im Feld file", async () => {
    const t = await token(["rechnungen:extern"]);
    const first = await einliefern(t, pdf("c"));
    const second = await einliefern(t, pdf("c"), {}, "anders.pdf", "file");
    expect(second.status).toBe(200);
    expect(second.json!.id).toBe(first.json!.id);
    expect(second.json!.filename).toBe("Rechnung.pdf");
    expect(await offene()).toBe(1);
  });

  it("eine in Haben hochgeladene Datei (#4170) liefert mit 200 den wartenden Eintrag mit herkunft upload", async () => {
    const t = await token(["rechnungen:extern"]);
    const [hochgeladen] = await belege.hochladenAusgang(actor, [new File([pdf("upload")], "hochgeladen.pdf")]);
    expect(hochgeladen).toMatchObject({ stand: "neu" });
    const known = await einliefern(t, pdf("upload"));
    expect(known.status).toBe(200);
    expect(known.json).toMatchObject({ status: "offen", herkunft: "upload", filename: "hochgeladen.pdf" });
    expect(await offene()).toBe(1);
  });

  it("lehnt ab: kein PDF 415, leere Datei und keine Datei 400, ungültige Angaben 400 mit Feld", async () => {
    const t = await token(["rechnungen:extern"]);
    expect((await einliefern(t, jpeg, {}, "foto.jpg")).status).toBe(415);
    expect((await einliefern(t, new Uint8Array(0))).status).toBe(400);
    const ohne = new FormData();
    ohne.append("angaben", angaben());
    expect((await send(t, "POST", "/rechnungen/extern", ohne)).status).toBe(400);

    const kaputt = await einliefern(t, pdf("d"), { angaben: "{kein json" });
    expect(kaputt.status).toBe(400);
    expect(kaputt.json!.error!.issues).toEqual([{ path: "angaben", message: expect.stringContaining("JSON") }]);

    const falsch = await einliefern(t, pdf("d"), { angaben: angaben({ issueDate: "25.09.2026", taxes: [{ rate: 1600, net: 1, tax: 0 }], unbekannt: 1 }) });
    expect(falsch.status).toBe(400);
    const pfade = falsch.json!.error!.issues!.map((i) => i.path);
    expect(pfade).toEqual(expect.arrayContaining(["angaben.issueDate", "angaben.taxes.0.rate"]));
    expect(await offene()).toBe(0);
  });

  it("erkennt eine E-Rechnung als Rechnung; abweichende Angaben stehen als Hinweis, es gilt die E-Rechnung", async () => {
    const t = await token(["rechnungen:extern"]);
    const created = await einliefern(t, rechnungPdf, { angaben: angaben({ number: "2026-999" }) }, "2026-034.pdf");
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ art: "rechnung", storniert: null });
    expect(created.json!.hinweise).toEqual(expect.arrayContaining([expect.stringMatching(/Nummer 2026-999.*E-Rechnung 2026-034/)]));
  });

  it("Storno über denselben Endpunkt: erkannt mit der stornierten Rechnung, ohne sie mit Hinweis, mit Angaben 422", async () => {
    const t = await token(["rechnungen:extern"]);
    const ohneRechnung = await einliefern(t, stornoPdf, {}, "2026-035.pdf");
    expect(ohneRechnung.status).toBe(201);
    expect(ohneRechnung.json).toMatchObject({ art: "storno", storniert: null });
    expect(ohneRechnung.json!.hinweise).toEqual([expect.stringContaining("2026-034")]);

    // Die Rechnung ist übernommen: Jetzt nennt der Stand die stornierte Rechnung
    const datei = { bytes: rechnungPdf, filename: "2026-034.pdf", mimeType: "application/pdf" };
    const proposal = await rechnungen.foreignInvoiceProposal(datei);
    const { id: invoiceId } = await rechnungen.adoptForeignInvoiceFile(actor, { ...proposal, contactId }, datei, kleinunternehmerStand);
    const stand = await send(t, "GET", `/rechnungen/extern/${ohneRechnung.json!.id as string}`);
    expect(stand.json).toMatchObject({ art: "storno", storniert: { id: invoiceId, number: "2026-034" }, hinweise: [] });
    // Dasselbe Storno noch einmal, auch mit Angaben: der vorhandene Eintrag, keine 422
    const nochmal = await einliefern(t, stornoPdf, { angaben: angaben() }, "2026-035.pdf");
    expect(nochmal).toMatchObject({ status: 200, json: { id: ohneRechnung.json!.id, art: "storno" } });

    // Übernommen: Der Stand nennt das Storno als Rechnung und die stornierte Rechnung
    const eintrag = ohneRechnung.json!.id as string;
    const { id: stornoId } = await rechnungen.adoptForeignCancellationFile(
      actor,
      { invoiceId, number: "2026-035", issueDate: (await rechnungen.foreignInvoiceProposal({ ...datei, bytes: stornoPdf })).issueDate },
      { bytes: stornoPdf, filename: "2026-035.pdf", mimeType: "application/pdf" },
      (tx, id) => belege.markOutgoingAdopted(actor, eintrag, id, tx),
    );
    expect((await send(t, "GET", `/rechnungen/extern/${eintrag}`)).json).toMatchObject({
      status: "uebernommen",
      art: "storno",
      invoiceId: stornoId,
      storniert: { id: invoiceId, number: "2026-034" },
      korrigiert: null,
      hinweise: [],
    });

    await sql`delete from inbox_outgoing`;
    const mitAngaben = await einliefern(t, stornoPdf, { angaben: angaben() }, "2026-035.pdf");
    expect(mitAngaben.status).toBe(422);
    expect(mitAngaben.json!.error!.message).toMatch(/Storno.*E-Rechnung/);
    expect(await offene()).toBe(0);
  }, 30_000);

  it("Korrektur über denselben Endpunkt (#3108): art korrektur mit der korrigierten Rechnung, übernommen mit invoiceId, mit Angaben 422", async () => {
    const t = await token(["rechnungen:extern"]);
    const datei = { bytes: rechnungPdf, filename: "2026-034.pdf", mimeType: "application/pdf" };
    const proposal = await rechnungen.foreignInvoiceProposal(datei);
    const { id: invoiceId } = await rechnungen.adoptForeignInvoiceFile(actor, { ...proposal, contactId }, datei, kleinunternehmerStand);

    // Die Rechnung mit Leistungszeitraum hat bei Soll eine eigene Steuerumbuchung.
    // Das Einliefern der Korrektur allein darf noch nichts buchen.
    const vorher = await buchungen();
    expect(vorher).toBe(2);
    const eingeliefert = await einliefern(t, korrekturPdf, {}, "2026-036.pdf");
    expect(eingeliefert.status).toBe(201);
    expect(eingeliefert.json).toMatchObject({ art: "korrektur", storniert: null, korrigiert: { id: invoiceId, number: "2026-034" }, hinweise: [] });
    expect(await buchungen()).toBe(vorher);

    const eintrag = eingeliefert.json!.id as string;
    const { id: korrekturId } = await rechnungen.adoptForeignCorrectionFile(
      actor,
      { invoiceId, number: "2026-036", issueDate: "2026-10-02" },
      { bytes: korrekturPdf, filename: "2026-036.pdf", mimeType: "application/pdf" },
      (tx, id) => belege.markOutgoingAdopted(actor, eintrag, id, tx),
    );
    expect((await send(t, "GET", `/rechnungen/extern/${eintrag}`)).json).toMatchObject({
      status: "uebernommen",
      art: "korrektur",
      invoiceId: korrekturId,
      storniert: null,
      korrigiert: { id: invoiceId, number: "2026-034" },
    });

    await sql`delete from inbox_outgoing`;
    const mitAngaben = await einliefern(t, korrekturPdf, { angaben: angaben() }, "2026-036.pdf");
    expect(mitAngaben.status).toBe(422);
    expect(mitAngaben.json!.error!.message).toMatch(/Eine Korrektur übernimmt Haben nur aus der E-Rechnung/);
    expect(await offene()).toBe(0);
  }, 30_000);

  it("liest den Stand: offen, übernommen mit der Rechnung, verworfen; unbekannt 404", async () => {
    const t = await token(["rechnungen:extern"]);
    const a = (await einliefern(t, pdf("e"), { angaben: angaben() })).json!.id as string;
    const b = (await einliefern(t, pdf("f"))).json!.id as string;

    const { id: invoiceId } = await rechnungen.adoptForeignInvoice(
      actor,
      JSON.parse(angaben()) as Parameters<typeof rechnungen.adoptForeignInvoice>[1],
      pdf("e"),
      kleinunternehmerStand,
      null,
      (tx, id) => belege.markOutgoingAdopted(actor, a, id, tx),
    );
    await belege.discardOutgoing(actor, b);

    expect((await send(t, "GET", `/rechnungen/extern/${a}`)).json).toMatchObject({
      status: "uebernommen",
      art: "rechnung",
      invoiceId,
      url: `http://localhost:3000/rechnungen/${invoiceId}`,
    });
    expect((await send(t, "GET", `/rechnungen/extern/${b}`)).json).toMatchObject({ status: "verworfen", invoiceId: null });
    // Eine schon verworfene Datei bleibt verworfen: Haben legt sie nicht noch einmal ab
    const wieder = await einliefern(t, pdf("f"));
    expect(wieder).toMatchObject({ status: 200, json: { id: b, status: "verworfen" } });
    expect((await send(t, "GET", "/rechnungen/extern/00000000-0000-4000-8000-000000000000")).status).toBe(404);
  }, 30_000);

  it("Nummer mit Schrägstrich in angaben (#3491): wird abgelegt, übernommen und über GET /rechnungen mit ihrer Nummer gelesen; Steuerzeichen ergeben 400", async () => {
    const t = await token(["rechnungen:extern", "rechnungen:lesen"]);
    const created = await einliefern(t, pdf("s"), { angaben: angaben({ number: "RE-2026/0042" }) });
    expect(created.status).toBe(201);
    const [row] = await sql`select angaben from inbox_outgoing where id = ${created.json!.id as string}`;
    const vorschlag = await rechnungen.foreignInvoiceProposal({ bytes: pdf("s"), filename: "Rechnung.pdf", mimeType: "application/pdf" }, row!.angaben);
    expect(vorschlag).toMatchObject({ number: "RE-2026/0042" });
    const { id } = await rechnungen.adoptForeignInvoice(actor, { ...vorschlag, contactId }, pdf("s"), kleinunternehmerStand);
    expect((await send(t, "GET", `/rechnungen/${id}`)).json).toMatchObject({ number: "RE-2026/0042" });
    expect((await einliefern(t, pdf("t"), { angaben: angaben({ number: `RE\u0000-1` }) })).status).toBe(400);
  }, 30_000);

  it("Bestellnummer, Auftragsnummer und Verwendungszweck: aus den Angaben übernommen, über GET /rechnungen lesbar (#2554)", async () => {
    const referenzen = { buyerOrderReference: "PO-77812", sellerOrderReference: "AU-1001", paymentReference: "Kd 4711 Best SHOP-1001" };
    const t = await token(["rechnungen:extern", "rechnungen:lesen"]);
    const created = await einliefern(t, pdf("r"), { angaben: angaben(referenzen) });
    expect(created.status).toBe(201);
    const [row] = await sql`select angaben from inbox_outgoing where id = ${created.json!.id as string}`;
    const vorschlag = await rechnungen.foreignInvoiceProposal({ bytes: pdf("r"), filename: "Rechnung.pdf", mimeType: "application/pdf" }, row!.angaben);
    expect(vorschlag).toMatchObject(referenzen);

    const { id } = await rechnungen.adoptForeignInvoice(actor, { ...vorschlag, contactId }, pdf("r"), kleinunternehmerStand);
    expect((await send(t, "GET", `/rechnungen/${id}`)).json).toMatchObject({ number: "SHOP-1001", ...referenzen });
    const liste = (await send(t, "GET", "/rechnungen")).json as { data: Record<string, unknown>[] };
    expect(liste.data.find((i) => i.id === id)).toMatchObject({ paymentReference: "Kd 4711 Best SHOP-1001" });
    expect(await buchungen()).toBe(1);
  }, 30_000);

  it("Verwendungszweck mit E-Rechnung: es gilt die Datei, eine abweichende Angabe steht als Hinweis (#2554)", async () => {
    const t = await token(["rechnungen:extern"]);
    const created = await einliefern(t, rechnungPdf, { angaben: angaben({ number: "2026-034", paymentReference: "Kd 4711 Best SHOP-1001" }) }, "2026-034.pdf");
    expect(created.json!.hinweise).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Die REST-API nennt Verwendungszweck „Kd 4711 Best SHOP-1001“, die E-Rechnung „2026-034“/)]),
    );
  });

  it("E-Rechnung ohne Fälligkeit (BT-9): die Fälligkeit aus den Angaben gilt ohne Hinweis, mit BT-9 die der Datei mit Hinweis", async () => {
    // Im Shop schon bezahlt (PayPal): die E-Rechnung nennt dann keine Fälligkeit (BT-9), nur den Zahlungsweg
    const ohneBt9 = new Uint8Array((await buildEInvoice({ ...sampleDocument(), paidPayment: { paidVia: "PayPal", paidOn: "2026-10-01" } })).pdf);
    const datei = { filename: "2026-034.pdf", mimeType: "application/pdf" };
    const ohne = await rechnungen.foreignInvoiceProposal({ ...datei, bytes: ohneBt9 }, { dueDate: "2026-10-30" });
    expect(ohne).toMatchObject({ from: "zugferd", dueDate: "2026-10-30", warnings: [] });
    const mit = await rechnungen.foreignInvoiceProposal({ ...datei, bytes: rechnungPdf }, { dueDate: "2026-10-30" });
    expect(mit.dueDate).toBe("2026-10-16");
    expect(mit.warnings).toEqual([expect.stringMatching(/Fälligkeit 30\.10\.2026, die E-Rechnung 16\.10\.2026/)]);
  });

  it("doppelter Steuersatz in angaben ergibt 400, wie die Doku sagt (jeden Satz einmal)", async () => {
    const t = await token(["rechnungen:extern"]);
    const doppelt = await einliefern(t, pdf("r1"), {
      angaben: angaben({
        taxes: [
          { rate: 1900, net: 200_000, tax: 38_000 },
          { rate: 1900, net: 200_000, tax: 38_000 },
        ],
      }),
    });
    expect(doppelt.status).toBe(400);
    expect(await offene()).toBe(0);
  });

  it("kost1 und kost2 in angaben (#3806): 201 mit Kennung, ein leeres Feld gilt wie keins", async () => {
    const t = await token(["rechnungen:extern"]);
    const kst = await import("../kostenstellen/index.ts");
    const kost1Id = await kst.createCostCenter(actor, { dimension: "kost1", code: "PV_1", name: "Photovoltaik" });
    const created = await einliefern(t, pdf("k1"), { angaben: angaben({ kost1: "PV_1", kost2: "" }) });
    expect(created.status).toBe(201);
    const [row] = await sql`select angaben from inbox_outgoing where id = ${created.json!.id as string}`;
    const vorschlag = await rechnungen.foreignInvoiceProposal({ bytes: pdf("k1"), filename: "Rechnung.pdf", mimeType: "application/pdf" }, row!.angaben);
    expect(vorschlag).toMatchObject({ kost1Id, kost2Id: null });

    // Dieselbe Datei noch einmal: der vorhandene Eintrag, auch wenn die Kennung inzwischen archiviert ist
    await kst.setCostCenterArchived(actor, kost1Id, true);
    const nochmal = await einliefern(t, pdf("k1"), { angaben: angaben({ kost1: "PV_1" }) });
    expect(nochmal).toMatchObject({ status: 200, json: { id: created.json!.id } });
  });

  it("unbekannte und archivierte Kostenstelle in angaben ergibt 422 mit Feld, nichts wird abgelegt (#3806)", async () => {
    const t = await token(["rechnungen:extern"]);
    const kst = await import("../kostenstellen/index.ts");
    const id = await kst.createCostCenter(actor, { dimension: "kost1", code: "ALT", name: "Alt" });
    await kst.setCostCenterArchived(actor, id, true);
    for (const [kost1, grund] of [
      ["NEU", "gibt es nicht"],
      ["ALT", "ist archiviert"],
    ] as const) {
      const abgelehnt = await einliefern(t, pdf("k2"), { angaben: angaben({ kost1 }) });
      expect(abgelehnt.status).toBe(422);
      expect(abgelehnt.json!.error!.issues).toEqual([{ path: "angaben.kost1", message: `Die Kostenstelle KOST1 „${kost1}“ ${grund}.` }]);
    }
    expect(await offene()).toBe(0);
  });

  it("unbekannter Kunde in angaben ergibt 422 wie bei Entwürfen, nichts wird abgelegt", async () => {
    const t = await token(["rechnungen:extern"]);
    const unbekannt = await einliefern(t, pdf("r2"), { angaben: angaben({ contactId: crypto.randomUUID() }) });
    expect(unbekannt.status).toBe(422);
    expect(unbekannt.json!.error!.message).toMatch(/Kontakt nicht gefunden/);
    expect(await offene()).toBe(0);
  });
});
