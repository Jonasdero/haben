import { writeFile } from "node:fs/promises";
import { PdfError } from "@speicherstadt/pdf";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pdfLeser, schliessePdfLeser } from "../../pdf-leser.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { scanPdf, textPdf } from "../belege/test-text-pdf.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, writeFile: vi.fn(fs.writeFile) };
});

/** Textebene der PDFs in `file_texts` (#2160, #3384): beim Hochladen und im Nachlauf, neben anderen Herkünften */
describe.skipIf(!testDatabaseUrl)("Textebene der PDFs (Postgres)", () => {
  let sql: postgres.Sql;
  let textebene: typeof import("./textebene.ts");
  let belege: typeof import("../belege/index.ts");
  let storage: typeof import("../../storage.ts");

  const text = (wort: string) => `${wort}: Wartung der Heizungsanlage im Objekt Nordflügel laut Auftrag vom Oktober.`;
  const gelesen = (inhalt: string | null) => async () => ({ text: inhalt, gekuerzt: false });

  beforeAll(async () => {
    sql = await setupTestDb();
    textebene = await import("./textebene.ts");
    belege = await import("../belege/index.ts");
    storage = await import("../../storage.ts");
  }, 30_000);

  afterAll(async () => {
    schliessePdfLeser();
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate file_texts, invoice_lines, invoices, document_splits, document_amounts, documents, lexoffice_voucher_files, lexoffice_vouchers,
      legacy_order_files, legacy_order_documents, lexoffice_imports, audit_log, audit_chain, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  /** Beleg mit Datei im Speicher, ohne Auslesung */
  async function beleg(pdf: Uint8Array, mimeType = "application/pdf") {
    const sha256 = await storage.storeFile(pdf);
    const [row] =
      await sql`insert into documents (supplier_name, filename, mime_type, size, sha256) values ('', 'beleg.pdf', ${mimeType}, ${pdf.byteLength}, ${sha256}) returning id`;
    return row!.id as string;
  }
  const eintraege = () => sql`select document_id, source, text, truncated from file_texts order by text nulls last`;

  it("holt Fremdrechnungen aus dem Speicher und aus der alten PDF-Spalte genau einmal nach", async () => {
    const { invoiceIdsByText } = await import("../rechnungen/index.ts");
    const alt = textPdf([text("Altbestand")]);
    const neu = await storage.storeFile(textPdf([text("Dateispeicher")]));
    const [bestand, datei, eigene] = await sql`insert into invoices (issue_date, due_date, pdf, pdf_sha256)
      values ('2025-01-10', '2025-01-24', ${alt}, ${storage.sha256Of(alt)}),
             ('2026-01-10', '2026-01-24', null, ${neu}),
             ('2026-02-10', '2026-02-24', null, ${neu}) returning id`;
    // Bei eigenen Rechnungen aus der REST-API ist die externe ID eine Bestellnummer, auch wenn die Plattform „fremdsystem“ heißt.
    await sql`update invoices set status = 'final', number = id::text, locked_at = now(), external_source = 'fremdsystem',
      external_id = case when id = ${eigene!.id} then 'BEST-123' else id::text end`;

    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 2, ohneDatei: 0, lesefehler: false });
    expect(await invoiceIdsByText("nord altbes", { includeDrafts: false })).toEqual([bestand!.id]);
    expect(await invoiceIdsByText("Dateispeicher", { includeDrafts: true })).toEqual([datei!.id]);
    expect(await sql`select distinct actor from audit_log where table_name = 'file_texts'`).toEqual([{ actor: "system:textebene" }]);
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 0, ohneDatei: 0, lesefehler: false });
  });

  it("liest ohne Kopie im Temp-Verzeichnis", async () => {
    await beleg(textPdf([text("Erster")]));
    await beleg(textPdf([text("Zweiter")]));
    vi.mocked(writeFile).mockClear();
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 2, ohneDatei: 0, lesefehler: false });
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("liest eine ältere Fremdrechnung, wenn die neueste am Leser scheitert, und das Umzugsarchiv erst danach", async () => {
    const { invoiceIdsByText } = await import("../rechnungen/index.ts");
    const aelter = await storage.storeFile(textPdf([text("Aeltere")]));
    const neuer = await storage.storeFile(textPdf([text("Neueste")]));
    const [alt, neu] = await sql`insert into invoices (issue_date, due_date, pdf_sha256, created_at)
      values ('2026-01-10', '2026-01-24', ${aelter}, '2026-01-10'),
             ('2026-01-11', '2026-01-25', ${neuer}, '2026-01-11') returning id`;
    await sql`update invoices set status = 'final', number = id::text, locked_at = now(), external_source = 'fremdsystem', external_id = id::text`;

    // Auch ein abgebrochener Leseversuch zählt zum Stapel. Das Archiv bleibt für den zweiten Lauf.
    await umzug([{ pdf: textPdf([text("Archiv")]), ziel: "beleg" }]);
    const lesen = vi.spyOn(pdfLeser().leser, "pageText").mockRejectedValueOnce(new PdfError("crashed"));
    try {
      expect(await textebene.runDueTextebene(undefined, { jeLauf: 2, dauerMs: 60_000 })).toEqual({ ausgelesen: 1, ohneDatei: 0, lesefehler: true });
    } finally {
      lesen.mockRestore();
    }
    expect(await invoiceIdsByText("Aeltere", { includeDrafts: false })).toEqual([alt!.id]);
    expect(await sql`select invoice_id from file_texts`).toEqual([{ invoice_id: alt!.id }]);
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 2, ohneDatei: 0, lesefehler: false });
    expect(await invoiceIdsByText("Neueste", { includeDrafts: false })).toEqual([neu!.id]);
  });

  it("holt ein vorübergehend fehlendes Original nach und liest andere Fremdrechnungen sofort", async () => {
    const original = textPdf([text("Fehlendes Original")]);
    const sha = storage.sha256Of(original);
    const gespeichert = await storage.storeFile(textPdf([text("Vorhanden")]));
    await sql`insert into invoices (issue_date, due_date, pdf_sha256, created_at)
      values ('2026-01-10', '2026-01-24', ${gespeichert}, '2026-01-10'),
             ('2026-01-11', '2026-01-25', ${sha}, '2026-01-11')`;
    await sql`update invoices set status = 'final', number = id::text, locked_at = now(), external_source = 'fremdsystem', external_id = id::text`;

    expect(await textebene.runDueTextebene(gelesen(text("Vorhanden")))).toEqual({ ausgelesen: 1, ohneDatei: 1, lesefehler: false });
    await storage.storeFile(original);
    expect(await textebene.runDueTextebene(gelesen(text("Fehlendes Original")))).toEqual({ ausgelesen: 1, ohneDatei: 0, lesefehler: false });
  });

  it("durchsucht direkt zugeordneten PDF-Text nur bei festgeschriebenen Fremdrechnungen", async () => {
    const { invoiceIdsByText } = await import("../rechnungen/index.ts");
    const { runCommandPaletteSearch } = await import("../../functions/search-query.ts");
    const [entwurf, eigene] = await sql`insert into invoices (issue_date, due_date)
      values ('2026-01-10', '2026-01-24'), ('2026-01-11', '2026-01-25') returning id`;
    await sql`update invoices set external_source = 'fremdsystem', external_id = 'EXT-2026' where id = ${entwurf!.id}`;
    await sql`update invoices set status = 'final', number = 'RE-2026', locked_at = now() where id = ${eigene!.id}`;
    await sql`insert into file_texts (invoice_id, source, text)
      values (${entwurf!.id}, 'pdf-textebene', 'Abnahmeprotokoll West'), (${eigene!.id}, 'pdf-textebene', 'Abnahmeprotokoll Ost')`;

    expect(await invoiceIdsByText("Abnahmeprotokoll", { includeDrafts: true })).toEqual([]);
    expect((await runCommandPaletteSearch("Abnahmeprotokoll", "inhaber")).invoices.hits).toEqual([]);
  });

  it("löscht Text mit der Rechnung und lässt keine zweite Quelle oder verwaiste Texte zu", async () => {
    const [entwurf] = await sql`insert into invoices (issue_date, due_date) values ('2026-01-10', '2026-01-24') returning id`;
    const id = entwurf!.id;
    const belegId = await beleg(textPdf([""]));
    await expect(sql`insert into file_texts (invoice_id, document_id, source) values (${id}, ${belegId}, 'pdf-textebene')`).rejects.toThrow(
      /file_texts_eine_quelle/,
    );
    await sql`insert into file_texts (invoice_id, source, text) values (${id}, 'pdf-textebene', 'Testtext')`;
    await sql`delete from invoices where id = ${id}`;
    expect(await sql`select id from file_texts where invoice_id = ${id}`).toEqual([]);
    await expect(sql`insert into file_texts (invoice_id, source) values (${id}, 'pdf-textebene')`).rejects.toThrow(/file_texts_invoice_id_invoices_id_fk/);
  });

  it("liest die Textebene beim Hochladen aus, mit Akteur im Audit-Log", async () => {
    const { id } = await belege.uploadDocument("test-user", { bytes: textPdf([text("Hausmeisterdienst Lindenhof")]), filename: "hausmeister.pdf" });
    expect(await eintraege()).toEqual([{ document_id: id, source: "pdf-textebene", text: text("Hausmeisterdienst Lindenhof"), truncated: false }]);
    const [audit] = await sql`select actor, action from audit_log where table_name = 'file_texts'`;
    expect(audit).toEqual({ actor: "system:textebene", action: "INSERT" });
  });

  it("spart den Textebene-Lauf beim PDF-Upload, wenn ein nicht-leerer OCR-Text mitgespeichert wurde", async () => {
    const aufgaben: Promise<void>[] = [];
    const hintergrund = vi.fn((arbeit: Promise<void>) => {
      aufgaben.push(arbeit);
    });
    const { id: mitOcr } = await belege.uploadDocument(
      "test-user",
      { bytes: scanPdf(), filename: "scan.pdf" },
      { ocrText: "Rechnung 4711 vom 01.10.2026", background: hintergrund },
    );
    await Promise.all(aufgaben);
    expect(hintergrund).not.toHaveBeenCalled();
    expect(await eintraege()).toEqual([{ document_id: mitOcr, source: "api-ocr", text: "Rechnung 4711 vom 01.10.2026", truncated: false }]);

    // Ein rein leerer OCR-Text wird nicht gespeichert: die Textebene läuft trotzdem
    const leerAufgaben: Promise<void>[] = [];
    const leerHintergrund = vi.fn((arbeit: Promise<void>) => {
      leerAufgaben.push(arbeit);
    });
    const { id: leerOcr } = await belege.uploadDocument(
      "test-user",
      { bytes: textPdf([text("Lindenhof")]), filename: "leer.pdf" },
      { ocrText: " \n\0 ", background: leerHintergrund },
    );
    await Promise.all(leerAufgaben);
    expect(leerHintergrund).toHaveBeenCalledTimes(1);
    expect(await eintraege()).toEqual(
      expect.arrayContaining([
        { document_id: mitOcr, source: "api-ocr", text: "Rechnung 4711 vom 01.10.2026", truncated: false },
        { document_id: leerOcr, source: "pdf-textebene", text: text("Lindenhof"), truncated: false },
      ]),
    );
  });

  it("holt den Suchtext nach einem Leserausfall beim Upload nach", async () => {
    const lesen = vi.spyOn(pdfLeser().leser, "pageText").mockRejectedValueOnce(new PdfError("crashed"));
    try {
      const bytes = textPdf([text("Erster"), "Pumpensteuerung"]);
      const { id } = await belege.uploadDocument("test-user", { bytes, filename: "wartung.pdf" });
      expect(await eintraege()).toEqual([]);
      await textebene.runDueTextebene();
      expect(await eintraege()).toEqual([{ document_id: id, source: "pdf-textebene", text: `${text("Erster")} Pumpensteuerung`, truncated: false }]);
    } finally {
      lesen.mockRestore();
    }
  });

  it("füllt im Nachlauf vorhandene PDF-Belege, ein Scan bekommt einen Eintrag ohne Text, ein Foto keinen", async () => {
    const mitText = await beleg(textPdf([text("Erster")]));
    const scan = await beleg(scanPdf());
    await beleg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), "image/jpeg");

    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 2, ohneDatei: 0, lesefehler: false });
    expect(await eintraege()).toEqual([
      { document_id: mitText, source: "pdf-textebene", text: text("Erster"), truncated: false },
      { document_id: scan, source: "pdf-textebene", text: null, truncated: false },
    ]);

    // Wiederholbar: Was einen Eintrag hat, auch ohne Text, kommt nicht wieder dran
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 0, ohneDatei: 0, lesefehler: false });
    expect(await eintraege()).toHaveLength(2);
  });

  it("macht je Lauf höchstens einen Stapel und den Rest im nächsten", async () => {
    for (const wort of ["Eins", "Zwei", "Drei"]) await beleg(textPdf([text(wort)]));
    expect(await textebene.runDueTextebene(undefined, { jeLauf: 2, dauerMs: 60_000 })).toMatchObject({ ausgelesen: 2 });
    expect(await textebene.runDueTextebene(undefined, { jeLauf: 2, dauerMs: 60_000 })).toMatchObject({ ausgelesen: 1 });
    expect(await eintraege()).toHaveLength(3);
  });

  it("liest die neuesten Belege zuerst und hört nach der Zeitgrenze auf", async () => {
    const alt = await beleg(textPdf([text("Alt")]));
    const neu = await beleg(textPdf([text("Neu")]));
    const mitte = await beleg(textPdf([text("Mitte")]));
    await sql`update documents set uploaded_at = case id when ${alt} then timestamptz '2026-01-05' when ${mitte} then timestamptz '2026-06-05' else timestamptz '2026-11-05' end`;
    expect(await textebene.runDueTextebene(gelesen(text("Gelesen")), { jeLauf: 2, dauerMs: 60_000 })).toMatchObject({ ausgelesen: 2 });
    expect((await eintraege()).map((eintrag) => eintrag.document_id).sort()).toEqual([neu, mitte].sort());

    await beleg(textPdf([text("Noch einer")]));
    const langsam = async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return { text: text("Langsam"), gekuerzt: false };
    };
    expect(await textebene.runDueTextebene(langsam, { jeLauf: 10, dauerMs: 500 })).toMatchObject({ ausgelesen: 1 });
    expect(await eintraege()).toHaveLength(3);
  });

  it("hört beim Ausfall des Lesers auf, lässt alles offen und einen Beleg ohne Datei für den nächsten Lauf", async () => {
    await beleg(textPdf([text("Offen")]));
    await beleg(textPdf([text("Auch offen")]));
    const lesen = vi.spyOn(pdfLeser().leser, "pageText").mockRejectedValueOnce(new PdfError("busy"));
    try {
      expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 0, ohneDatei: 0, lesefehler: true });
      expect(await eintraege()).toEqual([]);
    } finally {
      lesen.mockRestore();
    }
    await sql`insert into documents (supplier_name, filename, mime_type, size, sha256) values ('', 'weg.pdf', 'application/pdf', 1, ${"0".repeat(64)})`;
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 2, ohneDatei: 1, lesefehler: false });
    expect(await eintraege()).toHaveLength(2);
  });

  it("Text aus der Textebene geht einer anderen Herkunft vor, ein Scan überschreibt sie nie", async () => {
    // Eine spätere Herkunft wie die KI-Auslesung braucht keine Migration: nur ein anderer Wert in source
    const ki = await beleg(textPdf([text("KI")]));
    const scan = await beleg(textPdf([text("Scan")]));
    await sql`insert into file_texts (document_id, source, text) values (${ki}, 'ki-auslesung', 'Text der KI'), (${scan}, 'ki-auslesung', 'Text der KI')`;

    await textebene.textebeneAuslesen({ quelle: "beleg", id: ki }, new Uint8Array(), gelesen(text("Textebene")));
    await textebene.textebeneAuslesen({ quelle: "beleg", id: scan }, new Uint8Array(), gelesen(null));
    expect(await eintraege()).toEqual([
      { document_id: scan, source: "ki-auslesung", text: "Text der KI", truncated: false },
      { document_id: ki, source: "pdf-textebene", text: text("Textebene"), truncated: false },
    ]);
  });

  it("ein Eintrag ohne Text darf später von einer anderen Herkunft gefüllt werden", async () => {
    const scan = await beleg(scanPdf());
    await textebene.runDueTextebene();
    await sql`update file_texts set source = 'ki-auslesung', text = 'Text der KI' where document_id = ${scan}`;
    await textebene.runDueTextebene();
    expect(await eintraege()).toEqual([{ document_id: scan, source: "ki-auslesung", text: "Text der KI", truncated: false }]);
  });

  it("hält den Nachlauf nicht an, wenn die Wörter eines Texts nicht in den Index passen", async () => {
    // Ein tsvector darf höchstens 1 MB groß sein; 30.000 verschiedene Wörter liegen unter MAX_BYTES Text, aber darüber
    const { createHash } = await import("node:crypto");
    const woerter = Array.from({ length: 30_000 }, (_, i) => createHash("md5").update(String(i)).digest("hex")).join(" ");
    const zuViel = await beleg(textPdf([text("Zu viel")]));
    const danach = await beleg(textPdf([text("Danach")]));
    const lesen = async (pdf: Uint8Array) => (pdf.byteLength > 0 ? { text: woerter, gekuerzt: false } : { text: null, gekuerzt: false });
    await textebene.textebeneAuslesen({ quelle: "beleg", id: zuViel }, new Uint8Array(1), lesen);
    await textebene.textebeneAuslesen({ quelle: "beleg", id: danach }, new Uint8Array(), lesen);
    expect(await eintraege()).toEqual([
      { document_id: zuViel, source: "pdf-textebene", text: null, truncated: true },
      { document_id: danach, source: "pdf-textebene", text: null, truncated: false },
    ]);
  });

  /** Archivbeleg und Auftragsdokument aus dem Umzug mit je einer Datei im Speicher */
  async function umzug(dateien: { pdf: Uint8Array; mimeType?: string; ziel: "beleg" | "auftrag" }[]) {
    const [imp] = await sql`insert into lexoffice_imports (source, status, progress) values ('sevdesk', 'fertig', '{}') returning id`;
    const [beleg] =
      await sql`insert into lexoffice_vouchers (lexoffice_id, source, import_id, type, direction, number, date, status, contact_name, net, tax, gross, taxes, categories, raw)
      values ('sev-1', 'sevdesk', ${imp!.id}, 'invoice', 'einnahme', 'RE-2024-1', '2024-06-01', 'paid', 'Altkunde', 1000, 190, 1190, '[]', '[]', '{}') returning id`;
    const [auftrag] = await sql`insert into legacy_order_documents (external_id, import_id, kind, number, date, status, contact_name, currency, raw)
      values ('order/1', ${imp!.id}, 'AN', 'AN-2024-1', '2024-05-01', '200', 'Altkunde', 'EUR', '{}') returning id`;
    const ids: string[] = [];
    for (const [i, { pdf, mimeType = "application/pdf", ziel }] of dateien.entries()) {
      const sha256 = await storage.storeFile(pdf);
      const [row] =
        ziel === "beleg"
          ? await sql`insert into lexoffice_voucher_files (voucher_id, role, filename, mime_type, sha256, size)
              values (${beleg!.id}, ${mimeType === "application/pdf" ? (i === 0 ? "pdf" : "anhang") : "xml"}, ${`datei-${i}`}, ${mimeType}, ${sha256}, ${pdf.byteLength}) returning id`
          : await sql`insert into legacy_order_files (order_id, filename, mime_type, sha256, size, origin)
              values (${auftrag!.id}, ${`datei-${i}`}, ${mimeType}, ${sha256}, ${pdf.byteLength}, 'sevdesk') returning id`;
      ids.push(row!.id as string);
    }
    return ids;
  }
  const archivEintraege = () =>
    sql`select lexoffice_voucher_file_id, legacy_order_file_id, text from file_texts where document_id is null order by text nulls last`;

  it.each(["memory", "timeout"] as const)("liest ein PDF, dessen Seite die Grenze des Lesers reißt, nicht in jedem Lauf erneut (%s)", async (code) => {
    await beleg(textPdf([text("Groß")]));
    const lesen = vi.spyOn(pdfLeser().leser, "pageText").mockRejectedValue(new PdfError(code));
    try {
      expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 1, ohneDatei: 0, lesefehler: false });
      lesen.mockClear();
      expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 0, ohneDatei: 0, lesefehler: false });
      expect(lesen).not.toHaveBeenCalled();
      expect(await eintraege()).toEqual([expect.objectContaining({ text: null })]);
    } finally {
      lesen.mockRestore();
    }
  });

  it("liest ein PDF, das den Leser über die Frist beschäftigt, nicht in jedem Lauf erneut", async () => {
    await beleg(textPdf([text("Lang"), text("Länger")]));
    const { leser } = pdfLeser();
    const echt = leser.pageText.bind(leser);
    const frist = new AbortController();
    const fristen = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(frist.signal);
    const lesen = vi
      .spyOn(leser, "pageText")
      .mockImplementationOnce(echt)
      .mockImplementationOnce(async () => {
        frist.abort();
        throw new PdfError("aborted");
      });
    try {
      expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 1, ohneDatei: 0, lesefehler: false });
      expect(await eintraege()).toEqual([expect.objectContaining({ text: text("Lang"), truncated: true })]);
      lesen.mockClear();
      expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 0, ohneDatei: 0, lesefehler: false });
      expect(lesen).not.toHaveBeenCalled();
    } finally {
      fristen.mockRestore();
      lesen.mockRestore();
    }
  });

  it("zählt den Ablauf der Frist samt Warten zum Stapel und liest den nächsten Beleg weiter", async () => {
    const alt = await beleg(textPdf([text("Alt")]));
    await sql`update documents set uploaded_at = '2024-01-01' where id = ${alt}`;
    await beleg(textPdf([text("Neu")]));
    await umzug([{ pdf: textPdf([text("Archiv")]), ziel: "beleg" }]);
    // Die Frist von mitPdf läuft für den ersten Beleg schon vor dem Lesen ab, wie nach langem Warten auf den Leser.
    const frist = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
    try {
      const lauf = await textebene.runDueTextebene(undefined, { jeLauf: 2, dauerMs: 60_000 });
      expect(lauf).toMatchObject({ ausgelesen: 1, lesefehler: true });
      expect(await eintraege()).toEqual([expect.objectContaining({ document_id: alt, text: text("Alt") })]);
      expect((await textebene.runDueTextebene()).ausgelesen).toBe(2);
    } finally {
      frist.mockRestore();
    }
  });

  it("liest im Nachlauf nach den Belegen die PDFs des Umzugsarchivs, das XML einer E-Rechnung nicht", async () => {
    const belegId = await beleg(textPdf([text("Beleg")]));
    const [archivPdf, archivAnhang, , auftragsPdf] = await umzug([
      { pdf: textPdf([text("Archivbeleg")]), ziel: "beleg" },
      { pdf: textPdf([text("Anhang")]), ziel: "beleg" },
      { pdf: new TextEncoder().encode("<Invoice/>"), mimeType: "application/xml", ziel: "beleg" },
      { pdf: textPdf([text("Angebot")]), ziel: "auftrag" },
    ]);

    // Ein Stapel von zwei: der Beleg zuerst, dann eine Datei des Archivs
    expect(await textebene.runDueTextebene(undefined, { jeLauf: 2, dauerMs: 60_000 })).toEqual({ ausgelesen: 2, ohneDatei: 0, lesefehler: false });
    expect((await eintraege()).map((eintrag) => eintrag.document_id)).toContain(belegId);
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 2, ohneDatei: 0, lesefehler: false });
    expect(await archivEintraege()).toEqual(
      expect.arrayContaining([
        { lexoffice_voucher_file_id: archivPdf, legacy_order_file_id: null, text: text("Archivbeleg") },
        { lexoffice_voucher_file_id: archivAnhang, legacy_order_file_id: null, text: text("Anhang") },
        { lexoffice_voucher_file_id: null, legacy_order_file_id: auftragsPdf, text: text("Angebot") },
      ]),
    );
    expect(await archivEintraege()).toHaveLength(3);
    expect(await textebene.runDueTextebene()).toEqual({ ausgelesen: 0, ohneDatei: 0, lesefehler: false });
  });

  it("Text aus der Textebene geht auch bei Archivdateien einer anderen Herkunft vor", async () => {
    const [archivPdf] = await umzug([{ pdf: textPdf([text("Archiv")]), ziel: "beleg" }]);
    await sql`insert into file_texts (lexoffice_voucher_file_id, source, text) values (${archivPdf!}, 'ki-auslesung', 'Text der KI')`;
    const ziel = { quelle: "archivbeleg", id: archivPdf! } as const;
    await textebene.textebeneAuslesen(ziel, new Uint8Array(), gelesen(null));
    expect(await archivEintraege()).toEqual([{ lexoffice_voucher_file_id: archivPdf, legacy_order_file_id: null, text: "Text der KI" }]);
    await textebene.textebeneAuslesen(ziel, new Uint8Array(), gelesen(text("Textebene")));
    expect(await archivEintraege()).toEqual([{ lexoffice_voucher_file_id: archivPdf, legacy_order_file_id: null, text: text("Textebene") }]);
  });

  it("löscht den Text mit dem Beleg; genau eine Quelle ist Pflicht", async () => {
    const id = await beleg(textPdf([text("Weg")]));
    await textebene.runDueTextebene();
    await belege.deleteDocument("test-user", id);
    expect(await eintraege()).toEqual([]);
    await expect(sql`insert into file_texts (source, text) values ('pdf-textebene', 'ohne Quelle')`).rejects.toThrow(/file_texts_eine_quelle/);
    const [archivPdf] = await umzug([{ pdf: textPdf([text("Archiv")]), ziel: "beleg" }]);
    const zweiter = await beleg(textPdf([text("Zweiter")]));
    await expect(
      sql`insert into file_texts (document_id, lexoffice_voucher_file_id, source, text) values (${zweiter}, ${archivPdf!}, 'pdf-textebene', 'zwei Quellen')`,
    ).rejects.toThrow(/file_texts_eine_quelle/);
  });
});
