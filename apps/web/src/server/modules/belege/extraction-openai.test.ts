import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ExtractionConfig } from "./extraction-config.ts";
import { extractWithOpenAiCompatible, parseExtraction } from "./extraction-openai.ts";
import { openGate } from "./extraction-limits.ts";
import { toFields, type Extraction } from "./extraction-schema.ts";
import type { PdfToImages } from "./pdf-pages.ts";
import { pdfPageTexts, type PdfToPageTexts } from "./pdf-seitentext.ts";
import { schliesseBelegseiten } from "./pdf-dienst.ts";
import { textPdf } from "./test-text-pdf.ts";
import { completion, startTestService, unusedPort, type TestService } from "./test-ki-dienst.ts";

// Zugänge aus den Einstellungen lösen den Host vor dem Abruf auf; Tests brauchen dafür keine echte DNS-Antwort
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]) }));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

vi.mock("../../env.ts", () => ({ env: () => ({}) }));
afterAll(schliesseBelegseiten);

const ANSWER: Extraction = {
  lieferant: "Hetzner Online GmbH",
  lieferantUstId: "DE812871812",
  lieferantIban: null,
  lieferantIbanFundstelle: null,
  // Anschrift und E-Mail nennt die Antwort nicht; das Schema setzt sie auf null (#330)
  lieferantStrasse: null,
  lieferantPlz: null,
  lieferantOrt: null,
  lieferantLand: null,
  lieferantEmail: null,
  empfaenger: null,
  empfaengerUstId: null,
  rechnungsnummer: "R0018834512",
  belegdatum: "2026-09-30",
  faelligAm: null,
  leistungVon: null,
  leistungBis: null,
  waehrung: "EUR",
  istGutschrift: false,
  betraege: [{ steuersatz: "19", netto: "32.40", steuer: "6.16", vorzeichen: null }],
  brutto: "38.56",
  // Eine Rechnung ohne Vorauszahlungen; das Schema setzt das Feld seit #3005 auf null
  abrechnung: null,
  kategorie: "edv",
  // Der Beleg nennt keinen Reverse-Charge-Hinweis
  reverseCharge: null,
  // Belegzeilen nennt die Antwort nicht; das Schema setzt sie auf null (#1975)
  positionen: null,
  hinweis: null,
  // Eine Rechnung, keine Beilage (#2353); das Schema setzt das Feld ohne Angabe auf false
  keinBeleg: false,
  // Die Rechnung kündigt keine Zahlung an und nennt keine Vertragsnummer; so setzt das Schema beide Felder (#3007)
  kuenftigeForderung: false,
  // Kein Abschlag, sondern eine abgerechnete Leistung; das Schema setzt das Feld ohne Angabe auf false (#3011)
  abschlagszahlung: false,
  vertragsnummer: [],
};

type OpenAiConfig = Extract<ExtractionConfig, { provider: "openai-compatible" }>;

const noPdf: PdfToImages = vi.fn(async () => {
  throw new Error("kein PDF erwartet");
});

/** Ohne Textschicht, etwa ein Scan */
const noText: PdfToPageTexts = vi.fn(async () => null);

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const SEITE = "Netzwerk Hosting GmbH  Rechnung RE-2026/0815  Webhosting Business 154,32 EUR  Umsatzsteuer 19 % 29,32 EUR";
type UserPart = { type: string; text?: string; image_url?: { url: string } };
const userParts = (request: { body: Record<string, unknown> }) => (request.body.messages as { role: string; content: UserPart[] }[])[1]!.content;

