import { LAYOUT_DOCUMENT_TYPES } from "@haben/core";
import { renderInvoicePdf } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleDocument } from "../../../../../../packages/dokumente/src/samples.ts";
import { pdfLeser, schliessePdfLeser } from "../../pdf-leser.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { textPdf } from "../belege/test-text-pdf.ts";

declare const Bun: {
  Image: new (
    bytes: Uint8Array,
  ) => {
    jpeg(): { bytes(): Promise<Uint8Array> };
    resize(width: number, height: number): { png(): { bytes(): Promise<Uint8Array> } };
  };
};

describe.skipIf(!testDatabaseUrl)("Briefkopf und Standardprofil (Postgres)", () => {
  let letterhead: typeof import("./letterhead.ts");
  let background: typeof import("./background.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const klar = { kind: "eingebaut", id: "klar" };

  beforeAll(async () => {
    sql = await setupTestDb();
    letterhead = await import("./letterhead.ts");
    background = await import("./background.ts");
  }, 30_000);

  afterAll(async () => {
    schliessePdfLeser();
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate letterhead_profiles, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  it("gilt ohne Einstellung das Standardgrün, ohne Logo", async () => {
    const head = await letterhead.loadLetterhead();
    expect(head.accent).toBe("#1F6F5C");
    expect(head).not.toHaveProperty("logo");
    expect(head.options).toMatchObject({ logoSize: "m", logoPosition: "rechts", foldMarks: true });
  });

  it("jede Belegart hat ihr eigenes Layout, ab Werk das eingebaute", async () => {
    const { layouts } = await letterhead.loadDesign();
    expect(Object.keys(layouts).sort()).toEqual([...LAYOUT_DOCUMENT_TYPES].sort());
    for (const type of LAYOUT_DOCUMENT_TYPES) expect(layouts[type]).toEqual(klar);
  });

  it("speichert die Farbe groß geschrieben im Standardprofil und protokolliert sie", async () => {
    await letterhead.saveAccentColor(actor, "#0055aa");
    expect((await letterhead.loadLetterhead()).accent).toBe("#0055AA");
    const [log] = await sql`select new_value from audit_log where table_name = 'letterhead_profiles' and action = 'INSERT' order by seq desc limit 1`;
    expect(log!.new_value).toMatchObject({ is_default: true, settings: { accent: "#0055AA" } });
  });

  it("legt beim zweiten Speichern kein weiteres Profil an und behält, was die Eingabe nicht nennt", async () => {
    await letterhead.saveDesign(actor, { accent: "#0055AA", logoSize: "l" });
    await letterhead.saveDesign(actor, { foldMarks: false });
    const rows = await sql`select settings from letterhead_profiles`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.settings).toMatchObject({ layouts: { rechnung: klar }, accent: "#0055AA", logoSize: "l", foldMarks: false, giroCode: true });
  });

  it("eine eigene Farbe gilt statt der des Layouts, bis „Wie im Layout“ sie ausdrücklich abschaltet", async () => {
    expect((await letterhead.loadDesign()).accentFromLayout).toBe(true);
    await letterhead.saveDesign(actor, { accent: "#0055aa" });
    expect(await letterhead.loadDesign()).toMatchObject({ accent: "#0055AA", accentFromLayout: false });
    await letterhead.saveDesign(actor, { accentFromLayout: true });
    expect(await letterhead.loadDesign()).toMatchObject({ accent: "#0055AA", accentFromLayout: true });
  });

  it("führt die Optionen je Layout zusammen und speichert nur, was der Katalog kennt", async () => {
    await letterhead.saveDesign(actor, { layoutOptions: { atelier: { fuss: "rechts", kerndaten: "zweispaltig" } } });
    await letterhead.saveDesign(actor, { layoutOptions: { klar: { fassung: "klassisch", farbe: "rot" }, fremd: { a: "b" } } });
    // Gesperrte Werte (zweispaltig bei Fuß rechts) bleiben gespeichert, damit die Wahl beim Zurückschalten wieder gilt
    expect((await letterhead.loadDesign()).layoutOptions).toEqual({ atelier: { fuss: "rechts", kerndaten: "zweispaltig" }, klar: { fassung: "klassisch" } });
  });

  it("übergibt Logo und Schalter an das PDF", async () => {
    await letterhead.saveDesign(actor, { logoSize: "s", logoPosition: "links", giroCode: false, paymentLink: false });
    expect((await letterhead.loadLetterhead()).options).toMatchObject({
      logoSize: "s",
      logoPosition: "links",
      giroCode: false,
      paymentLink: false,
      customerNumber: true,
    });
  });

  it("verliert bei gleichzeitigem Speichern keine Einstellung", async () => {
    await letterhead.saveDesign(actor, { accent: "#0055AA" });
    for (let i = 0; i < 10; i++) {
      await Promise.all([
        letterhead.saveDesign(actor, { logoSize: i % 2 ? "s" : "l" }),
        letterhead.saveDesign(actor, { foldMarks: i % 2 === 0 }),
        letterhead.saveDesign(actor, { giroCode: i % 2 === 0 }),
      ]);
    }
    expect(await letterhead.loadDesign()).toMatchObject({ accent: "#0055AA", logoSize: "s", foldMarks: false, giroCode: false });
  });

  it("erlaubt nur ein Standardprofil", async () => {
    await letterhead.saveAccentColor(actor, "#0055AA");
    await expect(sql`insert into letterhead_profiles (name, is_default, settings) values ('Zweites', true, '{"accent": "#000000"}'::jsonb)`).rejects.toThrow(
      /letterhead_profiles_default/,
    );
  });

  it("lehnt alles außer #RRGGBB ab, auch direkt in der Datenbank", async () => {
    for (const color of ["blue", "#05A", "#0055AAFF", "0055AA", '#00"); panic('])
      await expect(letterhead.saveAccentColor(actor, color)).rejects.toThrow(/#RRGGBB/);
    await expect(sql`insert into letterhead_profiles (name, settings) values ('Kaputt', '{"accent": "rot"}'::jsonb)`).rejects.toThrow(
      /letterhead_profiles_accent/,
    );
  });

  it("lehnt unbekannte Werte ab und ändert dann nichts", async () => {
    await expect(letterhead.saveDesign(actor, { logoSize: "xl" as "l" })).rejects.toThrow(/ungültig/);
    expect(await sql`select 1 from letterhead_profiles`).toHaveLength(0);
  });

  it("speichert eine eigene Fußzeile und lehnt unbekannte Platzhalter ab", async () => {
    await letterhead.saveDesign(actor, { footerColumns: ["{firma}", "{steuernummer}"] });
    expect((await letterhead.loadLetterhead()).options?.footerColumns).toEqual(["{firma}", "{steuernummer}"]);
    await expect(letterhead.saveDesign(actor, { footerColumns: ["{fax}", "{steuernummer}"] })).rejects.toThrow(/ungültig/);
    await letterhead.saveDesign(actor, { footerColumns: null });
    expect((await letterhead.loadLetterhead()).options?.footerColumns).toBeNull();
  });

  describe("Ränder neben dem Briefpapier (#665)", () => {
    const raender = async () => {
      const { backgroundMarginLeft, backgroundMarginRight } = await letterhead.loadDesign();
      return [backgroundMarginLeft, backgroundMarginRight];
    };

    it("ab Werk keine; gespeichert gelten sie für jedes neue PDF, leer wieder wie im Layout", async () => {
      expect(await raender()).toEqual([null, null]);
      await letterhead.saveDesign(actor, { backgroundMarginRight: 55 });
      expect((await letterhead.loadLetterhead()).options).toMatchObject({ backgroundMarginLeft: null, backgroundMarginRight: 55 });
      await letterhead.saveDesign(actor, { logoSize: "l" });
      expect(await raender()).toEqual([null, 55]);
      await letterhead.saveDesign(actor, { backgroundMarginRight: null });
      expect(await raender()).toEqual([null, null]);
    });

    it("lehnt zu schmalen Rand und zu schmalen Inhalt mit einer Meldung ab und ändert dann nichts", async () => {
      await letterhead.saveDesign(actor, { backgroundMarginLeft: 40 });
      await expect(letterhead.saveDesign(actor, { backgroundMarginRight: 5 })).rejects.toThrow(/^Rand rechts: Zu klein: mindestens 10\u00a0mm/);
      // Allein ginge der Rand rechts, zusammen mit dem gespeicherten links bleiben keine 125 mm
      await expect(letterhead.saveDesign(actor, { backgroundMarginRight: 55 })).rejects.toThrow(/^Rand rechts: Zu breit: höchstens 45\u00a0mm/);
      await expect(letterhead.saveDesign(actor, { backgroundMarginLeft: 12.5 })).rejects.toThrow(/ungültig/);
      expect(await raender()).toEqual([40, null]);
      await letterhead.saveDesign(actor, { backgroundMarginLeft: null, backgroundMarginRight: 55 });
      expect(await raender()).toEqual([null, 55]);
    });

    it("zwei gleichzeitige Änderungen, die nur einzeln passen: Eine wird abgelehnt", async () => {
      await letterhead.saveDesign(actor, { backgroundMarginLeft: null });
      const ergebnisse = await Promise.allSettled([
        letterhead.saveDesign(actor, { backgroundMarginLeft: 60 }),
        letterhead.saveDesign(actor, { backgroundMarginRight: 60 }),
      ]);
      expect(ergebnisse.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);
    });
  });

  describe("Pflichtangaben der GmbH in der Fußzeile (#1651)", () => {
    const ALLE = "{rechtsform} {sitz}\n{registergericht} {registernummer}\n{geschaeftsfuehrung}\n{aufsichtsratsvorsitz}";
    const vier = ["{firma}", "{steuernummer}", "{iban}", "{email}"];
    beforeEach(async () => {
      await sql`update company set rechtsform = 'gmbh' where id = 1`;
    });

    it("lehnt einen Teil der Platzhalter ab und nennt die fehlenden", async () => {
      await expect(letterhead.saveDesign(actor, { footerColumns: ["{firma}\n{sitz}", "{steuernummer}"] })).rejects.toThrow(
        "es fehlen {rechtsform}, {registergericht}, {registernummer}, {geschaeftsfuehrung} und {aufsichtsratsvorsitz}",
      );
      expect(await sql`select 1 from letterhead_profiles`).toHaveLength(0);
      await letterhead.saveDesign(actor, { footerColumns: ["{firma}", `{steuernummer}\n${ALLE}`] });
      expect((await letterhead.loadDesign()).footerColumns).toEqual(["{firma}", `{steuernummer}\n${ALLE}`]);
    });

    it("als Spalte höchstens 3 eigene Spalten, als Zeile 4", async () => {
      await expect(letterhead.saveDesign(actor, { footerColumns: vier })).rejects.toThrow("Kürze auf 3 Spalten");
      await letterhead.saveDesign(actor, { footerColumns: vier, legalPosition: "zeile" });
      // Wer danach auf „Als Spalte“ stellt, hätte fünf Spalten
      await expect(letterhead.saveDesign(actor, { legalPosition: "spalte" })).rejects.toThrow("Kürze auf 3 Spalten");
      expect((await letterhead.loadDesign()).legalPosition).toBe("zeile");
    });

    it("eine gespeicherte Fußzeile mit 4 Spalten gilt weiter, bis sie wieder gespeichert wird", async () => {
      await sql`insert into letterhead_profiles (name, is_default, settings) values ('Standard', true, ${JSON.stringify({ footerColumns: vier })}::jsonb)`;
      await letterhead.saveDesign(actor, { accent: "#0055AA" });
      expect((await letterhead.loadLetterhead()).options).toMatchObject({ footerColumns: vier, footerCustom: true });
      await expect(letterhead.saveDesign(actor, { footerColumns: vier })).rejects.toThrow("Kürze auf 3 Spalten");
    });

    it("ein Wechsel des Layouts oder der Fassung, der die Pflichtangaben zur fünften Spalte machte, wird abgelehnt", async () => {
      const layouts = await import("./layouts.ts");
      await letterhead.saveDesign(actor, { layoutOptions: { klar: { fassung: "klassisch" } } });
      await letterhead.saveDesign(actor, { footerColumns: vier });
      await expect(letterhead.saveDesign(actor, { layoutOptions: { klar: { fassung: "standard" } } })).rejects.toThrow("Kürze auf 3 Spalten");
      await expect(layouts.assignLayoutToAll(actor, { kind: "eingebaut", id: "modern" })).rejects.toThrow("Kürze auf 3 Spalten");
      const design = await letterhead.loadDesign();
      expect(design.layoutOptions.klar).toEqual({ fassung: "klassisch" });
      expect(design.layouts.rechnung.id).toBe("klar");
      // Als Zeile darunter: jeder Wechsel geht
      await letterhead.saveDesign(actor, { legalPosition: "zeile" });
      await layouts.assignLayoutToAll(actor, { kind: "eingebaut", id: "modern" });
      expect((await letterhead.loadDesign()).layouts.rechnung.id).toBe("modern");
    });

    it("eine ältere Fußzeile mit 4 Spalten hindert keinen Wechsel, der nichts verschlechtert", async () => {
      await sql`insert into letterhead_profiles (name, is_default, settings) values ('Standard', true, ${JSON.stringify({ footerColumns: vier })}::jsonb)`;
      await letterhead.saveDesign(actor, { layoutOptions: { klar: { fassung: "standard" } } });
      const layouts = await import("./layouts.ts");
      await layouts.assignLayoutToAll(actor, { kind: "eingebaut", id: "modern" });
      expect((await letterhead.loadDesign()).layouts.rechnung.id).toBe("modern");
    });

    it("zwei gleichzeitige Änderungen, die je für sich gingen, bringen zusammen keine fünfte Spalte aufs Blatt", async () => {
      for (let runde = 0; runde < 10; runde++) {
        await sql`delete from letterhead_profiles`;
        await letterhead.saveDesign(actor, { footerColumns: vier.slice(0, 3), legalPosition: "zeile" });
        await Promise.allSettled([letterhead.saveDesign(actor, { footerColumns: vier }), letterhead.saveDesign(actor, { legalPosition: "spalte" })]);
        const design = await letterhead.loadDesign();
        expect({ runde, spalten: design.footerColumns?.length, stelle: design.legalPosition }).not.toEqual({ runde, spalten: 4, stelle: "spalte" });
      }
    });

    it("beim Einzelunternehmen keine Sperre", async () => {
      await sql`update company set rechtsform = 'einzelunternehmen' where id = 1`;
      await letterhead.saveDesign(actor, { footerColumns: ["{sitz}", ...vier.slice(1)] });
      expect((await letterhead.loadDesign()).footerColumns).toHaveLength(4);
    });

    it("Ausschalten behält die eigenen Spalten, Einschalten bringt sie zurück", async () => {
      await letterhead.saveDesign(actor, { footerColumns: ["{firma}", "{steuernummer}"], footerCustom: true });
      await letterhead.saveDesign(actor, { footerCustom: false });
      expect(await letterhead.loadDesign()).toMatchObject({ footerCustom: false, footerColumns: ["{firma}", "{steuernummer}"] });
      await letterhead.saveDesign(actor, { footerCustom: true });
      expect((await letterhead.loadDesign()).footerCustom).toBe(true);
    });
  });

  describe("Briefpapier", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

    it("gehört nach dem Speichern zum Briefkopf und nennt Format und Prüfsumme", async () => {
      await background.saveBackground(actor, png);
      const head = await letterhead.loadLetterhead();
      expect(head.background?.format).toBe("png");
      expect([...(head.background?.data ?? [])]).toEqual([...png]);
      expect((await background.backgroundInfo())?.sha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("ersetzt ein vorhandenes Briefpapier", async () => {
      await background.saveBackground(actor, png);
      await background.saveBackground(actor, new Uint8Array([...png, 4]));
      expect((await sql`select count(*)::int as n from letterhead_profiles where background is not null`)[0]!.n).toBe(1);
    });

    it("speichert ein geeignetes PDF unverändert und gibt es als PDF-Briefpapier zurück", async () => {
      const pdf = renderInvoicePdf(sampleDocument());
      await background.saveBackground(actor, pdf);
      const head = await letterhead.loadLetterhead();
      expect([...head.backgroundPdf!]).toEqual([...pdf]);
      expect(head).not.toHaveProperty("background");
      expect((await background.backgroundInfo())?.format).toBe("pdf");
    });

    it("übernimmt ein JPEG unverändert", async () => {
      const jpg = await new Bun.Image(png).jpeg().bytes();
      await background.saveBackground(actor, jpg);
      expect(await background.loadBackground()).toEqual({ format: "jpg", data: new Uint8Array(jpg) });
    });

    it("speichert nur die gedrehte erste Seite mit 200 dpi und sichtbarer Helvetica ohne eingebettete Schrift", async () => {
      const bild = async (seiten: string[]) => {
        await background.saveBackground(actor, textPdf(seiten, 360, 90), true);
        const daten = Buffer.from((await background.loadBackground())!.data);
        expect([daten.readUInt32BE(16), daten.readUInt32BE(20)]).toEqual([2339, 1000]);
        // Dekodieren und neu kodieren, damit nur Bildinhalt und keine PDF- oder PNG-Metadaten zählen.
        return Buffer.from(await new Bun.Image(daten).resize(1170, 500).png().bytes());
      };
      const erste = "Briefkopf in Helvetica";
      const rendern = vi.spyOn(pdfLeser().leser, "pageImage");
      const mehrseitig = await bild([erste, "Zweite Seite"]);
      expect(rendern.mock.calls.map(([, nr]) => nr)).toEqual([1]);
      expect(mehrseitig.equals(await bild([erste]))).toBe(true);
      expect(mehrseitig.equals(await bild([""]))).toBe(false);
    });

    it("lehnt zu große Seiten ab, statt die Auflösung zu verringern", async () => {
      await expect(background.saveBackground(actor, textPdf(["Test"], 4000), true)).rejects.toThrow(/200 dpi/);
    });

    it("bittet bei voller Warteschlange um einen neuen Versuch und behält das bisherige Briefpapier", async () => {
      await background.saveBackground(actor, png);
      // Der geteilte Leser kann aus einem anderen Server-Bundle stammen.
      vi.resetModules();
      const { PdfError } = await import("@speicherstadt/pdf");
      vi.spyOn(pdfLeser().leser, "pageImage").mockRejectedValueOnce(new PdfError("busy"));
      await expect(background.saveBackground(actor, textPdf(["Test"]), true)).rejects.toThrow(/später erneut/);
      expect(await background.loadBackground()).toEqual({ format: "png", data: png });
    });

    it("lehnt ein beschädigtes PDF ab", async () => {
      await expect(background.saveBackground(actor, new TextEncoder().encode("%PDF-1.7 kaputt"), true)).rejects.toThrow(
        /PDF lässt sich nicht lesen.*PNG oder JPEG/,
      );
    });

    it("lässt sich entfernen, Ränder und weggelassene Fußzeile gehen mit, der Rest der Gestaltung bleibt (#665)", async () => {
      await background.saveBackground(actor, png);
      await letterhead.saveDesign(actor, { accent: "#123456", backgroundPages: "alle", footerHidden: true, backgroundMarginRight: 55 });
      await background.removeBackground(actor);
      expect(await letterhead.loadLetterhead()).not.toHaveProperty("background");
      expect(await letterhead.loadDesign()).toMatchObject({
        accent: "#123456",
        backgroundPages: "alle",
        footerHidden: false,
        backgroundMarginLeft: null,
        backgroundMarginRight: null,
      });
    });

    it("lehnt leere, zu große und andere Dateien ab", async () => {
      await expect(background.saveBackground(actor, new Uint8Array())).rejects.toThrow("leer");
      await expect(background.saveBackground(actor, new Uint8Array(background.MAX_BACKGROUND_BYTES + 1).fill(0x89))).rejects.toThrow("2 MB");
      await expect(background.saveBackground(actor, new TextEncoder().encode("GIF89a"))).rejects.toThrow("PNG, JPEG und PDF");
    });

    it("protokolliert die Änderung, aber nicht das Bild", async () => {
      await background.saveBackground(actor, png);
      const [row] = await sql`select new_value from audit_log where table_name = 'letterhead_profiles' order by id desc limit 1`;
      expect(row!.new_value).toHaveProperty("background_sha256");
      expect(row!.new_value).not.toHaveProperty("background");
    });
  });
});