describe("OpenAI-kompatibler Dienst", () => {
  let service: TestService;
  let config: OpenAiConfig;

  beforeAll(async () => {
    service = await startTestService(() => ({ body: completion(JSON.stringify(ANSWER)) }));
    config = {
      provider: "openai-compatible",
      model: "qwen2.5vl:7b",
      endpoint: `${service.baseUrl}/chat/completions`,
      apiKey: null,
      timeoutMs: 5_000,
      maxPages: 2,
      // Wie bisher nur Bilder; den Text der PDF-Seiten prüfen die Tests zu #329 unten
      input: "bild",
      extraBody: {},
    };
  });

  afterEach(() => {
    service.requests.length = 0;
    service.reply(() => ({ body: completion(JSON.stringify(ANSWER)) }));
  });

  afterAll(async () => {
    await service.close();
  });

  const extract = (
    overrides: Partial<OpenAiConfig> = {},
    bytes: Uint8Array = JPEG,
    kind: "jpeg" | "pdf" | "heic" = "jpeg",
    pdfToImages = noPdf,
    pdfToText: PdfToPageTexts = noText,
    ocrText: string | null = null,
  ) => extractWithOpenAiCompatible({ ...config, ...overrides }, bytes, kind, openGate, ocrText, { fetch, pdfToImages, pdfToText });

  describe("mitgeschickter OCR-Text (#1685)", () => {
    const OCR = "Lindenhof Rechnung 4711 über 154,32 EUR";
    const HINWEIS = "Ausgelesen mit dem OCR-Text aus dem API-Upload. Bitte mit dem Beleg vergleichen.";
    const seiten = async () => ({ pages: [new Uint8Array([1])], truncated: false });
    const textteile = () =>
      userParts(service.requests[0]!)
        .map((p) => p.text ?? "")
        .join("\n");

    it("geht neben den Bildern eines Scans oder Fotos mit, mit Hinweis am Beleg", async () => {
      for (const [bytes, kind] of [
        [PDF, "pdf"],
        [JPEG, "jpeg"],
      ] as const) {
        service.requests.length = 0;
        const result = await extract({ input: "text-und-bild" }, bytes, kind, seiten, noText, OCR);
        expect(textteile()).toContain(OCR);
        expect(textteile()).not.toContain("aus der Textschicht des PDFs");
        expect(userParts(service.requests[0]!).filter((p) => p.type === "image_url")).toHaveLength(1);
        expect(result.warnings).toEqual([HINWEIS]);
      }
    });

    it("geht bei „text“ zu einem Foto ohne das Bild mit", async () => {
      const result = await extract({ input: "text" }, JPEG, "jpeg", noPdf, noText, OCR);
      expect(textteile()).toContain(OCR);
      expect(userParts(service.requests[0]!).filter((p) => p.type === "image_url")).toHaveLength(0);
      expect(result.warnings).toEqual([HINWEIS]);
    });

    it("bleibt bei „bild“ und bei einem PDF mit eigener Textschicht außen vor", async () => {
      await extract({ input: "bild" }, PDF, "pdf", seiten, noText, OCR);
      expect(textteile()).not.toContain(OCR);
      service.requests.length = 0;
      const result = await extract({ input: "text" }, PDF, "pdf", noPdf, async () => ({ pages: [SEITE, " "], truncated: false }), OCR);
      expect(textteile()).toContain(SEITE);
      expect(textteile()).not.toContain(OCR);
      expect(result.warnings).toEqual(["Seite 2 hat keinen auslesbaren Text und fehlt in der Auslesung."]);
    });

    it("wird wie der Text eines PDFs gekürzt; Hinweise zum ungelesenen PDF-Text entfallen", async () => {
      const abgebrochen = async () => ({ pages: ["KOPIE"], truncated: true, timedOut: true });
      const result = await extract({ input: "text" }, PDF, "pdf", noPdf, abgebrochen, "Lindenhof ".repeat(5_000));
      expect(textteile()).toMatch(/\[… gekürzt\]$/);
      expect(textteile().length).toBeLessThan(41_000);
      expect(result.warnings).toEqual([HINWEIS, "Der OCR-Text war sehr lang und wurde gekürzt."]);
    });
  });

  describe("Text der PDF-Seiten (#329)", () => {
    const images = vi.fn(async () => ({ pages: [new Uint8Array([1]), new Uint8Array([2])], truncated: false }));

    it.each(["text", "text-und-bild"] as const)("sendet bei %s den Endsaldo von Seite 6 trotz Bildgrenze 4 (#3366)", async (input) => {
      const pdf = textPdf([SEITE, SEITE, SEITE, SEITE, SEITE, "Jahresabrechnung der Musterwerke vom Dezember mit Endsaldo 1234 EUR"]);
      const pdfToImages = vi.fn(async () => ({ pages: Array.from({ length: 4 }, () => new Uint8Array([1])), truncated: true }));
      const result = await extract({ input, maxPages: 4 }, pdf, "pdf", pdfToImages, pdfPageTexts);
      const parts = userParts(service.requests[0]!);
      const text = parts.map((p) => p.text).join("\n");
      expect(text).toContain("--- Seite 6 ---");
      expect(text).toContain("Endsaldo 1234 EUR");
      expect(parts.filter((p) => p.type === "image_url")).toHaveLength(input === "text" ? 0 : 4);
      if (input === "text") expect(pdfToImages).not.toHaveBeenCalled();
      else expect(pdfToImages).toHaveBeenCalledWith(pdf, 4);
      expect(result.warnings).toEqual(input === "text" ? [] : ["Nur die ersten 4 Seiten wurden als Bilder gesendet."]);
    });

    it("meldet fehlenden Text nur auf Seiten ohne Bild und behält die Seitennummern bei (#3366)", async () => {
      const pdfToImages = async () => ({ pages: [new Uint8Array([1])], truncated: true });
      const pdf = textPdf(["", "KOPIE", SEITE]);
      const result = await extract({ input: "text-und-bild", maxPages: 1 }, pdf, "pdf", pdfToImages, pdfPageTexts);
      const parts = userParts(service.requests[0]!);
      expect(parts.map((p) => p.text).join("\n")).toContain("--- Seite 3 ---");
      expect(result.warnings).toEqual(["Nur die erste Seite wurde als Bild gesendet.", "Seite 2 hat keinen auslesbaren Text und fehlt in der Auslesung."]);
    });

    it("warnt bei einem Scan ohne Textschicht weiterhin vor ganz fehlenden Seiten", async () => {
      const pdfToImages = async () => ({ pages: [new Uint8Array([1]), new Uint8Array([2])], truncated: true });
      const result = await extract({ input: "text-und-bild" }, textPdf(["", "", "KOPIE"]), "pdf", pdfToImages, pdfPageTexts);
      expect(result.warnings).toEqual(["Das PDF hat mehr als 2 Seiten; ausgelesen wurden nur die ersten 2."]);
    });

    it("Text und Bild: der Text der Seiten geht zusammen mit den Seitenbildern an das Modell", async () => {
      const text = vi.fn(async () => ({ pages: [SEITE, "KOPIE"], truncated: false }));
      const result = await extract({ input: "text-und-bild" }, PDF, "pdf", images, text);
      expect(text).toHaveBeenCalledWith(PDF);
      const parts = userParts(service.requests[0]!);
      expect(parts.filter((p) => p.type === "image_url")).toHaveLength(2);
      const textPart = parts
        .filter((p) => p.type === "text")
        .map((p) => p.text)
        .join("\n");
      expect(textPart).toContain("--- Seite 1 ---");
      expect(textPart).toContain("Rechnung RE-2026/0815");
      // Neben den Bildern ist eine Seite ohne Text kein Grund für einen Hinweis
      expect(result.warnings).toEqual([]);
    });

    it("Text und Bild ohne Textschicht (Scan): nur die Bilder, wie bisher", async () => {
      await extract({ input: "text-und-bild" }, PDF, "pdf", images, noText);
      const parts = userParts(service.requests[0]!);
      expect(parts.filter((p) => p.type === "image_url")).toHaveLength(2);
      expect(
        parts
          .filter((p) => p.type === "text")
          .map((p) => p.text)
          .join(""),
      ).not.toContain("--- Seite");
    });

    it("nur Text: meldet fehlende Seiten und gekürzten Text unabhängig von der Bildgrenze", async () => {
      const text = vi.fn(async () => ({ pages: [SEITE, " "], truncated: true }));
      const result = await extract({ input: "text" }, PDF, "pdf", noPdf, text);
      expect(text).toHaveBeenCalledWith(PDF);
      const parts = userParts(service.requests[0]!);
      expect(parts.some((p) => p.type === "image_url")).toBe(false);
      expect(JSON.stringify(service.requests[0]!.body)).not.toContain("data:image");
      expect(parts.map((p) => p.text).join("\n")).toContain("Rechnung RE-2026/0815");
      expect(result.warnings).toEqual([
        "Seite 2 hat keinen auslesbaren Text und fehlt in der Auslesung.",
        "Der Text des PDFs war sehr lang und wurde gekürzt.",
      ]);
    });

    it("warnt auch dann, wenn erst die letzte Seite die Zeichengrenze überschreitet (#3366)", async () => {
      const seite = "Rechnung der Musterwerke, laufende Leistungen 1234 EUR\n".repeat(48);
      const pdf = textPdf(Array.from({ length: 16 }, () => seite));
      const result = await extract({ input: "text" }, pdf, "pdf", noPdf, pdfPageTexts);
      expect(userParts(service.requests[0]!).at(-1)?.text).toMatch(/\[… gekürzt\]$/);
      expect(result.warnings).toEqual(["Der Text des PDFs war sehr lang und wurde gekürzt."]);
    });

    it.each(["text", "text-und-bild"] as const)("meldet die Wortgrenze des PDF-Lesers bei %s ohne Seitenwarnung", async (input) => {
      const result = await extract({ input }, PDF, "pdf", images, async () => ({ pages: [SEITE], truncated: false, cut: true }));
      expect(result.warnings).toEqual(["Der Text des PDFs war sehr lang und wurde gekürzt."]);
    });

    it.each(["text", "text-und-bild"] as const)("schickt bei %s den Text, der bis zum Ablauf der Frist gelesen ist, und sagt es (#3366)", async (input) => {
      const text = vi.fn(async () => ({ pages: [SEITE], truncated: true, timedOut: true }));
      const result = await extract({ input }, PDF, "pdf", images, text);
      expect(
        userParts(service.requests[0]!)
          .map((p) => p.text)
          .join("\n"),
      ).toContain("Rechnung RE-2026/0815");
      expect(result.warnings).toEqual(["Das PDF ließ sich nicht rechtzeitig ganz lesen; nur der Text der ersten Seite wurde gesendet."]);
    });

    it("nur Text ohne Textschicht: verständliche Meldung, nichts geht an den Dienst", async () => {
      await expect(extract({ input: "text" }, PDF, "pdf", noPdf, noText)).rejects.toMatchObject({
        reason: "kein-text",
        message: expect.stringMatching(/keine auslesbare Textschicht/),
      });
      expect(service.requests).toHaveLength(0);
    });

    it("nur Text und ein Foto: kein Bild an ein reines Textmodell", async () => {
      await expect(extract({ input: "text" })).rejects.toMatchObject({ reason: "kein-text", message: expect.stringMatching(/Fotos/) });
      expect(service.requests).toHaveLength(0);
    });
  });

  it("schickt das Foto als Bild mit JSON-Schema und liest die Antwort nach dem gemeinsamen Schema", async () => {
    const result = await extract();
    expect(result).toEqual({ extraction: ANSWER, warnings: [] });
    const [request] = service.requests;
    expect(request!.path).toBe("/v1/chat/completions");
    expect(request!.headers.authorization).toBeUndefined();
    const body = request!.body as {
      model: string;
      messages: { role: string; content: unknown }[];
      response_format: { type: string; json_schema: { schema: { required: string[] } } };
    };
    expect(body.model).toBe("qwen2.5vl:7b");
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.schema.required).toContain("betraege");
    const user = body.messages.find((m) => m.role === "user")!.content as { type: string; image_url?: { url: string } }[];
    expect(user.filter((part) => part.type === "image_url").map((part) => part.image_url!.url)).toEqual([
      `data:image/jpeg;base64,${Buffer.from(JPEG).toString("base64")}`,
    ]);
  });

  it("sendet den Schlüssel nur, wenn einer gesetzt ist, als Bearer", async () => {
    await extract({ apiKey: "geheim-123" });
    expect(service.requests[0]!.headers.authorization).toBe("Bearer geheim-123");
  });

  it("ordnet Anfragen an OpenRouter öffentlich Haben zu, ohne die URL der Instanz zu senden", async () => {
    const routedFetch: typeof fetch = (_url, init) => fetch(`${service.baseUrl}/chat/completions`, init);
    await extractWithOpenAiCompatible(
      { ...config, endpoint: "https://openrouter.ai/api/v1/chat/completions", apiKey: "geheim-123" },
      JPEG,
      "jpeg",
      openGate,
      null,
      {
        fetch: routedFetch,
        pdfToImages: noPdf,
        pdfToText: noText,
      },
    );
    expect(service.requests[0]!.headers["http-referer"]).toBe("https://haben.app");
    expect(service.requests[0]!.headers["x-openrouter-title"]).toBe("Haben");
    expect(service.requests[0]!.headers.authorization).toBe("Bearer geheim-123");
  });

  it("ordnet OpenRouter allein anhand des Hostnamens zu, unabhängig vom Protokoll", async () => {
    const routedFetch: typeof fetch = (_url, init) => fetch(`${service.baseUrl}/chat/completions`, init);
    await extractWithOpenAiCompatible({ ...config, endpoint: "http://openrouter.ai/api/v1/chat/completions" }, JPEG, "jpeg", openGate, null, {
      fetch: routedFetch,
      pdfToImages: noPdf,
      pdfToText: noText,
    });
    expect(service.requests[0]!.headers["http-referer"]).toBe("https://haben.app");
    expect(service.requests[0]!.headers["x-openrouter-title"]).toBe("Haben");
  });

  it("sendet die OpenRouter-Zuordnung weder an andere Dienste noch an ähnlich benannte Hosts", async () => {
    await extract();
    expect(service.requests[0]!.headers["http-referer"]).toBeUndefined();
    expect(service.requests[0]!.headers["x-openrouter-title"]).toBeUndefined();

    const routedFetch: typeof fetch = (_url, init) => fetch(`${service.baseUrl}/chat/completions`, init);
    await extractWithOpenAiCompatible({ ...config, endpoint: "https://openrouter.ai.example.com/api/v1/chat/completions" }, JPEG, "jpeg", openGate, null, {
      fetch: routedFetch,
      pdfToImages: noPdf,
      pdfToText: noText,
    });
    expect(service.requests[1]!.headers["http-referer"]).toBeUndefined();
    expect(service.requests[1]!.headers["x-openrouter-title"]).toBeUndefined();
  });

  it("nimmt zusätzliche Body-Felder aus EXTRACTION_EXTRA_BODY mit, etwa reasoning_effort", async () => {
    await extract({ extraBody: { reasoning_effort: "none", temperature: 0, max_tokens: 400 } });
    const body = service.requests[0]!.body as Record<string, unknown>;
    // Ein Modell, das sonst sein Antwortbudget mit Denken verbraucht, wird damit still gestellt
    expect(body.reasoning_effort).toBe("none");
    expect(body.max_tokens).toBe(400);
    expect(body.temperature).toBe(0);
    // Auch beim zweiten Versuch ohne response_format gilt dasselbe
    expect(service.requests[0]!.body).toMatchObject({ model: "qwen2.5vl:7b", stream: false });
  });

  it("lässt model, messages und stream nicht über EXTRACTION_EXTRA_BODY überschreiben", async () => {
    await extract({ extraBody: { model: "fremd", stream: true, messages: [], response_format: undefined } });
    const body = service.requests[0]!.body as { model: string; stream: boolean; messages: { role: string }[] };
    expect(body.model).toBe("qwen2.5vl:7b");
    expect(body.stream).toBe(false);
    expect(body.messages.map((m) => m.role)).toEqual(["system", "user"]);
    expect((service.requests[0]!.body as { response_format?: unknown }).response_format).toBeDefined();
  });

  it("PDF: wandelt in Seitenbilder um und meldet, wenn Seiten fehlen", async () => {
    const pages = [new Uint8Array([1]), new Uint8Array([2])];
    const pdfToImages = vi.fn(async () => ({ pages, truncated: true }));
    const pdfToText = vi.fn(async () => null);
    const result = await extract({ input: "bild" }, PDF, "pdf", pdfToImages, pdfToText);
    expect(pdfToText).not.toHaveBeenCalled();
    expect(pdfToImages).toHaveBeenCalledWith(expect.any(Uint8Array), 2);
    expect(result.warnings).toEqual(["Das PDF hat mehr als 2 Seiten; ausgelesen wurden nur die ersten 2."]);
    const user = (service.requests[0]!.body.messages as { role: string; content: { type: string; image_url?: { url: string } }[] }[])[1]!.content;
    expect(user.filter((part) => part.type === "image_url").map((part) => part.image_url!.url)).toEqual([
      "data:image/png;base64,AQ==",
      "data:image/png;base64,Ag==",
    ]);
  });

  it("nicht unterstützte Formate gehen gar nicht erst an den Dienst", async () => {
    await expect(extract({}, JPEG, "heic")).rejects.toThrow(/Dateiformat kann die KI nicht lesen/);
    expect(service.requests).toHaveLength(0);
  });

  it("kann der Dienst kein JSON-Schema, fragt Haben denselben Dienst ohne und prüft selbst", async () => {
    service.reply((_request, index) =>
      index === 0
        ? { status: 400, body: { error: { message: "response_format json_schema is not supported" } } }
        : { body: completion(`<think>…</think>Hier das Ergebnis:\n\`\`\`json\n${JSON.stringify({ ...ANSWER, brutto: 38.56 })}\n\`\`\``) },
    );
    const result = await extract();
    expect(result.extraction).toEqual(ANSWER);
    expect(service.requests).toHaveLength(2);
    expect(service.requests[1]!.body.response_format).toBeUndefined();
  });

  it.each([true, false])("liest weitere Steuersätze (#2805), strukturierte Ausgabe: %s", async (strukturiert) => {
    // Ohne strukturierte Ausgabe schreiben Modelle Zahlen statt Text
    const zahl = (text: string) => (strukturiert ? text : Number(text));
    const saetze = [
      ["20", "20.00"],
      ["10", "10.00"],
      ["13", "13.00"],
      ["4.9", "4.90"],
    ] as const;
    const antwort = {
      ...ANSWER,
      betraege: saetze.map(([satz, steuer]) => ({ steuersatz: zahl(satz), netto: zahl("100.00"), steuer: zahl(steuer), vorzeichen: "plus" })),
      positionen: saetze.map(([satz]) => ({ beschreibung: `Ware zu ${satz}`, steuersatz: zahl(satz), netto: zahl("100.00") })),
      brutto: zahl("447.90"),
    };
    service.reply((_, index) =>
      !strukturiert && index === 0
        ? { status: 400, body: { error: { message: "response_format is not supported" } } }
        : { body: completion(JSON.stringify(antwort)) },
    );
    const { extraction } = await extract();
    expect(service.requests).toHaveLength(strukturiert ? 1 : 2);
    const felder = toFields(extraction);
    expect(felder.amounts.map((a) => [a.taxRate, a.net, a.tax])).toEqual([
      [2000, 10_000, 2000],
      [1000, 10_000, 1000],
      [1300, 10_000, 1300],
      [490, 10_000, 490],
    ]);
    expect(felder.positionen?.map((p) => p.taxRate)).toEqual([2000, 1000, 1300, 490]);
    expect(felder.statedGross).toBe(44_790);
  });

  it("schaltet Buns eigene Leerlauf-Frist ab, damit nur EXTRACTION_TIMEOUT_SECONDS gilt, auch bei der Wiederholung (#2510)", async () => {
    // Bun bricht fetch sonst nach 5 Minuten Stille ab (bun-types, globals.d.ts: BunFetchRequestInit.timeout)
    const inits: Array<RequestInit & { timeout?: unknown }> = [];
    const recordingFetch: typeof fetch = (url, init) => {
      inits.push(init ?? {});
      return fetch(url, init);
    };
    service.reply((_request, index) =>
      index === 0
        ? { status: 400, body: { error: { message: "response_format json_schema is not supported" } } }
        : { body: completion(JSON.stringify(ANSWER)) },
    );
    await extractWithOpenAiCompatible({ ...config }, JPEG, "jpeg", openGate, null, { fetch: recordingFetch, pdfToImages: noPdf, pdfToText: noText });
    expect(inits).toHaveLength(2);
    for (const init of inits) {
      expect(init.timeout).toBe(false);
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("falsches JSON oder fremdes Schema: verständlicher Fehler, keine Felder", async () => {
    service.reply(() => ({ body: completion("Ich kann den Beleg nicht lesen.") }));
    await expect(extract()).rejects.toThrow(/passt nicht zum Belegschema/);
    service.reply(() => ({ body: completion(JSON.stringify({ ...ANSWER, kategorie: "erfunden" })) }));
    await expect(extract()).rejects.toThrow(/passt nicht zum Belegschema/);
    service.reply(() => ({ body: "<html>kein JSON</html>" }));
    await expect(extract()).rejects.toThrow(/passt nicht zum Belegschema/);
  });

  it("abgeschnittene Antwort gilt als unvollständig", async () => {
    service.reply(() => ({ body: completion('{"lieferant": "Hetz', "length") }));
    await expect(extract()).rejects.toThrow(/unvollständig/);
  });

  it("Zeitüberschreitung", async () => {
    service.reply(() => "nie");
    await expect(extract({ timeoutMs: 200 })).rejects.toMatchObject({
      reason: "zeitueberschreitung",
      message: expect.stringMatching(/nicht innerhalb von 0.2 Sekunden/),
    });
  });

  it("nicht erreichbar: Meldung mit Adresse, ohne Schlüssel", async () => {
    const port = await unusedPort();
    const error = await extract({ endpoint: `http://nutzer:passwort@127.0.0.1:${port}/v1/chat/completions?key=x`, apiKey: "geheim-123" }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ reason: "nicht-erreichbar" });
    const message = (error as Error).message;
    expect(message).toContain(`http://127.0.0.1:${port}/v1/chat/completions`);
    expect(message).not.toMatch(/passwort|geheim|key=/);
  });

  it("HTTP-Fehler werden verständlich gemeldet", async () => {
    service.reply(() => ({ status: 401, body: { error: { message: "invalid api key" } } }));
    await expect(extract({ apiKey: "falsch" })).rejects.toThrow(/Schlüssel abgelehnt/);
    service.reply(() => ({ status: 404, body: { error: { message: 'model "qwen" not found' } } }));
    await expect(extract()).rejects.toThrow(/kennt das Modell „qwen2.5vl:7b“/);
    service.reply(() => ({ status: 400, body: { error: { message: "this model does not support images" } } }));
    await expect(extract()).rejects.toThrow(/Vision-Modell.*does not support images/);
    service.reply(() => ({ status: 500, body: "kaputt" }));
    await expect(extract()).rejects.toThrow(/HTTP 500/);
  });

  it.each([429, 503])("HTTP %i: „gerade nicht bereit“ statt eines Fehlers, ohne Meldung des Dienstes (#3219)", async (status) => {
    service.reply(() => ({ status, body: { error: { message: "intern: Modell lädt" } } }));
    await expect(extract()).rejects.toMatchObject({ reason: `http-${status}`, message: "KI-Dienst gerade nicht bereit. Bitte später erneut auslesen." });
  });

  it("sperrt bei Zugängen aus den Einstellungen lokale Adressen vor dem Abruf", async () => {
    await expect(extract({ kind: "ollama", endpoint: "http://127.0.0.1:11434/v1/chat/completions" })).rejects.toMatchObject({ reason: "endpunkt-intern" });
  });

  it("spiegelt bei Zugängen aus den Einstellungen keine Upstream-Meldung und keinen Status zurück", async () => {
    const antwort = (status: number, body: string) => vi.fn(async () => new Response(body, { status }));
    const lauf = (status: number, body: string) =>
      extractWithOpenAiCompatible(
        { ...config, kind: "openai", endpoint: "https://ki.example.de/v1/chat/completions", apiKey: "falsch" },
        JPEG,
        "jpeg",
        openGate,
        null,
        { fetch: antwort(status, body) as unknown as typeof globalThis.fetch, pdfToImages: noPdf, pdfToText: noText },
      ).catch((e: unknown) => e);

    // 401: Meldung führt in die Einstellungen, nicht zu Umgebungsvariablen
    const abgelehnt = await lauf(401, "invalid api key");
    expect(String((abgelehnt as Error).message)).toMatch(/Einstellungen › KI-Assistenten und API/);
    expect(String((abgelehnt as Error).message)).not.toContain("EXTRACTION_API_KEY");
    // 500: weder Upstream-Text noch Status
    const kaputt = await lauf(500, "kaputt-geheim");
    expect(String((kaputt as Error).message)).not.toContain("kaputt-geheim");
    expect(String((kaputt as Error).message)).not.toContain("HTTP 500");
    // 503: nur die feste Meldung (#3219)
    expect(await lauf(503, "kaputt-geheim")).toMatchObject({ message: "KI-Dienst gerade nicht bereit. Bitte später erneut auslesen." });
  });
});

describe("Umleitungen des Dienstes", () => {
  it("folgt keiner Umleitung: Beleg und Schlüssel gehen nur an die eingerichtete Adresse", async () => {
    const received: { authorization?: string; bytes: number }[] = [];
    const other = createServer((req, res) => {
      let bytes = 0;
      req.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
      });
      req.on("end", () => {
        received.push({ authorization: req.headers.authorization, bytes });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(completion(JSON.stringify(ANSWER))));
      });
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const otherPort = (other.address() as AddressInfo).port;
    // Anderer Host als der eingerichtete (localhost statt 127.0.0.1), 307 behält POST und Inhalt
    const original = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(307, { location: `http://localhost:${otherPort}/v1/chat/completions` });
        res.end();
      });
    });
    await new Promise<void>((resolve) => original.listen(0, "127.0.0.1", resolve));
    const port = (original.address() as AddressInfo).port;
    try {
      const config: OpenAiConfig = {
        provider: "openai-compatible",
        model: "qwen2.5vl:7b",
        endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
        apiKey: "geheim-123",
        timeoutMs: 5_000,
        maxPages: 2,
        input: "bild",
        extraBody: {},
      };
      const error = await extractWithOpenAiCompatible(config, JPEG, "jpeg", openGate, null, { fetch, pdfToImages: noPdf, pdfToText: noText }).catch(
        (e: unknown) => e,
      );
      expect(received).toEqual([]);
      expect(error).toMatchObject({ reason: "umleitung" });
      expect((error as Error).message).not.toContain("geheim");
    } finally {
      original.closeAllConnections();
      other.closeAllConnections();
      await new Promise<void>((resolve) => original.close(() => resolve()));
      await new Promise<void>((resolve) => other.close(() => resolve()));
    }
  });
});

describe("Meldungen des Dienstes", () => {
  let service: TestService;
  beforeAll(async () => {
    service = await startTestService(() => ({ status: 500, body: { error: { message: "upstream rejected Authorization: Bearer geheim-123" } } }));
  });
  afterAll(async () => {
    await service.close();
  });

  it("gibt den Schlüssel nie in der Meldung am Beleg wieder, auch wenn der Dienst ihn zurückschreibt", async () => {
    const config: OpenAiConfig = {
      provider: "openai-compatible",
      model: "qwen2.5vl:7b",
      endpoint: `${service.baseUrl}/chat/completions`,
      apiKey: "geheim-123",
      timeoutMs: 5_000,
      maxPages: 2,
      input: "bild",
      extraBody: {},
    };
    for (const status of [400, 500]) {
      service.reply(() => ({ status, body: { error: { message: "upstream rejected Authorization: Bearer geheim-123" } } }));
      const error = await extractWithOpenAiCompatible(config, JPEG, "jpeg", openGate, null, { fetch, pdfToImages: noPdf, pdfToText: noText }).catch(
        (e: unknown) => e,
      );
      expect((error as Error).message).toMatch(new RegExp(`HTTP ${status}`));
      expect((error as Error).message).not.toContain("geheim-123");
    }
  });
});

describe("Antwort ohne strukturierte Ausgabe lesen", () => {
  it("nimmt Zahlen als Dezimaltext an", () => {
    const parsed = parseExtraction(JSON.stringify({ ...ANSWER, betraege: [{ steuersatz: 19, netto: 32.4, steuer: 6.16 }], brutto: 38.56 }));
    expect(parsed.betraege).toEqual([{ steuersatz: "19", netto: "32.4", steuer: "6.16", vorzeichen: null }]);
    expect(parsed.brutto).toBe("38.56");
  });

  it("nimmt Zahlen als Dezimaltext auch in den Belegzeilen an (#2805)", () => {
    const parsed = parseExtraction(
      JSON.stringify({
        ...ANSWER,
        betraege: [{ steuersatz: 4.9, netto: 100, steuer: 4.9 }],
        positionen: [{ beschreibung: "Brot", steuersatz: 4.9, netto: 100 }],
      }),
    );
    expect(parsed.betraege).toEqual([{ steuersatz: "4.9", netto: "100", steuer: "4.9", vorzeichen: null }]);
    expect(parsed.positionen).toEqual([{ beschreibung: "Brot", steuersatz: "4.9", netto: "100" }]);
  });

  it("ein Steuersatz null oder ohne Feld wird ein Hinweis am Beleg, nicht 0 % (#2805)", () => {
    const parsed = parseExtraction(
      JSON.stringify({ ...ANSWER, betraege: [{ steuersatz: null, netto: "32.40", steuer: "6.16" }], positionen: [{ beschreibung: "Server", netto: "32.40" }] }),
    );
    expect(parsed.betraege[0]).toMatchObject({ steuersatz: "" });
    expect(parsed.positionen).toEqual([{ beschreibung: "Server", steuersatz: "", netto: "32.40" }]);
    const felder = toFields(parsed);
    expect(felder.amounts).toEqual([]);
    expect(felder.warnings[0]).toMatch(/^Steuersatz nicht lesbar/);
  });

  it("lässt eine Liste mit fremden Einträgen am Schema scheitern", () => {
    expect(() => parseExtraction(JSON.stringify({ ...ANSWER, positionen: ["Server", null] }))).toThrow(/Belegschema/);
    expect(() => parseExtraction(JSON.stringify({ ...ANSWER, positionen: "Server" }))).toThrow(/Belegschema/);
  });

  // #3007: Eine Antwort, die vor der Beleg-Einordnung gültig war, bleibt gültig und gilt als Beleg
  it("nimmt eine Antwort ohne die Felder zum Belegcharakter an", () => {
    const { keinBeleg: _keinBeleg, kuenftigeForderung: _kuenftig, abschlagszahlung: _abschlag, vertragsnummer: _vertrag, ...withoutEinordnung } = ANSWER;
    const parsed = parseExtraction(JSON.stringify(withoutEinordnung));
    expect(parsed.keinBeleg).toBe(false);
    expect(parsed.kuenftigeForderung).toBe(false);
    expect(parsed.abschlagszahlung).toBe(false);
    expect(parsed.vertragsnummer).toEqual([]);
    expect(parsed).toEqual(ANSWER);
  });

  // Zweites TDD-Review PR #363: Eine Antwort, die vor der Erkennung eigener Rechnungen gültig war, bleibt gültig
  it("nimmt eine Antwort ohne die Felder zum Rechnungsempfänger an", () => {
    const { empfaenger: _name, empfaengerUstId: _ustId, ...withoutRecipient } = ANSWER;
    const parsed = parseExtraction(JSON.stringify(withoutRecipient));
    expect(parsed).toEqual({ ...ANSWER, empfaenger: null, empfaengerUstId: null });
  });
});
